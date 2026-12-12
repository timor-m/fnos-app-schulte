<script setup lang="ts">
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Pause,
  Pencil,
  Play,
  RotateCcw,
  Share2,
  Shuffle,
  Target,
  Timer,
  Trophy
} from "lucide-vue-next";
import {
  MAX_LEVEL,
  TIMED_FROM_LEVEL,
  buildCustomLevel,
  compareCustomDifficulty,
  customShapeLabel,
  buildLevel,
  isValidScoreTime,
  layoutUnlockAfter,
  levelBand,
  dynamicSwapMsForLevel,
  randomSeed,
  shapeName,
  shuffleUnfinishedCells,
  type CellSpec,
  type CustomLevelConfig,
  type LevelSpec,
  type Ruleset
} from "../game/levels";
import {
  bestTime,
  customBestTime,
  enqueueScore,
  hasSeenTimedWarmup,
  loadCustomLibrary,
  markTimedWarmupSeen,
  type PendingScore,
  markLayoutUnlockSeen,
  saveCustomRecord,
  saveCustomLevel,
  saveRecord,
  seenLayoutUnlocks,
  type GameSettings
} from "../game/storage";
import { formatCountdown, formatElapsed } from "../game/format";
import {
  preloadAudio,
  playComplete,
  playError,
  playFail,
  playStart,
  playTap,
  playTick,
  unlockAudio
} from "../game/sound";
import { publishCustomLevel, fetchCustomBoard, fetchCustomLevelConfig, fetchLevelBoard, syncScore, type ScoreSyncStatus } from "../game/api";
import CompleteDialog from "../components/CompleteDialog.vue";
import FailDialog from "../components/FailDialog.vue";
import BoardRenderer from "../components/BoardRenderer.vue";
import EffectsCanvas from "../components/EffectsCanvas.vue";
import LayoutUnlockDialog from "../components/LayoutUnlockDialog.vue";
import CopyLinkDialog from "../components/CopyLinkDialog.vue";
import ConfirmDialog from "../components/ConfirmDialog.vue";

const props = defineProps<{
  level: number;
  seed: number | null;
  ruleset: Ruleset;
  /** 自定义关卡 ID：非空时本局为自定义关（配置来自本地关卡库或分享接口）。 */
  custom?: string | null;
  customShareUrl?: (customId: string, seed: number) => string;
  returnToPrevious: boolean;
  externalPause: boolean;
  shareUrl: (level: number, seed: number | null, ruleset: Ruleset) => string;
}>();

const emit = defineEmits<{
  (e: "exit"): void;
  (e: "return"): void;
  (e: "navigate", level: number, ruleset: Ruleset, seed: number | null): void;
  (e: "navigate-custom", customId: string): void;
  (e: "edit-custom", customId: string): void;
  (e: "seed-change", seed: number): void;
  (e: "activity-change", active: boolean): void;
}>();

const settings = inject<GameSettings>("settings")!;

// Normal entry gets a fresh board; an explicit seed still reproduces a specific arrangement.
const customIdValue = props.custom ?? null;
const nextCustomId = ref<string | null>(null);
const customConfig = ref<CustomLevelConfig | null>(null);
const customName = ref("");
const customMissing = ref(false);
const customLoadFailed = ref(false);
const remoteOnly = ref(false);
const sharing = ref(false);
const shareFailed = ref(false);
let shareErrorTimer: number | undefined;

async function loadSharedLevel(id: string) {
  customLoadFailed.value = customMissing.value = false;
  try {
    const remote = await fetchCustomLevelConfig(id);
    if (!remote) {
      customMissing.value = true;
      return;
    }
    customConfig.value = remote.config;
    customName.value = remote.name || "家人分享的关卡";
    remoteOnly.value = true;
  } catch {
    customLoadFailed.value = true;
  }
}

