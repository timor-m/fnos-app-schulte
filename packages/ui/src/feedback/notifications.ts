import { computed, ref } from "vue";
import { requestFeedback, type FeedbackTicket } from "./client";

const storageKey = "schulte:feedback-seen";
const seen = ref<Record<string, number>>({});
try {
  const value = JSON.parse(localStorage.getItem(storageKey) || "{}");
  if (value && typeof value === "object" && !Array.isArray(value)) seen.value = value;
} catch { /* Keep the session's read state when storage is unavailable. */ }
const tickets = ref(new Map<string, FeedbackTicket>());
export const unreadFeedback = computed(() => [...tickets.value.values()].filter(hasUnreadFeedback));

export function hasUnreadFeedback(ticket: FeedbackTicket) {
  return ticket.version > 1 && ticket.version > (seen.value[ticket.number] || 0);
}

export function updateFeedbackTickets(items: FeedbackTicket[]) {
  for (const ticket of items) {
    if (ticket.version >= (tickets.value.get(ticket.number)?.version || 0)) tickets.value.set(ticket.number, ticket);
  }
}

export function rememberFeedback(ticket: FeedbackTicket) {
  updateFeedbackTickets([ticket]);
  seen.value[ticket.number] = Math.max(ticket.version, seen.value[ticket.number] || 0);
  try { localStorage.setItem(storageKey, JSON.stringify(seen.value)); } catch { /* Keep in memory. */ }
}

export async function loadFeedbackNotifications() {
  let loaded = 0;
  for (let page = 1; ; page++) {
    const { items, total } = await requestFeedback<{ items: FeedbackTicket[]; total: number }>("tickets?page=" + page + "&pageSize=50");
    updateFeedbackTickets(items);
    loaded += items.length;
    if (!items.length || loaded >= total) break;
  }
}
