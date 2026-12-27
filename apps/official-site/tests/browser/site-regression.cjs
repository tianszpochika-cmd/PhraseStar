/*
 * Browser regression for the official site. Start the site on its registered port, then run:
 *   node apps/official-site/tests/browser/site-regression.cjs
 * Set OFFICIAL_SITE_SCREENSHOTS to a folder to keep full-page screenshots.
 *
 * Failed and empty projections below are fixtures. They verify rendered behaviour,
 * not Gateway, IAM or business acceptance.
 */
const assert = require('node:assert/strict');
const { mkdirSync } = require('node:fs');
const { join } = require('node:path');
const { chromium } = require('playwright');

const origin = process.env.OFFICIAL_SITE_URL || 'http://127.0.0.1:18182';
const shots = process.env.OFFICIAL_SITE_SCREENSHOTS;
const pages = ['/', '/courses', '/courses/daily-words', '/courses/clear-grammar', '/courses/reading', '/courses/listening', '/courses/speaking',
  '/courses/writing', '/method', '/download', '/start', '/pricing', '/help', '/about', '/announcements', '/status', '/privacy', '/terms', '/minors', '/compliance'];
let failed = 0;

function projection(state, facetName) {
  const facet = (value) => ({ state: value, updatedAt: null, errorCode: value === 'error' ? 'UI_TEST_ERROR' : null, stale: false });
  return JSON.stringify({
    projection: {
      schemaVersion: 'public-site-v1', uiLocale: 'zh-CN', contentLocale: 'en-US', generatedAt: null,
      courses: [], pricingPlans: [], skus: [], campaigns: [], downloadChannels: [], announcements: [], complianceNotices: [],
    },
    state: 'empty', stale: false, source: 'memory-cache', errorCode: null,
    facets: Object.fromEntries(['courses', 'pricing', 'download', 'announcements', 'compliance'].map((key) => [key, facet(key === facetName ? state : 'empty')])),
    commerceState: 'empty', commerceErrorCode: null,
  });
}

