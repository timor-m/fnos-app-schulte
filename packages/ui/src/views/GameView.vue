<script setup lang="ts">
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Pause,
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
  buildLevel,
  isValidScoreTime,
  layoutUnlockAfter,
  levelBand,
  randomSeed,
  shapeName,
  type CellSpec,
  type Ruleset
} from "../game/levels";
import {
  bestTime,
  enqueueScore,
  hasSeenTimedWarmup,
  markTimedWarmupSeen,
  type PendingScore,
  markLayoutUnlockSeen,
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
import { fetchLevelBoard, syncScore, type ScoreSyncStatus } from "../game/api";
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
  returnToPrevious: boolean;
  externalPause: boolean;
  shareUrl: (level: number, seed: number | null, ruleset: Ruleset) => string;
}>();

const emit = defineEmits<{
  (e: "exit"): void;
  (e: "return"): void;
  (e: "navigate", level: number, ruleset: Ruleset, seed: number | null): void;
  (e: "seed-change", seed: number): void;
  (e: "activity-change", active: boolean): void;
}>();

const settings = inject<GameSettings>("settings")!;

// Normal entry gets a fresh board; an explicit seed still reproduces a specific arrangement.
const currentSeed = ref(props.seed ?? randomSeed());
const spec = ref(buildLevel(props.level, currentSeed.value, props.ruleset));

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

const best = ref<number | null>(bestTime(props.level, props.ruleset));
const warmupTargets = 5;
const warmup = ref<"offer" | "playing" | "finished" | null>(
  props.ruleset === "v3" && props.level === TIMED_FROM_LEVEL && best.value === null && !hasSeenTimedWarmup() ? "offer" : null
);
const practicing = computed(() => warmup.value === "playing");
const startButton = ref<HTMLButtonElement | null>(null);
let currentResult: PendingScore | null = null;
let resultPersisted = false;
const syncStatus = ref<ScoreSyncStatus>("sending");

async function retryResult() {
  const score = currentResult;
  if (!score || syncStatus.value === "synced") return;
  syncStatus.value = "sending";
  const res = await syncScore(score);
  if (score !== currentResult) return;
  if (res === "rejected") {
    syncStatus.value = "rejected";
    currentResult = null;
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
const timeLimit = computed(() => practicing.value ? null : spec.value.timeLimitMs);

const total = computed(() => practicing.value ? warmupTargets : spec.value.targetCount);
const shapeLabel = computed(() => shapeName(spec.value.shape));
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
  paused.value = true;
}

function togglePause() {
  if (!started.value || finished.value || failed.value) return;
  if (paused.value) {
    paused.value = false;
    startedAt = performance.now();
    timer = window.setInterval(tick, 100);
  } else {
    pauseGame();
  }
}

function resetState() {
  currentResult = null;
  stopTimer();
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
  spec.value = buildLevel(props.level, currentSeed.value, props.ruleset);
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
  const url = props.shareUrl(props.level, currentSeed.value, props.ruleset);
  const distractorText = spec.value.distractorCount > 0 ? ` + ${spec.value.distractorCount} 个干扰项` : "";
  const text = `我在「舒尔特训练」第 ${props.level} 关（${shapeLabel.value}，${spec.value.targetCount} 个数字${distractorText}）等你挑战：${url}`;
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
  void fetchLevelBoard(props.level).then((data) => {
    best.value = bestTime(props.level, props.ruleset) ?? best.value;
    if (warmup.value === "offer" && best.value !== null) warmup.value = null;
    const fetchedBest = data?.entries[0]?.bestMs ?? null;
    if (fetchedBest !== null && (levelBest.value === null || fetchedBest < levelBest.value)) {
      levelBest.value = fetchedBest;
    }
  });
  window.addEventListener("keydown", onKeydown);
  window.addEventListener("blur", onWindowBlur);
  window.addEventListener("online", retryResult);
  document.addEventListener("visibilitychange", onVisibilityChange);
});
onBeforeUnmount(() => {
  stopTimer();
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
          <strong>第 {{ level }} 关 · {{ shapeLabel }}</strong>
          <small>
            <template v-if="practicing">原盘热身 · 依次找到 1 到 {{ warmupTargets }}</template>
            <template v-else>
              {{ levelBand(level) }} · {{ total }} 个数字
              <template v-if="spec.distractorCount"> + {{ spec.distractorCount }} 个干扰项</template>
              <template v-if="timeLimit !== null"> · 限时</template>
            </template>
          </small>
        </div>
      </div>

      <div class="hud-stats">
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

      <div class="hud-actions">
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
        <button ref="shareButton" class="icon-btn" type="button" aria-label="分享本关" title="分享本关" @click="share">
          <Check v-if="shared" :size="20" :stroke-width="2.4" />
          <Share2 v-else :size="20" />
        </button>
      </div>
    </section>

    <div class="progress-track" role="progressbar" aria-label="已完成的数字" :aria-valuenow="target - 1" :aria-valuemax="total">
      <div class="progress-fill" :style="{ width: `${progressRatio}%` }"></div>
    </div>

    <section class="board-wrap">
      <div ref="boardShell" class="board-shell">
        <BoardRenderer
          :spec="spec"
          :active="started && !finished && !failed"
          :paused="paused"
          :wrong-id="wrongId"
          @select="tapCell"
        />
        <div v-if="ready" class="ready-mask">
          <p class="ready-title">{{ warmup === "finished" ? "热身完成" : `第 ${level} 关 · ${shapeLabel}` }}</p>
          <p v-if="timeLimit !== null" class="ready-limit"><Timer :size="13" />限时 {{ formatCountdown(timeLimit) }}</p>
          <button ref="startButton" type="button" class="start-btn" @touchstart.prevent="begin" @click="begin">
            <Play :size="18" fill="currentColor" />{{ warmup === "offer" || warmup === "finished" ? "开始限时挑战" : "开始" }}
          </button>
          <button v-if="warmup === 'offer'" type="button" class="btn" @click="begin($event, true)">先热身 · 找到 1 到 {{ warmupTargets }}</button>
          <p class="ready-hint">
            <template v-if="warmup === 'offer'">热身不限时，不计成绩。正式挑战使用同一棋盘。</template>
            <template v-else>按 1 到 {{ total }} 依次点按<template v-if="spec.distractorCount">，跳过带字母的格子</template></template>
          </p>
        </div>
        <div v-if="paused" class="pause-mask">
          <p>已暂停</p>
          <button type="button" class="resume-btn" @click="togglePause"><Play :size="16" fill="currentColor" />继续</button>
        </div>
        <EffectsCanvas ref="effectsLayer" />
      </div>
    </section>

    <CompleteDialog
      v-if="finished && !unlockOpen"
      :level="level"
      :shape="spec.shape"
      :target-count="spec.targetCount"
      :time-limit-ms="timeLimit"
      :time-ms="Math.round(elapsed)"
      :errors="errors"
      :best="best"
      :sync-status="syncStatus"
      @retry-sync="retryResult"
      :is-new-best="isNewBest"
      :level-best="levelBest"
      :is-level-best="isLevelBest"
      :has-next="level < MAX_LEVEL"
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