function editCustom() {
  if (!customIdValue || !customConfig.value) return;
  if (remoteOnly.value) {
    saveCustomLevel(customIdValue, { config: customConfig.value, name: customName.value, addedAt: Date.now() });
    remoteOnly.value = false;
  }
  emit("edit-custom", customIdValue);
}
const currentSeed = ref(props.seed ?? randomSeed());
const spec = computed<LevelSpec | null>(() => {
  if (customIdValue) {
    return customConfig.value ? buildCustomLevel(customConfig.value, currentSeed.value) : null;
  }
  return buildLevel(props.level, currentSeed.value, props.ruleset);
});
// 动态玩法：重排结果单独存放，不污染种子驱动的初始棋盘。
const swappedCells = ref<CellSpec[] | null>(null);
const swapCount = ref(0);
const displaySpec = computed<LevelSpec | null>(() =>
  swappedCells.value && spec.value ? { ...spec.value, cells: swappedCells.value } : spec.value
);
let swapTimer: number | null = null;

function stopSwap() {
  if (swapTimer !== null) {
    window.clearTimeout(swapTimer);
    swapTimer = null;
  }
}

function captureFlipPositions(): Map<string, DOMRect> {
  const positions = new Map<string, DOMRect>();
  const root = boardShell.value;
  if (!root) return positions;
  for (const el of root.querySelectorAll<HTMLElement>("[data-flip-id]")) {
    positions.set(el.dataset.flipId!, el.getBoundingClientRect());
  }
  return positions;
}

function playFlip(first: Map<string, DOMRect>) {
  const root = boardShell.value;
  if (!root || first.size === 0) return;
  for (const el of root.querySelectorAll<HTMLElement>("[data-flip-id]")) {
    const before = first.get(el.dataset.flipId!);
    if (!before) continue;
    const now = el.getBoundingClientRect();
    const dx = before.left - now.left;
    const dy = before.top - now.top;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
    // Web Animations API 原生驱动：不依赖手动双帧 transform，避免样式合并导致的瞬切。
    el.animate(
      [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "translate(0px, 0px)" }],
      { duration: 460, easing: "cubic-bezier(0.22, 0.61, 0.36, 1)" }
    );
  }
}

function shuffleOnce() {
  if (!spec.value) return;
  // 先记录重排前的屏幕位置（FLIP 的 First），数据更新后再计算位移播放动画。
  const first = captureFlipPositions();
  swappedCells.value = shuffleUnfinishedCells(
    swappedCells.value ?? spec.value.cells,
    spec.value.shape,
    target.value,
    currentSeed.value,
    swapCount.value
  );
  swapCount.value += 1;
  void nextTick(() => playFlip(first));
}

function scheduleSwap() {
  stopSwap();
  const interval = customConfig.value?.dynamicSwapMs ?? dynamicSwapMsForLevel(props.level);
  if (!interval || practicing.value || !started.value || paused.value || finished.value || failed.value) return;
  const activeMs = accumulated + performance.now() - startedAt;
  const delay = Math.max(0, (swapCount.value + 1) * interval - activeMs);
  swapTimer = window.setTimeout(() => {
    shuffleOnce();
    scheduleSwap();
  }, delay);
}

const target = ref(1);
const errors = ref(0);
const streak = ref(0);
const elapsed = ref(0);
const started = ref(false);
const paused = ref(false);
const finished = ref(false);
const failed = ref(false);
const isNewBest = ref(false);
const levelBest = ref<number | null>(null);
const isLevelBest = ref(false);
const wrongId = ref<string | null>(null);
const shared = ref(false);
const unlockOpen = ref(false);
const pendingReset = ref<"restart" | "shuffle" | null>(null);
const boardShell = ref<HTMLElement | null>(null);
const shareFallbackUrl = ref<string | null>(null);
const shareButton = ref<HTMLButtonElement | null>(null);
const effectsLayer = ref<InstanceType<typeof EffectsCanvas> | null>(null);

let timer: number | null = null;
let startedAt = 0;
let accumulated = 0;
let tapSoundFrame: number | null = null;
let lastTickSecond = -1;

