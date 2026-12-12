<script setup lang="ts">
import { defineAsyncComponent, onBeforeUnmount, onMounted, provide, reactive, ref, shallowRef, watch } from "vue";
import { CircleUserRound, Gamepad2, Settings, Trophy } from "lucide-vue-next";
import HomeView from "./views/HomeView.vue";
import GameView from "./views/GameView.vue";
import LeaderboardView from "./views/LeaderboardView.vue";
import ProfileView from "./views/ProfileView.vue";
import PlayerProfileView from "./views/PlayerProfileView.vue";
import LoginView from "./views/LoginView.vue";
import CustomLevelEditor from "./views/CustomLevelEditor.vue";
import TrackingView from "./views/TrackingView.vue";
import AccountDialog from "./components/AccountDialog.vue";
import SettingsDialog from "./components/SettingsDialog.vue";
import AboutDialog from "./components/AboutDialog.vue";
import ConfirmDialog from "./components/ConfirmDialog.vue";
import { isValidTrackingLevel } from "../../shared/tracking";
import { clampLevel, customId, parseSeed, type Ruleset } from "./game/levels";
import { clearAllData, loadCustomLibrary, loadSettings, removeCustomLevel, saveCustomLevel, saveSettings, setScoreOwner, type GameSettings } from "./game/storage";
import { fetchSession, syncPendingScores, type SessionInfo } from "./game/api";
import { configureSound, resumeOnGesture, stopSounds } from "./game/sound";
import appIcon from "./assets/app-icon.png";

const FeedbackView = defineAsyncComponent(() => import("./views/FeedbackView.vue"));
type MainTab = "home" | "leaderboard" | "me";
type Screen = { view: MainTab } | { view: "player"; uid: string } | { view: "feedback"; ticket?: string }
  | { view: "tracking"; level?: number }
  | { view: "custom-editor"; id: string | null }
  | { view: "custom"; custom: string; seed: number | null }
  | { view: "game"; level: number; seed: number | null; ruleset: Ruleset };
type Position = { index: number; from: Screen["view"] | null };

function readScreen(): Screen {
  const params = new URLSearchParams(location.search);
  const custom = params.get("c");
  if (custom) return { view: "custom", custom, seed: parseSeed(params.get("s")) };
  const page = params.get("view");
  const level = Number(params.get("level"));
  if (page === "tracking") return { view: page, level: isValidTrackingLevel(level) ? level : undefined };
  if (Number.isFinite(level) && level >= 1) {
    return { view: "game", level: clampLevel(level), seed: parseSeed(params.get("s")), ruleset: "v3" };
  }
  if (page === "feedback") return { view: page, ticket: params.get("ticket") || undefined };
  if (page === "player" && params.get("uid")) return { view: page, uid: params.get("uid")! };
  if (page === "custom-editor") return { view: page, id: params.get("id") };
  return { view: page === "leaderboard" || page === "me" ? page : "home" };
}

function screenUrl(screen: Screen) {
  const url = new URL(location.href);
  for (const name of ["view", "level", "s", "uid", "ticket", "c", "id"]) url.searchParams.delete(name);
  if (screen.view === "game") {
    url.searchParams.set("level", String(screen.level));
    if (screen.seed !== null) url.searchParams.set("s", String(screen.seed));
  } else if (screen.view === "custom") {
    url.searchParams.set("c", screen.custom);
    if (screen.seed !== null) url.searchParams.set("s", String(screen.seed));
  } else if (screen.view !== "home") {
    url.searchParams.set("view", screen.view);
    if (screen.view === "player") url.searchParams.set("uid", screen.uid);
    if (screen.view === "feedback" && screen.ticket) url.searchParams.set("ticket", screen.ticket);
    if (screen.view === "custom-editor" && screen.id) url.searchParams.set("id", screen.id);
    if (screen.view === "tracking" && screen.level) url.searchParams.set("level", String(screen.level));
  }
  return url.toString();
}

const screen = shallowRef<Screen>(readScreen());
const session = ref<SessionInfo | null>(null);
const sessionLoading = ref(true);
const loginRequired = ref(false);
const loginNotice = ref("");
const settingsOpen = ref(false);
const accountOpen = ref(false);
const aboutOpen = ref(false);
const clearConfirmOpen = ref(false);
const homeScrollLevel = ref<number | null>(null);
const homeTab = ref<"system" | "custom">("system");
const hasUnsavedWork = ref(false);
const leaveAction = shallowRef<(() => void) | null>(null);
const leaderboardState = reactive({ scope: "overall" as "overall" | "level" | "custom" | "tracking", tracking: null as number | null, level: 1, custom: null as string | null });
const settings = reactive<GameSettings>(loadSettings());
provide("settings", settings);
configureSound(settings);

