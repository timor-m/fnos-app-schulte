import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { synthesize, SAMPLE_RATE: sampleRate, SOUND_THEMES } = await jiti.import("../packages/ui/src/game/tones.ts");
const { DEFAULT_SETTINGS } = await jiti.import("../packages/ui/src/game/storage.ts");
const root = resolve("dist/audio-preview");

// 同一段操作依次试听开局、五连击、失误、通关、追踪阶段切换和刷新纪录。
const sequence = [
  [0.08, "start"], [0.64, "tap"], [0.93, "tap"], [1.18, "tap"], [1.41, "tap"],
  [1.63, "combo"], [1.98, "error"], [2.35, "tap"], [2.57, "tap"], [2.8, "complete"],
  [4.2, "observe"], [4.8, "seek"], [5.45, "record"]
];

function writeWav(relativePath, samples) {
  const target = resolve(root, relativePath);
  const buffer = Buffer.alloc(44 + samples.length * 2);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + samples.length * 2, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i += 1) {
    const sample = Math.max(-1, Math.min(1, samples[i]));
    buffer.writeInt16LE(Math.round(sample * 32767), 44 + i * 2);
  }
  return mkdir(dirname(target), { recursive: true }).then(() => writeFile(target, buffer));
}

for (const theme of Object.keys(SOUND_THEMES)) {
  const samples = new Float32Array(sampleRate * 6.6);
  for (const [at, cue] of sequence) {
    const data = synthesize(theme, cue);
    const offset = Math.round(at * sampleRate);
    samples.set(data, offset);
  }
  await writeWav(`schulte-${theme}.wav`, samples.map(value => value * DEFAULT_SETTINGS.volume / 100));
}
console.log("Generated audio previews in", root);
