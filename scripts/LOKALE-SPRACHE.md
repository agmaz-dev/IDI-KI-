# Lokale Sprache in Jan unter macOS

Jan nutzt Parakeet TDT 0.6B v3 für deutsches Diktat und Phonon mit der deutschen Stimme Anton zum Vorlesen. Die Sprachfunktionen lesen aus dem App-Paket und laufen nach dem Zusammenstellen ohne Internetzugang. Die Laufzeit braucht keine separate Desktop-App.

## App zusammenstellen

1. Baue Jan für einen Apple-Silicon-Mac mit `VITE_JAN_LOCAL_TEAM=true yarn tauri build --bundles app`. Die Variable aktiviert Cowork und das lokale Agentenmenü in der Desktop-App. Die kompilierte App ist das erste Argument des Skripts unten.
2. Baue den Diktathelfer mit `swift build --package-path scripts/jan-parakeet -c release` (Swift 6.2) und den OCR-Helfer mit `swiftc -O scripts/jan-pdf-ocr.swift -o jan-pdf-ocr`.
3. Lege die [Parakeet-Core-ML-Dateien](https://huggingface.co/FluidInference/parakeet-tdt-0.6b-v3-coreml) der Variante Int8 v2 in einem Ordner ab. Der Helfer kann sie einmalig mit `scripts/jan-parakeet/.build/release/jan-parakeet "/Pfad/parakeet-tdt-0.6b-v3-coreml" --prepare` herunterladen. Das Skript erwartet die kompilierten Komponenten mit der Endung `.mlmodelc` und die Datei `parakeet_vocab.json`.
4. Verwende das [PTTS-Programm für macOS arm64](https://github.com/gradium-ai/xn-ptts/releases/tag/v0.7.1), den lokalen [Phonon-40M-Checkpoint mit Q8-Gewichten](https://huggingface.co/gradium/phonon-40m-multilingual) und die [Stimme Anton](https://huggingface.co/gradium/phonon-voices/blob/main/voices/3ZKKapPOvuWFcw9f.safetensors). Für den Download des Phonon-Modells ist eine Freigabe auf Hugging Face erforderlich. Das Modell steht unter CC BY-NC 4.0.

```bash
scripts/bundle-local-speech-macos.sh \
  "/Pfad/Jan Deutsch.app" \
  "scripts/jan-parakeet/.build/release/jan-parakeet" \
  "/Pfad/parakeet-tdt-0.6b-v3-coreml" \
  "/Pfad/ptts" \
  "/Pfad/phonon-40m-multilingual" \
  "/Pfad/3ZKKapPOvuWFcw9f.safetensors" \
  "./jan-pdf-ocr"
```

Das Skript kopiert die Dateien in die App und signiert sie lokal. Die Modellgewichte und die plattformspezifischen Programme werden separat bezogen.