const best = ref<number | null>(customIdValue ? customBestTime(customIdValue) : bestTime(props.level, props.ruleset));
const warmupTargets = 5;
const warmup = ref<"offer" | "playing" | "finished" | null>(
  props.ruleset === "v3" && props.level === TIMED_FROM_LEVEL && best.value === null && !hasSeenTimedWarmup() ? "offer" : null
);
const practicing = computed(() => warmup.value === "playing");
const startButton = ref<HTMLButtonElement | null>(null);
let currentResult: PendingScore | null = null;
let resultPersisted = false;
const syncStatus = ref<ScoreSyncStatus>("sending");
const syncError = ref("");

async function retryResult() {
  const score = currentResult;
  if (!score || syncStatus.value === "synced") return;
  syncStatus.value = "sending";
  const res = await syncScore(score);
  if (score !== currentResult) return;
  if (res && "error" in res) {
    syncError.value = res.error;
    if (res.terminal) {
      syncStatus.value = "rejected";
      currentResult = null;
      return;
    }
    syncStatus.value = resultPersisted ? "pending" : "unsaved";
    return;
  }
  if (!res) {
    syncStatus.value = resultPersisted ? "pending" : "unsaved";
    return;
  }
  syncStatus.value = "synced";
  isNewBest.value = res.isNewBest;
  best.value = res.best;
  levelBest.value = res.levelBest;
  isLevelBest.value = res.isLevelBest;
}
const timeLimit = computed(() => practicing.value ? null : spec.value?.timeLimitMs ?? null);

const total = computed(() => practicing.value ? warmupTargets : spec.value?.targetCount ?? 0);
const shapeLabel = computed(() => spec.value ? shapeName(spec.value.shape as Parameters<typeof shapeName>[0]) : "");
const progressRatio = computed(() => ((target.value - 1) / total.value) * 100);

const remaining = computed(() => timeLimit.value === null ? null : Math.max(0, timeLimit.value - elapsed.value));
const timeCritical = computed(() => remaining.value !== null && remaining.value <= 10000 && started.value && !finished.value && !failed.value);

/** 就绪态：未开始、未结束、未失败时遮罩盖住棋盘，点击开始才计时 */
const ready = computed(() => !started.value && !finished.value && !failed.value);

// ---- 计时 ----

function tick() {
  elapsed.value = accumulated + (performance.now() - startedAt);
  if (timeLimit.value !== null && !finished.value && !failed.value) {
    const remainMs = timeLimit.value - elapsed.value;
    if (remainMs > 0 && remainMs <= 5000) {
      const second = Math.ceil(remainMs / 1000);
      if (second !== lastTickSecond) {
        lastTickSecond = second;
        safeSound(playTick);
      }
    }
    if (elapsed.value >= timeLimit.value) {
      fail();
    }
  }
}

function captureElapsed() {
  if (started.value && !paused.value) {
    elapsed.value = accumulated + (performance.now() - startedAt);
    accumulated = elapsed.value;
  }
  return elapsed.value;
}

function startTimer() {
  if (started.value) return;
  started.value = true;
  emit("activity-change", true);
  startedAt = performance.now();
  timer = window.setInterval(tick, 100);
  scheduleSwap();
}

function begin(event?: Event, practice = false) {
  if (started.value) return;
  if (warmup.value === "offer") markTimedWarmupSeen();
  warmup.value = practice ? "playing" : null;
  // 先开放棋盘输入，音频初始化不能阻塞开始状态。
  startTimer();
  if (event instanceof MouseEvent && event.detail === 0) {
    void nextTick(() => boardShell.value?.querySelector<HTMLElement | SVGElement>(".cell, .vector-cell")?.focus());
  }
  if (settings.sound) unlockAudio();
  if (settings.sound) safeSound(playStart);
}

function stopTimer() {
  if (timer !== null) {
    window.clearInterval(timer);
    timer = null;
  }
}

