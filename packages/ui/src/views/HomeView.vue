<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { Bookmark, Lock, Medal, Play, Plus, RefreshCw, Shuffle, Star, Timer } from "lucide-vue-next";
import {
  LEVEL_BANDS,
  MAX_LEVEL,
  SEQUENTIAL_FROM_LEVEL,
  buildCustomPreview,
  compareCustomDifficulty,
  customRuleLabels,
  customShapeLabel,
  describeCustomConfig,
  dynamicSwapMsForLevel,
  isLevelUnlocked,
  levelBand,
  levelProfileForLevel,
  shapeName,
  type CustomLevelConfig
} from "../game/levels";
import {
  completedLevels,
  loadRecords,
  loadCustomLibrary,
  loadCustomRecords,
  saveCustomLevel,
  highestUnseenLayoutUnlock,
  markLayoutUnlockSeen,
  nextTrainingLevel
} from "../game/storage";
import { formatElapsed, rateTime } from "../game/format";
import { fetchFamilyCustomLevels, fetchMe, sharedTitle, syncPendingScores, type FamilyCustomLevel } from "../game/api";
import LayoutUnlockDialog from "../components/LayoutUnlockDialog.vue";
import BoardRenderer from "../components/BoardRenderer.vue";
import ShapeIcon from "../components/ShapeIcon.vue";
import type { LayoutUnlock } from "../game/levels";

export type HomeTab = "system" | "custom";

const props = defineProps<{
  scrollToLevel?: number | null;
  tab?: HomeTab;
}>();

const emit = defineEmits<{
  (e: "start", level: number): void;
  (e: "start-custom", customId: string): void;
  (e: "tab-change", tab: HomeTab): void;
  (e: "create"): void;
  (e: "tracking"): void;
}>();

const bests = ref(loadRecords());
const doneLevels = computed(() => completedLevels(bests.value));
const progress = computed(() => Math.max(0, ...doneLevels.value));
const doneCount = computed(() => doneLevels.value.size);
const fastestLevels = ref<Set<number>>(new Set());
const missedUnlock = ref<LayoutUnlock | null>(null);
const refreshing = ref(false);
const refreshStatus = ref<"idle" | "loading" | "success" | "failed">("idle");
let refreshStatusTimer: number | null = null;

async function refreshLevels(showStatus = false) {
  if (refreshing.value) return;
  refreshing.value = true;
  if (refreshStatusTimer !== null) window.clearTimeout(refreshStatusTimer);
  if (showStatus) refreshStatus.value = "loading";
  bests.value = loadRecords();
  let succeeded = false;
  try {
    if (showStatus) await syncPendingScores();
    const me = await fetchMe();
    if (me) {
      succeeded = true;
      bests.value = loadRecords();
      customBests.value = loadCustomRecords();
      fastestLevels.value = new Set(me.records.filter((r) => r.isFastest).map((r) => r.level));
    }
    missedUnlock.value = highestUnseenLayoutUnlock(doneLevels.value);
  } finally {
    refreshing.value = false;
    if (showStatus) {
      refreshStatus.value = succeeded ? "success" : "failed";
      refreshStatusTimer = window.setTimeout(() => (refreshStatus.value = "idle"), 2200);
    }
  }
}

onMounted(() => void refreshLevels());

onMounted(async () => {
  if (!props.scrollToLevel) return;
  await nextTick();
  window.requestAnimationFrame(() => {
    document.getElementById(`level-${props.scrollToLevel}`)?.scrollIntoView({
      behavior: "smooth",
      block: "center"
    });
  });
});

const nextLevel = computed(() => nextTrainingLevel(doneLevels.value));

const levels = computed(() =>
  Array.from({ length: MAX_LEVEL }, (_, i) => {
    const level = i + 1;
    const best = bests.value[level] ?? null;
    const profile = levelProfileForLevel(level);
    const shape = profile.shape;
    return {
      level,
      targetCount: profile.targetCount,
      distractorCount: profile.distractorCount,
      timeLimitMs: profile.timeLimitMs,
      dynamicMs: dynamicSwapMsForLevel(level),
      band: levelBand(level),
      shape,
      shapeLabel: shapeName(shape),
      best,
      stars: best !== null ? rateTime(best, profile.targetCount, profile.timeLimitMs).stars : 0,
      isFastest: fastestLevels.value.has(level),
      done: best !== null,
      locked: !isLevelUnlocked(level, doneLevels.value)
    };
  })
);

