const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright-core');

const repo = path.resolve(__dirname, '..');
const origin = 'https://autonomous-ai-agent-system.vercel.app';

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nxa-mobile-fixture-'));
  try {
    const fixturePath = path.join(tmp, 'opportunities.json');
    execFileSync(process.execPath, ['--test', 'tests/phase-c-readonly.test.cjs'], {
      cwd: repo, env: { ...process.env, NXA_OPPORTUNITY_FIXTURE: fixturePath }
    });
    const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
    const bundle = process.env.NXA_CHROMIUM_PATH ? null :
      await import(require.resolve('@sparticuz/chromium'));
    const browser = await chromium.launch({
      executablePath: process.env.NXA_CHROMIUM_PATH || await bundle.default.executablePath(),
      args: bundle?.default.args || ['--no-sandbox'], headless: true
    });
    try {
      const page = await browser.newPage({ viewport: { width: 360, height: 760 }, isMobile: true, hasTouch: true });
      const runtimeErrors = [];
      page.on('pageerror', error => runtimeErrors.push(error.message));
      await page.addInitScript(() => {
        localStorage.setItem('sb-lhqinxxgwsrduzdcxpox-auth-token', JSON.stringify({
          access_token: 'fixture-session',
          user: { id: 'a0a0a0a0-0000-4000-8000-000000000001' },
          expires_at: Date.now() / 1000 + 600
        }));
      });
      await page.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) return route.fulfill({ json: [] });
        if (url.pathname.startsWith('/api/')) {
          return route.fulfill({ json: url.searchParams.get('view') === 'opportunities' ? fixture : { ok: true, data: {} } });
        }
        if (['/', '/ujang.html'].includes(url.pathname)) {
          return route.fulfill({ path: path.join(repo, 'public', 'nxa-autonomous.html') });
        }
        if (/^\/nxa-[\w-]+\.(?:js|css)$/.test(url.pathname)) {
          return route.fulfill({ path: path.join(repo, 'public', url.pathname) });
        }
        return route.fulfill({ status: 404, body: '' });
      });

      await page.goto(origin + '/#opportunities');
      await page.getByText('Review: VALIDATED · 38 → 40/100', { exact: true }).waitFor({ timeout: 8000 });
      const buttons = page.getByRole('button', { name: 'Riwayat dan sumber (1)', exact: true });
      assert.equal(await buttons.count(), 2);
      const dialog = page.getByRole('dialog');
      const open = buttons.first();
      await open.focus();
      await page.keyboard.press('Enter');
      await dialog.waitFor();
      await dialog.getByText(/review-2026-01/).waitFor();
      assert.equal(await dialog.getByRole('button', { name: 'Tutup' }).evaluate(node => node === document.activeElement), true);
      await page.keyboard.press('Tab');
      assert.equal(await dialog.evaluate(node => node.contains(document.activeElement)), true);
      assert.equal(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
      assert.equal(await page.locator('html').evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
      assert.equal(await open.evaluate(node => node === document.activeElement), true);

      const empty = buttons.last();
      await empty.focus();
      await page.keyboard.press('Enter');
      await dialog.getByText('Belum ada keputusan atau penyesuaian skor.', { exact: true }).waitFor();
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
      assert.equal(await empty.evaluate(node => node === document.activeElement), true);

      await page.goto(origin + '/ujang.html');
      assert.equal(await page.locator('#breadcrumb').textContent(), 'Ringkasan');
      assert.deepEqual(runtimeErrors, []);
      console.log('PASS Chromium 360px: opportunity review, dialog keyboard and focus, no horizontal overflow, legacy landing');
    } finally {
      await browser.close();
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