function onAudioVisibility() {
  if (document.hidden) stopSounds();
}

function updateSettings(patch: Partial<GameSettings>) {
  Object.assign(settings, patch);
  saveSettings({ ...settings });
  configureSound(settings);
}

let position: Position = history.state?.schulte ?? { index: 0, from: null };
function navigate(to: Screen, replace = false) {
  if (!replace && screenUrl(to) === location.href) return;
  if (!replace) position = { index: position.index + 1, from: screen.value.view };
  history[replace ? "replaceState" : "pushState"]({ schulte: position }, "", screenUrl(to));
  applyScreen(to);
}
function applyScreen(to: Screen) {
  hasUnsavedWork.value = false;
  settingsOpen.value = accountOpen.value = aboutOpen.value = clearConfirmOpen.value = false;
  leaveAction.value = null;
  screen.value = to;
  window.scrollTo({ top: 0, behavior: "instant" });
}
function openGame(level: number, ruleset: Ruleset = "v3", seed: number | null = null) {
  navigate({ view: "game", level: clampLevel(level), seed, ruleset }, screen.value.view === "game");
}
function openCustom(custom: string, seed: number | null = null) {
  navigate({ view: "custom", custom, seed }, screen.value.view === "custom" || screen.value.view === "game");
}
function onEditorSave(payload: { name: string; config: import("./game/levels").CustomLevelConfig }) {
  const id = customId(payload.config);
  const previous = loadCustomLibrary()[id];
  saveCustomLevel(id, { name: payload.name, config: payload.config, addedAt: previous?.addedAt ?? Date.now() });
  homeTab.value = "custom";
  navigate({ view: "home" }, true);
}
function onEditorDelete(id: string) {
  removeCustomLevel(id);
  homeTab.value = "custom";
  navigate({ view: "home" }, true);
}
function editorInitial(id: string | null) {
  if (!id) return null;
  const entry = loadCustomLibrary()[id];
  return entry ? { name: entry.name, config: entry.config } : null;
}
function backFromCustom() {
  homeTab.value = "custom";
  if (position.from === "home" || position.from === "custom" || position.from === "game") history.back();
  else navigate({ view: "home" }, true);
}
function customShareUrl(custom: string, seed: number) {
  return screenUrl({ view: "custom", custom, seed });
}
function updateSeed(seed: number) {
  if (screen.value.view !== "game" && screen.value.view !== "custom") return;
  // The board already owns this arrangement. Only the shareable URL changes.
  history.replaceState({ schulte: position }, "", screenUrl({ ...screen.value, seed }));
}
function updateTrackingLevel(level?: number) {
  if (screen.value.view === "tracking") {
    history.replaceState({ schulte: position }, "", screenUrl({ view: "tracking", level }));
  }
}
function shareUrl(level: number, seed: number | null, ruleset: Ruleset) {
  return screenUrl({ view: "game", level, seed, ruleset });
}
function requestLeave(action: () => void) {
  if (hasUnsavedWork.value) leaveAction.value = action;
  else action();
}
function confirmLeave() {
  const action = leaveAction.value;
  leaveAction.value = null;
  hasUnsavedWork.value = false;
  action?.();
}
function goTab(tab: MainTab) {
  requestLeave(() => {
    homeScrollLevel.value = null;
    navigate({ view: tab });
  });
}
function returnTo(tab: MainTab) {
  requestLeave(() => {
    if (screen.value.view === "game") homeScrollLevel.value = screen.value.level;
    if (position.from === tab) history.back();
    else navigate({ view: tab }, true);
  });
}
function returnToFeedbackList() {
  if (position.from === "feedback") history.back();
  else navigate({ view: "feedback" }, true);
}
function returnFromGame() {
  const from = position.from;
  if (from === "leaderboard" || from === "me") returnTo(from);
  else returnTo("home");
}

// popstate has already moved the history cursor. Restore the active game before
// asking, so cancelling and browser Forward both keep their original entries.
let pendingHistoryDelta: number | null = null;
function onHistory(event: PopStateEvent) {
  const next = event.state?.schulte as Position | undefined;
  if (!next) return;
  if (pendingHistoryDelta !== null) {
    if (next.index !== position.index) {
      history.go(position.index - next.index);
    } else {
      const delta = pendingHistoryDelta;
      pendingHistoryDelta = null;
      leaveAction.value = () => history.go(delta);
    }
    return;
  }
  const delta = next.index - position.index;
  if (hasUnsavedWork.value && delta) {
    pendingHistoryDelta = delta;
    history.go(-delta);
    return;
  }
  if (screen.value.view === "game") homeScrollLevel.value = screen.value.level;
  position = next;
  applyScreen(readScreen());
}
function onUnload(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = "";
}
watch(hasUnsavedWork, active => {
  if (active) window.addEventListener("beforeunload", onUnload);
  else window.removeEventListener("beforeunload", onUnload);
}, { flush: "sync" });

