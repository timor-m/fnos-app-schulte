<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { ChevronDown, ChevronLeft, ChevronRight, Crown, Eye, Lock, Medal, Play, RefreshCw, X } from "lucide-vue-next";
import {
  fetchCustomBoard,
  fetchFamilyCustomLevels,
  fetchLevelBoard,
  fetchMe,
  fetchOverallBoard,
  fetchTrackingBoard,
  fetchTrackingOverview,
  type FamilyCustomLevel,
  type LevelEntry,
  type OverallEntry,
  type TrackingOverviewItem
} from "../game/api";
import { MAX_LEVEL, buildCustomPreview, isLevelUnlocked, levelProfileForLevel, type CustomLevelConfig } from "../game/levels";
import { completedLevels, loadCustomLibrary, loadCustomRecords } from "../game/storage";
import { formatElapsed } from "../game/format";
import BoardRenderer from "../components/BoardRenderer.vue";
import ShapeIcon from "../components/ShapeIcon.vue";

type LeaderboardScope = "overall" | "level" | "custom" | "tracking";

const props = defineProps<{
  initialScope: LeaderboardScope;
  initialLevel: number;
  initialCustom?: string | null;
}>();

const emit = defineEmits<{
  (e: "play", level: number): void;
  (e: "play-custom", customId: string): void;
  (e: "play-tracking", level: number): void;
  (e: "player", uid: string): void;
  (e: "state-change", scope: LeaderboardScope, level: number, customId: string | null): void;
}>();

const scope = ref<LeaderboardScope>(props.initialScope);
const level = ref(Math.min(MAX_LEVEL, Math.max(1, props.initialLevel)));
const selectedCustom = ref<string | null>(props.initialCustom ?? null);
const doneLevels = ref(completedLevels());
const canPlay = computed(() => isLevelUnlocked(level.value, doneLevels.value));
const loading = ref(true);
const loadError = ref(false);
const overall = ref<OverallEntry[]>([]);
const levelEntries = ref<LevelEntry[]>([]);
const customLevels = ref<FamilyCustomLevel[]>([]);
const customEntries = ref<LevelEntry[]>([]);
const trackingOverview = ref<TrackingOverviewItem[]>([]);
const selectedTracking = ref<number | null>(null);
const trackingEntries = ref<LevelEntry[]>([]);
const myCustomBests = ref(loadCustomRecords());
const levelPickerOpen = ref(false);
const levelRangeStart = ref(1);
const levelDecadeStart = ref(1);
let loadRequest = 0;

const localLibrary = computed(() => loadCustomLibrary());
const customLevelsView = computed(() =>
  customLevels.value.map((item) => ({
    ...item,
    displayName: localLibrary.value[item.id]?.name || item.name || "家人分享的关卡",
    myBest: myCustomBests.value[item.id] ?? null,
    spec: buildCustomPreview(item.config)
  }))
);

const levelRanges = Array.from({ length: Math.ceil(MAX_LEVEL / 100) }, (_, index) => {
  const from = index * 100 + 1;
  return { from, to: Math.min(from + 99, MAX_LEVEL) };
});
const levelDecades = computed(() =>
  Array.from({ length: 10 }, (_, index) => {
    const from = levelRangeStart.value + index * 10;
    return { from, to: Math.min(from + 9, MAX_LEVEL) };
  })
);
const visibleLevels = computed(() =>
  Array.from({ length: Math.min(10, MAX_LEVEL - levelDecadeStart.value + 1) }, (_, index) => levelDecadeStart.value + index)
);
const currentProfile = computed(() => levelProfileForLevel(level.value));

function avatarStyle(uid: string) {
  let hash = 0;
  for (let i = 0; i < uid.length; i += 1) hash = (hash * 31 + uid.charCodeAt(i)) >>> 0;
  const hue = hash % 360;
  return { background: `hsl(${hue} 48% 88%)`, color: `hsl(${hue} 45% 32%)` };
}

function initial(username: string): string {
  return [...username][0]?.toUpperCase() ?? "?";
}

