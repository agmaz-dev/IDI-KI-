use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Deserialize;
use std::process::Stdio;
use std::time::Duration;
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader, Lines},
    process::{Child, ChildStdin, ChildStdout, Command},
    sync::Mutex,
};

const MAX_WAV_BYTES: usize = 16000 * 2 * 125 + 44;
static PARAKEET: Mutex<Option<ParakeetWorker>> = Mutex::const_new(None);
static READING: Mutex<()> = Mutex::const_new(());

struct ParakeetWorker {
    child: Child,
    input: ChildStdin,
    output: Lines<BufReader<ChildStdout>>,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum DictationReply {
    Text { text: String },
    Error { error: String },
}

impl ParakeetWorker {
    fn start() -> Result<Self, String> {
        let current_exe = std::env::current_exe().map_err(|error| error.to_string())?;
        let helper = current_exe.with_file_name("jan-parakeet");
        let models = current_exe
            .parent()
            .ok_or("Das Verzeichnis der App wurde nicht gefunden.")?
            .join("../Resources/parakeet-tdt-0.6b-v3-coreml");
        let mut child = Command::new(helper)
            .arg(models)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::inherit())
            .kill_on_drop(true)
            .spawn()
            .map_err(|error| format!("Parakeet konnte nicht starten: {error}"))?;
        let input = child.stdin.take().ok_or("Parakeet kann keine Daten empfangen.")?;
        let output = child.stdout.take().ok_or("Parakeet kann keine Antwort senden.")?;
        Ok(Self {
            child,
            input,
            output: BufReader::new(output).lines(),
        })
    }

    async fn send(&mut self, request: serde_json::Value) -> Result<(), String> {
        let mut line = serde_json::to_vec(&request).map_err(|error| error.to_string())?;
        line.push(b'\n');
        self.input
            .write_all(&line)
            .await
            .map_err(|error| format!("Die Verbindung zu Parakeet wurde unterbrochen: {error}"))
    }

    async fn dictate(&mut self, wav: String) -> Result<DictationReply, String> {
        self.send(serde_json::json!({ "type": "dictate", "wav": wav }))
            .await?;
        let line = self
            .output
            .next_line()
            .await
            .map_err(|error| format!("Parakeet hat keine lesbare Antwort gesendet: {error}"))?
            .ok_or("Parakeet hat die Verbindung geschlossen.")?;
        serde_json::from_str(&line).map_err(|_| "Parakeet hat eine ungültige Antwort gesendet.".into())
    }
}

fn ensure_worker(slot: &mut Option<ParakeetWorker>) -> Result<&mut ParakeetWorker, String> {
    if let Some(worker) = slot {
        if !matches!(worker.child.try_wait(), Ok(None)) {
            *slot = None;
        }
    }
    if slot.is_none() {
        return Ok(slot.insert(ParakeetWorker::start()?));
    }
    Ok(slot.as_mut().expect("worker was initialized"))
}

#[tauri::command]
pub async fn speech_warm_dictation() -> Result<(), String> {
    let Ok(mut slot) = PARAKEET.try_lock() else {
        return Ok(());
    };
    let worker = ensure_worker(&mut slot)?;
    match tokio::time::timeout(
        Duration::from_secs(2),
        worker.send(serde_json::json!({ "type": "warm" })),
    )
    .await
    {
        Ok(Ok(())) => Ok(()),
        _ => {
            *slot = None;
            Err("Parakeet konnte nicht vorbereitet werden.".into())
        }
    }
}

#[tauri::command]
pub async fn speech_dictate(wav: String) -> Result<String, String> {
    let mut slot = PARAKEET.lock().await;
    if wav.len() > MAX_WAV_BYTES.div_ceil(3) * 4 {
        return Err("Die Aufnahme ist zu lang.".into());
    }
    let bytes = STANDARD.decode(&wav).map_err(|_| "Die Aufnahme ist ungültig.")?;
    if bytes.len() <= 44
        || bytes.len() > MAX_WAV_BYTES
        || !bytes.starts_with(b"RIFF")
        || &bytes[8..12] != b"WAVE"
    {
        return Err("Die Aufnahme enthält keine verwertbaren Audiodaten.".into());
    }
    drop(bytes);

    let worker = ensure_worker(&mut slot)?;
    let result = tokio::time::timeout(Duration::from_secs(375), worker.dictate(wav)).await;
    match result {
        Ok(Ok(DictationReply::Text { text })) => Ok(text),
        Ok(Ok(DictationReply::Error { error })) => Err(error),
        other => {
            *slot = None;
            match other {
                Ok(Err(error)) => Err(error),
                _ => Err("Parakeet hat zu lange gebraucht.".into()),
            }
        }
    }
}

async fn synthesize(text: &str) -> Result<Vec<u8>, String> {
    let executable = std::env::current_exe().map_err(|error| error.to_string())?;
    let resources = executable
        .parent()
        .ok_or("Das Verzeichnis der App wurde nicht gefunden.")?
        .join("../Resources/phonon");
    let ptts = executable.with_file_name("ptts");
    let model = resources.join("phonon-40m-multilingual");
    let voice = resources.join("anton.safetensors");
    if !ptts.is_file() || !model.join("model.q8.gguf").is_file() || !voice.is_file() {
        return Err("Diese Jan-Installation enthält das lokale Phonon-Modell oder die Stimme Anton nicht vollständig.".into());
    }

    let temporary = tempfile::Builder::new()
        .prefix("jan-phonon-")
        .tempdir()
        .map_err(|error| format!("Die Sprachausgabe konnte nicht vorbereitet werden: {error}"))?;
    let wav = temporary.path().join("sprache.wav");
    let threads = std::thread::available_parallelism()
        .map_or(2, |cores| (cores.get() / 2).clamp(2, 8));
    let output = tokio::time::timeout(
        Duration::from_secs(125),
        Command::new(ptts)
            .arg("--model")
            .arg(model)
            .args(["--lang", "de", "--quant", "q8"])
            .arg("--voice")
            .arg(voice)
            .args(["--threads", &threads.to_string(), "-o"])
            .arg(&wav)
            .args(["--", text])
            .env("HF_HUB_OFFLINE", "1")
            .env("NO_COLOR", "1")
            .env_remove("HF_TOKEN")
            .stdin(Stdio::null())
            .kill_on_drop(true)
            .output(),
    )
    .await
    .map_err(|_| "Die Sprachausgabe hat zu lange gebraucht.".to_string())?
    .map_err(|error| format!("Das Phonon-Programm konnte nicht ausgeführt werden: {error}"))?;

    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr)
            .lines()
            .rev()
            .find(|line| !line.trim().is_empty())
            .unwrap_or("Die Sprachfunktion ist fehlgeschlagen.")
            .chars()
            .take(500)
            .collect());
    }
    tokio::fs::read(wav)
        .await
        .map_err(|error| format!("Phonon hat keine lesbare Aufnahme erzeugt: {error}"))
}

#[tauri::command]
pub async fn speech_speak(text: String) -> Result<tauri::ipc::Response, String> {
    let _guard = READING.try_lock().map_err(|_| "Eine Antwort wird bereits zum Vorlesen vorbereitet.")?;
    if text.trim().is_empty() || text.len() > 4096 {
        return Err("Der Textabschnitt zum Vorlesen ist leer oder zu lang.".into());
    }
    let audio = synthesize(&text).await?;
    if audio.len() <= 44 || !audio.starts_with(b"RIFF") || &audio[8..12] != b"WAVE" {
        return Err("Phonon hat keine abspielbare Aufnahme erzeugt.".into());
    }
    Ok(tauri::ipc::Response::new(audio))
}
