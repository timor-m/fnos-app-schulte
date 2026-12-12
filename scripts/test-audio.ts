import assert from "node:assert/strict";
import { CUES, SAMPLE_RATE, SOUND_THEMES, synthesize, type SoundTheme } from "../packages/ui/src/game/tones";
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from "../packages/ui/src/game/storage";
import {
  configureSound, createCountdown, playComplete, playError, playPhase, playStart, playTap,
  playUnlock, previewSequence, resumeOnGesture, stopSounds
} from "../packages/ui/src/game/sound";

const themes = Object.keys(SOUND_THEMES) as SoundTheme[];
for (const theme of themes) {
  for (const cue of CUES) {
    const pcm = synthesize(theme, cue);
    assert.ok(pcm.every(value => Number.isFinite(value) && Math.abs(value) < .5), theme + "/" + cue);
    assert.ok(pcm.slice(0, SAMPLE_RATE * .003).some(value => Math.abs(value) > .01), "起音不应延迟");
    assert.ok(Math.abs(pcm[pcm.length - 1]) < .001, "收尾应平滑");
    if (cue !== "preview") assert.ok(pcm.length <= SAMPLE_RATE * 1.1);
  }
}
assert.equal(new Set(themes.map(theme => synthesize(theme, "tap")[20])).size, 3);

let saved = JSON.stringify({ sound: false, haptics: false });
Object.defineProperty(globalThis, "localStorage", { value: {
  getItem: () => saved,
  setItem: (_key: string, value: string) => { saved = value; }
} });
assert.deepEqual(loadSettings(), { ...DEFAULT_SETTINGS, sound: false, haptics: false });
saved = '{"volume":200,"soundTheme":"constructor","comboSound":"bad"}';
assert.deepEqual(loadSettings(), { ...DEFAULT_SETTINGS, volume: 100 });
saveSettings({ ...DEFAULT_SETTINGS, soundTheme: "wood", volume: 42, countdownSound: false });
assert.deepEqual(loadSettings(), { ...DEFAULT_SETTINGS, soundTheme: "wood", volume: 42, countdownSound: false });

// 用音频节点的最小替身验证播放、停音与恢复，无需声卡。
const played: Array<{ buffer: Float32Array; stopped: boolean }> = [];
let created = 0;
const ctx = {
  currentTime: 0, state: "running", resume: async () => {}, onstatechange: () => {},
  createBuffer: (_channels: number, length: number) => {
    const data = new Float32Array(length);
    created++;
    return { getChannelData: () => data };
  },
  createGain: () => ({
    gain: { value: 1, cancelScheduledValues() {}, setTargetAtTime() {} },
    connect() {}, disconnect() {}
  }),
  createBufferSource: () => ({
    buffer: null as unknown as { getChannelData(): Float32Array },
    stopped: false,
    connect: (gain: unknown) => gain,
    start() {
      played.push({ buffer: this.buffer.getChannelData(), stopped: false });
      const entry = played[played.length - 1];
      this.stop = () => { entry.stopped = true; };
    },
    stop() {}, disconnect() {}
  })
};
Object.defineProperty(globalThis, "window", { value: { AudioContext: function () { return ctx; } } });
Object.defineProperty(globalThis, "document", { value: { hidden: false } });
const latest = () => played[played.length - 1];
const lastIs = (cue: Parameters<typeof synthesize>[1]) => {
  assert.equal(latest().buffer.length, synthesize("clear", cue).length);
};
configureSound(DEFAULT_SETTINGS);
playTap(1);
const first = latest();
playTap(2);
assert.ok(first.stopped);
assert.equal(created, 1);
playTap(5);
lastIs("combo");
configureSound({ ...DEFAULT_SETTINGS, comboSound: false });
playTap(10);
lastIs("tap");
playError();
const error = latest();
playError();
assert.equal(latest(), error);
ctx.currentTime += .15;
playError();
assert.notEqual(latest(), error);

const countdown = createCountdown();
const n = played.length;
for (const ms of [5000, 3100, 3000, 2960, 2000, 1100, 1000, 100, 0]) countdown(ms);
assert.equal(played.length, n + 3);
lastIs("tick1");
playComplete(false);
lastIs("complete");
assert.ok(played.slice(0, -1).every(p => p.stopped));
playComplete(true);
lastIs("record");
const win = latest();
playUnlock();
assert.ok(win.stopped);
lastIs("unlock");
previewSequence();
configureSound({ ...DEFAULT_SETTINGS, sound: false });
assert.ok(latest().stopped);
const muted = played.length;
playTap(1);
configureSound({ ...DEFAULT_SETTINGS, volume: 0 });
playStart();
configureSound({ ...DEFAULT_SETTINGS, countdownSound: false });
countdown(null);
countdown(3000);
assert.equal(played.length, muted);
ctx.state = "suspended";
playPhase("seek");
stopSounds();
resumeOnGesture();
ctx.state = "running";
ctx.onstatechange();
assert.equal(played.length, muted, "退局后不能补播先前的提示音");
console.log("audio tests passed: 3 themes, " + CUES.length + " cues, settings, timing, mute and cancellation");