function openLevelPicker() {
  levelRangeStart.value = Math.floor((level.value - 1) / 100) * 100 + 1;
  levelDecadeStart.value = Math.floor((level.value - 1) / 10) * 10 + 1;
  levelPickerOpen.value = true;
}

function selectLevelRange(from: number) {
  levelRangeStart.value = from;
  levelDecadeStart.value = from;
}

function selectLevel(nextLevel: number) {
  level.value = Math.min(MAX_LEVEL, Math.max(1, nextLevel));
  levelPickerOpen.value = false;
}

async function load() {
  const request = ++loadRequest;
  const requestedScope = scope.value;
  const requestedLevel = level.value;
  loading.value = true;
  loadError.value = false;
  if (requestedScope === "overall") {
    const data = await fetchOverallBoard();
    if (request !== loadRequest) return;
    if (!data) {
      loadError.value = true;
    } else {
      overall.value = data.entries;
    }
  } else if (requestedScope === "tracking") {
    if (selectedTracking.value) {
      const data = await fetchTrackingBoard(selectedTracking.value);
      if (request !== loadRequest) return;
      if (!data) {
        loadError.value = true;
      } else {
        trackingEntries.value = data.entries;
      }
    } else {
      const data = await fetchTrackingOverview();
      if (request !== loadRequest) return;
      if (!data) {
        loadError.value = true;
      } else {
        trackingOverview.value = data?.levels ?? [];
      }
    }
  } else if (requestedScope === "custom") {
    if (selectedCustom.value) {
      const data = await fetchCustomBoard(selectedCustom.value);
      if (request !== loadRequest) return;
      if (!data) {
        loadError.value = true;
      } else {
        customEntries.value = data.entries;
      }
    } else {
      const data = await fetchFamilyCustomLevels();
      if (request !== loadRequest) return;
      if (!data) {
        loadError.value = true;
      } else {
        customLevels.value = data.levels;
        myCustomBests.value = loadCustomRecords();
      }
    }
  } else {
    const data = await fetchLevelBoard(requestedLevel);
    if (request !== loadRequest) return;
    if (!data) {
      loadError.value = true;
    } else {
      levelEntries.value = data.entries;
    }
  }
  loading.value = false;
}

watch([scope, level], () => {
  emit("state-change", scope.value, level.value, selectedCustom.value);
  void load();
});
watch(selectedCustom, () => {
  emit("state-change", scope.value, level.value, selectedCustom.value);
  void load();
});
watch(selectedTracking, () => {
  emit("state-change", scope.value, selectedTracking.value ?? level.value, selectedCustom.value);
  void load();
});
onMounted(() => {
  void load();
  void fetchMe().then(() => { doneLevels.value = completedLevels(); });
});
</script>

