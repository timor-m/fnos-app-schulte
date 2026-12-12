import type { ObjectDirective } from "vue";

function keepFocus(event: KeyboardEvent) {
  if (event.key === "Escape") event.stopPropagation();
  if (event.key !== "Tab") return;
  const panel = event.currentTarget as HTMLDialogElement;
  const controls = Array.from(panel.querySelectorAll<HTMLElement>(
    'button:enabled, a[href], input:enabled, select:enabled, textarea:enabled, [tabindex="0"]'
  )).filter(el => el.getClientRects().length && el.closest("dialog") === panel);
  const first = controls[0];
  const last = controls[controls.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last?.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first?.focus();
  }
}

export const dialogFocus: ObjectDirective<HTMLDialogElement> = {
  mounted(panel) {
    panel.showModal();
    panel.addEventListener("keydown", keepFocus);
    // Vue owns dialog visibility, including results that require an explicit choice.
    panel.addEventListener("cancel", preventNativeClose);
  },
  beforeUnmount(panel) {
    panel.removeEventListener("keydown", keepFocus);
    panel.removeEventListener("cancel", preventNativeClose);
    panel.close();
  }
};

function preventNativeClose(event: Event) {
  event.preventDefault();
}
