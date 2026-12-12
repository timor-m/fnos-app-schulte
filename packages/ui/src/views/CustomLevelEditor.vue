<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Check, ArrowLeft, Eraser, PenLine, Shuffle, Timer, Trash2 } from "lucide-vue-next";
import {
  CUSTOM_MAX_DISTRACTORS,
  CUSTOM_MAX_TARGETS,
  CUSTOM_MAX_TIME_LIMIT_MS,
  CUSTOM_MIN_TARGETS,
  CUSTOM_MIN_TARGETS_BY_SHAPE,
  CUSTOM_MIN_TIME_LIMIT_MS,
  CUSTOM_MIN_SWAP_MS,
  CUSTOM_MAX_SWAP_MS,
  LAYOUT_UNLOCKS,
  buildCustomLevel,
  customId,
  sampledSmoothPath,
  customMaxTargetsForPath,
  customPathClosed,
  validateCustomConfig,
  type BoardShape,
  type CustomLevelConfig,
  type CustomLevelShape,
  type CustomShapePoint,
  type LevelSpec
} from "../game/levels";
import { loadCustomLibrary } from "../game/storage";
import BoardRenderer from "../components/BoardRenderer.vue";
import ConfirmDialog from "../components/ConfirmDialog.vue";
import ShapeIcon from "../components/ShapeIcon.vue";

type Point = { x: number; y: number };

const props = defineProps<{
  /** 编辑模式：传入原配置与名称。 */
  initial?: { name: string; config: CustomLevelConfig } | null;
  /** 编辑模式下的关卡 ID（用于删除）。 */
  levelId?: string | null;
}>();

const emit = defineEmits<{
  (e: "save", payload: { name: string; config: CustomLevelConfig }): void;
  (e: "delete", levelId: string): void;
  (e: "dirty", dirty: boolean): void;
  (e: "close"): void;
}>();

const confirmDelete = ref(false);
const confirmRename = ref(false);

const name = ref(props.initial?.name ?? "");
const shape = ref<CustomLevelShape>(props.initial?.config.shape ?? "grid");
const distractorCount = ref(props.initial?.config.distractorCount ?? 0);
const timed = ref((props.initial?.config.timeLimitMs ?? null) !== null);
const timeLimitSec = ref(Math.round((props.initial?.config.timeLimitMs ?? 60_000) / 1000));
const dynamicEnabled = ref(!!props.initial?.config.dynamicSwapMs);
const dynamicSwapSec = ref(Math.round((props.initial?.config.dynamicSwapMs ?? 5000) / 1000));
const targetCount = ref(props.initial?.config.targetCount ?? 16);
const rawPath = ref<CustomShapePoint[]>(props.initial?.config.path ? [...props.initial.config.path] : []);
const canvasSvg = ref<SVGSVGElement | null>(null);
/** 已保存的手绘默认锁定，避免进编辑页误触画布把图覆盖。 */
const drawLocked = ref(!!props.initial?.config.path);

// ---- 手绘采集与简化 ----

let drawingPointer: number | null = null;

function clampBoard(value: number): number {
  return Math.min(940, Math.max(60, value));
}

function toBoardPoint(event: PointerEvent): Point {
  const rect = canvasSvg.value!.getBoundingClientRect();
  return {
    x: Math.round(clampBoard(((event.clientX - rect.left) / rect.width) * 1000)),
    y: Math.round(clampBoard(((event.clientY - rect.top) / rect.height) * 1000))
  };
}

function onDrawStart(event: PointerEvent) {
  if (drawLocked.value) return;
  if (drawingPointer !== null) return;
  drawingPointer = event.pointerId;
  canvasSvg.value?.setPointerCapture(event.pointerId);
  const point = toBoardPoint(event);
  rawPath.value = [point];
}

function onDrawMove(event: PointerEvent) {
  if (event.pointerId !== drawingPointer) return;
  const point = toBoardPoint(event);
  const last = rawPath.value[rawPath.value.length - 1];
  if (last && Math.hypot(point.x - last.x, point.y - last.y) < 3) return;
  if (rawPath.value.length >= 1200) return;
  rawPath.value = [...rawPath.value, point];
}

