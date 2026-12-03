// Reuse the installed FA KI Desktop engines and their existing local models.
const path = require('node:path');
const [operation, resources, data] = process.argv.slice(1);
const library = path.join(resources, 'app', 'lib');
let cleanup = () => {};

const parent = process.ppid;
const parentWatch = setInterval(() => {
  if (process.ppid !== parent) stop();
}, 500).unref();

function stop() {
  cleanup();
  process.exit(1);
}

process.on('SIGTERM', stop);
process.on('SIGINT', stop);

async function runVoxtral() {
  const { createInterface } = require('node:readline');
  const { Voxtral } = require(path.join(library, 'voxtral.js'));
  const voxtral = new Voxtral(data, () => path.join(resources, 'llama', 'llama-server'));
  cleanup = () => voxtral.killNow();
  const requests = createInterface({ input: process.stdin, crlfDelay: Infinity });

  for await (const line of requests) {
    const { type, wav } = JSON.parse(line);
    if (type === 'warm') {
      // Model startup runs while the microphone records. Any setup error is
      // reported by the next transcription request.
      await voxtral.warm();
      continue;
    }

    let response;
    try {
      if (type !== 'dictate') throw new Error('Unbekannte Sprachfunktion.');
      response = { text: await voxtral.transcribe(Buffer.from(wav, 'base64')) };
    } catch (error) {
      response = { error: error.message || String(error) };
    }
    process.stdout.write(JSON.stringify(response) + '\n');
  }
}

async function main() {
  if (operation === 'voxtral') {
    await runVoxtral();
    return;
  }
  if (operation === 'speak') {
    const input = await Bun.stdin.arrayBuffer();
    const { Phonon } = require(path.join(library, 'phonon.js'));
    const phonon = new Phonon(data, resources);
    cleanup = () => phonon.cancel();
    const audio = await phonon.synthesize(new TextDecoder().decode(input), {
      lang: 'de',
      voice: 'anton',
    });
    await Bun.write(Bun.stdout, audio);
  } else {
    throw new Error('Unbekannte Sprachfunktion.');
  }
}

main().catch((error) => {
  console.error(error.message || String(error));
  process.exitCode = 1;
}).finally(() => {
  clearInterval(parentWatch);
  cleanup();
});
