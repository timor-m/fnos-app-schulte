<script setup lang="ts">
import { TriangleAlert } from "lucide-vue-next";

withDefaults(
  defineProps<{
    title: string;
    message: string;
    confirmLabel?: string;
    cancelLabel?: string;
    danger?: boolean;
  }>(),
  {
    confirmLabel: "确定",
    cancelLabel: "取消",
    danger: false
  }
);

const emit = defineEmits<{
  (event: "confirm"): void;
  (event: "cancel"): void;
}>();

</script>

<template>
  <dialog v-dialog-focus
    class="dialog-backdrop modal-front"
    role="alertdialog"
    aria-modal="true"
    aria-labelledby="confirm-dialog-title"
    aria-describedby="confirm-dialog-message"
    @click.self="emit('cancel')"
    @cancel.prevent="emit('cancel')"
  >
    <div class="dialog confirm-dialog">
      <span class="confirm-icon" :class="{ danger }" aria-hidden="true">
        <TriangleAlert :size="22" />
      </span>
      <h2 id="confirm-dialog-title">{{ title }}</h2>
      <p id="confirm-dialog-message" class="confirm-message">{{ message }}</p>
      <div class="dialog-actions actions-2">
        <button autofocus type="button" class="btn" @click="emit('cancel')">{{ cancelLabel }}</button>
        <button
          type="button"
          class="btn"
          :class="danger ? 'danger solid' : 'primary'"
          @click="emit('confirm')"
        >
          {{ confirmLabel }}
        </button>
      </div>
    </div>
  </dialog>
</template>