(async () => {
  const browser = await chromium.launch();
  async function check(name, width, run, options = {}) {
    const context = await browser.newContext({ viewport: { width, height: width < 768 ? 844 : 900 }, reducedMotion: 'reduce', ...options });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    try {
      await run(page, (path) => page.goto(origin + path, { waitUntil: 'networkidle' }));
      assert.deepEqual(errors, [], 'unexpected browser errors');
      console.log(`PASS ${name} (${width})`);
    } catch (error) {
      failed += 1;
      console.error(`FAIL ${name} (${width}): ${error.message}`);
    } finally {
      await context.close();
    }
  }
  const focused = (locator) => locator.evaluate((element) => element === document.activeElement);

  for (const theme of ['light', 'dark', 'high-contrast']) {
    for (const width of theme === 'light' ? [320, 390, 834, 1440] : [390, 1440]) {
      await check(`${theme} pages fit, keep one title and reachable targets`, width, async (page, go) => {
        const problems = [];
        for (const path of pages) {
          await go(`${path}?theme=${theme}`);
          assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), theme, `${path} theme`);
          const layout = await page.evaluate(() => ({
            titles: document.querySelectorAll('h1').length,
            overflow: document.documentElement.scrollWidth - innerWidth,
            small: [...document.querySelectorAll('header a, header button, main button, main .btn')]
              .map((element) => [element.textContent.trim(), element.getBoundingClientRect()])
              .filter(([, box]) => box.width && (box.height < 43.5 || box.width < 43.5))
              .map(([text, box]) => `${text} ${Math.round(box.width)}x${Math.round(box.height)}`),
            clipped: [...document.querySelectorAll('main button, main .btn')]
              .filter((element) => element.scrollWidth > element.clientWidth + 1).map((element) => element.textContent.trim()),
          }));
          if (layout.titles !== 1) problems.push(`${path}: ${layout.titles} h1`);
          if (layout.overflow > 0) problems.push(`${path}: overflows by ${layout.overflow}`);
          if (layout.small.length) problems.push(`${path}: small targets ${layout.small}`);
          if (layout.clipped.length) problems.push(`${path}: clipped labels ${layout.clipped}`);
          if (shots) {
            mkdirSync(shots, { recursive: true });
            await page.screenshot({ path: join(shots, `${theme}-${width}${path.replaceAll('/', '_')}.png`), fullPage: true });
          }
        }
        assert.deepEqual(problems, []);
      });
    }
  }

  for (const width of [320, 390]) {
    await check('learning steps can be explored without swiping', width, async (page, go) => {
      await go('/method');
      const list = page.locator('.steps ol');
      const nav = page.locator('.step-nav');
      const previous = nav.getByRole('button', { name: '上一步' });
      const next = nav.getByRole('button', { name: '下一步' });
      await previous.waitFor();
      assert.equal(await previous.getAttribute('aria-disabled'), 'true');
      await next.focus();
      for (const step of [2, 3, 4]) {
        await page.keyboard.press('Enter');
        await nav.getByRole('status').filter({ hasText: step + ' / 4' }).waitFor();
      }
      assert.equal(await next.getAttribute('aria-disabled'), 'true');
      assert.equal(await list.evaluate(el => el.scrollLeft + el.clientWidth >= el.scrollWidth - 1), true);
      await previous.click();
      await nav.getByRole('status').filter({ hasText: '3 / 4' }).waitFor();
      assert.equal(await focused(previous), true);
    });
  }

  for (const width of [390, 1440]) {
    await check('home trial: wrong, right, second sentence and focus', width, async (page, go) => {
      await go('/');
      const trial = page.locator('#quick-trial');
      await trial.getByRole('button', { name: 'read', exact: true }).click();
      assert.match(await trial.getByRole('status').innerText(), /再想想/);
      await trial.getByRole('button', { name: 'reading' }).click();
      assert.match(await trial.getByRole('status').innerText(), /答对了/);
      assert.match(await trial.innerText(), /I enjoy reading on weekends\./);
      await trial.getByRole('button', { name: '换一句' }).click();
      assert.match(await trial.innerText(), /They enjoy ___ together\./);
      assert.equal(await focused(trial.getByRole('button', { name: 'sing', exact: true })), true);
    });
    await check('grammar sample explains the answer and restarts', width, async (page, go) => {
      await go('/courses/clear-grammar');
      await page.getByRole('button', { name: 'go', exact: true }).click();
      assert.match(await page.locator('.note').innerText(), /再想想/);
      await page.getByRole('button', { name: 'goes' }).click();
      assert.equal(await page.locator('.sentence').innerText(), 'She goes to school every day.');
      await page.getByRole('button', { name: '再试一题' }).click();
      assert.match(await page.locator('.sentence').innerText(), /___/);
    });
    await check('chosen minutes and campaign reach registration, private parameters do not', width, async (page, go) => {
      await go('/?utm_source=regression&access_token=x&returnTo=//evil.test');
      const band = page.locator('.band');
      await band.getByRole('button', { name: /^30/ }).click();
      await band.getByRole('link').click();
      await page.waitForURL('**/start**');
      await page.getByRole('button', { name: /^45/ }).click();
      await page.waitForURL('**dailyMinutes=45**');
      const target = new URL(await page.locator('[data-register-entry]').getAttribute('href'));
      assert.equal(target.pathname, '/register');
      assert.equal(target.searchParams.get('dailyMinutes'), '45');
      assert.equal(target.searchParams.get('utm_source'), 'regression');
      assert.equal(target.searchParams.get('returnTo'), '/home');
      assert.equal(target.searchParams.has('access_token'), false);
    });
    await check('help topic opens its question and questions toggle by keyboard', width, async (page, go) => {
      await go('/help');
      await page.getByRole('button', { name: '账号', exact: true }).click();
      const account = page.locator('[data-faq="account"]');
      assert.equal(await account.getAttribute('aria-expanded'), 'true');
      await account.focus();
      await page.keyboard.press('Enter');
      assert.equal(await account.getAttribute('aria-expanded'), 'false');
    });
    await check('appearance choice applies, persists and returns focus', width, async (page, go) => {
      await go('/about');
      const opener = page.locator('footer').getByRole('button', { name: '外观' });
      await opener.click();
      await page.getByLabel('深色').check();
      await page.keyboard.press('Escape');
      assert.equal(await focused(opener), true);
      await page.reload({ waitUntil: 'networkidle' });
      assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
    });
    for (const [path, facet] of [['/pricing', 'pricing'], ['/download', 'download'], ['/courses', 'courses'], ['/announcements', 'announcements']]) {
      await check(`${path} keyboard retry shows progress and keeps focus on the page`, width, async (page, go) => {
        let requests = 0;
        let release;
        const pending = new Promise((resolve) => { release = resolve; });
        await page.route('**/api/public-projection**', async (route) => {
          requests += 1;
          const retried = requests > 1;
          if (retried) await pending;
          await route.fulfill({ status: 200, contentType: 'application/json', body: projection(retried ? 'empty' : 'error', facet) });
        });
        await go(path);
        const retry = page.locator('.status[data-state="error"] button');
        await retry.focus();
        await page.keyboard.press('Enter');
        await page.locator('.status[data-state="loading"]').waitFor();
        release();
        await page.locator('.status[data-state="loading"]').waitFor({ state: 'detached' });
        assert.equal(await page.locator('.status[data-state="error"]').count(), 0);
        assert.equal(requests, 2);
        assert.equal(await page.evaluate(() => !!document.activeElement.closest('main')), true);
      });
    }
  }

  await check('mobile menu holds the page, closes on Escape and after navigation', 390, async (page, go) => {
    await go('/');
    const toggle = page.locator('.toggle');
    const inert = () => page.evaluate(() => document.querySelector('main').inert);
    await toggle.click();
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
    assert.equal(await inert(), true);
    await page.keyboard.press('Escape');
    assert.equal(await focused(toggle), true);
    assert.equal(await inert(), false);
    await toggle.click();
    await page.locator('#site-menu').getByRole('link', { name: '会员权益' }).click();
    await page.waitForURL('**/pricing');
    await page.locator('#site-menu').waitFor({ state: 'hidden' });
    assert.equal(await inert(), false);
  });
  await check('pages keep their content without JavaScript', 1440, async (page) => {
    await page.goto(`${origin}/`);
    assert.equal(await page.locator('h1').isVisible(), true);
    assert.ok(await page.locator('main a[href^="/start"]').count() > 0);
  }, { javaScriptEnabled: false });
  await check('the retired world page leads to the method page', 1440, async (page, go) => {
    await go('/world');
    assert.equal(new URL(page.url()).pathname, '/method');
  });

  await browser.close();
  process.exitCode = failed ? 1 : 0;
})().catch((error) => { console.error(error); process.exitCode = 1; });
