import '@englishflow/design-tokens/r5.css'
import { createApp, h } from "vue";
import ElementPlus, { ElConfigProvider } from "element-plus";
import zhCn from "element-plus/es/locale/lang/zh-cn";
import en from "element-plus/es/locale/lang/en";
import "element-plus/dist/index.css";
import { router } from "./router";
import { pinia } from "./stores/admin";
import App from "./App.vue";
import "./styles.css";
import "./styles/v2-tokens.css";
import "./styles/v2-console.css";
import "./platform/motion";
import {
  adminI18n,
  adminI18nAdapter,
  adminThemeAdapter,
  adminThemeController,
} from "./platform/v2-foundation";

adminI18nAdapter.restore();
adminThemeController.restore();

// Pagination, dialogs and date pickers follow the language of the console.
const app = createApp({
  render: () => h(ElConfigProvider, { locale: adminI18n.locale.startsWith("en") ? en : zhCn }, () => h(App)),
});
app.use(pinia);
app.use(router);
app.use(ElementPlus);
app.provide("i18n", adminI18nAdapter);
app.provide("theme", adminThemeAdapter);
// Mount immediately so an unavailable Gateway still exposes a visible
// startup state while the guarded initial navigation is restoring a session.
app.mount("#app");
void router.isReady().catch((error) => {
  console.error("[语学星 Admin] 初始路由恢复失败。", error);
});
import "./styles/r5.css";
