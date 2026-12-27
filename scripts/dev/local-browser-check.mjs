// L46. Browser checks run in fresh profiles on the four fixed local origins.
// Screenshots are deliberately limited to anonymous screens.
import { chromium } from 'playwright';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID, X509Certificate } from 'node:crypto';
import { localCertificate } from './local-iam.mjs';
import { localBrowserContext, loginUrl as authUrl } from './local-browser-policy.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const { host, services } = JSON.parse(readFileSync(join(root, 'config/local-ports.json'), 'utf8'));
const ports = {
  web: services['learner-web-dev'].port,
  admin: services['admin-web-dev'].port,
  site: services['official-site-dev'].port,
  mobile: services['mobile-h5-dev'].port,
};
const options = process.argv.slice(2);
if (options.some(arg => !['--login', '--admin', '--only-login', '--only-limits'].includes(arg))) throw new Error('Unknown browser check option');
if (host !== '127.0.0.1') throw new Error('Local browser checks require loopback');
const origin = app => 'http://' + host + ':' + ports[app];
const authPath = app => app === 'mobile' ? '/#/pages/login/login' : '/login';
const storage = join(root, '.runtime', 'local-browser');
mkdirSync(storage, { recursive: true });
const output = mkdtempSync(join(storage, 'check-'));
const observations = [];
const failures = [];
const certificate = new X509Certificate(localCertificate());
const pin = createHash('sha256').update(certificate.publicKey.export({ format: 'der', type: 'spki' })).digest('base64');
const browser = await chromium.launch({ channel: process.env.PHRASESTAR_BROWSER ?? 'msedge', headless: true,
  args: ['--ignore-certificate-errors-spki-list=' + pin] });

function verify(ok, check) {
  if (!ok) throw new Error(check);
}

async function scenario(name, task) {
  const row = { name, errors: 0, warnings: 0, failedAssets: 0, blocked: 0 };
  const context = await localBrowserContext(browser, origin(name.split('-')[0]), {
    viewport: { width: name === 'mobile-session' ? 390 : 1280, height: 860 },
    reducedMotion: name.endsWith('high-contrast') ? 'reduce' : 'no-preference',
  }, () => row.blocked++);
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', () => row.errors++);
  page.on('console', entry => {
    if (name.endsWith('-limit') && entry.type() === 'error' && entry.location().url === authUrl
        && /Failed to load resource: .*429/.test(entry.text())) {
      row.expectedThrottleErrors = (row.expectedThrottleErrors ?? 0) + 1;
      return;
    }
    if (entry.type() === 'error') row.errors++;
    if (entry.type() === 'warning') row.warnings++;
  });
  page.on('response', response => {
    if (response.status() >= 400 && ['image','font','stylesheet','script'].includes(response.request().resourceType())) row.failedAssets++;
  });
  try {
    await task(page, row);
    verify(row.blocked === 0, 'unexpected network request blocked');
    verify(!row.errors && !row.failedAssets, 'console or resource error');
    row.ok = true;
  } catch (error) {
    row.ok = false;
    // Never include Playwright's call log, DOM, URL parameters or field values in the report.
    row.failure = /^[a-zA-Z -]{1,64}$/.test(error.message) ? error.message : error.name;
    failures.push(name);
  } finally {
    observations.push(row);
    console.log(JSON.stringify(row));
    await context.close();
  }
}

async function preferences(page, app, locale, theme) {
  if (app !== 'admin') return;
  // Exercise the actual preferences menu. Rows are ordered Light/Dark/System/Contrast.
  const menu = page.locator('.el-dropdown-menu:visible .el-dropdown-menu__item');
  const visibleMenu = page.locator('.el-dropdown-menu:visible');
  await page.locator('.admin-icon-button:not(.admin-locale-button)').first().click();
  await menu.nth({ light: 0, dark: 1, 'high-contrast': 3 }[theme]).click();
  await visibleMenu.waitFor({ state: 'hidden' });
  if (locale === 'en-US') {
    await page.locator('.admin-locale-button').click();
    await menu.nth(1).click();
    await visibleMenu.waitFor({ state: 'hidden' });
    await page.locator('.admin-locale-tag').filter({ hasText: 'en-US' }).waitFor();
  }
}

async function keyboard(page, app) {
  if (app === 'site') {
    const choices = page.locator('#quick-trial .options button');
    await choices.first().press('Enter');
    await page.locator('#quick-trial .feedback [data-state=wrong]').waitFor();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await page.locator('#quick-trial .feedback [data-state=right]').waitFor();
    return;
  }
  const identifier = page.locator('input[name=identifier]:visible').first();
  const password = page.locator('input[name=password]:visible').first();
  await identifier.focus();
  await page.keyboard.press('Tab');
  verify(await password.evaluate(el => document.activeElement === el), 'password tab order');
  await page.locator(app === 'mobile' ? '.login-submit' : 'button[type=submit]').first().press('Enter');
  await page.locator('input[name=identifier][aria-invalid=true]:visible').first().waitFor();
  await page.waitForFunction(() => document.activeElement?.getAttribute('name') === 'identifier');
}