function onDrawEnd(event: PointerEvent) {
  if (event.pointerId !== drawingPointer) return;
  drawingPointer = null;
  // 画完一笔即锁定：再碰画布不会误覆盖，必须显式点「重画」。
  if (rawPath.value.length > 0) drawLocked.value = true;
}

function perpendicularDistance(point: Point, from: Point, to: Point): number {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return Math.hypot(point.x - from.x, point.y - from.y);
  const ratio = Math.max(0, Math.min(1, ((point.x - from.x) * dx + (point.y - from.y) * dy) / lengthSquared));
  return Math.hypot(point.x - (from.x + ratio * dx), point.y - (from.y + ratio * dy));
}

function simplifyPath(points: Point[], epsilon: number): Point[] {
  if (points.length <= 2) return [...points];
  const first = points[0];
  const last = points[points.length - 1];
  let maxDistance = 0;
  let splitIndex = 0;
  for (let index = 1; index < points.length - 1; index += 1) {
    const distance = perpendicularDistance(points[index], first, last);
    if (distance > maxDistance) {
      maxDistance = distance;
      splitIndex = index;
    }
  }
  if (maxDistance <= epsilon) return [first, last];
  const left = simplifyPath(points.slice(0, splitIndex + 1), epsilon);
  const right = simplifyPath(points.slice(splitIndex), epsilon);
  return [...left.slice(0, -1), ...right];
}

const simplifiedPath = computed<CustomShapePoint[]>(() =>
  // 仅做极轻量去抖（epsilon 1.5），尽量保留手绘笔迹的弯曲细节。
  simplifyPath(rawPath.value, 1.5).map((point) => ({ x: Math.round(point.x), y: Math.round(point.y) }))
);
const pathClosed = computed(() => customPathClosed(simplifiedPath.value));
const pathCapacity = computed(() => Math.max(0, customMaxTargetsForPath(simplifiedPath.value) - distractorCount.value));

const pathD = (points: Point[], close = false) =>
  points.length === 0
    ? ""
    : `${points.map((point, index) => `${index === 0 ? "M" : "L"} ${point.x} ${point.y}`).join(" ")}${close ? " Z" : ""}`;

const rawD = computed(() => pathD(rawPath.value));
const simplifiedD = computed(() => pathD(simplifiedPath.value, pathClosed.value));

function clearPath() {
  rawPath.value = [];
}

// ---- 配置组装 ----

const minTargets = computed(() => (shape.value === "drawn" ? CUSTOM_MIN_TARGETS : CUSTOM_MIN_TARGETS_BY_SHAPE[shape.value as BoardShape]));
const maxTargets = computed(() =>
  shape.value === "drawn" ? Math.max(CUSTOM_MIN_TARGETS, pathCapacity.value) : CUSTOM_MAX_TARGETS
);

watch([shape, maxTargets, drawLocked], () => {
  if (shape.value === "drawn" && (!drawLocked.value || rawPath.value.length === 0)) return;
  targetCount.value = Math.min(maxTargets.value, Math.max(minTargets.value, targetCount.value));
});

const config = computed<CustomLevelConfig>(() => ({
  shape: shape.value,
  path: shape.value === "drawn" ? simplifiedPath.value : null,
  targetCount: targetCount.value,
  distractorCount: distractorCount.value,
  timeLimitMs: timed.value ? Math.min(CUSTOM_MAX_TIME_LIMIT_MS / 1000, Math.max(CUSTOM_MIN_TIME_LIMIT_MS / 1000, timeLimitSec.value)) * 1000 : null,
  dynamicSwapMs: dynamicEnabled.value ? dynamicSwapSec.value * 1000 : null
}));

const initialState = JSON.stringify([name.value, config.value]);
watch(() => JSON.stringify([name.value, config.value]), value => emit("dirty", value !== initialState));
const changedId = computed(() => props.levelId && props.levelId !== customId(config.value));
const error = computed(() => {
  const invalid = validateCustomConfig(config.value);
  if (invalid || shape.value !== "drawn") return invalid;
  if (targetCount.value > pathCapacity.value) return "路径过短，请减少干扰项或重画";
  const points = sampledSmoothPath(targetCount.value + distractorCount.value, simplifiedPath.value, pathClosed.value);
  if (points.some((p, i) => p.x < 25 || p.x > 975 || p.y < 25 || p.y > 975 ||
      points.slice(0, i).some(q => Math.hypot(p.x - q.x, p.y - q.y) < 52))) {
    return "部分数字过近或超出边界，请减少数量或重画";
  }
  return null;
});

