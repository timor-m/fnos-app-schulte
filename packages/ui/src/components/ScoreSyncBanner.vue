<script setup lang="ts">
import { LoaderCircle, TriangleAlert } from "lucide-vue-next";
import type { ScoreSyncStatus } from "../game/api";

defineProps<{ syncStatus: ScoreSyncStatus; syncError?: string }>();
const emit = defineEmits<{ (e: "retry-sync"): void }>();
</script>

<template>
  <div v-if="syncStatus !== 'synced'" class="sync-banner" :class="syncStatus" role="status">
    <LoaderCircle v-if="syncStatus === 'sending'" :size="17" class="sync-spin" />
    <TriangleAlert v-else :size="17" />
    <div class="sync-banner-text">
      <template v-if="syncStatus === 'sending'">
        <strong>正在同步成绩…</strong>
      </template>
      <template v-else-if="syncStatus === 'rejected'">
        <strong>成绩未能保存</strong>
        <small>{{ syncError || "本次成绩超出可记录范围" }}</small>
      </template>
      <template v-else-if="syncStatus === 'pending'">
        <strong>成绩已保存在本机</strong>
        <small>{{ syncError || "联网后自动同步到家庭排行榜" }}</small>
      </template>
      <template v-else>
        <strong>成绩尚未保存</strong>
        <small>{{ syncError || "请保持页面打开并重试" }}</small>
      </template>
    </div>
    <button v-if="syncStatus === 'pending' || syncStatus === 'unsaved'" class="btn" type="button" @click="emit('retry-sync')">重试同步</button>
  </div>
</template>
