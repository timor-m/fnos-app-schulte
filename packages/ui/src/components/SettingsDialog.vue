<script setup lang="ts">
import { onBeforeUnmount, onMounted, watch } from "vue";
import { ChevronRight, Info, Trash2, Volume2, X } from "lucide-vue-next";
import type { GameSettings } from "../game/storage";
import { previewSequence, previewSound, stopSounds } from "../game/sound";
import { SOUND_THEMES, type SoundTheme } from "../game/tones";

const props = defineProps<{
  settings: GameSettings;
  inactive: boolean;
  localAccount?: boolean;
  username?: string | null;
}>();

const emit = defineEmits<{
  (e: "update", patch: Partial<GameSettings>): void;
  (e: "about"): void;
  (e: "clear"): void;
  (e: "close"): void;
  (e: "account"): void;
}>();

const options = [
  { key: "comboSound", label: "连击和音" },
  { key: "countdownSound", label: "最后 3 秒提示" }
] as const;

function selectTheme(soundTheme: SoundTheme) {
  emit("update", { soundTheme });
  previewSound();
}

function setVolume(event: Event) {
  emit("update", { volume: (event.target as HTMLInputElement).valueAsNumber });
}

onMounted(stopSounds);
onBeforeUnmount(stopSounds);
watch(() => props.inactive, inactive => { if (inactive) stopSounds(); });
</script>

<template>
  <dialog v-dialog-focus
    class="dialog-backdrop"
    :class="{ inactive: props.inactive }"
    role="dialog"
    :aria-modal="props.inactive ? undefined : 'true'"
    :aria-hidden="props.inactive || undefined"
    :inert="props.inactive"
    aria-label="设置"
    @click.self="emit('close')"
    @cancel.prevent="emit('close')"
  >
    <div class="dialog settings-panel">
      <div class="dialog-head">
        <h2>设置</h2>
        <button class="icon-btn" type="button" aria-label="关闭" @click="emit('close')">
          <X :size="20" />
        </button>
      </div>

      <div class="setting-row">
        <div>
          <strong>音效</strong>
          <p>{{ props.settings.sound ? "点按、阶段切换与结算提示" : "已关闭全部游戏音效" }}</p>
        </div>
        <button
          type="button"
          class="switch"
          :class="{ on: props.settings.sound }"
          role="switch"
          aria-label="音效"
          :aria-checked="props.settings.sound"
          @click="emit('update', { sound: !props.settings.sound })"
        >
          <span></span>
        </button>
      </div>

      <section v-if="props.settings.sound" class="audio-options" aria-label="音效设置">
        <div class="audio-row">
          <strong>音效主题</strong>
          <button type="button" class="listen-btn" :disabled="!props.settings.volume" @click="previewSequence">
            <Volume2 :size="16" />试听
          </button>
        </div>
        <div class="audio-themes" role="group" aria-label="音效主题">
          <button v-for="(name, key) in SOUND_THEMES" :key="key" type="button"
            :aria-pressed="props.settings.soundTheme === key" @click="selectTheme(key)">
            {{ name }}
          </button>
        </div>
        <label class="audio-row audio-volume">
          音量
          <input type="range" min="0" max="100" step="1" aria-label="音量" :value="props.settings.volume"
            :aria-valuetext="props.settings.volume + '%'" @input="setVolume" @change="previewSound" />
          <span>{{ props.settings.volume }}%</span>
        </label>
        <div v-for="item in options" :key="item.key" class="audio-row">
          {{ item.label }}
          <button type="button" role="switch" class="switch" :class="{ on: props.settings[item.key] }"
            :aria-label="item.label" :aria-checked="props.settings[item.key]"
            @click="emit('update', { [item.key]: !props.settings[item.key] })">
            <span></span>
          </button>
        </div>
      </section>

      <div class="setting-row">
        <div>
          <strong>震动反馈</strong>
          <p>移动设备上点错时轻微震动</p>
        </div>
        <button
          type="button"
          class="switch"
          :class="{ on: props.settings.haptics }"
          role="switch"
          aria-label="震动反馈"
          :aria-checked="props.settings.haptics"
          @click="emit('update', { haptics: !props.settings.haptics })"
        >
          <span></span>
        </button>
      </div>

      <div class="setting-row danger">
        <div>
          <strong>清理缓存</strong>
          <p>清理本机成绩缓存，保留自建关卡</p>
        </div>
        <button type="button" class="btn danger" @click="emit('clear')"><Trash2 :size="15" />清理</button>
      </div>

      <button v-if="props.localAccount" type="button" class="setting-row setting-link" @click="emit('account')">
        <span class="setting-link-label">
          <span class="account-setting-icon">@</span>
          <span>
            <strong>账号管理</strong>
            <p>{{ props.username || "本地账号" }}</p>
          </span>
        </span>
        <ChevronRight :size="19" />
      </button>

      <button type="button" class="setting-row setting-link" @click="emit('about')">
        <span class="setting-link-label">
          <Info :size="19" />
          <span>
            <strong>关于</strong>
            <p>应用信息与开源项目</p>
          </span>
        </span>
        <ChevronRight :size="19" />
      </button>
    </div>
  </dialog>
</template>
