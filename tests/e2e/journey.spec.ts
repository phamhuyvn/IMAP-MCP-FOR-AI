import { createHash, randomBytes } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { mcpClient, PASSWORD, tool } from '../helpers/app';
import { FIXTURE, IMAP } from '../helpers/mailbox';

test.describe.configure({ mode: 'serial' });

let admin: Page;
let alice: Page;
let token = '';
const problems: string[] = [];
const base = 'http://127.0.0.1:39200';

const watch = (page: Page) => {
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => {
    // Expected 4xx responses are logged by the browser itself.
    if (message.type() === 'error' && !message.text().includes('Failed to load resource')) problems.push(message.text());
  });
};

async function signIn(page: Page, username: string, password = PASSWORD) {
  await page.goto('/login');
  await page.getByLabel('Tên đăng nhập hoặc email').fill(username);
  await page.getByLabel('Mật khẩu').fill(password);
  await page.getByRole('button', { name: 'Đăng nhập' }).click();
}

test.beforeAll(async ({ browser }) => {
  const make = async () => {
    const context = await browser.newContext({ baseURL: base, permissions: ['clipboard-read', 'clipboard-write'] });
    const page = await context.newPage();
    watch(page);
    return page;
  };
  admin = await make();
  alice = await make();
});

test('the public introduction explains the limits and leads to sign-in', async () => {
  await alice.goto('/');
  await expect(alice.getByRole('heading', { level: 1 })).toContainText('không chạm vào được');
  await alice.getByRole('button', { name: 'Xóa thư quảng cáo đi' }).click();
  await expect(alice.getByText('Không có công cụ này')).toBeVisible();
  await expect(alice.getByRole('region', { name: 'Giá' })).toContainText('Miễn phí');
  await alice.setViewportSize({ width: 360, height: 740 });
  expect(await alice.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await alice.setViewportSize({ width: 1280, height: 720 });
  await alice.getByRole('link', { name: 'Kết nối hộp mail' }).click();
  await expect(alice).toHaveURL(/\/login/);
});

test('A01: login errors are generic and there is no public registration', async () => {
  await alice.goto('/register');
  await expect(alice.getByText('liên kết một lần')).toBeVisible();
  await alice.goto('/accounts');
  await expect(alice).toHaveURL(/\/login/);
  await signIn(alice, 'admin', 'wrong password value');
  await expect(alice.getByRole('alert')).toContainText('Sai tên đăng nhập');
});

test('A01: admin invites a user who registers from the one-time link', async () => {
  await signIn(admin, 'admin');
  await expect(admin.getByRole('heading', { name: 'Kết nối AI' })).toBeVisible();
  await admin.getByRole('link', { name: 'Quản trị' }).click();
  await expect(admin).toHaveURL(/\/admin\/users/);
  await admin.getByLabel('Tên đăng nhập hoặc email').fill('alice');
  await admin.getByRole('button', { name: 'Mời người dùng' }).click();
  const link = await admin.getByLabel('URL', { exact: true }).innerText();
  expect(link).toContain('/register#token=');

  await alice.goto(link.trim());
  await expect(alice).toHaveURL(`${base}/register`);
  await alice.getByLabel('Tên hiển thị').fill('Alice Nguyễn');
  await alice.getByLabel('Mật khẩu', { exact: true }).fill(PASSWORD);
  await alice.getByLabel('Nhập lại mật khẩu').fill(PASSWORD);
  await alice.getByRole('button', { name: 'Tạo tài khoản' }).click();
  await expect(alice).toHaveURL(/\/connect/);
  await expect(alice.getByRole('link', { name: 'Quản trị' })).toHaveCount(0);
});

test('A02: add, test, save, edit, disable and enable a mail account', async () => {
  await alice.goto('/accounts/new');
  await expect(alice.getByText(/Host được phép: .*imap\.test\.local/)).toBeVisible();
  // Ordinary users get no link to the system settings.
  await expect(alice.getByRole('link', { name: 'Thêm host trong Cấu hình hệ thống' })).toHaveCount(0);
  await alice.getByRole('link', { name: 'Hộp mail' }).click();
  await expect(alice.getByText('Chưa có tài khoản email nào.')).toBeVisible();
  await alice.getByRole('link', { name: 'Thêm tài khoản' }).click();
  await alice.getByLabel('Tên tài khoản').fill('Hộp thư công việc');
  await alice.getByLabel('Máy chủ IMAP').fill('private.test.local');
  await alice.getByLabel('Cổng').fill(String(IMAP.tlsPort));
  await alice.getByLabel('Tên đăng nhập IMAP').fill(FIXTURE.alice.username);
  await alice.getByLabel('Mật khẩu / App password').fill(FIXTURE.alice.password);
  await alice.getByRole('button', { name: 'Kiểm tra kết nối' }).click();
  await expect(alice.getByRole('alert')).toContainText('không được phép');

  await alice.getByLabel('Máy chủ IMAP').fill(IMAP.host);
  await alice.getByRole('button', { name: 'Kiểm tra kết nối' }).click();
  await expect(alice.getByText('Kết nối thành công')).toBeVisible();
  await alice.getByRole('button', { name: 'Lưu' }).click();
  // Saving a mailbox leads straight to connecting it, with that mailbox preselected.
  await expect(alice).toHaveURL(/\/connect\?account=/);
  await expect(alice.getByRole('checkbox', { name: /Hộp thư công việc/ })).toBeChecked();
  await alice.getByRole('link', { name: 'Hộp mail' }).click();
  await expect(alice.getByRole('heading', { name: 'Hộp thư công việc' })).toBeVisible();
  await expect(alice.getByText('al***@test.local')).toBeVisible();

  await alice.getByRole('link', { name: 'Sửa' }).click();
  await expect(alice.getByLabel('Mật khẩu / App password')).toHaveValue('');
  await alice.getByLabel('Tên tài khoản').fill('Hộp thư chính');
  await alice.getByRole('button', { name: 'Tải danh sách thư mục' }).click();
  await alice.getByLabel('Cho phép mọi thư mục').uncheck();
  await alice.getByLabel('INBOX', { exact: true }).check();
  await alice.getByRole('button', { name: 'Lưu' }).click();
  await expect(alice.getByText('Đã lưu')).toBeVisible();

  await alice.getByRole('link', { name: 'Hộp mail' }).click();
  await alice.getByRole('button', { name: 'Tắt' }).click();
  await expect(alice.getByText('Đã tắt')).toBeVisible();
  await alice.getByRole('button', { name: 'Bật' }).click();
  await expect(alice.getByText('Đang bật')).toBeVisible();
});

test('A14: the key is shown once, snippets copy correctly and the key works over MCP', async () => {
  await alice.getByRole('link', { name: 'Kết nối AI' }).click();
  await expect(alice.getByRole('checkbox', { name: /Hộp thư chính/ })).toBeChecked();
  await alice.getByRole('radio', { name: 'Codex' }).check({ force: true });
  await alice.getByText('Quyền và hạn dùng').click();
  await alice.getByLabel('Tên key').fill('Codex laptop');
  await alice.getByRole('checkbox', { name: /attachments:read/ }).uncheck();
  await alice.getByRole('button', { name: 'Tạo token' }).click();
  token = (await alice.getByLabel('MCP token', { exact: true }).innerText()).trim();
  expect(token).toMatch(/^mgw_[a-f0-9]{16}_[A-Za-z0-9_-]{43}$/);

  await alice.getByRole('button', { name: 'Sao chép MCP token', exact: true }).click();
  expect(await alice.evaluate(() => navigator.clipboard.readText())).toBe(token);
  await alice.getByRole('button', { name: 'Sao chép Lệnh cài đặt' }).click();
  const command = await alice.evaluate(() => navigator.clipboard.readText());
  expect(command).toContain(`codex mcp add mailgateway --url '${base}/mcp'`);
  expect(command).not.toContain(token);
  await alice.getByText('Cấu hình thủ công').click();
  await alice.getByRole('button', { name: /Sao chép Codex —/ }).click();
  const toml = await alice.evaluate(() => navigator.clipboard.readText());
  expect(toml).toContain(`url = "${base}/mcp"`);
  expect(toml).toContain('bearer_token_env_var = "MAIL_MCP_TOKEN"');
  expect(toml).not.toContain(token);
  const stored = await alice.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }) + location.href);
  expect(stored).not.toContain(token);

  const client = await mcpClient(base, token);
  const account = (await tool(client, 'list_accounts')).data.accounts[0].account_id;
  const found = (await tool(client, 'search_emails', { account_id: account, filters: { subject: '14L4a' } })).data;
  expect((await tool(client, 'read_email', { ref: found.items[0].ref })).data.body_text).toContain('End to end body');
  await client.close();

  await expect(alice.getByTestId('key-card')).toContainText('Codex laptop');
  await expect(alice.getByTestId('key-card')).not.toContainText('attachments:read');
  // Leaving the page forgets the token for good.
  await alice.getByRole('link', { name: 'Nhật ký' }).click();
  await alice.getByRole('link', { name: 'Kết nối AI' }).click();
  await expect(alice.getByTestId('key-card')).toContainText('Codex laptop');
  await expect(alice.locator('body')).not.toContainText(token);
});

