// 在本地合成单声道短音，所有时长和偏移量均为秒。首个采样点从零起音。
export const SOUND_THEMES = { clear: "清脆", wood: "木质", minimal: "极简" } as const;
export type SoundTheme = keyof typeof SOUND_THEMES;
export const SAMPLE_RATE = 24000;

type Note = [offset: number, hz: number, length: number, gain: number, decay: number, bend?: number];
const tap: Note = [0, 587.33, .087, .163, .025, .24];
const combo: Note[] = [[0, 659.25, .087, .163, .025, .24], [.023, 880, .136, .098, .042]];
const win: Note[] = [
  [0, 587.33, .42, .19, .115], [.104, 739.99, .42, .19, .115],
  [.208, 880, .42, .19, .115], [.369, 1174.66, .6, .175, .16]
];
const cues = {
  tap: [tap],
  combo,
  error: [[0, 231, .124, .20, .037, .42], [.031, 174.61, .10, .097, .035]],
  start: [[0, 392, .16, .15, .05], [.095, 587.33, .22, .16, .063]],
  observe: [[0, 587.33, .12, .12, .04], [.075, 392, .16, .13, .045]],
  seek: [[0, 587.33, .09, .11, .03], [.05, 880, .13, .15, .035]],
  tick3: [[0, 659.25, .067, .085, .023]],
  tick2: [[0, 783.99, .074, .10, .027]],
  tick1: [[0, 987.77, .085, .115, .03]],
  fail: [[0, 349.23, .21, .16, .07], [.135, 261.63, .29, .145, .09]],
  complete: win,
  preview: [tap, [.19, 587.33, .087, .163, .025, .24], ...win.map(([at, ...note]): Note => [at + .4, ...note])],
  record: [...win, [.369, 739.99, .51, .09, .14], [.488, 1479.98, .53, .125, .13]],
  unlock: [[0, 440, .18, .13, .06], [.08, 659.25, .2, .145, .065], [.16, 987.77, .37, .15, .1]]
} satisfies Record<string, Note[]>;

export type Cue = keyof typeof cues;
export const CUES = Object.keys(cues) as Cue[];

export function synthesize(theme: SoundTheme, cue: Cue): Float32Array {
  const notes: Note[] = cues[cue];
  const length = Math.max(...notes.map(([at, , duration]) => at + duration));
  const pcm = new Float32Array(Math.ceil(length * SAMPLE_RATE));
  for (const [at, hz, duration, level, decay, bend = 0] of notes) {
    const offset = Math.round(at * SAMPLE_RATE);
    const pitch = theme === "wood" ? hz * .75 : hz;
    const release = decay * (theme === "minimal" ? .6 : 1);
    const attack = duration < .15 ? .0011 : .003;
    for (let i = 0; i < duration * SAMPLE_RATE; i++) {
      const t = i / SAMPLE_RATE;
      const glide = theme === "minimal" ? 0 : bend * .012 * (1 - Math.exp(-t / .012));
      const phase = 2 * Math.PI * pitch * (t + glide);
      const envelope = (1 - Math.exp(-t / attack)) * Math.exp(-t / release) * Math.min(1, (duration - t) / .012);
      let wave = Math.sin(phase);
      if (theme === "wood") {
        // 木琴的高频泛音在敲击后很快消退。
        wave += .53 * Math.sin(phase * 3.94) * Math.exp(-t / .014)
          + .19 * Math.sin(phase * 7.1) * Math.exp(-t / .006);
      } else if (theme === "clear") {
        wave += .24 * Math.sin(phase * 2.008) * Math.exp(-t / .036)
          + .085 * Math.sin(phase * 3.18) * Math.exp(-t / .013);
        if (cue === "complete" || cue === "record" || (cue === "preview" && at >= .4)) wave += .29 * Math.sin(phase / 2);
      }
      pcm[offset + i] += wave * level * envelope;
    }
  }
  return pcm;
}