async function loadSession() {
  sessionLoading.value = true;
  session.value = await fetchSession();
  const current = session.value;
  loginRequired.value = current?.authMode === "local" && (!current.authenticated || !!current.mustChangePassword);
  setScoreOwner(current && !loginRequired.value ? current.uid ?? (current.authMode === "fnos" ? "local-guest" : null) : null);
  sessionLoading.value = false;
  if (current && !loginRequired.value) {
    loginNotice.value = "";
    void syncPendingScores();
  }
}
function returnToLogin(passwordChanged = false) {
  setScoreOwner(null);
  navigate({ view: "home" }, true);
  if (session.value) session.value = { ...session.value, authenticated: false, isAdmin: false, mustChangePassword: false };
  loginNotice.value = passwordChanged ? "密码已更新，请使用新密码登录" : "";
  loginRequired.value = true;
}
function onOnline() {
  if (!session.value) void loadSession();
  else if (!loginRequired.value) void syncPendingScores();
}
function clearLocalData() {
  clearAllData();
  location.reload();
}
onMounted(() => {
  if (!history.state?.schulte) {
    const initial = screen.value;
    // A shared game also has an in-app destination for Back on its first visit.
    if (initial.view === "game" || initial.view === "custom") {
      navigate({ view: "home" }, true);
      navigate(initial);
    } else navigate(initial, true);
  }
  document.addEventListener("visibilitychange", onAudioVisibility);
  window.addEventListener("popstate", onHistory);
  window.addEventListener("online", onOnline);
  void loadSession();
});
onBeforeUnmount(() => {
  stopSounds();
  document.removeEventListener("visibilitychange", onAudioVisibility);
  window.removeEventListener("popstate", onHistory);
  window.removeEventListener("online", onOnline);
  window.removeEventListener("beforeunload", onUnload);
});
</script>