test('the connect page creates a token in one click and reports the connection', async () => {
  await alice.getByRole('link', { name: 'Kết nối AI' }).click();
  await alice.getByRole('radio', { name: 'Claude Code' }).check({ force: true });
  await alice.getByRole('button', { name: 'Tạo token' }).click();
  const fresh = (await alice.getByLabel('MCP token', { exact: true }).innerText()).trim();
  await expect(alice.getByLabel('Lệnh cài đặt', { exact: true })).toContainText('claude mcp add');
  await expect(alice.getByText('Đang chờ client kết nối')).toBeVisible();
  const client = await mcpClient(base, fresh);
  await expect(alice.getByText('Đã kết nối.')).toBeVisible({ timeout: 10_000 });
  await client.close();
  // Switching client and back keeps the token that cannot be shown a second time.
  await alice.getByRole('radio', { name: 'Claude app' }).check({ force: true });
  await alice.getByRole('radio', { name: 'Claude Code' }).check({ force: true });
  await expect(alice.getByLabel('MCP token', { exact: true })).toHaveText(fresh);
});

test('activity log, revocation and English UI', async () => {
  await alice.getByRole('link', { name: 'Nhật ký' }).click();
  await expect(alice.getByRole('cell', { name: 'mcp.read_email' })).toBeVisible();
  await alice.getByLabel('Sự kiện / công cụ').selectOption('mcp.search_emails');
  await expect(alice.getByRole('cell', { name: 'mcp.read_email' })).toHaveCount(0);

  await alice.getByRole('link', { name: 'Kết nối AI' }).click();
  const manual = alice.getByTestId('key-card').filter({ hasText: 'Codex laptop' });
  await manual.getByRole('button', { name: 'Thu hồi' }).click();
  await alice.getByRole('dialog').getByRole('button', { name: 'Xác nhận' }).click();
  await expect(manual).toContainText('Đã thu hồi');
  await expect(mcpClient(base, token)).rejects.toThrow();

  // Rotating shows the replacement once, on the same page.
  const second = alice.getByTestId('key-card').filter({ hasText: 'Claude Code' }).filter({ hasText: 'Hiệu lực' });
  await second.getByRole('button', { name: 'Xoay key' }).click();
  await alice.getByRole('dialog').getByRole('button', { name: 'Xác nhận' }).click();
  await expect(alice.getByLabel('MCP token', { exact: true })).toBeVisible();
  await alice.getByRole('button', { name: 'Tôi đã lưu key' }).click();
  await expect(alice.getByLabel('MCP token', { exact: true })).toHaveCount(0);

  await alice.getByRole('button', { name: 'English' }).click();
  await expect(alice.getByRole('heading', { name: 'Connect AI' })).toBeVisible();
  await alice.getByRole('button', { name: 'Tiếng Việt' }).click();
});