<template>
  <main class="board-page">
    <section class="board-head">
      <div>
        <h1>家庭排行榜</h1>
        <p>同一屋檐下的专注力较量</p>
      </div>
      <div class="board-controls">
        <div class="scope-tabs" role="group" aria-label="排行范围">
          <button type="button" :class="{ active: scope === 'overall' }" :aria-pressed="scope === 'overall'" @click="scope = 'overall'">总榜</button>
          <button type="button" :class="{ active: scope === 'level' }" :aria-pressed="scope === 'level'" @click="scope = 'level'">经典</button>
          <button type="button" :class="{ active: scope === 'custom' }" :aria-pressed="scope === 'custom'" @click="scope = 'custom'">自定义</button>
          <button type="button" :class="{ active: scope === 'tracking' }" :aria-pressed="scope === 'tracking'" @click="scope = 'tracking'">追踪</button>
        </div>
        <button class="icon-btn" type="button" :disabled="loading" aria-label="刷新" title="刷新" @click="load">
          <RefreshCw :size="17" />
        </button>
      </div>
    </section>

    <section v-if="scope === 'level'" class="level-switcher" aria-label="选择排行榜关卡">
      <button
        type="button"
        class="level-step"
        :disabled="level <= 1"
        aria-label="上一关"
        title="上一关"
        @click="selectLevel(level - 1)"
      >
        <ChevronLeft :size="20" />
      </button>
      <button type="button" class="level-current" aria-haspopup="dialog" @click="openLevelPicker">
        <span>
          <strong>经典 · 第 {{ level }} 关</strong>
          <small>
            <ShapeIcon :shape="currentProfile.shape" :size="15" />
            <span>{{ currentProfile.targetCount }} 个数字</span>
            <template v-if="currentProfile.distractorCount"> + {{ currentProfile.distractorCount }} 字母</template>
          </small>
        </span>
        <ChevronDown :size="18" />
      </button>
      <button
        type="button"
        class="level-step"
        :disabled="level >= MAX_LEVEL"
        aria-label="下一关"
        title="下一关"
        @click="selectLevel(level + 1)"
      >
        <ChevronRight :size="20" />
      </button>
      <button type="button" class="btn primary level-play" :disabled="!canPlay" @click="emit('play', level)">
        <template v-if="canPlay"><Play :size="15" fill="currentColor" />去挑战</template>
        <template v-else><Lock :size="15" />先通关第 {{ level - 1 }} 关</template>
      </button>
    </section>

    <section v-if="scope === 'custom' && !selectedCustom" class="custom-board-list" aria-label="选择自定义关">
      <div v-if="loading" class="board-empty">加载中…</div>
      <div v-else-if="customLevelsView.length === 0" class="board-empty">
        <p>还没有自定义关成绩</p>
        <span>在「游戏 → 自定义关卡」里创建并玩一局即可上榜</span>
      </div>
      <div v-else class="rank-list">
        <button v-for="item in customLevelsView" :key="item.id" type="button" class="rank-row as-button" @click="selectedCustom = item.id">
          <span class="custom-card-preview small" aria-hidden="true">
            <BoardRenderer v-if="item.spec" :spec="item.spec" preview />
          </span>
          <span class="rank-name">{{ item.displayName }}</span>
          <span class="rank-stat hide-sm">{{ (item.config as CustomLevelConfig).targetCount }} 个数字 · {{ item.players }} 人</span>
          <span class="rank-stat"><strong class="mono">{{ item.myBest !== null ? formatElapsed(item.myBest) : "--" }}</strong></span>
        </button>
      </div>
    </section>

    <section v-else-if="scope === 'custom'" class="level-switcher" aria-label="自定义关排行">
      <button type="button" class="level-step" aria-label="返回自定义关列表" title="返回列表" @click="selectedCustom = null">
        <ChevronLeft :size="20" />
      </button>
      <div class="level-current as-static">
        <span>
          <strong>{{ customLevelsView.find(item => item.id === selectedCustom)?.displayName ?? "自定义关卡" }}</strong>
          <small>自定义关家庭榜</small>
        </span>
      </div>
      <button type="button" class="btn primary level-play" @click="selectedCustom && emit('play-custom', selectedCustom)">
        <Play :size="15" fill="currentColor" />去挑战
      </button>
    </section>

    <template v-if="scope === 'custom' && selectedCustom">
      <div v-if="loading" class="board-empty">加载中…</div>
      <div v-else-if="loadError" class="board-empty board-error">
        <p>排行榜加载失败</p>
        <span>请检查网络连接后重试</span>
        <button type="button" class="btn" @click="load"><RefreshCw :size="15" />重新加载</button>
      </div>
      <div v-else-if="customEntries.length === 0" class="board-empty">
        <p>这一关还没有成绩</p>
        <span>成为第一个完成的人</span>
      </div>
      <section v-else class="rank-list">
        <div v-for="entry in customEntries" :key="entry.uid" class="rank-row" :class="{ me: entry.isMe }">
          <span class="rank-num" :class="{ top: entry.rank <= 3 }">{{ entry.rank }}</span>
          <button
            type="button"
            class="avatar small player-avatar-link"
            :style="avatarStyle(entry.uid)"
            :aria-label="`查看 ${entry.username} 的主页`"
            @click="emit('player', entry.uid)"
          >
            {{ initial(entry.username) }}
          </button>
          <button type="button" class="rank-name player-name-link" @click="emit('player', entry.uid)">
            {{ entry.username }}<em v-if="entry.isMe">（我）</em>
          </button>
          <span class="rank-stat"><strong class="mono">{{ formatElapsed(entry.bestMs) }}</strong></span>
          <span class="rank-stat hide-sm">{{ entry.plays }} 次尝试</span>
        </div>
      </section>
    </template>

    <section v-if="scope === 'tracking' && !selectedTracking" class="custom-board-list" aria-label="追踪关榜">
      <div v-if="loading" class="board-empty">加载中…</div>
      <div v-else-if="trackingOverview.length === 0" class="board-empty">
        <p>还没有追踪关成绩</p>
        <span>在「游戏 → 追踪挑战」里完成一局即可上榜</span>
      </div>
      <div v-else class="rank-list">
        <button v-for="item in trackingOverview" :key="item.level" type="button" class="rank-row as-button" @click="selectedTracking = item.level">
          <Eye :size="16" class="tracking-eye-icon" aria-hidden="true" />
          <span class="rank-name">追踪 · 第 {{ item.level }} 关</span>
          <span class="rank-stat hide-sm">{{ item.players }} 人参与</span>
          <span class="rank-stat"><strong class="mono">{{ formatElapsed(item.fastestMs) }}</strong></span>
        </button>
      </div>
    </section>

    <section v-else-if="scope === 'tracking'" class="level-switcher" aria-label="追踪单关榜">
      <button type="button" class="level-step" aria-label="返回追踪关列表" title="返回列表" @click="selectedTracking = null">
        <ChevronLeft :size="20" />
      </button>
      <div class="level-current as-static">
        <span>
          <strong>追踪 · 第 {{ selectedTracking }} 关</strong>
          <small>追踪关家庭榜</small>
        </span>
      </div>
      <button type="button" class="btn primary level-play" @click="selectedTracking && emit('play-tracking', selectedTracking)">
        <Play :size="15" fill="currentColor" />去挑战
      </button>
    </section>

    <template v-if="scope === 'tracking' && selectedTracking">
      <div v-if="loading" class="board-empty">加载中…</div>
      <div v-else-if="loadError" class="board-empty board-error">
        <p>排行榜加载失败</p>
        <span>请检查网络连接后重试</span>
        <button type="button" class="btn" @click="load"><RefreshCw :size="15" />重新加载</button>
      </div>
      <div v-else-if="trackingEntries.length === 0" class="board-empty">
        <p>这一关还没有成绩</p>
        <span>成为第一个完成的人</span>
      </div>
      <section v-else class="rank-list">
        <div v-for="entry in trackingEntries" :key="entry.uid" class="rank-row" :class="{ me: entry.isMe }">
          <span class="rank-num" :class="{ top: entry.rank <= 3 }">{{ entry.rank }}</span>
          <button
            type="button"
            class="avatar small player-avatar-link"
            :style="avatarStyle(entry.uid)"
            :aria-label="`查看 ${entry.username} 的主页`"
            @click="emit('player', entry.uid)"
          >
            {{ initial(entry.username) }}
          </button>
          <button type="button" class="rank-name player-name-link" @click="emit('player', entry.uid)">
            {{ entry.username }}<em v-if="entry.isMe">（我）</em>
          </button>
          <span class="rank-stat"><strong class="mono">{{ formatElapsed(entry.bestMs) }}</strong></span>
          <span class="rank-stat hide-sm">{{ entry.plays }} 次尝试</span>
        </div>
      </section>
    </template>

    <div v-if="scope !== 'custom' && scope !== 'tracking' && loading" class="board-empty">加载中…</div>

    <div v-else-if="scope !== 'custom' && loadError" class="board-empty board-error">
      <p>排行榜加载失败</p>
      <span>请检查网络连接后重试</span>
      <button type="button" class="btn" @click="load"><RefreshCw :size="15" />重新加载</button>
    </div>

    <template v-else-if="scope === 'overall'">
      <div v-if="overall.length === 0" class="board-empty">
        <p>还没有家庭成绩</p>
        <span>完成任意一关即可上榜</span>
      </div>
      <section v-else class="overall-list">
        <article
          v-for="entry in overall"
          :key="entry.uid"
          class="overall-card"
          :class="[`rank-${entry.rank}`, { me: entry.isMe }]"
        >
          <span class="overall-rank">
            <span v-if="entry.rank <= 3" class="overall-medal">
              <Crown v-if="entry.rank === 1" :size="22" />
              <Medal v-else :size="20" />
            </span>
            <strong v-else>{{ entry.rank }}</strong>
          </span>
          <button
            type="button"
            class="avatar player-avatar-link"
            :style="avatarStyle(entry.uid)"
            :aria-label="`查看 ${entry.username} 的主页`"
            @click="emit('player', entry.uid)"
          >
            {{ initial(entry.username) }}
          </button>
          <button type="button" class="overall-person player-name-link" @click="emit('player', entry.uid)">
            <strong>{{ entry.username }}<em v-if="entry.isMe">（我）</em></strong>
            <small>第 {{ entry.rank }} 名</small>
          </button>
          <span class="overall-stat primary-stat">
            <strong>{{ entry.completed }}</strong>
            <small>通关数</small>
          </span>
          <span class="overall-stat average-stat">
            <strong class="mono">{{ formatElapsed(Math.round(entry.avgBestMs)) }}</strong>
            <small>平均成绩</small>
          </span>
          <span class="overall-stat plays-stat">
            <strong>{{ entry.totalPlays }}</strong>
            <small>完成次数</small>
          </span>
        </article>
      </section>
    </template>

    <template v-else-if="scope === 'level'">
      <div v-if="levelEntries.length === 0" class="board-empty">
        <p>这一关还没有成绩</p>
        <span>成为第一个完成的人</span>
      </div>
      <section v-else class="rank-list">
        <div v-for="entry in levelEntries" :key="entry.uid" class="rank-row" :class="{ me: entry.isMe }">
          <span class="rank-num" :class="{ top: entry.rank <= 3 }">{{ entry.rank }}</span>
          <button
            type="button"
            class="avatar small player-avatar-link"
            :style="avatarStyle(entry.uid)"
            :aria-label="`查看 ${entry.username} 的主页`"
            @click="emit('player', entry.uid)"
          >
            {{ initial(entry.username) }}
          </button>
          <button type="button" class="rank-name player-name-link" @click="emit('player', entry.uid)">
            {{ entry.username }}<em v-if="entry.isMe">（我）</em>
          </button>
          <span class="rank-stat"><strong class="mono">{{ formatElapsed(entry.bestMs) }}</strong></span>
          <span class="rank-stat hide-sm">{{ entry.plays }} 次尝试</span>
        </div>
      </section>
    </template>

    <dialog v-dialog-focus
      v-if="levelPickerOpen"
      class="dialog-backdrop level-picker-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="选择关卡"
      @click.self="levelPickerOpen = false"
      @cancel.prevent="levelPickerOpen = false"
    >
      <section class="level-picker-dialog">
        <header class="level-picker-head">
          <div>
            <h2>选择关卡</h2>
            <p>当前第 {{ level }} 关</p>
          </div>
          <button type="button" class="icon-btn" aria-label="关闭" title="关闭" @click="levelPickerOpen = false">
            <X :size="19" />
          </button>
        </header>
        <nav class="level-range-tabs" aria-label="关卡范围">
          <button
            v-for="range in levelRanges"
            :key="range.from"
            type="button"
            :class="{ active: levelRangeStart === range.from }"
            @click="selectLevelRange(range.from)"
          >
            {{ range.from }}-{{ range.to }}
          </button>
        </nav>
        <nav class="level-decade-tabs" aria-label="十关范围">
          <button
            v-for="decade in levelDecades"
            :key="decade.from"
            type="button"
            :class="{ active: levelDecadeStart === decade.from }"
            @click="levelDecadeStart = decade.from"
          >
            {{ decade.from }}-{{ decade.to }}
          </button>
        </nav>
        <div class="quick-level-grid">
          <button
            v-for="itemLevel in visibleLevels"
            :key="itemLevel"
            type="button"
            :class="{ active: itemLevel === level }"
            :aria-current="itemLevel === level ? 'true' : undefined"
            @click="selectLevel(itemLevel)"
          >
            {{ itemLevel }}
          </button>
        </div>
      </section>
    </dialog>
  </main>
</template>