async function anonymous(app, locale, theme) {
  const name = [app, locale, theme].join('-');
  return scenario(name, async (page, row) => {
    const path = app === 'site' ? '/?locale=' + locale + '&theme=' + theme
      : authPath(app) + (app === 'admin' ? '' : '?uiLocale=' + locale + '&theme=' + theme);
    const response = await page.goto(origin(app) + path);
    verify(response?.status() === 200 && new URL(page.url()).origin === origin(app), 'entry not served');
    await page.locator(app === 'site' ? '#quick-trial .options button' : 'input[name=identifier]:visible').first().waitFor();
    await preferences(page, app, locale, theme);
    await page.waitForLoadState('networkidle');
    row.theme = await page.locator('html').getAttribute('data-theme');
    row.locale = app === 'admin' ? (await page.locator('.admin-locale-tag').innerText()).trim()
      : await page.locator('html').getAttribute(app === 'site' ? 'data-ui-locale' : 'lang');
    row.language = await page.locator('html').getAttribute('lang');
    verify(row.theme === theme && row.locale === locale, 'theme or locale mismatch');
    // Official English preview intentionally falls back to Chinese copy.
    verify(row.language === (app === 'site' ? 'zh-CN' : locale), 'document language mismatch');
    if (app === 'admin') {
      verify(await page.locator('html').getAttribute('data-content-locale') === 'en-US', 'content locale was overwritten');
      verify((await page.locator('.login-card h1').innerText()).trim()
        === (locale === 'en-US' ? 'Sign in to the console' : '登录管理后台'), 'login heading not translated');
    }
    verify(Boolean(await page.title()), 'missing title');
    verify((await page.locator('body').innerText()).trim().length >= 25, 'no meaningful content');
    verify(!await page.locator('vite-error-overlay,webpack-dev-server-client-overlay').count(), 'framework overlay');
    row.widths = [];
    for (const width of [1280, 820, 390, 320]) {
      await page.setViewportSize({ width, height: 860 });
      await page.evaluate(async () => {
        await document.fonts.ready;
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      });
      const excess = await page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - window.innerWidth));
      if (app === 'admin' && width <= 900) {
        const intersects = await page.evaluate(() => {
          const brand = document.querySelector('.login-lockup strong').getBoundingClientRect();
          const tools = document.querySelector('.login-topbar').getBoundingClientRect();
          return brand.right > tools.left && brand.top < tools.bottom;
        });
        verify(!intersects, 'locale switch obscures brand');
      }
      row.widths.push({ width, excess });
      await page.screenshot({ path: join(output, name + '-' + width + '.png'), animations: 'disabled' });
      verify(excess <= 1, 'horizontal overflow');
    }
    await keyboard(page, app);
    row.keyboard = true;
    await page.reload();
    await page.waitForLoadState('networkidle');
    row.persisted = await page.locator('html').getAttribute('data-theme') === theme
      && (app !== 'admin' || ((await page.locator('.admin-locale-tag').innerText()).trim() === locale
        && await page.locator('html').getAttribute('lang') === locale
        && (await page.locator('.login-card h1').innerText()).trim()
          === (locale === 'en-US' ? 'Sign in to the console' : '登录管理后台')));
    verify(row.persisted, 'preference lost on refresh');
  });
}

/** An intercepted response exercises the pending and rate-limited UI without locking out a user. */
async function throttle(app) {
  return scenario(app + '-limit', async (page, row) => {
    const mobile = app === 'mobile';
    await page.setViewportSize({ width: mobile ? 390 : 1280, height: 860 });
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    let posts = 0;
    await page.route(authUrl, async route => {
      posts++;
      await pending;
      await route.fulfill({ status: 429, headers: {
        'Access-Control-Allow-Origin': origin(app), 'Access-Control-Allow-Credentials': 'true',
        'Retry-After': '1',
      }, json: { error: { code: 'RATE_LIMITED' } } });
    });
    try {
      await page.goto(origin(app) + authPath(app));
      await page.locator('input[name=identifier]:visible').first().fill('limit@local.invalid');
      await page.locator('input[name=password]:visible').first().fill(randomUUID());
      const submit = page.locator(mobile ? '.login-submit' : 'button[type=submit]').first();
      await Promise.all([page.waitForRequest(authUrl), submit.click()]);
      await page.locator('[aria-busy=true]').first().waitFor();
      row.pending = true;
      release();
      await page.locator(mobile ? '[data-notice]' : app === 'admin' ? '[data-login-enumeration]' : '#login-status')
        .filter({ hasText: /频繁|次数过多/ }).first().waitFor();
      verify(posts === 1 && await submit.isEnabled() && page.url().includes('login'), 'login retry unavailable');
      row.retryEnabled = true;
    } finally { release(); }
  });
}