test('A14: every page fits a phone screen and the drawer navigates', async () => {
  await alice.setViewportSize({ width: 360, height: 740 });
  await alice.getByRole('button', { name: 'Mở menu' }).click();
  await alice.getByRole('dialog').getByRole('link', { name: 'Hộp mail' }).click();
  await expect(alice.getByRole('dialog')).toHaveCount(0);
  for (const path of ['/accounts', '/accounts/new', '/connect', '/activity', '/profile']) {
    await alice.goto(path);
    await expect(alice.getByRole('heading', { level: 1 })).toBeVisible();
    await alice.waitForLoadState('networkidle');
    const overflow = await alice.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, `horizontal overflow on ${path}`).toBeLessThanOrEqual(0);
  }
  // Addresses of earlier releases still lead somewhere.
  for (const old of ['/dashboard', '/mcp-keys', '/mcp-keys/new']) {
    await alice.goto(old);
    await expect(alice).toHaveURL(`${base}/connect`);
  }
  await alice.getByRole('link', { name: 'Hồ sơ' }).click();
  await expect(alice).toHaveURL(`${base}/profile`);
  await alice.goto('/admin/users');
  await expect(alice).toHaveURL(`${base}/connect`);
  await alice.setViewportSize({ width: 1280, height: 720 });
});

