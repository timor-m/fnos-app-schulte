<script setup lang="ts">
import { ChevronRight, Info, Trash2, X } from "lucide-vue-next";
import type { GameSettings } from "../game/storage";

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
    <div class="dialog">
      <div class="dialog-head">
        <h2>设置</h2>
        <button class="icon-btn" type="button" aria-label="关闭" @click="emit('close')">
          <X :size="20" />
        </button>
      </div>

      <div class="setting-row">
        <div>
          <strong>音效</strong>
          <p>点按与通关时播放提示音</p>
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
          <p>清理本机保存的成绩、进度与解锁记录</p>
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