function vibrate(pattern: number | number[]) {
  try {
    if (settings.haptics && "vibrate" in navigator) {
      navigator.vibrate(pattern);
    }
  } catch {
    // 触觉反馈失败不影响游戏
  }
}

function safeSound(play: () => void) {
  // 音效必须在状态更新之后调用，且任何异常都不能吞掉这次点按
  if (!settings.sound) return;
  try {
    play();
  } catch {
    // 音频上下文不可用时静默降级
  }
}

function queueTapSound() {
  if (!settings.sound) return;
  if (tapSoundFrame !== null) return;
  tapSoundFrame = window.requestAnimationFrame(() => {
    tapSoundFrame = null;
    safeSound(playTap);
  });
}

function cancelTapSound() {
  if (tapSoundFrame !== null) window.cancelAnimationFrame(tapSoundFrame);
  tapSoundFrame = null;
}

function markWrong(cell: CellSpec, point: { x: number; y: number }) {
  errors.value += 1;
  streak.value = 0;
  wrongId.value = cell.id;
  effectsLayer.value?.wrong(point.x, point.y);
  safeSound(playError);
  vibrate(30);
  window.setTimeout(() => {
    if (wrongId.value === cell.id) wrongId.value = null;
  }, 350);
}

function tapCell(cell: CellSpec, point: { x: number; y: number }) {
  if (!started.value || paused.value || finished.value || failed.value) return;
  if (timeLimit.value !== null && accumulated + (performance.now() - startedAt) >= timeLimit.value) {
    tick();
    return;
  }

  if (cell.kind === "distractor") {
    markWrong(cell, point);
    return;
  }

  if (cell.sequenceValue === target.value) {
    target.value += 1;
    streak.value += 1;
    queueTapSound();
    effectsLayer.value?.burst(point.x, point.y, cell.bg, cell.label);
    if (streak.value % 5 === 0) {
      effectsLayer.value?.combo(point.x, point.y, `连击 x${streak.value}`);
    }
    if (target.value > total.value) {
      if (practicing.value) endWarmup(true);
      else finish();
    }
  } else {
    // 点大了或回头点已完成的数字，都算作失误并给出反馈
    markWrong(cell, point);
  }
}

function finish() {
  captureElapsed();
  stopTimer();
  stopSwap();
  finished.value = true;
  emit("activity-change", false);
  cancelTapSound();
  safeSound(playComplete);
  vibrate(60);

  const ms = Math.round(elapsed.value);
  isLevelBest.value = false;
  if (!isValidScoreTime(ms)) {
    isNewBest.value = false;
    syncStatus.value = "rejected";
    return;
  }
  // 本地先记录保证界面即时反馈，同时上报服务器（排行榜与个人档案）
  if (customIdValue && customConfig.value) {
    const localBest = saveCustomRecord(customIdValue, ms);
    isNewBest.value = localBest;
    best.value = customBestTime(customIdValue);
    const queued = enqueueScore({
      level: 0, ms, errors: errors.value, seed: currentSeed.value,
      custom: customIdValue, config: customConfig.value
    });
    currentResult = queued.score;
    resultPersisted = queued.persisted;
    syncStatus.value = "sending";
    void retryResult();
    return;
  }
  const localBest = saveRecord(props.level, ms, props.ruleset);
  isNewBest.value = localBest;
  best.value = bestTime(props.level, props.ruleset);

  const queued = enqueueScore({ level: props.level, ms, errors: errors.value, seed: currentSeed.value });
  currentResult = queued.score;
  resultPersisted = queued.persisted;
  syncStatus.value = "sending";
  void retryResult();
}

function fail() {
  captureElapsed();
  stopTimer();
  stopSwap();
  failed.value = true;
  emit("activity-change", false);
  cancelTapSound();
  safeSound(playFail);
  vibrate([60, 40, 60]);
}

function pauseGame() {
  if (!started.value || paused.value || finished.value || failed.value) return;
  captureElapsed();
  stopTimer();
  stopSwap();
  paused.value = true;
}