test('admin settings, system log, lock and password reset', async () => {
  await admin.getByRole('link', { name: 'Cấu hình hệ thống' }).click();
  await admin.getByLabel('Số ngày giữ nhật ký').fill('45');
  await admin.getByRole('button', { name: 'Lưu' }).click();
  await expect(admin.getByText('Đã lưu')).toBeVisible();
  await admin.getByRole('link', { name: 'Nhật ký hệ thống' }).click();
  await expect(admin.getByRole('cell', { name: 'account.create' })).toBeVisible();

  await admin.getByRole('link', { name: 'Người dùng' }).click();
  const card = admin.getByTestId('user-alice');
  await card.getByRole('button', { name: 'Khóa' }).click();
  await admin.getByRole('dialog').getByRole('button', { name: 'Xác nhận' }).click();
  await expect(card).toContainText('LOCKED');
  await alice.goto('/connect');
  await expect(alice).toHaveURL(/\/login/);
  await card.getByRole('button', { name: 'Mở khóa' }).click();
  await admin.getByRole('dialog').getByRole('button', { name: 'Xác nhận' }).click();
  await expect(card).toContainText('ACTIVE');

  await card.getByRole('button', { name: 'Cấp liên kết đặt lại' }).click();
  await admin.getByRole('dialog').getByRole('button', { name: 'Xác nhận' }).click();
  const link = (await admin.getByLabel('URL', { exact: true }).innerText()).trim();
  await alice.goto(link);
  await alice.getByLabel('Mật khẩu', { exact: true }).fill('a completely new password');
  await alice.getByLabel('Nhập lại mật khẩu').fill('a completely new password');
  await alice.getByRole('button', { name: 'Đặt lại mật khẩu' }).click();
  await expect(alice.getByText('Đã đổi mật khẩu')).toBeVisible();
  await signIn(alice, 'alice', 'a completely new password');
  await expect(alice).toHaveURL(/\/connect/);
  await alice.getByRole('button', { name: 'Đăng xuất' }).click();
  await expect(alice).toHaveURL(/\/login/);
});

test('OAuth: a connector signs the user in, asks for consent and gets a working token', async () => {
  const callback = 'https://claude.ai/api/mcp/auth_callback';
  const registration = await alice.request.post('/oauth/register', { data: { client_name: 'Claude', redirect_uris: [callback] } });
  const { client_id } = await registration.json();
  const verifier = randomBytes(32).toString('base64url');
  const query = new URLSearchParams({
    response_type: 'code',
    client_id,
    redirect_uri: callback,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    state: 'e2e',
    resource: `${base}/mcp`,
  });
  // The real callback is never contacted.
  await alice.route(`${callback}**`, (route) => route.fulfill({ body: 'connected' }));

  await alice.setViewportSize({ width: 360, height: 740 });
  await alice.goto(`/oauth/authorize?${query}`);
  await expect(alice).toHaveURL(/\/login/);
  await alice.getByLabel('Tên đăng nhập hoặc email').fill('alice');
  await alice.getByLabel('Mật khẩu').fill('a completely new password');
  await alice.getByRole('button', { name: 'Đăng nhập' }).click();
  await expect(alice.getByRole('heading', { name: 'Cấp quyền truy cập email' })).toBeVisible();
  await expect(alice.getByText('claude.ai')).toBeVisible();
  expect(await alice.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await expect(alice.getByRole('button', { name: 'Đồng ý' })).toBeDisabled();
  await alice.getByRole('checkbox', { name: /Hộp thư chính/ }).check();
  await alice.getByRole('button', { name: 'Đồng ý' }).click();
  await alice.waitForURL(`${callback}**`);
  const code = new URL(alice.url()).searchParams.get('code')!;
  const issued = await alice.request.post(`${base}/oauth/token`, {
    form: { grant_type: 'authorization_code', code, client_id, redirect_uri: callback, code_verifier: verifier },
  });
  const client = await mcpClient(base, (await issued.json()).access_token);
  expect((await tool(client, 'list_accounts')).data.accounts).toHaveLength(1);
  await client.close();
  await alice.setViewportSize({ width: 1280, height: 720 });
});

test('delete account and no browser errors', async () => {
  await signIn(alice, 'alice', 'a completely new password');
  await alice.getByRole('link', { name: 'Hộp mail' }).click();
  await alice.getByRole('button', { name: 'Xóa' }).click();
  await alice.getByRole('dialog').getByRole('button', { name: 'Xác nhận' }).click();
  await expect(alice.getByText('Chưa có tài khoản email nào.')).toBeVisible();
  expect(problems).toEqual([]);
});