<template>
  <main v-if="sessionLoading || !session" class="login-page">
    <div class="login-card" role="status">
      <h1>舒尔特训练</h1>
      <p class="login-intro">{{ sessionLoading ? "正在加载训练档案…" : "暂时无法确认当前账号，请检查连接后重试。" }}</p>
      <button v-if="!sessionLoading" type="button" class="btn primary" @click="loadSession">重新连接</button>
    </div>
  </main>
  <LoginView v-else-if="loginRequired" :initial-username="session.username" :must-change="!!session.mustChangePassword" :notice="loginNotice" @success="loadSession" />
  <div v-else class="app-shell"
    @pointerdown.capture="resumeOnGesture" @touchend.capture.passive="resumeOnGesture" @keydown.capture="resumeOnGesture">
    <header class="topbar">
      <button class="brand" type="button" @click="goTab('home')">
        <img class="brand-mark" :src="appIcon" alt="舒尔特训练" width="34" height="34" />
        <span class="brand-text">
          <strong>舒尔特训练</strong>
        </span>
      </button>
      <div class="topbar-right">
        <nav class="main-nav" aria-label="主导航">
          <button type="button" :class="{ active: ['home', 'game', 'custom', 'custom-editor', 'tracking'].includes(screen.view) }" @click="goTab('home')">
            <Gamepad2 :size="16" /><span>游戏</span>
          </button>
          <button type="button" :class="{ active: screen.view === 'leaderboard' || screen.view === 'player' }" @click="goTab('leaderboard')">
            <Trophy :size="16" /><span>排行榜</span>
          </button>
          <button type="button" :class="{ active: screen.view === 'me' || screen.view === 'feedback' }" @click="goTab('me')">
            <CircleUserRound :size="16" /><span>我的</span>
          </button>
        </nav>
        <button class="icon-btn" type="button" aria-label="设置" title="设置" @click="settingsOpen = true">
          <Settings :size="20" :stroke-width="1.8" />
        </button>
      </div>
    </header>

    <HomeView
      v-if="screen.view === 'home'"
      :scroll-to-level="homeScrollLevel"
      :tab="homeTab"
      @start="openGame"
      @start-custom="openCustom"
      @tab-change="tab => homeTab = tab"
      @create="navigate({ view: 'custom-editor', id: null })"
      @tracking="navigate({ view: 'tracking' })"
    />
    <TrackingView
      v-else-if="screen.view === 'tracking'"
      :key="screen.level ?? 'list'"
      :initial-level="screen.level"
      :external-pause="settingsOpen || !!leaveAction"
      @activity-change="active => hasUnsavedWork = active"
      @level-change="updateTrackingLevel"
      @request-leave="requestLeave"
      @back="returnTo(position.from === 'leaderboard' ? 'leaderboard' : 'home')"
    />
    <CustomLevelEditor
      v-else-if="screen.view === 'custom-editor'"
      :key="screen.id ?? 'new'"
      :level-id="screen.id"
      :initial="editorInitial(screen.id)"
      @save="onEditorSave"
      @delete="onEditorDelete"
      @dirty="active => hasUnsavedWork = active"
      @close="requestLeave(backFromCustom)"
    />
    <LeaderboardView
      v-else-if="screen.view === 'leaderboard'"
      :initial-scope="leaderboardState.scope"
      :initial-level="leaderboardState.level"
      :initial-custom="leaderboardState.custom"
      :initial-tracking="leaderboardState.tracking"
      @play="openGame"
      @play-custom="openCustom"
      @play-tracking="level => navigate({ view: 'tracking', level })"
      @player="uid => navigate({ view: 'player', uid })"
      @state-change="(scope, level, custom, tracking) => Object.assign(leaderboardState, { scope, level, custom, tracking })"
    />
    <ProfileView v-else-if="screen.view === 'me'" @play="openGame" @feedback="navigate({ view: 'feedback' })" />
    <PlayerProfileView
      v-else-if="screen.view === 'player'"
      :key="screen.uid"
      :uid="screen.uid"
      @back="returnTo('leaderboard')"
    />
    <FeedbackView
      v-else-if="screen.view === 'feedback'"
      :ticket-number="screen.ticket"
      @ticket="ticket => navigate({ view: 'feedback', ticket })"
      @list="returnToFeedbackList"
      @back="returnTo('me')"
    />
    <GameView
      v-else-if="screen.view === 'game' || screen.view === 'custom'"
      :key="screen.view === 'custom' ? `custom:${screen.custom}:${screen.seed ?? 'canon'}` : `${screen.ruleset}:${screen.level}:${screen.seed ?? 'canon'}`"
      :level="screen.view === 'custom' ? 0 : screen.level"
      :seed="screen.seed"
      :ruleset="screen.view === 'custom' ? 'v3' : screen.ruleset"
      :custom="screen.view === 'custom' ? screen.custom : null"
      :custom-share-url="customShareUrl"
      :return-to-previous="position.from === 'leaderboard' || position.from === 'me'"
      :external-pause="settingsOpen || !!leaveAction"
      :share-url="shareUrl"
      @exit="returnFromGame"
      @return="returnFromGame"
      @navigate="openGame"
      @navigate-custom="openCustom"
      @edit-custom="id => navigate({ view: 'custom-editor', id })"
      @activity-change="active => hasUnsavedWork = active"
      @seed-change="updateSeed"
    />

    <SettingsDialog
      v-if="settingsOpen"
      :settings="settings"
      :inactive="aboutOpen || clearConfirmOpen || accountOpen"
      :local-account="session.authMode === 'local'"
      :username="session.username"
      @update="updateSettings"
      @about="aboutOpen = true"
      @account="accountOpen = true"
      @clear="clearConfirmOpen = true"
      @close="settingsOpen = false"
    />
    <AboutDialog v-if="aboutOpen" @close="aboutOpen = false" />
    <AccountDialog v-if="accountOpen" :is-admin="session.isAdmin" :username="session.username" @close="accountOpen = false" @logout="returnToLogin" />
    <ConfirmDialog
      v-if="clearConfirmOpen"
      title="清理本机缓存？"
      message="将清除当前账号在此设备的成绩缓存、进度与解锁提示。自建关卡和待同步成绩会保留，服务器记录不受影响。"
      confirm-label="清理"
      danger
      @confirm="clearLocalData"
      @cancel="clearConfirmOpen = false"
    />
    <ConfirmDialog
      v-if="leaveAction"
      :title="screen.view === 'custom-editor' ? '放弃未保存的修改？' : '离开当前对局？'"
      :message="screen.view === 'custom-editor' ? '离开后，本次修改和手绘内容将丢失。' : '本局尚未完成，离开后当前进度不会保存。'"
      confirm-label="离开"
      danger
      @confirm="confirmLeave"
      @cancel="leaveAction = null"
    />
  </div>
</template>