async function catalogue() {
  return scenario('site-catalogue', async (page, row) => {
    await page.goto(origin('site') + '/courses');
    await page.waitForLoadState('networkidle');
    const empty = page.locator('.list .status[data-state=empty]');
    const published = page.locator('#published-courses-title');
    verify(await empty.isVisible() || await published.isVisible(), 'public catalogue unavailable');
    row.live = await empty.isVisible() ? 'empty' : 'published';
    await page.screenshot({ path: join(output, 'site-catalogue.png') });
  });
}

async function authenticate(app) {
  return scenario(app + '-session', async (page, row) => {
    const admin = app === 'admin', mobile = app === 'mobile';
    const fixture = admin ? 'editor' : 'learner45';
    const values = JSON.parse(readFileSync(join(root, '.runtime', 'local-accounts', fixture + '.json'), 'utf8'));
    verify(values.identifier?.startsWith('lab-' + fixture + '-') && values.identifier.endsWith('@local.invalid')
      && typeof values.password === 'string' && values.password.length >= 20, 'synthetic fixture required');
    const login = origin(app) + authPath(app);
    await page.goto(login);
    const identifier = page.locator('input[name=identifier]:visible').first();
    await identifier.waitFor();
    verify(new URL(page.url()).origin === origin(app), 'unexpected login origin');
    await identifier.fill(values.identifier);
    await page.locator('input[name=password]:visible').first().fill(values.password);
    const [signed] = await Promise.all([
      page.waitForResponse(r => r.url() === authUrl && r.request().method() === 'POST'),
      page.locator(mobile ? '.login-submit' : 'button[type=submit]').first().click(),
    ]);
    row.auth = signed.status();
    verify(signed.ok(), 'login rejected');
    try {
      await page.waitForFunction(() => !location.href.includes('/login'));
      await page.waitForLoadState('networkidle');
      verify(Boolean(await page.title()) && (await page.locator('body').innerText()).trim().length > 15, 'missing signed-in content');
      row.landing = mobile ? new URL(page.url()).hash.split('?')[0] : new URL(page.url()).pathname;
      verify(!row.landing.includes('forbidden'), 'unexpected denied access');
      if (admin) await page.locator('.admin-aside .text-button').last().waitFor();
      if (mobile) {
        await page.goto(origin(app) + '/#/pages/b10-report/b10-report');
        await page.locator('[data-mistake-item="266001"]').waitFor();
        verify(await page.locator('[data-mistake-item="266001"] [data-start-verified-repair]').count() === 0, 'missing variant offered');
        row.unavailableRepairSuppressed = true;
      }
    } finally {
      if (admin) {
        await page.locator('.admin-aside .text-button').last().click();
      } else if (mobile) {
        await page.goto(origin(app) + '/#/pages/profile/profile');
        await page.locator('.profile-logout').click();
      } else {
        await page.goto(origin(app) + '/forbidden');
      }
      const selector = admin ? '.el-message-box__btns .el-button--primary' : mobile ? '.profile-danger' : '.v2-forbidden-actions button';
      const [signedOut] = await Promise.all([
        page.waitForResponse(r => r.url().endsWith('/auth/logout') && r.request().method() === 'POST'),
        page.locator(selector).first().click(),
      ]);
      row.logout = signedOut.status();
      verify(signedOut.ok(), 'logout failed');
    }
  });
}

try {
  if (!options.includes('--only-login') && !options.includes('--only-limits')) {
    for (const locale of ['zh-CN', 'en-US']) {
      for (const theme of ['light', 'dark', 'high-contrast']) {
        await Promise.all(Object.keys(ports).map(app => anonymous(app, locale, theme)));
      }
    }
    await catalogue();
  }
  if (!options.includes('--only-login')) await Promise.all(['web', 'mobile', 'admin'].map(throttle));
  if (options.includes('--admin')) await authenticate('admin');
  if (options.includes('--login')) {
    await authenticate('web');
    await authenticate('mobile');
  }
} finally {
  await browser.close();
  const summary = { result: observations.length && !failures.length ? 'PASS' : 'FAIL', failures, observations };
  writeFileSync(join(output, 'checks.json'), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify({ result: summary.result, count: observations.length, failures, output }));
  if (summary.result !== 'PASS') process.exitCode = 1;
}
