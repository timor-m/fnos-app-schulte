<script setup lang="ts">
import { nextTick, onMounted, ref } from "vue";
import { Check, Copy, X } from "lucide-vue-next";

const props = defineProps<{ url: string }>();
const emit = defineEmits<{
  (event: "close"): void;
}>();

const linkInput = ref<HTMLInputElement | null>(null);
const copied = ref(false);

function selectLink() {
  linkInput.value?.focus();
  linkInput.value?.select();
}

async function copyLink() {
  try {
    await navigator.clipboard.writeText(props.url);
    copied.value = true;
  } catch {
    selectLink();
  }
}

onMounted(async () => {
  await nextTick();
  selectLink();
});
</script>

<template>
  <dialog v-dialog-focus
    class="dialog-backdrop modal-front"
    role="dialog"
    aria-modal="true"
    aria-labelledby="copy-link-title"
    @click.self="emit('close')"
    @cancel.prevent="emit('close')"
  >
    <div class="dialog copy-link-dialog">
      <div class="dialog-head">
        <h2 id="copy-link-title">分享链接</h2>
        <button class="icon-btn" type="button" aria-label="关闭" @click="emit('close')">
          <X :size="20" />
        </button>
      </div>
      <input
        ref="linkInput"
        class="copy-link-input mono"
        type="text"
        readonly
        :value="url"
        aria-label="分享链接"
        @focus="selectLink"
      />
      <div class="dialog-actions">
        <button type="button" class="btn primary" @click="copyLink">
          <Check v-if="copied" :size="16" />
          <Copy v-else :size="16" />
          {{ copied ? "已复制" : "复制链接" }}
        </button>
      </div>
    </div>
  </dialog>
</template>