const previewSpec = computed<LevelSpec | null>(() => (error.value ? null : buildCustomLevel(config.value, 42)));

const timeQuick = [30, 60, 120, 300];

function save() {
  if (error.value) return;
  const id = customId(config.value);
  if (!confirmRename.value && id !== props.levelId && loadCustomLibrary()[id]) {
    confirmRename.value = true;
    return;
  }
  emit("save", { name: name.value.trim() || "未命名关卡", config: config.value });
}
</script>

<template>
  <main class="board-page custom-editor">
    <section class="board-head with-back">
      <button class="icon-btn" type="button" aria-label="返回" title="返回" @click="emit('close')">
        <ArrowLeft :size="19" />
      </button>
      <div>
        <h1>{{ initial ? "编辑自定义关卡" : "新建自定义关卡" }}</h1>
        <p>同一种配置全家人共享同一排行榜</p>
      </div>
    </section>

    <div class="editor-columns">
      <section class="editor-form">
        <label class="field">
          <span>名称（仅本机显示）</span>
          <input v-model="name" type="text" maxlength="30" placeholder="比如：妈妈的螺旋挑战" />
        </label>

        <fieldset class="field">
          <span>图形</span>
          <div class="shape-picker" role="radiogroup" aria-label="选择图形">
            <button
              v-for="unlock in LAYOUT_UNLOCKS"
              :key="unlock.shape"
              type="button"
              role="radio"
              :aria-checked="shape === unlock.shape"
              :class="{ active: shape === unlock.shape }"
              :title="unlock.name"
              @click="shape = unlock.shape"
            >
              <ShapeIcon :shape="unlock.shape" :size="20" />
              <small>{{ unlock.name }}</small>
            </button>
            <button
              type="button"
              role="radio"
              :aria-checked="shape === 'drawn'"
              :class="{ active: shape === 'drawn' }"
              title="手绘路径"
              @click="shape = 'drawn'"
            >
              <PenLine :size="20" />
              <small>手绘</small>
            </button>
          </div>
        </fieldset>

        <template v-if="shape === 'drawn'">
          <div class="draw-box" :class="{ locked: drawLocked }">
            <div class="draw-canvas-wrap">
              <svg
                ref="canvasSvg"
                class="draw-canvas"
                viewBox="0 0 1000 1000"
                @pointerdown.prevent="onDrawStart"
                @pointermove.prevent="onDrawMove"
                @pointerup.prevent="onDrawEnd"
                @pointercancel.prevent="onDrawEnd"
              >
                <rect x="60" y="60" width="880" height="880" rx="40" class="draw-frame" />
                <path v-if="rawD" :d="rawD" class="draw-raw" />
                <path v-if="simplifiedD" :d="simplifiedD" class="draw-simplified" />
                <circle
                  v-for="(point, index) in simplifiedPath"
                  :key="index"
                  :cx="point.x"
                  :cy="point.y"
                  r="7"
                  class="draw-anchor"
                />
              </svg>
            </div>
            <div class="draw-meta">
              <span v-if="drawLocked">已锁定 · 最多可容纳 {{ Math.max(0, pathCapacity) }} 个数字</span>
              <span v-else-if="rawPath.length === 0">按住并画一条单笔画：圆、波浪、星星都可以</span>
              <span v-else>
                {{ pathClosed ? "已识别为闭合笔画" : "开放笔画" }} · 最多可容纳 {{ Math.max(0, pathCapacity) }} 个数字
              </span>
              <button v-if="drawLocked" type="button" class="btn" @click="drawLocked = false"><PenLine :size="15" />重画</button>
              <button v-else-if="rawPath.length" type="button" class="btn" @click="clearPath"><Eraser :size="15" />清空</button>
            </div>
          </div>
        </template>

        <label class="field">
          <span>数字数量（{{ minTargets }}-{{ maxTargets }}）</span>
          <input
            v-model.number="targetCount"
            type="range"
            :min="minTargets"
            :max="maxTargets"
            step="1"
          />
          <em class="field-value">{{ targetCount }} 个</em>
        </label>

        <label class="field">
          <span>混入字母干扰（0-{{ CUSTOM_MAX_DISTRACTORS }}）</span>
          <input v-model.number="distractorCount" type="range" min="0" :max="CUSTOM_MAX_DISTRACTORS" step="1" />
          <em class="field-value">{{ distractorCount }} 个</em>
        </label>

        <fieldset class="field">
          <span>限时</span>
          <div class="time-row">
            <button type="button" class="btn" :class="{ primary: !timed }" @click="timed = false">不限时</button>
            <button type="button" class="btn" :class="{ primary: timed }" @click="timed = true"><Timer :size="15" />限时</button>
          </div>
          <template v-if="timed">
            <input
              v-model.number="timeLimitSec"
              type="range"
              :min="CUSTOM_MIN_TIME_LIMIT_MS / 1000"
              :max="CUSTOM_MAX_TIME_LIMIT_MS / 1000"
              step="5"
            />
            <em class="field-value">{{ Math.round(timeLimitSec) }} 秒</em>
            <div class="time-quick">
              <button v-for="sec in timeQuick" :key="sec" type="button" class="btn" @click="timeLimitSec = sec">{{ sec }}s</button>
            </div>
          </template>
        </fieldset>

        <fieldset class="field">
          <span>动态玩法</span>
          <div class="time-row">
            <button type="button" class="btn" :class="{ primary: !dynamicEnabled }" @click="dynamicEnabled = false">静态</button>
            <button type="button" class="btn" :class="{ primary: dynamicEnabled }" @click="dynamicEnabled = true"><Shuffle :size="15" />定时重排</button>
          </div>
          <template v-if="dynamicEnabled">
            <input
              v-model.number="dynamicSwapSec"
              type="range"
              :min="CUSTOM_MIN_SWAP_MS / 1000"
              :max="CUSTOM_MAX_SWAP_MS / 1000"
              step="1"
            />
            <em class="field-value">每 {{ Math.round(dynamicSwapSec) }} 秒全部数字平滑重排</em>
            <div class="time-quick">
              <button v-for="sec in [3, 5, 10, 20]" :key="sec" type="button" class="btn" @click="dynamicSwapSec = sec">{{ sec }}s</button>
            </div>
          </template>
        </fieldset>

        <p v-if="error" class="editor-error" role="alert">{{ error }}</p>

        <p v-if="changedId" class="family-hint">配置已变更，保存后会保留原关卡和成绩。</p>
        <div class="dialog-actions">
          <button v-if="levelId && initial" type="button" class="btn danger" @click="confirmDelete = true"><Trash2 :size="15" />删除</button>
          <button type="button" class="btn" @click="emit('close')">取消</button>
          <button type="button" class="btn primary" :disabled="!!error" @click="save"><Check :size="16" />{{ changedId ? "另存为新关卡" : "保存关卡" }}</button>
        </div>
      </section>

      <section class="editor-preview">
        <h2>实时预览</h2>
        <p v-if="!previewSpec" class="board-empty">调整配置后这里会显示棋盘排布</p>
        <div v-else class="board-shell preview-shell">
          <BoardRenderer :spec="previewSpec" preview />
        </div>
      </section>
    </div>

    <ConfirmDialog
      v-if="confirmRename"
      title="已有相同配置"
      message="继续保存会更新本机已有的关卡名称，成绩不会改变。"
      confirm-label="更新名称"
      @confirm="save"
      @cancel="confirmRename = false"
    />
    <ConfirmDialog
      v-if="confirmDelete"
      title="删除这个自定义关卡？"
      message="仅删除本机保存的配置；已同步到家庭排行榜的成绩与纪录会保留。"
      confirm-label="删除"
      danger
      @confirm="levelId && emit('delete', levelId)"
      @cancel="confirmDelete = false"
    />
  </main>
</template>
