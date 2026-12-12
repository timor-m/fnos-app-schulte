import type { GameSettings } from "./storage";
import { SAMPLE_RATE, synthesize, type Cue } from "./tones";

type Voice = { source: AudioBufferSourceNode; gain: GainNode };
type Channel = "hit" | "timer" | "event";
const playing = new Map<Channel, Voice>();
const buffers = new Map<Cue, AudioBuffer>();
let context: AudioContext | undefined;
let settings: GameSettings;
let lastError = -Infinity;
let pending: { cue: Cue; channel: Channel; time: number } | undefined;

export function configureSound(next: GameSettings) {
  if (settings?.soundTheme !== next.soundTheme) {
    stopSounds();
    buffers.clear();
  }
  settings = { ...next };
  if (!settings.sound || settings.volume === 0) stopSounds();
  else if (context) {
    for (const { gain } of playing.values()) {
      gain.gain.setTargetAtTime(settings.volume / 100, context.currentTime, .01);
    }
  }
}

// iOS WebView 可能在切换应用后挂起。只在交互时恢复，不排队补播过期提示。
function unlockAudio() {
  if (!settings?.sound || !settings.volume || document.hidden) return;
  try {
    if (!context || context.state === "closed") {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      try { context = new Ctor({ latencyHint: "interactive" }); }
      catch { context = new Ctor(); }
      context.onstatechange = () => {
        if (context?.state !== "running" || !pending) return;
        const { time, cue, channel } = pending;
        pending = undefined;
        if (performance.now() - time < 120) play(cue, channel);
      };
    }
    if (context.state !== "running") void context.resume().catch(() => {});
  } catch { /* 无音频设备时仍能训练。 */ }
}

export function resumeOnGesture() {
  if (context && context.state !== "running") unlockAudio();
}

function silence(channel: Channel) {
  const voice = playing.get(channel);
  if (!voice || !context) return;
  playing.delete(channel);
  try {
    const now = context.currentTime;
    voice.gain.gain.cancelScheduledValues(now);
    voice.gain.gain.setTargetAtTime(0, now, .002);
    voice.source.stop(now + .012);
  } catch { voice.source.disconnect(); }
}

export function stopSounds() {
  pending = undefined;
  for (const channel of playing.keys()) silence(channel);
  lastError = -Infinity;
}

function play(cue: Cue, channel: Channel = "event") {
  if (!settings?.sound || !settings.volume || document.hidden) return;
  try {
    unlockAudio();
    const ctx = context;
    if (!ctx) return;
    if (ctx.state !== "running") {
      pending = { cue, channel, time: performance.now() };
      return;
    }
    pending = undefined;
    if (cue === "error") {
      if (ctx.currentTime - lastError < .1) return;
      lastError = ctx.currentTime;
    }
    // 结算和解锁独占输出，快速点按只替换上一击，保留独立倒计时。
    if (channel === "event" && cue !== "observe" && cue !== "seek") stopSounds();
    else silence(channel);
    let buffer = buffers.get(cue);
    if (!buffer) {
      const pcm = synthesize(settings.soundTheme, cue);
      buffer = ctx.createBuffer(1, pcm.length, SAMPLE_RATE);
      buffer.getChannelData(0).set(pcm);
      buffers.set(cue, buffer);
    }
    const source = ctx.createBufferSource();
    const gain = ctx.createGain();
    source.buffer = buffer;
    gain.gain.value = settings.volume / 100;
    source.connect(gain).connect(ctx.destination);
    source.onended = () => {
      if (playing.get(channel)?.source === source) playing.delete(channel);
      source.disconnect();
      gain.disconnect();
    };
    source.start();
    playing.set(channel, { source, gain });
  } catch { /* 音频失败不能影响点按、结算或存档。 */ }
}

export function playTap(streak: number) {
  play(settings?.comboSound && streak > 0 && streak % 5 === 0 ? "combo" : "tap", "hit");
}
export const playError = () => play("error", "hit");
export const playStart = () => play("start");
export const playFail = () => play("fail");
export const playComplete = (record: boolean) => play(record ? "record" : "complete");
export const playUnlock = () => play("unlock");
export const playPhase = (phase: "observe" | "seek") => play(phase);
export const previewSound = () => play(settings?.comboSound ? "combo" : "tap");
export const previewSequence = () => play("preview");

// 仅对整局限时提示，追踪玩法里的观察 / 选牌切换另有提示音。
export function createCountdown() {
  let previous = 0;
  return (remainingMs: number | null) => {
    const second = remainingMs === null ? 0 : Math.ceil(remainingMs / 1000);
    if (second === previous) return;
    previous = second;
    if (settings?.countdownSound && second >= 1 && second <= 3) {
      play(second === 3 ? "tick3" : second === 2 ? "tick2" : "tick1", "timer");
    }
  };
}