function togglePause() {
  if (!started.value || finished.value || failed.value) return;
  if (paused.value) {
    paused.value = false;
    startedAt = performance.now();
    timer = window.setInterval(tick, 100);
    scheduleSwap();
  } else {
    pauseGame();
  }
}

function resetState() {
  currentResult = null;
  syncError.value = "";
  stopTimer();
  stopSwap();
  swappedCells.value = null;
  swapCount.value = 0;
  cancelTapSound();
  target.value = 1;
  errors.value = 0;
  streak.value = 0;
  elapsed.value = 0;
  accumulated = 0;
  started.value = false;
  paused.value = false;
  finished.value = false;
  failed.value = false;
  emit("activity-change", false);
  isNewBest.value = false;
  isLevelBest.value = false;
  wrongId.value = null;
  lastTickSecond = -1;
}

function endWarmup(completed: boolean) {
  resetState();
  warmup.value = completed ? "finished" : null;
  void nextTick(() => startButton.value?.focus({ preventScroll: true }));
}

/** 重新排版：换一套排布与配色（新种子），并同步到地址栏便于分享 */
function refreshLayout() {
  if (warmup.value === "finished") warmup.value = null;
  currentSeed.value = randomSeed();
  resetState();
  emit("seed-change", currentSeed.value);
}

function requestReset(action: "shuffle" | "restart") {
  pendingReset.value = action;
  if (!started.value || finished.value || failed.value) {
    confirmReset();
    return;
  }
  pauseGame();
}

function confirmReset() {
  if (pendingReset.value === "shuffle") refreshLayout();
  else resetState();
  pendingReset.value = null;
}

async function share() {
  if (!spec.value || sharing.value) return;
  if (customIdValue && customConfig.value) {
    sharing.value = true;
    shareFailed.value = false;
    const published = await publishCustomLevel(customIdValue, customConfig.value).catch(() => false);
    sharing.value = false;
    if (!published) {
      shareFailed.value = true;
      window.clearTimeout(shareErrorTimer);
      shareErrorTimer = window.setTimeout(() => { shareFailed.value = false; }, 3500);
      return;
    }
  }
  const url = customIdValue
    ? props.customShareUrl?.(customIdValue, currentSeed.value) ?? ""
    : props.shareUrl(props.level, currentSeed.value, props.ruleset);
  const distractorText = spec.value && spec.value.distractorCount > 0 ? ` + ${spec.value.distractorCount} 个干扰项` : "";
  const text = customIdValue
    ? `我在「舒尔特训练」自定义关卡「${customShapeLabel(customConfig.value!.shape)}」（${total.value} 个数字${distractorText}）等你挑战：${url}`
    : `我在「舒尔特训练」第 ${props.level} 关（${shapeLabel.value}，${spec.value?.targetCount ?? total.value} 个数字${distractorText}）等你挑战：${url}`;
  try {
    await navigator.clipboard.writeText(text);
    shared.value = true;
    window.setTimeout(() => (shared.value = false), 2000);
  } catch {
    pauseGame();
    shareFallbackUrl.value = url;
  }
}

async function closeShareFallback() {
  shareFallbackUrl.value = null;
  await nextTick();
  shareButton.value?.focus();
}

function nextLevel() {
  if (customIdValue) {
    if (nextCustomId.value) emit("navigate-custom", nextCustomId.value);
    return;
  }
  if (props.level < MAX_LEVEL) {
    const unlock = props.ruleset === "v3" ? layoutUnlockAfter(props.level) : null;
    if (unlock && !seenLayoutUnlocks().has(unlock.level)) {
      unlockOpen.value = true;
      return;
    }
    emit("navigate", props.level + 1, props.ruleset, null);
  }
}

function playUnlockedLayout() {
  const unlock = layoutUnlockAfter(props.level);
  if (!unlock) return;
  markLayoutUnlockSeen(unlock.level);
  emit("navigate", unlock.level, props.ruleset, null);
}

