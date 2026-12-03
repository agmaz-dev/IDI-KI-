use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Deserialize;
use std::path::PathBuf;
use std::process::Stdio;
use std::time::Duration;
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader, Lines},
    process::{Child, ChildStdin, ChildStdout, Command},
    sync::Mutex,
};

const MAX_WAV_BYTES: usize = 16000 * 2 * 125 + 44;
static VOXTRAL: Mutex<Option<VoxtralWorker>> = Mutex::const_new(None);
static READING: Mutex<()> = Mutex::const_new(());

fn speech_command(operation: &str, module: &str) -> Result<Command, String> {
    let resources = PathBuf::from("/Applications/FA KI Desktop.app/Contents/Resources");
    let data = dirs::data_dir()
        .ok_or("Das Verzeichnis für lokale Modelle wurde nicht gefunden.")?
        .join("FA KI Desktop");
    if !resources.join("app/lib").join(module).is_file() {
        return Err(
            "Die Sprachmodule von FA KI Desktop wurden im Programme-Ordner nicht gefunden.".into(),
        );
    }

    let current_exe = std::env::current_exe().map_err(|error| error.to_string())?;
    let bundled_bun = current_exe.with_file_name("bun");
    let bun = if bundled_bun.is_file() {
        bundled_bun
    } else {
        PathBuf::from("/Applications/Jan.app/Contents/MacOS/bun")
    };

    let mut command = Command::new(bun);
    command
        .args(["--eval", include_str!("speech_bridge.cjs"), "--", operation])
        .arg(&resources)
        .arg(&data)
        .env("NO_PROXY", "127.0.0.1,localhost")
        .env("no_proxy", "127.0.0.1,localhost")
        .env_remove("FA_PTTS")
        .env_remove("BUN_OPTIONS")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .kill_on_drop(true);
    Ok(command)
}

struct VoxtralWorker {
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

impl VoxtralWorker {
    fn start() -> Result<Self, String> {
        let mut child = speech_command("voxtral", "voxtral.js")?
            .process_group(0)
            .stderr(Stdio::inherit())
            .spawn()
            .map_err(|error| format!("Voxtral konnte nicht starten: {error}"))?;
        let input = child.stdin.take().ok_or("Voxtral kann keine Daten empfangen.")?;
        let output = child.stdout.take().ok_or("Voxtral kann keine Antwort senden.")?;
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
            .map_err(|error| format!("Die Verbindung zu Voxtral wurde unterbrochen: {error}"))
    }

    async fn dictate(&mut self, wav: String) -> Result<DictationReply, String> {
        self.send(serde_json::json!({ "type": "dictate", "wav": wav }))
            .await?;
        let line = self
            .output
            .next_line()
            .await
            .map_err(|error| format!("Voxtral hat keine lesbare Antwort gesendet: {error}"))?
            .ok_or("Voxtral hat die Verbindung geschlossen.")?;
        serde_json::from_str(&line).map_err(|_| "Voxtral hat eine ungültige Antwort gesendet.".into())
    }
}

impl Drop for VoxtralWorker {
    fn drop(&mut self) {
        if let Some(pid) = self.child.id() {
            // The helper and its llama-server share a dedicated process group.
            let _ = nix::sys::signal::killpg(
                nix::unistd::Pid::from_raw(pid as i32),
                nix::sys::signal::Signal::SIGTERM,
            );
        }
    }
}

fn ensure_worker(slot: &mut Option<VoxtralWorker>) -> Result<&mut VoxtralWorker, String> {
    if let Some(worker) = slot {
        if !matches!(worker.child.try_wait(), Ok(None)) {
            *slot = None;
        }
    }
    if slot.is_none() {
        return Ok(slot.insert(VoxtralWorker::start()?));
    }
    Ok(slot.as_mut().expect("worker was initialized"))
}

#[tauri::command]
pub async fn speech_warm_voxtral() -> Result<(), String> {
    let Ok(mut slot) = VOXTRAL.try_lock() else {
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
            Err("Voxtral konnte nicht vorbereitet werden.".into())
        }
    }
}

#[tauri::command]
pub async fn speech_dictate(wav: String) -> Result<String, String> {
    let mut slot = VOXTRAL.lock().await;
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
                _ => Err("Voxtral hat zu lange gebraucht.".into()),
            }
        }
    }
}

async fn synthesize(text: &str) -> Result<Vec<u8>, String> {
    let mut child = speech_command("speak", "phonon.js")?
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| format!("Die Sprachfunktion konnte nicht starten: {error}"))?;
    let mut stdin = child.stdin.take().ok_or("Die Spracheingabe ist nicht verfügbar.")?;
    let output = tokio::time::timeout(Duration::from_secs(125), async {
        let written = stdin.write_all(text.as_bytes()).await;
        drop(stdin);
        let output = child.wait_with_output().await?;
        if output.status.success() {
            written?;
        }
        Ok::<_, std::io::Error>(output)
    })
    .await
    .map_err(|_| "Die Sprachfunktion hat zu lange gebraucht.".to_string())?
    .map_err(|error| format!("Die Sprachfunktion wurde unterbrochen: {error}"))?;

    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr)
            .lines()
            .find(|line| !line.trim().is_empty())
            .unwrap_or("Die Sprachfunktion ist fehlgeschlagen.")
            .chars()
            .take(500)
            .collect());
    }
    Ok(output.stdout)
}

#[tauri::command]
pub async fn speech_speak(text: String) -> Result<tauri::ipc::Response, String> {
    let _guard = READING.try_lock().map_err(|_| "Eine Antwort wird bereits zum Vorlesen vorbereitet.")?;
    if text.trim().is_empty() || text.len() > 4096 {
        return Err("Der Textabschnitt zum Vorlesen ist leer oder zu lang.".into());
    }
    let audio = synthesize(&text).await?;
    if audio.len() <= 44 || !audio.starts_with(b"RIFF") {
        return Err("Phonon hat keine abspielbare Aufnahme erzeugt.".into());
    }
    Ok(tauri::ipc::Response::new(audio))
}
