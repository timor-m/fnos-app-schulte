<script setup lang="ts">
import { onMounted, ref } from "vue";
import { KeyRound, LogOut, UserPlus, X } from "lucide-vue-next";
import ConfirmDialog from "./ConfirmDialog.vue";
import { changePassword, createAccount, deleteAccount, fetchAccounts, resetAccount, logout, type LocalAccount } from "../game/api";
const props = defineProps<{ isAdmin: boolean; username?: string | null }>();
const emit = defineEmits<{ (e: "close"): void; (e: "logout", passwordChanged: boolean): void }>();
const password = ref("");
const username = ref("");
const accounts = ref<LocalAccount[]>([]);
const message = ref("");
const busy = ref(false);
const deletingUid = ref<string | null>(null);

async function loadAccounts() {
  const result = await fetchAccounts();
  if (result) accounts.value = result;
  else message.value = "账号列表加载失败，请重试";
}
onMounted(() => { if (props.isAdmin) void loadAccounts(); });

async function run(action: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  message.value = "";
  try { await action(); }
  catch { message.value = "服务暂时不可用，请重试"; }
  finally { busy.value = false; }
}

async function savePassword() {
  const result = await changePassword(password.value);
  if (result.ok) emit("logout", true);
  else message.value = result.message || "密码更新失败";
}
async function add() {
  if (!await createAccount(username.value)) { message.value = "创建失败，请检查用户名是否已存在或符合格式"; return; }
  username.value = "";
  message.value = "账号已创建，临时密码为 admin";
  await loadAccounts();
}
async function reset(uid: string) {
  if (!await resetAccount(uid)) { message.value = "重置失败"; return; }
  message.value = "已重置为临时密码 admin";
  await loadAccounts();
}
async function remove() {
  if (!deletingUid.value) return;
  const result = await deleteAccount(deletingUid.value);
  deletingUid.value = null;
  message.value = result.ok ? "账号已删除" : result.message || "删除失败";
  if (result.ok) await loadAccounts();
}
async function signOut() {
  await logout();
  emit("logout", false);
}
</script>
<template>
  <dialog v-dialog-focus class="dialog-backdrop" role="dialog" aria-modal="true" aria-label="账号安全" @cancel.prevent="emit('close')" @click.self="emit('close')">
    <div class="dialog account-dialog">
      <div class="dialog-head">
        <div class="account-title"><span class="account-title-icon"><KeyRound :size="17" /></span><h2>账号安全</h2></div>
        <button class="icon-btn" type="button" aria-label="关闭" @click="emit('close')"><X :size="18" /></button>
      </div>
      <div class="account-current">
        <div class="account-current-user"><span>当前账号</span><strong>{{ props.username || "本地账号" }}</strong></div>
        <button class="btn ghost account-logout" type="button" :disabled="busy" @click="run(signOut)"><LogOut :size="14" />退出登录</button>
      </div>
      <section class="account-section">
        <div class="account-section-head"><h3>修改密码</h3><span>至少 8 位</span></div>
        <form class="account-form" @submit.prevent="run(savePassword)">
          <label><span class="sr-only">新密码</span><input v-model="password" type="password" minlength="8" maxlength="128" placeholder="输入新密码" autocomplete="new-password" required /></label>
          <button class="btn primary" type="submit" :disabled="busy">更新密码</button>
        </form>
      </section>
      <section v-if="props.isAdmin" class="account-section">
        <div class="account-section-head"><h3>用户列表</h3><span>{{ accounts.length }} 个账号</span></div>
        <form class="account-form" @submit.prevent="run(add)">
          <label><span class="sr-only">新增用户名</span><input v-model="username" minlength="3" maxlength="64" placeholder="3-64 位用户名" autocomplete="off" required /></label>
          <button class="btn primary" type="submit" :disabled="busy"><UserPlus :size="14" />新增账号</button>
        </form>
        <div class="account-list">
          <table class="account-table" aria-label="本地用户列表">
            <thead><tr><th scope="col">用户名</th><th scope="col">角色</th><th scope="col">操作</th></tr></thead>
            <tbody>
              <tr v-for="account in accounts" :key="account.uid">
                <td><strong class="account-name" :title="account.username">{{ account.username }}</strong><small v-if="account.mustChangePassword" class="account-pending">待改密</small></td>
                <td><span class="account-role" :class="{ admin: account.uid === 'local-admin' }">{{ account.uid === 'local-admin' ? '管理员' : '普通用户' }}</span></td>
                <td>
                  <span v-if="account.uid === 'local-admin'" class="account-protected">—</span>
                  <div v-else class="account-item-actions">
                    <button class="btn ghost" type="button" :aria-label="`重置 ${account.username} 的密码`" :disabled="busy" @click="run(() => reset(account.uid))">重置</button>
                    <button class="btn danger" type="button" :aria-label="`删除账号 ${account.username}`" :disabled="busy" @click="deletingUid = account.uid">删除</button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
      <p v-if="message" class="account-message" role="status">{{ message }}</p>
      <ConfirmDialog v-if="deletingUid" title="删除本地账号？" message="该账号的登录会话、成绩和排行榜记录都会被永久删除。" confirm-label="删除账号" danger @confirm="run(remove)" @cancel="deletingUid = null" />
    </div>
  </dialog>
</template>