function deferUnlockedLayout() {
  const unlock = layoutUnlockAfter(props.level);
  if (unlock) markLayoutUnlockSeen(unlock.level);
  emit("exit");
}

function onKeydown(event: KeyboardEvent) {
  if (event.defaultPrevented) return;
  if (event.key === "Escape") {
    if (finished.value || failed.value || pendingReset.value || props.externalPause || shareFallbackUrl.value) return;
    togglePause();
  }
}

function onVisibilityChange() {
  if (document.hidden) pauseGame();
}

function onWindowBlur() {
  pauseGame();
}

watch(
  () => props.externalPause,
  (shouldPause) => {
    if (shouldPause) pauseGame();
  }
);

onMounted(() => {
  // 进入对局页即开始加载音效资源，点击开始时只负责解锁与播放。
  if (settings.sound) preloadAudio();
  if (customIdValue) {
    const library = loadCustomLibrary();
    const local = library[customIdValue];
    // 按难度顺序（与列表序号一致）的下一个自定义关，用于通关后的「下一关」递进。
    const sorted = Object.entries(library).sort(([, a], [, b]) => compareCustomDifficulty(a.config, b.config) || a.addedAt - b.addedAt);
    const currentIndex = sorted.findIndex(([id]) => id === customIdValue);
    nextCustomId.value = currentIndex >= 0 ? sorted[currentIndex + 1]?.[0] ?? null : null;
    if (local) {
      customConfig.value = local.config;
      customName.value = local.name;
    } else {
      void loadSharedLevel(customIdValue);
    }
    void fetchCustomBoard(customIdValue).then((data) => {
      best.value = customBestTime(customIdValue);
      const fetchedBest = data?.entries[0]?.bestMs ?? null;
      if (fetchedBest !== null && (levelBest.value === null || fetchedBest < levelBest.value)) {
        levelBest.value = fetchedBest;
      }
    });
  } else {
    void fetchLevelBoard(props.level).then((data) => {
      best.value = bestTime(props.level, props.ruleset) ?? best.value;
      if (warmup.value === "offer" && best.value !== null) warmup.value = null;
      const fetchedBest = data?.entries[0]?.bestMs ?? null;
      if (fetchedBest !== null && (levelBest.value === null || fetchedBest < levelBest.value)) {
        levelBest.value = fetchedBest;
      }
    });
  }
  window.addEventListener("keydown", onKeydown);
  window.addEventListener("blur", onWindowBlur);
  window.addEventListener("online", retryResult);
  document.addEventListener("visibilitychange", onVisibilityChange);
});
onBeforeUnmount(() => {
  window.clearTimeout(shareErrorTimer);
  stopTimer();
  stopSwap();
  cancelTapSound();
  window.removeEventListener("keydown", onKeydown);
  currentResult = null;
  window.removeEventListener("blur", onWindowBlur);
  window.removeEventListener("online", retryResult);
  document.removeEventListener("visibilitychange", onVisibilityChange);
});
</script>

