<script setup lang="ts">
import { computed, inject, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { createCountdown, playComplete, playError, playFail, playPhase, playStart, playTap, stopSounds } from "../game/sound";
import type { GameSettings } from "../game/storage";
import EffectsCanvas from "../components/EffectsCanvas.vue";
import { ArrowLeft, Crown, Eye, Lock, Medal, Pause, Play, RotateCcw, Star, Timer, Trophy } from "lucide-vue-next";
import { boardGeometry, type CellSpec } from "../game/levels";
import {
  MAX_TRACKING_LEVEL,
  TRACKING_BANDS,
  isTrackingUnlocked,
  trackingProfile,
  trackingStars,
  type TrackingProfile
} from "../../../shared/tracking";
import ConfirmDialog from "../components/ConfirmDialog.vue";
import ScoreSyncBanner from "../components/ScoreSyncBanner.vue";
import { formatCountdown, formatElapsed } from "../game/format";
import { enqueueScore, loadTrackingRecords, type PendingScore } from "../game/storage";
import { fetchMe, syncScore, type ScoreSyncStatus } from "../game/api";

type Phase = "list" | "observe" | "seek" | "done" | "failed";
type Mover = { vx: number; vy: number };
type NoiseDot = { x: number; y: number; vx: number; vy: number; r: number; shape: number };

const props = defineProps<{
  /** 分享链接进入时直接开局的关卡号。 */
  initialLevel?: number;
  externalPause: boolean;
}>();

const emit = defineEmits<{
  (e: "back"): void;
  (e: "activity-change", active: boolean): void;
  (e: "level-change", level?: number): void;
  (e: "request-leave", action: () => void): void;
}>();

const TARGET_COLORS = ["#226747", "#9b4f28", "#405f82", "#5d6d1f", "#80445a"];
const CELL_BGS = ["#ffffff", "#eaf4ec", "#fdf0e2", "#eef3f9", "#f5f4e1"];
const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ";

const phase = ref<Phase>("list");
const countdown = createCountdown();
const settings = inject<GameSettings>("settings")!;
const effectsLayer = ref<InstanceType<typeof EffectsCanvas> | null>(null);
const streak = ref(0);
const hint = ref("");
let hintTimer: number | null = null;
const stageTip = ref("");
let stageTipTimer: number | null = null;

function showStageTip(text: string) {
  stageTip.value = text;
  if (stageTipTimer !== null) window.clearTimeout(stageTipTimer);
  stageTipTimer = window.setTimeout(() => { stageTip.value = ""; }, 1600);
}

function vibrate(pattern: number | number[]) {
  try {
    if (settings.haptics && "vibrate" in navigator) navigator.vibrate(pattern);
  } catch { /* 触觉反馈失败不影响游戏 */ }
}

function showHint(text: string) {
  hint.value = text;
  if (hintTimer !== null) window.clearTimeout(hintTimer);
  hintTimer = window.setTimeout(() => { hint.value = ""; }, 2000);
}
const level = ref(1);
const profile = ref<TrackingProfile>(trackingProfile(1));
const cells = ref<CellSpec[]>([]);
const noiseDots = ref<NoiseDot[]>([]);
const target = ref(1);
const errors = ref(0);
const round = ref(1);
const elapsed = ref(0);
const phaseLeft = ref(0);
const paused = ref(false);
const restartOpen = ref(false);
const bestMap = ref<Record<number, number>>({});
const doneLevels = ref<Set<number>>(new Set());
const seed = ref(0);

let movers = new Map<string, Mover>();
let raf: number | null = null;
let lastFrame = 0;
let tickTimer: number | null = null;
let phaseStartedAt = 0;
let phaseAccum = 0;
let totalStartedAt = 0;
let totalAccum = 0;
const wrongId = ref<string | null>(null);

function now(): number {
  return performance.now();
}

function hashString(input: string): number {
  let hash = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function mulberry(seedValue: number) {
  let state = seedValue >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function loadBests() {
  bestMap.value = loadTrackingRecords();
  doneLevels.value = new Set(Object.keys(bestMap.value).map(Number));
}

loadBests();
onMounted(() => {
  void fetchMe().then(loadBests);
  if (props.initialLevel) start(props.initialLevel);
});

const listItems = computed(() =>
  Array.from({ length: MAX_TRACKING_LEVEL }, (_, index) => {
    const lv = index + 1;
    const item = trackingProfile(lv);
    const best = bestMap.value[lv] ?? null;
    return {
      level: lv,
      profile: item,
      best,
      stars: best !== null ? trackingStars(best, lv, item.targetCount) : 0,
      locked: !isTrackingUnlocked(lv, doneLevels.value)
    };
  })
);

const bandSections = computed(() =>
  TRACKING_BANDS.map((band) => {
    const items = listItems.value.filter((item) => item.level >= band.from && item.level <= band.to);
    return { ...band, items, doneCount: items.filter((item) => item.best !== null).length };
  })
);

const activeBand = ref(1);
function jumpTo(from: number) {
  activeBand.value = from;
  document.getElementById(`tv-${from}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
}
function onScroll() {
  const anchor = window.scrollY + 150;
  let current = TRACKING_BANDS[0].from;
  for (const band of TRACKING_BANDS) {
    const el = document.getElementById(`tv-${band.from}`);
    if (el && el.offsetTop <= anchor) current = band.from;
  }
  if (current !== activeBand.value) activeBand.value = current;
}
window.addEventListener("scroll", onScroll, { passive: true });

function stopAll() {
  stopSounds();
  if (raf !== null) cancelAnimationFrame(raf);
  raf = null;
  if (tickTimer !== null) window.clearInterval(tickTimer);
  tickTimer = null;
}

function buildBoard() {
  const item = profile.value;
  const rand = mulberry(seed.value);
  const total = item.targetCount + item.distractorCount;
  const geometry = boardGeometry(item.shape, total, seed.value);
  const columns = Math.ceil(Math.sqrt(total));
  const radius = Math.max(30, Math.min(58, 300 / columns));
  const letters = [...LETTERS];
  for (let i = letters.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [letters[i], letters[j]] = [letters[j], letters[i]];
  }
  const content = [
    ...Array.from({ length: item.targetCount }, (_, index) => ({ kind: "target" as const, label: String(index + 1), sequenceValue: index + 1 as number | null })),
    ...Array.from({ length: item.distractorCount }, (_, index) => ({ kind: "distractor" as const, label: letters[index], sequenceValue: null as number | null }))
  ];
  for (let i = content.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [content[i], content[j]] = [content[j], content[i]];
  }
  cells.value = content.map((itemContent, index) => {
    const point = geometry.points[index] ?? { x: 500, y: 500 };
    return {
      id: `${itemContent.kind}:${itemContent.label}:${index}`,
      kind: itemContent.kind,
      label: itemContent.label,
      sequenceValue: itemContent.sequenceValue,
      color: TARGET_COLORS[index % TARGET_COLORS.length],
      bg: CELL_BGS[index % CELL_BGS.length],
      fontScale: 1,
      rotation: 0,
      widthPct: 100,
      heightPct: 100,
      placeH: "center" as const,
      placeV: "center" as const,
      radius: 10,
      x: point.x,
      y: point.y,
      visualRadius: radius,
      nodeShape: point.nodeShape ?? "circle",
      nodeRotation: point.nodeRotation ?? 0
    };
  });
  movers = new Map(cells.value.map((cell) => {
    const angle = rand() * Math.PI * 2;
    const factor = 0.6 + rand() * 0.8;
    return [cell.id, { vx: Math.cos(angle) * item.speed * factor, vy: Math.sin(angle) * item.speed * factor }];
  }));

  if (item.noise <= 0 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    noiseDots.value = [];
    return;
  }
  const count = Math.round(4 + 12 * item.noise);
  noiseDots.value = Array.from({ length: count }, (_, index) => {
    const angle = rand() * Math.PI * 2;
    const speed = 20 + 30 * item.noise;
    return {
      x: rand() * 1000,
      y: rand() * 1000,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      r: 8 + rand() * 20,
      shape: index % 3
    };
  });
}

function separateCells() {
  const list = cells.value;
  // 碰撞分离 + 弹性交换速度：任何时刻格子不得重叠。
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i];
      const b = list[j];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.hypot(dx, dy) || 0.01;
      const minDist = a.visualRadius + b.visualRadius + 4;
      if (dist >= minDist) continue;
      const overlap = (minDist - dist) / 2;
      const nx = dx / dist;
      const ny = dy / dist;
      a.x -= nx * overlap;
      a.y -= ny * overlap;
      b.x += nx * overlap;
      b.y += ny * overlap;
      const ma = movers.get(a.id)!;
      const mb = movers.get(b.id)!;
      const vx = ma.vx;
      const vy = ma.vy;
      ma.vx = mb.vx;
      ma.vy = mb.vy;
      mb.vx = vx;
      mb.vy = vy;
    }
  }
  for (const cell of list) {
    const r = cell.visualRadius;
    cell.x = Math.max(r + 20, Math.min(1000 - r - 20, cell.x));
    cell.y = Math.max(r + 20, Math.min(1000 - r - 20, cell.y));
  }
}

function animate(now: number) {
  const dt = Math.min(0.05, (now - lastFrame) / 1000);
  lastFrame = now;
  for (const cell of cells.value) {
    const mover = movers.get(cell.id)!;
    let nx = cell.x + mover.vx * dt;
    let ny = cell.y + mover.vy * dt;
    const r = cell.visualRadius;
    if (nx < r + 20 || nx > 1000 - r - 20) {
      mover.vx = -mover.vx;
      nx = Math.max(r + 20, Math.min(1000 - r - 20, nx));
    }
    if (ny < r + 20 || ny > 1000 - r - 20) {
      mover.vy = -mover.vy;
      ny = Math.max(r + 20, Math.min(1000 - r - 20, ny));
    }
    cell.x = nx;
    cell.y = ny;
  }
  separateCells();
  for (const dot of noiseDots.value) {
    dot.x += dot.vx * dt;
    dot.y += dot.vy * dt;
    if (dot.x < -30 || dot.x > 1030) dot.vx = -dot.vx;
    if (dot.y < -30 || dot.y > 1030) dot.vy = -dot.vy;
  }
  if (!paused.value && phase.value === "observe") {
    raf = requestAnimationFrame(animate);
  }
}

function currentPhaseDuration(): number {
  // 观察阶段先静止 1 秒，漂移和选牌时间随难度缩短。
  return phase.value === "observe" ? STILL_MS + profile.value.observeMs : profile.value.seekMs;
}

function tick() {
  if (paused.value) return;
  // 观察满 1 秒后启动漂移（选牌期保持静止）。
  if (phase.value === "observe" && raf === null && now() - phaseStartedAt >= STILL_MS) {
    lastFrame = now();
    raf = requestAnimationFrame(animate);
  }
  const left = Math.max(0, currentPhaseDuration() - (now() - phaseStartedAt));
  phaseLeft.value = left;
  elapsed.value = totalAccum + (now() - totalStartedAt);
  const limit = profile.value.totalLimitMs;
  if (limit !== null && elapsed.value >= limit) {
    fail();
    return;
  }
  countdown(limit === null ? null : limit - elapsed.value);
  if (left <= 0) {
    if (phase.value === "observe") enterSeek();
    else enterObserve();
  }
}

const STILL_MS = 1000;

function startPhase(next: "observe" | "seek") {
  phase.value = next;
  if (next === "seek" || round.value > 1) playPhase(next);
  phaseStartedAt = now();
  phaseAccum = 0;
  phaseLeft.value = currentPhaseDuration();
  showStageTip(next === "observe" ? "请观察数字位置" : `从 ${target.value} 开始依次点出`);
  if (raf !== null) {
    cancelAnimationFrame(raf);
    raf = null;
  }
  if (next === "observe") {
    // 明牌先静止 1 秒记忆位置，之后 tick 到点再启动漂移。
    // rand 在循环外创建一次：每个小球的角度与速度系数必须各自不同。
    const rand = mulberry(seed.value + round.value * 7919);
    movers = new Map(cells.value.map((cell) => {
      const angle = rand() * Math.PI * 2;
      const factor = 0.6 + rand() * 0.8;
      return [cell.id, { vx: Math.cos(angle) * profile.value.speed * factor, vy: Math.sin(angle) * profile.value.speed * factor }];
    }));
  }
  // 选牌期完全静止，方便点中。
}

function enterSeek() {
  startPhase("seek");
}

function enterObserve() {
  round.value += 1;
  startPhase("observe");
}

function start(lv: number) {
  stopAll();
  currentResult = null;
  levelBest.value = null;
  isLevelBest.value = false;
  isNewBest.value = false;
  syncError.value = "";
  syncStatus.value = "synced";
  emit("activity-change", true);
  emit("level-change", lv);
  window.scrollTo(0, 0);
  countdown(null);
  playStart();
  streak.value = 0;
  level.value = lv;
  profile.value = trackingProfile(lv);
  seed.value = hashString(`schulte:tracking:${lv}`);
  target.value = 1;
  errors.value = 0;
  round.value = 1;
  elapsed.value = 0;
  totalAccum = 0;
  totalStartedAt = now();
  paused.value = false;
  wrongId.value = null;
  buildBoard();
  separateCells();
  separateCells();
  startPhase("observe");
  tickTimer = window.setInterval(tick, 100);
}

let currentResult: PendingScore | null = null;
let resultPersisted = false;
const isNewBest = ref(false);
const syncStatus = ref<ScoreSyncStatus>("synced");
const syncError = ref("");

async function retryResult() {
  const score = currentResult;
  if (!score) return;
  syncStatus.value = "sending";
  const result = await syncScore(score);
  if (score !== currentResult) return;
  if (result && "levelBest" in result) {
    levelBest.value = result.levelBest;
    isLevelBest.value = result.isLevelBest;
    isNewBest.value = result.isNewBest;
    syncStatus.value = "synced";
    currentResult = null;
  } else {
    syncError.value = result?.error ?? "";
    syncStatus.value = result?.terminal ? "rejected" : resultPersisted ? "pending" : "unsaved";
    if (result?.terminal) currentResult = null;
  }
  loadBests();
}

function finish() {
  stopAll();
  emit("activity-change", false);
  vibrate(60);
  const ms = Math.round(elapsed.value);
  const previous = bestMap.value[level.value];
  isNewBest.value = ms < (previous ?? Infinity);
  playComplete(previous != null && isNewBest.value);
  const queued = enqueueScore({ level: 0, ms, errors: errors.value, seed: seed.value, tracking: level.value });
  currentResult = queued.score;
  resultPersisted = queued.persisted;
  loadBests();
  phase.value = "done";
  void retryResult();
}

function fail() {
  stopAll();
  emit("activity-change", false);
  playFail();
  vibrate([60, 40, 60]);
  phase.value = "failed";
}

function requestRestart() {
  if (!paused.value) togglePause();
  if (paused.value) restartOpen.value = true;
}

function togglePause() {
  if (phase.value !== "observe" && phase.value !== "seek") return;
  if (paused.value) {
    paused.value = false;
    phaseStartedAt = now() - phaseAccum;
    totalStartedAt = now();
    lastFrame = now();
    if (phase.value === "observe" && now() - phaseStartedAt >= STILL_MS) raf = requestAnimationFrame(animate);
    tickTimer = window.setInterval(tick, 100);
  } else {
    tick();
    if (phase.value !== "observe" && phase.value !== "seek") return;
    paused.value = true;
    phaseAccum = now() - phaseStartedAt;
    totalAccum = elapsed.value;
    stopAll();
  }
}

function backToList() {
  stopAll();
  currentResult = null;
  emit("activity-change", false);
  emit("level-change");
  loadBests();
  phase.value = "list";
}

function tapBoard(event: PointerEvent) {
  if (phase.value === "observe") {
    showHint("先观察，选牌开始后再点");
    return;
  }
  if (phase.value !== "seek" || paused.value) return;
  tick();
  if (phase.value !== "seek") return;
  const svg = event.currentTarget as SVGSVGElement;
  const rect = svg.getBoundingClientRect();
  const x = ((event.clientX - rect.left) / rect.width) * 1000;
  const y = ((event.clientY - rect.top) / rect.height) * 1000;
  const point = { x: event.clientX, y: event.clientY };
  // 目标格命中优先：只要目标格在命中圆内就点对，避免相邻格抢占最近中心导致误判。
  let hit: CellSpec | null = null;
  for (const cell of cells.value) {
    if (cell.kind === "target" && cell.sequenceValue === target.value) {
      const distance = Math.hypot(x - cell.x, y - cell.y);
      if (distance <= Math.max(90, cell.visualRadius * 1.4)) {
        hit = cell;
        break;
      }
    }
  }
  if (hit) {
    chooseCell(hit, point);
    return;
  }

  let nearest: CellSpec | null = null;
  let distance = Infinity;
  for (const cell of cells.value) {
    const d = Math.hypot(x - cell.x, y - cell.y);
    if (d < distance) {
      nearest = cell;
      distance = d;
    }
  }
  if (nearest && distance <= Math.max(90, nearest.visualRadius * 1.4)) chooseCell(nearest, point);
}

function selectByKey(event: KeyboardEvent, cell: CellSpec) {
  if (event.repeat || paused.value || phase.value !== "seek") return;
  tick();
  if (phase.value !== "seek") return;
  const rect = (event.currentTarget as SVGGElement).getBoundingClientRect();
  chooseCell(cell, { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
}

function chooseCell(hit: CellSpec, point: { x: number; y: number }) {
  if (hit.sequenceValue === target.value) {
    target.value += 1;
    streak.value += 1;
    effectsLayer.value?.burst(point.x, point.y, hit.bg, hit.label);
    if (streak.value % 5 === 0) {
      effectsLayer.value?.combo(point.x, point.y, `连击 x${streak.value}`);
    }
    if (target.value > profile.value.targetCount) finish();
    else playTap(streak.value);
    return;
  }

  errors.value += 1;
  streak.value = 0;
  playError();
  effectsLayer.value?.wrong(point.x, point.y);
  vibrate(30);
  wrongId.value = hit.id;
  window.setTimeout(() => { wrongId.value = null; }, 350);
}

function onVisibility() {
  if (document.hidden && !paused.value && (phase.value === "observe" || phase.value === "seek")) togglePause();
}

document.addEventListener("visibilitychange", onVisibility);
watch(() => props.externalPause, active => {
  if (active && !paused.value) togglePause();
});
window.addEventListener("online", retryResult);
onBeforeUnmount(() => {
  currentResult = null;
  window.removeEventListener("online", retryResult);
  if (stageTipTimer !== null) window.clearTimeout(stageTipTimer);
  if (hintTimer !== null) window.clearTimeout(hintTimer);
  stopAll();
  document.removeEventListener("visibilitychange", onVisibility);
  window.removeEventListener("scroll", onScroll);
});

const totalLeft = computed(() => {
  const limit = profile.value.totalLimitMs;
  return limit === null ? null : Math.max(0, limit - elapsed.value);
});
const doneStars = computed(() => trackingStars(Math.round(elapsed.value), level.value, profile.value.targetCount));
const levelBest = ref<number | null>(null);
const isLevelBest = ref(false);
const starLabel = computed(() => ["继续加油", "表现出色", "眼疾手快"][doneStars.value - 1]);
const STAR_SHARDS = [
  { x: -28, y: -18, rotation: -36 },
  { x: -34, y: 8, rotation: -70 },
  { x: -16, y: 26, rotation: 28 },
  { x: 18, y: -27, rotation: 28 },
  { x: 32, y: 20, rotation: -18 },
  { x: 24, y: 23, rotation: 42 }
];

const CONFETTI_COLORS = ["#2f9e6e", "#eeb54a", "#e8834f", "#6d8fc4", "#c46a8a"];
const confetti = Array.from({ length: 26 }, (_, i) => {
  const direction = i % 2 === 0 ? -1 : 1;
  const spread = 54 + ((i * 47) % 142);
  const burstX = direction * spread;
  const burstY = -(52 + ((i * 29) % 74));
  const fallX = burstX + direction * (-24 + ((i * 37) % 104));
  const middleRotation = direction * (150 + ((i * 47) % 140));
  return {
    originX: 50 + ((i * 17) % 9) - 4,
    burstX,
    burstY,
    driftX: burstX * 0.92,
    driftY: burstY * -0.08,
    fallX,
    fallY: 350,
    delay: ((i * 7) % 13) * 0.035,
    duration: 1.8 + ((i * 11) % 7) * 0.11,
    startRotation: (i * 53) % 180,
    middleRotation,
    flutterRotation: middleRotation * 1.45,
    endRotation: direction * (520 + ((i * 61) % 540)),
    scale: 0.78 + ((i * 19) % 7) * 0.055,
    color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
    round: i % 5 === 0,
    strip: i % 5 === 2
  };
});
</script>

<template>
  <main v-if="phase === 'list'" class="board-page tracking-page">
    <section class="board-head with-back tracking-list-head">
      <div class="tracking-title-row">
        <button class="icon-btn" type="button" aria-label="返回" title="返回" @click="emit('back')">
          <ArrowLeft :size="19" />
        </button>
        <h1>追踪挑战</h1>
      </div>
      <p>先记住移动的数字，翻面后按顺序点选。每轮接着上次的数字继续。</p>
    </section>

    <template v-if="phase === 'list'">
      <nav class="band-jump" aria-label="追踪段位跳转">
        <button
          v-for="band in TRACKING_BANDS"
          :key="band.from"
          type="button"
          :class="{ active: activeBand === band.from }"
          @click="jumpTo(band.from)"
        >
          {{ band.name }} {{ band.from }}-{{ band.to }}
        </button>
      </nav>

      <section
        v-for="section in bandSections"
        :key="section.from"
        :id="`tv-${section.from}`"
        class="band-section"
        :aria-label="`${section.name}阶段`"
      >
        <header class="band-head">
          <h2>{{ section.name }}</h2>
          <span class="band-range">{{ section.from }}-{{ section.to }} 关</span>
          <span class="band-prog">
            <span class="band-prog-track"><span :style="{ width: `${(section.doneCount / section.items.length) * 100}%` }"></span></span>
            <em>{{ section.doneCount }}/{{ section.items.length }}</em>
          </span>
        </header>
        <div class="level-grid">
          <button
            v-for="item in section.items"
            :key="item.level"
            type="button"
            class="level-cell"
            :class="{ done: item.best !== null, locked: item.locked }"
            :aria-disabled="item.locked || undefined"
            @click="item.locked ? showHint(`请先完成追踪第 ${item.level - 1} 关`) : start(item.level)"
          >
            <span v-if="item.best !== null" class="lc-stars" :aria-label="`${item.stars} 星`">
              <Star v-for="n in 3" :key="n" :size="8" :fill="n <= item.stars ? 'currentColor' : 'none'" :stroke-width="2.6" :class="{ earned: n <= item.stars }" aria-hidden="true" />
            </span>
            <span class="lc-top">
              <span class="lc-id">
                <span class="level-num">{{ item.level }}</span>
                <Eye :size="13" class="lc-shape" />
              </span>
            </span>
            <span class="lc-bottom">
              <template v-if="item.locked"><Lock :size="11" /></template>
              <template v-else-if="item.best !== null">
                <span class="lc-result">{{ formatElapsed(item.best) }}</span>
                <span class="lc-fastest" title="我的最佳"><Medal :size="13" /></span>
              </template>
              <template v-else>
                <span>{{ item.profile.targetCount }} 数字</span>
                <Timer :size="11" class="lc-timer" aria-hidden="true" />
              </template>
            </span>
          </button>
        </div>
      </section>
    </template>
  </main>

    <template v-else>
      <main class="game tracking-game">
        <section class="game-hud">
          <div class="hud-group">
            <button class="icon-btn" type="button" aria-label="返回列表" title="返回列表" @click="emit('request-leave', backToList)">
              <ArrowLeft :size="20" />
            </button>
            <div class="hud-title">
              <strong>第 {{ level }} 关 · 追踪</strong>
              <small>{{ profile.targetCount }} 个数字<template v-if="profile.distractorCount"> + {{ profile.distractorCount }} 个字母</template></small>
            </div>
          </div>

          <div class="hud-stats">
            <div class="stat countdown" :class="{ critical: phaseLeft <= 3000 && phase === 'seek' }">
              <small>{{ phase === 'observe' ? "观察剩余" : "选牌剩余" }}</small>
              <strong class="mono">{{ Math.ceil(phaseLeft / 1000) }}s</strong>
            </div>
            <div v-if="totalLeft !== null" class="stat countdown" :class="{ critical: totalLeft <= 10000 }">
              <small>总剩余</small>
              <strong class="mono">{{ formatCountdown(totalLeft) }}</strong>
            </div>
            <div class="stat highlight" aria-live="polite">
              <small>当前数字</small>
              <strong class="mono">{{ Math.min(target, profile.targetCount) }}<em>/{{ profile.targetCount }}</em></strong>
            </div>
            <div class="stat">
              <small>失误</small>
              <strong class="mono">{{ errors }}</strong>
            </div>
            <div class="stat hide-sm">
              <small>轮次</small>
              <strong class="mono">{{ round }}</strong>
            </div>
          </div>

          <div class="hud-actions">
            <button class="icon-btn" type="button" aria-label="重新开始" title="重新开始" @click="requestRestart">
              <RotateCcw :size="18" />
            </button>
            <button class="icon-btn" type="button" :aria-label="paused ? '继续' : '暂停'" :title="paused ? '继续' : '暂停'" @click="togglePause">
              <Play v-if="paused" :size="18" fill="currentColor" />
              <Pause v-else :size="18" />
            </button>
          </div>
        </section>

        <div class="progress-track" role="progressbar" aria-label="已找到的数字" :aria-valuenow="target - 1" :aria-valuemax="profile.targetCount">
          <div class="progress-fill" :style="{ width: `${((target - 1) / profile.targetCount) * 100}%` }"></div>
        </div>

        <section class="board-wrap">
          <div class="board-shell" :class="{ dimmed: paused }">
            <svg class="board tracking-svg" viewBox="0 0 1000 1000" @pointerdown.prevent="tapBoard">
          <g v-if="noiseDots.length" class="tracking-noise" :style="{ opacity: 0.08 + 0.17 * profile.noise }" aria-hidden="true">
            <circle v-for="(dot, index) in noiseDots" :key="index" :cx="dot.x" :cy="dot.y" :r="dot.r" />
          </g>
          <g v-for="(cell, index) in cells" :key="cell.id"
             :role="phase === 'seek' && !paused ? 'button' : undefined"
             :tabindex="phase === 'seek' && !paused ? 0 : undefined"
             :aria-label="phase === 'seek' ? (cell.sequenceValue && cell.sequenceValue < target ? '已找到 ' + cell.label : '卡片 ' + (index + 1)) : undefined"
             @keydown.enter.prevent="selectByKey($event, cell)"
             @keydown.space.prevent="selectByKey($event, cell)"
             class="tracking-cell" :class="{ wrong: wrongId === cell.id }">
            <circle :cx="cell.x" :cy="cell.y" :r="cell.visualRadius" :fill="cell.bg" class="tracking-tile" />
            <text
              v-if="phase === 'observe' || phase === 'done' || (cell.sequenceValue !== null && cell.sequenceValue < target)"
              :x="cell.x"
              :y="cell.y"
              :fill="cell.color"
              :font-size="Math.max(54.1, cell.visualRadius * 1.02)"
              class="mono tracking-text"
            >
              {{ cell.label }}
            </text>
          </g>
        </svg>
        <div v-if="paused" class="pause-mask">
          <p>已暂停</p>
          <button type="button" class="resume-btn" @click="togglePause"><Play :size="16" fill="currentColor" />继续</button>
        </div>
        <div v-if="stageTip" class="tracking-stage-tip" role="status">
          <Eye v-if="phase === 'observe'" :size="18" />
          <Timer v-else :size="18" />
          <span>{{ stageTip }}</span>
        </div>
      </div>
        </section>
        <EffectsCanvas ref="effectsLayer" class="tracking-effects" />

      <ConfirmDialog
        v-if="restartOpen"
        title="重新开始追踪？"
        message="本局的计时、已找到的数字和失误次数将清零。"
        confirm-label="重新开始"
        @confirm="restartOpen = false; start(level)"
        @cancel="restartOpen = false"
      />
      <dialog v-dialog-focus v-if="phase === 'done' || phase === 'failed'" class="dialog-backdrop" role="dialog" aria-modal="true" :aria-label="phase === 'done' ? '追踪完成' : '挑战失败'">
        <div class="dialog dialog-win">
          <span
            v-for="(piece, i) in confetti"
            :key="i"
            class="confetti"
            :class="{ round: piece.round, strip: piece.strip }"
            :style="{
              left: `${piece.originX}%`,
              '--confetti-burst-x': `${piece.burstX}px`,
              '--confetti-burst-y': `${piece.burstY}px`,
              '--confetti-drift-x': `${piece.driftX}px`,
              '--confetti-drift-y': `${piece.driftY}px`,
              '--confetti-fall-x': `${piece.fallX}px`,
              '--confetti-fall-y': `${piece.fallY}px`,
              '--confetti-delay': `${piece.delay}s`,
              '--confetti-duration': `${piece.duration}s`,
              '--confetti-start-rotation': `${piece.startRotation}deg`,
              '--confetti-middle-rotation': `${piece.middleRotation}deg`,
              '--confetti-flutter-rotation': `${piece.flutterRotation}deg`,
              '--confetti-end-rotation': `${piece.endRotation}deg`,
              '--confetti-scale': piece.scale,
              background: piece.color
            }"
            aria-hidden="true"
          ></span>
          <aside v-if="phase === 'done' && levelBest !== null" class="win-leader-record" :class="{ crowned: isLevelBest }" aria-live="polite">
            <Crown :size="15" :stroke-width="2.2" aria-hidden="true" />
            <span>{{ isLevelBest ? "最佳认证" : "单关榜最佳" }}</span>
            <strong class="mono">{{ levelBest !== null ? formatElapsed(levelBest) : "--" }}</strong>
          </aside>

          <p class="dialog-eyebrow">{{ phase === 'failed' ? "时间到" : isNewBest ? "新纪录" : "挑战成功" }}</p>
          <h2>第 {{ level }} 关 · {{ phase === 'failed' ? "差一点点" : "追踪完成" }}</h2>
          <div v-if="phase === 'done'" class="stars" :aria-label="`${doneStars} 星评价`">
            <span
              v-for="n in 3"
              :key="n"
              class="star-stage"
              :class="{ earned: n <= doneStars, featured: n === 2 }"
            >
              <Star class="star-base" fill="currentColor" :stroke-width="0" />
              <span
                v-if="n <= doneStars"
                class="star-fill"
                :style="{ '--star-fill-delay': `${0.18 + n * 0.34}s` }"
                aria-hidden="true"
              >
                <Star class="star-color" fill="currentColor" :stroke-width="0" />
              </span>
              <span
                v-for="(shard, shardIndex) in n <= doneStars ? STAR_SHARDS : []"
                :key="shardIndex"
                class="star-shard"
                :style="{
                  '--star-shard-x': `${shard.x}px`,
                  '--star-shard-y': `${shard.y}px`,
                  '--star-shard-rotation': `${shard.rotation}deg`,
                  '--star-shard-delay': `${0.62 + n * 0.34 + shardIndex * 0.025}s`
                }"
                aria-hidden="true"
              ></span>
            </span>
          </div>
          <p v-if="phase === 'done'" class="star-label">{{ starLabel }}</p>
          <p class="win-time mono">{{ formatElapsed(elapsed) }}</p>
          <dl class="result-grid three">
            <div>
              <dt>轮次</dt>
              <dd class="mono">{{ round }}</dd>
            </div>
            <div>
              <dt>失误</dt>
              <dd class="mono">{{ errors }} 次</dd>
            </div>
            <div>
              <dt>最佳</dt>
              <dd class="mono">{{ bestMap[level] !== undefined ? formatElapsed(bestMap[level]) : "--" }}</dd>
            </div>
          </dl>
          <ScoreSyncBanner v-if="phase === 'done'" :sync-status="syncStatus" :sync-error="syncError" @retry-sync="retryResult" />
          <div class="dialog-actions">
            <button type="button" class="btn" :class="{ primary: phase === 'failed' }" @click="start(level)"><RotateCcw :size="16" />再玩一次</button>
            <button v-if="phase === 'done' && level < MAX_TRACKING_LEVEL" type="button" class="btn primary" @click="start(level + 1)">下一关</button>
            <button type="button" class="btn" @click="backToList">回列表</button>
          </div>
        </div>
      </dialog>
      </main>
    </template>
    <div v-if="hint" class="toast" role="status">{{ hint }}</div>
</template>
