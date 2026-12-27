<script setup lang="ts">
import { computed, nextTick, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { consoleText } from '@englishflow/i18n/r5'
import { authLocale, authT } from "../auth/i18n";
import { loginFailure } from "../domain/content-release";
import { safeAdminReturnTo } from "../auth/gateway-auth";
import { useAdminStore } from "../stores/admin";
import { adminPages, canOpenAdminPage, ui } from "../platform/experience";
import AdminIcon from "../components/AdminIcon.vue";
import AdminPreferences from "../components/AdminPreferences.vue";
import AdminLocaleSwitcher from "../components/AdminLocaleSwitcher.vue";
const route = useRoute();
const text = computed(() => consoleText(authLocale.value));
const router = useRouter();
const session = useAdminStore();
const identifier = ref("");
const password = ref("");
const showPassword = ref(false);
const capsLock = ref(false);
const submitting = ref(false);
const attempted = ref(false);
const errorMessage = ref<string | null>(null);
const accountInput = ref<HTMLInputElement | null>(null);
const passwordInput = ref<HTMLInputElement | null>(null);
const returnTo = computed(() => safeAdminReturnTo(route.query.redirect));
async function submit() {
  if (submitting.value) return;
  attempted.value = true;
  errorMessage.value = null;
  if (!identifier.value.trim() || !password.value) {
    await nextTick();
    (!identifier.value.trim()
      ? accountInput.value
      : passwordInput.value
    )?.focus();
    return;
  }
  submitting.value = true;
  session.setReturnTo(returnTo.value);
  try {
    const ok = await session.login(identifier.value, password.value);
    if (!ok) {
      errorMessage.value = text.value[loginFailure(session.loginErrorStatus, session.lastError ?? '')];
      return;
    }
    const target = session.consumeReturnTo();
    const targetPage = adminPages.find(
      (page) => page.path === target.split("?")[0],
    );
    await router.replace(
      targetPage && session.can(targetPage.permission)
        ? target
        : (adminPages.find((page) => canOpenAdminPage(page, session))?.path ??
            "/forbidden"),
    );
  } catch {
    errorMessage.value = text.value.loginUnavailable;
  } finally {
    submitting.value = false;
    password.value = "";
    showPassword.value = false;
  }
}
</script>
<template>
  <main class="login-page">
    <header class="login-topbar">
      <div class="admin-brand">
        <span class="admin-brand__mark"
          ><AdminIcon name="spark" :size="24" /></span
        ><span
          ><strong>{{ ui("brand") }}</strong
          ><small>{{ ui("workspace") }}</small></span
        >
      </div>
      <div class="admin-header__actions">
        <AdminPreferences /><AdminLocaleSwitcher />
      </div>
    </header>
    <div class="login-layout">
      <section class="login-story">
        <div class="login-lockup"><img src="/r5/logo.png" alt="" width="54" /><strong>{{ ui("brand") }}<small>PhraseStar</small></strong></div>
        <h2>{{ text.title }}</h2>
        <p>{{ text.description }}</p>
      </section>
      <section class="login-form-panel">
        <form
          class="login-card"
          novalidate
          :aria-busy="submitting"
          @submit.prevent="submit"
        >
          <span class="admin-header__eyebrow">{{ ui("workspace") }}</span>
          <h1>{{ text.login }}</h1>
          <p class="login-description">{{ text.access }}</p>
          <p
            v-if="route.query.reason === 'expired'"
            class="login-status"
            role="status"
          >
            {{ ui("login.expired") }}
          </p>
          <label class="admin-login-field"
            ><span>{{ authT("login.identifier") }}</span
            ><input
              ref="accountInput"
              v-model="identifier"
              name="identifier"
              type="text"
              autocomplete="username"
              :placeholder="authT('login.identifierPlaceholder')"
              :disabled="submitting"
              :aria-invalid="attempted && !identifier.trim()"
              :aria-describedby="
                attempted && !identifier.trim() ? 'account-error' : undefined
              "
            /><small
              v-if="attempted && !identifier.trim()"
              id="account-error"
              class="field-error"
              >{{ ui("login.accountRequired") }}</small
            ></label
          >
          <div class="admin-login-field">
            <label for="admin-password">{{ authT("login.password") }}</label>
            <div class="password-input">
              <input
                id="admin-password"
                ref="passwordInput"
                v-model="password"
                name="password"
                :type="showPassword ? 'text' : 'password'"
                autocomplete="current-password"
                :placeholder="authT('login.passwordPlaceholder')"
                :disabled="submitting"
                :aria-invalid="attempted && !password && !errorMessage"
                @keydown="capsLock = $event.getModifierState('CapsLock')"
                @keyup="capsLock = $event.getModifierState('CapsLock')"
              /><button
                type="button"
                :aria-label="ui(showPassword ? 'login.hide' : 'login.show')"
                :aria-pressed="showPassword"
                :disabled="submitting"
                @click="showPassword = !showPassword"
              >
                {{ ui(showPassword ? "login.hide" : "login.show") }}
              </button>
            </div>
            <small
              v-if="attempted && !password && !errorMessage"
              class="field-error"
              >{{ ui("login.passwordRequired") }}</small
            ><small v-if="capsLock" class="muted">{{ ui("login.caps") }}</small>
          </div>

          <p v-if="errorMessage" data-login-enumeration class="login-status" role="alert">
            {{ errorMessage }}
          </p>
          <button class="login-submit" type="submit" :disabled="submitting">
            <span>{{
              submitting ? authT("login.submitting") : authT("login.start")
            }}</span
            ><AdminIcon name="arrow" :size="20" />
          </button>
          <details class="login-help"><summary>{{ text.help }}</summary><p>{{ text.helpDetail }}</p></details>
          <div class="login-security">
            <AdminIcon name="shield" :size="16" />{{ ui("login.secure") }}
          </div>
        </form>
      </section>
    </div>
    <footer class="login-footer">
      {{ ui("brand") }} · {{ ui("login.eyebrow") }}
    </footer>
  </main>
</template>

<style scoped>
/* A stacked layout crops the bright centre of the illustration behind the heading. */
@media (max-width: 900px) {
  .login-page .login-story { isolation: isolate; }
  .login-page .login-story::before {
    content: "";
    position: absolute;
    inset: 0;
    display: block;
    z-index: -1;
    background: linear-gradient(105deg, var(--r5-night) 0%, color-mix(in srgb, var(--r5-night) 66%, transparent) 58%, transparent 100%);
  }
  .login-page .login-topbar { height: auto; min-height: 0; }
}
@media (max-width: 440px) {
  .login-page .login-story { padding: 18px; }
  .login-page .login-lockup { min-height: 44px; gap: 8px; font-size: 18px; }
  .login-lockup img { width: 36px; height: 36px; }
  .login-lockup small { font-size: 12px; }
  .login-page .login-story h2 { margin-top: 22px; font-size: 22px; }
  .login-page .login-story p { font-size: 16px; }
}
</style>