const nextProfile = computed(() => levelProfileForLevel(nextLevel.value));

/** 集星总数：由每关最佳成绩换算，满星 3 × 600 */
const totalStars = computed(() => levels.value.reduce((sum, item) => sum + item.stars, 0));

function playMissedUnlock() {
  if (!missedUnlock.value) return;
  const level = missedUnlock.value.level;
  markLayoutUnlockSeen(level);
  missedUnlock.value = null;
  emit("start", level);
}

function dismissMissedUnlock() {
  if (!missedUnlock.value) return;
  markLayoutUnlockSeen(missedUnlock.value.level);
  missedUnlock.value = null;
}

// 段位导航：与 packages/shared/levels.ts 的段位划分保持一致
const bands = LEVEL_BANDS;

const bandSections = computed(() =>
  bands.map((band) => {
    const items = levels.value.filter((item) => item.level >= band.from && item.level <= band.to);
    return {
      ...band,
      items,
      doneCount: items.filter((item) => item.done).length
    };
  })
);

/** 当前视口所处段位（滚动高亮跳转条） */
const activeBand = ref(1);
const bandNav = ref<HTMLElement | null>(null);

function jumpTo(from: number) {
  activeBand.value = from;
  document.getElementById(`lv-${from}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
}

// 滚动监听：视口顶部越过的最后一个段位即为当前段位，并把对应按钮滑进可视区
function onScroll() {
  const anchor = window.scrollY + 150;
  let current = bands[0].from;
  for (const band of bands) {
    const el = document.getElementById(`lv-${band.from}`);
    if (el && el.offsetTop <= anchor) current = band.from;
  }
  if (current === activeBand.value) return;
  activeBand.value = current;
  const btn = bandNav.value?.querySelector<HTMLButtonElement>(`[data-band="${current}"]`);
  if (btn && bandNav.value) {
    const nav = bandNav.value;
    const left = btn.offsetLeft - nav.clientWidth / 2 + btn.clientWidth / 2;
    nav.scrollTo({ left, behavior: "smooth" });
  }
}

onMounted(() => {
  window.addEventListener("scroll", onScroll, { passive: true });
});

onBeforeUnmount(() => {
  window.removeEventListener("scroll", onScroll);
});

const tip = ref<{ text: string; icon: "lock" | "save" } | null>(null);
let tipTimer: number | null = null;

function showTip(text: string, icon: "lock" | "save") {
  tip.value = { text, icon };
  if (tipTimer !== null) window.clearTimeout(tipTimer);
  tipTimer = window.setTimeout(() => (tip.value = null), 2200);
}

function onLevelTap(item: { level: number; locked: boolean }) {
  if (!item.locked) {
    emit("start", item.level);
    return;
  }
  showTip(`第 ${item.level} 关还未解锁，先通关第 ${item.level - 1} 关`, "lock");
}

// ---- 自定义关卡页签 ----

const customLibrary = ref(loadCustomLibrary());
const customBests = ref(loadCustomRecords());
const familyCustom = ref<FamilyCustomLevel[]>([]);

async function refreshCustom() {
  customLibrary.value = loadCustomLibrary();
  customBests.value = loadCustomRecords();
  const data = await fetchFamilyCustomLevels();
  familyCustom.value = data?.levels ?? [];
}

const familyCustomMap = computed(() => new Map(familyCustom.value.map((item) => [item.id, item])));

function customStars(entry: { best: number | null; config: CustomLevelConfig }): number {
  return entry.best !== null ? rateTime(entry.best, entry.config.targetCount, entry.config.timeLimitMs).stars : 0;
}

const customEntries = computed(() =>
  Object.entries(customLibrary.value)
    .sort(([, a], [, b]) => compareCustomDifficulty(a.config, b.config) || a.addedAt - b.addedAt)
    .map(([id, entry], index) => {
      const familyInfo = familyCustomMap.value.get(id);
      const best = customBests.value[id] ?? null;
      return {
        id,
        number: index + 1,
        ...entry,
        // 自动生成的分享标题已包含规则，卡片把它们单列，保留用户起的名字。
        cardTitle: entry.name === sharedTitle(entry.config) ? customShapeLabel(entry.config.shape) : entry.name,
        best,
        players: familyInfo?.players ?? 0,
        isFastest: best !== null && familyInfo !== undefined && best <= familyInfo.fastestMs,
        spec: buildCustomPreview(entry.config)
      };
    })
);

const familyOnlyCustom = computed(() =>
  familyCustom.value
    .filter((item) => !Object.prototype.hasOwnProperty.call(customLibrary.value, item.id))
    .map((item) => ({
      ...item,
      best: customBests.value[item.id] ?? null,
      spec: buildCustomPreview(item.config)
    }))
);

function adoptFamilyLevel(item: FamilyCustomLevel) {
  if (typeof item.config !== "object" || item.config === null) return;
  const saved = saveCustomLevel(item.id, {
    name: item.name || "家人分享的关卡",
    config: item.config,
    addedAt: Date.now()
  });
  customLibrary.value = loadCustomLibrary();
  showTip(saved ? "已加入我的自定义关卡" : "本机存储不可用，仅本次有效", "save");
}

watch(() => props.tab, (tab) => {
  if (tab === "custom") void refreshCustom();
}, { immediate: true });

onBeforeUnmount(() => {
  if (tipTimer !== null) window.clearTimeout(tipTimer);
  if (refreshStatusTimer !== null) window.clearTimeout(refreshStatusTimer);
});
</script>

<template>
  <main class="home">
    <section class="home-hero">
      <div class="hero-info">
        <div class="hero-title-row">
          <h1>舒尔特训练</h1>
          <span class="hero-refresh-control">
            <span
              v-if="refreshStatus !== 'idle'"
              class="hero-refresh-status"
              :class="refreshStatus"
              role="status"
            >
              {{ refreshStatus === "loading" ? "正在刷新" : refreshStatus === "success" ? "已刷新" : "刷新失败" }}
            </span>
            <button
              type="button"
              class="hero-refresh"
              :class="{ refreshing }"
              :disabled="refreshing"
              aria-label="刷新关卡数据"
              title="刷新关卡数据"
              @click="refreshLevels(true)"
            >
              <RefreshCw :size="18" />
            </button>
          </span>
        </div>
        <p>13 种布局渐进穿插，按 1 到 N 的顺序点按，并从第 200 关起避开字母干扰。</p>
        <div class="hero-stats">
          <span>已完成 <strong>{{ doneCount }}</strong> / {{ MAX_LEVEL }} 关</span>
          <span class="dot" aria-hidden="true"></span>
          <span class="hero-stars-total" title="按每关最佳成绩换算的星级总和">
            <Star :size="13" fill="currentColor" :stroke-width="0" aria-hidden="true" />
            <strong>{{ totalStars }}</strong> / {{ MAX_LEVEL * 3 }}
          </span>
          <template v-if="progress">
            <span class="dot" aria-hidden="true"></span>
            <span>最高通关 <strong>第 {{ progress }} 关</strong></span>
          </template>
        </div>
      </div>
      <button class="continue-btn" type="button" :disabled="refreshing" :aria-busy="refreshing" @click="emit('start', nextLevel)">
        <span class="continue-label"><Play :size="17" fill="currentColor" />{{ doneCount === MAX_LEVEL ? "再次挑战" : doneCount > 0 ? "继续训练" : "开始训练" }}</span>
        <span v-if="refreshing" class="continue-level">正在读取训练进度…</span>
        <span v-else class="continue-level">
          第 {{ nextLevel }} 关 · <ShapeIcon :shape="nextProfile.shape" :size="14" /> {{ nextProfile.targetCount }} 个数字
          <template v-if="nextProfile.distractorCount"> + {{ nextProfile.distractorCount }} 字母</template>
        </span>
      </button>
    </section>

    <div class="home-tabs-row">
      <nav class="home-tabs" role="tablist" aria-label="关卡类型">
        <button
          type="button"
          role="tab"
          :aria-selected="(tab ?? 'system') === 'system'"
          :class="{ active: (tab ?? 'system') === 'system' }"
          @click="emit('tab-change', 'system')"
        >
          经典玩法
        </button>
        <button
          type="button"
          role="tab"
          :aria-selected="tab === 'custom'"
          :class="{ active: tab === 'custom' }"
          @click="emit('tab-change', 'custom')"
        >
          自定义关卡
        </button>
        <button type="button" role="tab" aria-selected="false" @click="emit('tracking')">
          追踪挑战
        </button>
      </nav>
      <button v-if="tab === 'custom'" type="button" class="icon-btn home-create-custom" aria-label="新建关卡" title="新建关卡" @click="emit('create')">
        <Plus :size="18" />
      </button>
    </div>

    <template v-if="(tab ?? 'system') === 'system'">
    <nav ref="bandNav" class="band-jump" aria-label="段位跳转">
      <button
        v-for="band in bands"
        :key="band.from"
        type="button"
        :data-band="band.from"
        :class="{ active: activeBand === band.from }"
        @click="jumpTo(band.from)"
      >
        {{ band.name }} {{ band.from }}-{{ band.to }}
      </button>
    </nav>

    <section
      v-for="section in bandSections"
      :key="section.from"
      :id="`lv-${section.from}`"
      class="band-section"
      :aria-label="`${section.name}段位`"
    >
      <header class="band-head">
        <h2>{{ section.name }}</h2>
        <span class="band-range">{{ section.from }}-{{ section.to }} 关</span>
        <span v-if="section.from >= 101" class="band-timed"><Timer :size="11" />限时挑战</span>
        <span class="band-prog">
          <span class="band-prog-track"><span :style="{ width: `${(section.doneCount / section.items.length) * 100}%` }"></span></span>
          <em>{{ section.doneCount }}/{{ section.items.length }}</em>
        </span>
      </header>
      <div class="level-grid">
        <button
          v-for="item in section.items"
          :key="item.level"
          :id="`level-${item.level}`"
          type="button"
          class="level-cell"
          :class="{ done: item.done, current: item.level === nextLevel, locked: item.locked }"
          :aria-disabled="item.locked || undefined"
          :title="item.locked ? `通关第 ${item.level - 1} 关后解锁` : undefined"
          :aria-label="item.locked ? `第 ${item.level} 关，未解锁` : `第 ${item.level} 关，${item.shapeLabel}，${item.targetCount} 个数字，${item.distractorCount} 个干扰项${item.timeLimitMs ? '，限时' : ''}`"
          @click="onLevelTap(item)"
        >
          <span v-if="item.done" class="lc-stars" :aria-label="`${item.stars} 星`">
            <Star
              v-for="n in 3"
              :key="n"
              :size="8"
              :fill="n <= item.stars ? 'currentColor' : 'none'"
              :stroke-width="2.6"
              :class="{ earned: n <= item.stars }"
              aria-hidden="true"
            />
          </span>
          <span class="lc-top">
            <span class="lc-id">
              <span class="level-num">{{ item.level }}</span>
              <ShapeIcon :shape="item.shape" :size="13" class="lc-shape" />
              <Shuffle v-if="item.dynamicMs" :size="11" class="lc-dynamic" aria-label="动态重排关" />
            </span>
          </span>
          <span class="lc-bottom" :class="{ 'lc-counts': !item.locked && !item.done }">
            <template v-if="item.locked">
              <Lock :size="11" />
            </template>
            <template v-else-if="item.done">
              <span class="lc-result">{{ formatElapsed(item.best!) }}</span>
              <span v-if="item.isFastest" class="lc-fastest" title="我的成绩为本关最快" aria-label="本关最快">
                <Medal :size="14" :stroke-width="2.2" />
              </span>
            </template>
            <template v-else>
              <span>{{ item.targetCount }} 数字</span>
              <Timer v-if="item.timeLimitMs" :size="12" class="lc-timer" aria-hidden="true" />
              <span v-if="item.distractorCount" class="lc-distractors">{{ item.distractorCount }} 干扰项</span>
            </template>
          </span>
        </button>
      </div>
    </section>

    <p class="home-tip">1-{{ SEQUENTIAL_FROM_LEVEL - 1 }} 关全部开放，{{ SEQUENTIAL_FROM_LEVEL }} 关起需逐关通关解锁；同一关每次进入会生成新的排布与配色。</p>
    </template>

    <template v-else>
      <div v-if="customEntries.length === 0 && familyOnlyCustom.length === 0" class="board-empty">
        <p>还没有自定义关卡</p>
        <span>点右上角「新建关卡」设计第一个专属挑战</span>
      </div>

      <div v-if="customEntries.length" class="level-grid custom-level-grid" aria-label="我的自定义关卡">
        <article
          v-for="entry in customEntries"
          :key="entry.id"
          class="level-cell custom-cell"
          :class="{ done: entry.best !== null }"
        >
          <button
            type="button"
            class="custom-cell-open"
            :title="`开始 ${entry.name}`"
            :aria-label="`开始 ${entry.cardTitle}，${describeCustomConfig(entry.config)}`"
            @click="emit('start-custom', entry.id)"
          >
            <span class="custom-cell-num" aria-hidden="true">{{ entry.number }}</span>
            <span v-if="entry.best !== null" class="lc-stars" :aria-label="`${customStars(entry)} 星`">
              <Star
                v-for="n in 3"
                :key="n"
                :size="8"
                :fill="n <= customStars(entry) ? 'currentColor' : 'none'"
                :stroke-width="2.6"
                :class="{ earned: n <= customStars(entry) }"
                aria-hidden="true"
              />
            </span>
            <span class="custom-cell-preview" aria-hidden="true">
              <BoardRenderer v-if="entry.spec" :spec="entry.spec" preview />
            </span>
            <span class="custom-cell-title">{{ entry.cardTitle }}</span>
            <span class="custom-details">
              <span>{{ entry.config.targetCount }} 个数字</span>
              <span v-for="label in customRuleLabels(entry.config)" :key="label">{{ label }}</span>
            </span>
            <span v-if="entry.best !== null" class="lc-bottom">
              <span class="lc-result">{{ formatElapsed(entry.best) }}</span>
              <Medal v-if="entry.isFastest" :size="14" aria-label="本关最快" />
            </span>
          </button>
        </article>
      </div>

      <section v-if="familyOnlyCustom.length" class="family-custom" aria-label="家人玩过的自定义关">
        <h2>家人玩过的自定义关</h2>
        <p class="family-hint">点卡片直接挑战，保存到本机后可反复练习或编辑。</p>
        <div class="rank-list">
          <div v-for="item in familyOnlyCustom" :key="item.id" class="rank-row">
            <button type="button" class="family-open" @click="emit('start-custom', item.id)">
              <span class="custom-card-preview small" aria-hidden="true">
                <BoardRenderer v-if="item.spec" :spec="item.spec" preview />
              </span>
              <span>
                <strong>{{ customShapeLabel(item.config.shape) }} · {{ item.config.targetCount }} 个数字</strong>
                <span class="custom-details">
                  <span v-for="label in customRuleLabels(item.config)" :key="label">{{ label }}</span>
                  <span v-if="item.best !== null" class="family-best">我的最佳 {{ formatElapsed(item.best) }}</span>
                </span>
              </span>
              <span class="rank-stat hide-sm">{{ item.players }} 人参与</span>
            </button>
            <button type="button" class="family-save" :aria-label="`保存到本机：${item.name}`"
              title="保存到我的自定义关卡" @click="adoptFamilyLevel(item)">
              <Bookmark :size="16" aria-hidden="true" />保存
            </button>
          </div>
        </div>
      </section>

      <p class="home-tip">关卡按难度排列。修改配置会另存为新关卡，原关卡和成绩保留。</p>
    </template>

    <div v-if="tip" class="toast" role="status">
      <Lock v-if="tip.icon === 'lock'" :size="14" /><Bookmark v-else :size="14" />{{ tip.text }}
    </div>

    <LayoutUnlockDialog
      v-if="missedUnlock"
      :unlock="missedUnlock"
      @play="playMissedUnlock"
      @later="dismissMissedUnlock"
    />
  </main>
</template>
