#!/bin/bash
set -euo pipefail

if [[ $# -ne 7 ]]; then
  echo "Aufruf: $0 APP PARAKEET_PROGRAMM PARAKEET_MODELL PTTS_PROGRAMM PHONON_MODELL ANTON_STIMME OCR_PROGRAMM" >&2
  exit 2
fi

script_dir="$(cd "$(dirname "$0")" && pwd)"
app="$1"
parakeet="$2"
parakeet_model="$3"
ptts="$4"
phonon_model="$5"
anton="$6"
ocr="$7"
executables="$app/Contents/MacOS"
resources="$app/Contents/Resources"
parakeet_name="parakeet-tdt-0.6b-v3-coreml"

test -x "$executables/Jan-Desktop"
test -x "$parakeet"
test -x "$ptts"
test -x "$ocr"
test -s "$anton"
for component in Encoder_v2 Decoder JointDecisionv3 Preprocessor; do
  test -s "$parakeet_model/$component.mlmodelc/weights/weight.bin"
done
test -s "$parakeet_model/parakeet_vocab.json"

# Copy only Phonon's checkpoint files. Configuration from personal profiles,
# Hugging Face credentials and downloaded artifacts stay out of the sources.
phonon_files=(
  config.json generation_config.json processor_config.json
  tokenizer.json tokenizer.5.0.0.json tokenizer.model tokenizer_config.json
  chat_template.jinja default-voice.safetensors model.q8.gguf
)
for asset in "${phonon_files[@]}"; do
  test -s "$phonon_model/$asset"
done

mkdir -p "$resources/$parakeet_name" "$resources/phonon/phonon-40m-multilingual"
rsync -a --exclude='*.part' "$parakeet_model/" "$resources/$parakeet_name/"
for asset in "${phonon_files[@]}"; do
  cp "$phonon_model/$asset" "$resources/phonon/phonon-40m-multilingual/$asset"
done
cp "$anton" "$resources/phonon/anton.safetensors"
cp "$script_dir/local-speech-notices.txt" "$resources/Sprachmodelle-Hinweise.txt"
cp "$script_dir/../LICENSE" "$resources/Apache-2.0-Lizenz.txt"
install -m 755 "$parakeet" "$executables/jan-parakeet"
install -m 755 "$ptts" "$executables/ptts"
install -m 755 "$ocr" "$executables/jan-pdf-ocr"
for helper in jan-parakeet ptts jan-pdf-ocr; do
  codesign --force --sign - "$executables/$helper"
done
codesign --force --sign - --entitlements "$script_dir/../src-tauri/Entitlements.plist" "$app"
codesign --verify --deep --strict "$app"
