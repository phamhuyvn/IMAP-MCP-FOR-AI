/* eslint-disable @typescript-eslint/no-require-imports -- plain CommonJS script */
// Regenerates docs/images from the test server, so no real mailbox or domain can end up in a picture.
//   pnpm fixture:up && pnpm build && node tests/screenshots.cjs
/* global document -- used inside page callbacks */
const { spawn } = require('node:child_process');
const { chromium } = require('@playwright/test');

const port = '39201';
const base = `http://127.0.0.1:${port}`;
const out = 'docs/images';

async function main() {
  const server = spawn(process.execPath, ['--import', 'tsx', 'tests/e2e/server.ts'], {
    env: { ...process.env, E2E_PORT: port, NODE_EXTRA_CA_CERTS: 'tests/fixtures/imap/certs/ca.crt' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const browser = await chromium.launch();
  try {
    await new Promise((resolve, reject) => {
      server.stdout.on('data', (chunk) => String(chunk).includes('E2E server') && resolve());
      server.once('exit', () => reject(new Error('the test server did not start')));
    });
    const open = async (language, viewport) => {
      const context = await browser.newContext({ baseURL: base, viewport, deviceScaleFactor: 2, reducedMotion: 'reduce' });
      await context.addInitScript((lang) => localStorage.setItem('lang', lang), language);
      return context.newPage();
    };
    const signIn = async (page) => {
      await page.goto('/login');
      await page.locator('input[name="username"], input[autocomplete="username"]').first().fill('admin');
      await page.locator('input[type="password"]').fill('correct horse battery staple');
      await page.locator('form button').last().click();
      await page.waitForURL('**/connect');
    };

    // Sample data: one mailbox and one Codex token.
    const setup = await open('en', { width: 1280, height: 800 });
    await signIn(setup);
    await setup.goto('/accounts/new');
    await setup.getByLabel('Account name').fill('Work mail');
    await setup.getByLabel('IMAP server').fill('imap.test.local');
    await setup.getByLabel('Port').fill('31993');
    await setup.getByLabel('IMAP username').fill('alice@test.local');
    await setup.getByLabel('Password / app password').fill('fixture-alice-pass');
    await setup.getByRole('button', { name: 'Save' }).click();
    await setup.waitForURL('**/connect?account=*');
    await setup.getByRole('radio', { name: 'Codex' }).check({ force: true });
    await setup.getByRole('button', { name: 'Create token' }).click();
    await setup.getByTestId('key-card').waitFor();

    for (const language of ['en', 'vi']) {
      const desktop = await open(language, { width: 1280, height: 800 });
      await desktop.goto('/');
      await desktop.waitForLoadState('networkidle');
      await desktop.screenshot({ path: `${out}/landing-${language}.png` });
      await signIn(desktop);
      await desktop.getByTestId('key-card').waitFor();
      // A tall window instead of fullPage, so the sidebar runs the whole height.
      await desktop.setViewportSize({ width: 1280, height: await desktop.evaluate(() => document.documentElement.scrollHeight) });
      await desktop.screenshot({ path: `${out}/connect-${language}.png` });
      const phone = await open(language, { width: 390, height: 844 });
      await phone.goto('/');
      await phone.waitForLoadState('networkidle');
      await phone.screenshot({ path: `${out}/mobile-${language}.png` });
    }
  } finally {
    await browser.close();
    server.kill();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