<template>
  <main class="game">
    <section class="game-hud">
      <div class="hud-group">
        <button class="icon-btn" type="button" aria-label="返回主页" title="返回主页" @click="emit('exit')">
          <ArrowLeft :size="20" />
        </button>
        <div class="hud-title">
          <template v-if="customIdValue">
            <strong>{{ customName || "自定义关卡" }}</strong>
            <small v-if="spec">
              自定义 · {{ total }} 个数字
              <template v-if="spec?.distractorCount"> + {{ spec.distractorCount }} 个干扰项</template>
              <template v-if="timeLimit !== null"> · 限时</template>
              <template v-if="customConfig?.dynamicSwapMs"> · 每 {{ Math.round(customConfig.dynamicSwapMs / 1000) }}s 重排</template>
            </small>
          </template>
          <template v-else>
            <strong>第 {{ level }} 关 · {{ shapeLabel }}</strong>
            <small>
              <template v-if="practicing">原盘热身 · 依次找到 1 到 {{ warmupTargets }}</template>
              <template v-else>
                {{ levelBand(level) }} · {{ total }} 个数字
                <template v-if="spec?.distractorCount"> + {{ spec.distractorCount }} 个干扰项</template>
                <template v-if="timeLimit !== null"> · 限时</template>
                <template v-if="dynamicSwapMsForLevel(level)"> · 每 {{ Math.round(dynamicSwapMsForLevel(level)! / 1000) }}s 重排</template>
              </template>
            </small>
          </template>
        </div>
      </div>

      <div v-if="spec" class="hud-stats">
        <div class="stat" :class="{ countdown: timeLimit !== null, critical: timeCritical }">
          <small><Timer :size="12" />{{ timeLimit !== null ? "剩余时间" : "已用时间" }}</small>
          <strong class="mono">{{ timeLimit !== null ? formatCountdown(remaining!) : formatElapsed(elapsed) }}</strong>
        </div>
        <div class="stat highlight">
          <small><Target :size="12" />当前数字</small>
          <strong class="mono">{{ Math.min(target, total) }}<em>/{{ total }}</em></strong>
        </div>
        <div class="stat">
          <small><AlertTriangle :size="12" />失误</small>
          <strong class="mono">{{ errors }}</strong>
        </div>
        <div class="stat hide-sm">
          <small><Trophy :size="12" />最佳</small>
          <strong class="mono">{{ best !== null ? formatElapsed(best) : "--" }}</strong>
        </div>
      </div>

      <div v-if="spec" class="hud-actions">
        <button v-if="practicing" class="btn" type="button" @click="endWarmup(false)">结束热身</button>
        <button v-else class="icon-btn" type="button" aria-label="重新排版" title="重新排版（换一套排布与配色）" @click="requestReset('shuffle')">
          <Shuffle :size="20" />
        </button>
        <button
          class="icon-btn"
          type="button"
          :disabled="!started || finished || failed"
          :aria-label="paused ? '继续' : '暂停'"
          :title="paused ? '继续' : '暂停'"
          @click="togglePause"
        >
          <Pause v-if="!paused" :size="20" />
          <Play v-else :size="20" fill="currentColor" />
        </button>
        <button
          v-if="!practicing"
          class="icon-btn"
          type="button"
          :disabled="!started || finished || failed"
          aria-label="重新开始"
          title="重新开始"
          @click="requestReset('restart')"
        >
          <RotateCcw :size="20" />
        </button>
        <button ref="shareButton" :disabled="sharing" class="icon-btn" type="button" aria-label="分享本关" title="分享本关" @click="share">
          <Check v-if="shared" :size="20" :stroke-width="2.4" />
          <Share2 v-else :size="20" />
        </button>
      </div>
    </section>

    <div v-if="shareFailed" class="toast" role="alert">关卡分享失败，请检查连接后重试</div>
    <div v-if="spec" class="progress-track" role="progressbar" aria-label="已完成的数字" :aria-valuenow="target - 1" :aria-valuemax="total">
      <div class="progress-fill" :style="{ width: `${progressRatio}%` }"></div>
    </div>

    <section class="board-wrap">
      <div v-if="!spec" class="board-shell board-loading" role="status">
        <template v-if="customLoadFailed">
          <p class="ready-title">关卡加载失败，请检查网络</p>
          <button class="btn" type="button" @click="loadSharedLevel(customIdValue!)">重新加载</button>
        </template>
        <template v-else-if="customMissing">
          <p class="ready-title">未找到这个自定义关卡</p>
          <p class="ready-hint">它可能已被清理，请重新向对方索取分享链接。</p>
          <button type="button" class="btn" @click="emit('exit')">返回主页</button>
        </template>
        <p v-else class="ready-title">正在加载自定义关卡…</p>
      </div>
      <div v-else ref="boardShell" class="board-shell">
        <BoardRenderer
          :spec="displaySpec"
          :active="started && !finished && !failed"
          :paused="paused"
          :wrong-id="wrongId"
          @select="tapCell"
        />
        <div v-if="ready" class="ready-mask">
          <p class="ready-title">{{ customIdValue ? (customName || "自定义关卡") : warmup === "finished" ? "热身完成" : `第 ${level} 关 · ${shapeLabel}` }}</p>
          <p v-if="timeLimit !== null" class="ready-limit"><Timer :size="13" />限时 {{ formatCountdown(timeLimit) }}</p>
          <button ref="startButton" type="button" class="start-btn" @touchstart.prevent="begin" @click="begin">
            <Play :size="18" fill="currentColor" />{{ warmup === "offer" || warmup === "finished" ? "开始限时挑战" : "开始" }}
          </button>
          <button v-if="warmup === 'offer'" type="button" class="btn" @click="begin($event, true)">先热身 · 找到 1 到 {{ warmupTargets }}</button>
          <p class="ready-hint">
            <template v-if="warmup === 'offer'">热身不限时，不计成绩。正式挑战使用同一棋盘。</template>
            <template v-else>按 1 到 {{ total }} 依次点按<template v-if="spec.distractorCount">，跳过带字母的格子</template><template v-if="customConfig?.dynamicSwapMs ?? dynamicSwapMsForLevel(level)">；数字会定时全部重排，注意重新定位</template></template>
          </p>
          <button
            v-if="customIdValue"
            type="button"
            class="custom-edit-entry"
            @click="editCustom"
          >
            <Pencil :size="13" />{{ remoteOnly ? "保存到本机并编辑" : "编辑此关" }}
          </button>
        </div>
        <div v-if="paused" class="pause-mask">
          <p>已暂停</p>
          <button type="button" class="resume-btn" @click="togglePause"><Play :size="16" fill="currentColor" />继续</button>
        </div>
        <EffectsCanvas ref="effectsLayer" />
      </div>
    </section>

    <CompleteDialog
      v-if="finished && !unlockOpen && spec"
      :title="customIdValue ? (customName || '自定义关卡') : undefined"
      :level="level"
      :shape="spec.shape"
      :target-count="spec.targetCount"
      :time-limit-ms="timeLimit"
      :time-ms="Math.round(elapsed)"
      :errors="errors"
      :best="best"
      :sync-status="syncStatus"
      :sync-error="syncError"
      @retry-sync="retryResult"
      :is-new-best="isNewBest"
      :level-best="levelBest"
      :is-level-best="isLevelBest"
      :has-next="customIdValue ? nextCustomId !== null : level < MAX_LEVEL"
      :return-to-previous="returnToPrevious"
      @next="nextLevel"
      @replay="resetState"
      @home="emit('return')"
    />

    <LayoutUnlockDialog
      v-if="unlockOpen && layoutUnlockAfter(level)"
      :unlock="layoutUnlockAfter(level)!"
      @play="playUnlockedLayout"
      @later="deferUnlockedLayout"
    />

    <FailDialog
      v-if="failed"
      :title="customIdValue ? (customName || '自定义关卡') : undefined"
      :level="level"
      :reached="target - 1"
      :total="total"
      :time-ms="Math.round(elapsed)"
      :best="best"
      @retry="resetState"
      @reshuffle="refreshLayout"
      @home="emit('exit')"
    />

    <CopyLinkDialog
      v-if="shareFallbackUrl"
      :url="shareFallbackUrl"
      @close="closeShareFallback"
    />
    <ConfirmDialog
      v-if="pendingReset"
      :title="pendingReset === 'shuffle' ? '换一套排版？' : '重新开始本关？'"
      message="本局的计时、已找到的数字和失误次数将清零。"
      :confirm-label="pendingReset === 'shuffle' ? '重新排版' : '重新开始'"
      @confirm="confirmReset"
      @cancel="pendingReset = null"
    />
  </main>
</template>
