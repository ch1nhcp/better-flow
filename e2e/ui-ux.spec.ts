import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

interface TestRoadmap {
  id: number;
  userId: number;
  title: string;
  isPublic: boolean;
  shareCode: string | null;
  createdAt: string;
  updatedAt: string;
  nodes: {
    id: string;
    type: 'default';
    position: { x: number; y: number };
    data: { label: string; description?: string };
  }[];
  edges: {
    id: string;
    source: string;
    target: string;
    type?: 'smoothstep' | 'default';
    animated?: boolean;
  }[];
}

const user = { id: 7, email: 'ux@example.test', createdAt: '2026-11-01T00:00:00.000Z' };
const summary = {
  id: 10,
  title: 'Roadmap mẫu',
  nodeCount: 8,
  previewNodes: [
    { id: 'a', label: 'Bước A' },
    { id: 'b', label: 'Bước B' },
    { id: 'c', label: 'Bước C' },
  ],
  isPublic: true,
  shareCode: 'ux2026',
  createdAt: user.createdAt,
  updatedAt: user.createdAt,
};

async function authenticate(page: Page) {
  const payload = Buffer.from(
    JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 }),
  ).toString('base64url');
  await page.addInitScript(
    (token) => localStorage.setItem('betterflow.authToken', token),
    `fixture.${payload}.fixture`,
  );
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { data: { user } } }));
  await page.route('**/api/roadmaps', (route) =>
    route.fulfill({ json: { data: { roadmaps: [summary] } } }),
  );
}

function roadmapFixture(): TestRoadmap {
  return {
    id: 10,
    userId: user.id,
    title: summary.title,
    isPublic: true,
    shareCode: summary.shareCode,
    createdAt: user.createdAt,
    updatedAt: user.createdAt,
    nodes: [
      { id: 'a', type: 'default', position: { x: 20, y: 20 }, data: { label: 'Bước A' } },
      { id: 'b', type: 'default', position: { x: 20, y: 180 }, data: { label: 'Bước B' } },
    ],
    edges: [{ id: 'edge-a-b', source: 'a', target: 'b', type: 'smoothstep' }],
  };
}

test('focuses inline credential errors and toggles password visibility without changing its value', async ({
  page,
}) => {
  await page.goto('/login');
  const email = page.getByLabel('Email', { exact: true });
  const password = page.getByLabel('Mật khẩu', { exact: true });
  await email.fill('email-sai');
  await password.fill('test-password');
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await expect(email).toBeFocused();
  await expect(email).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByRole('alert')).toHaveText('Vui lòng nhập email hợp lệ.');
  await page.getByRole('button', { name: 'Hiện mật khẩu' }).click();
  await expect(password).toHaveAttribute('type', 'text');
  await expect(password).toHaveValue('test-password');
  await page.getByRole('button', { name: 'Ẩn mật khẩu' }).click();
  await expect(password).toHaveAttribute('type', 'password');
  await page.goto('/register');
  await page.getByLabel('Email', { exact: true }).fill(user.email);
  await page.getByLabel('Mật khẩu', { exact: true }).fill('short');
  await page.getByRole('button', { name: 'Tạo tài khoản' }).click();
  await expect(page.getByLabel('Mật khẩu', { exact: true })).toBeFocused();
  await expect(page.getByLabel('Mật khẩu', { exact: true })).toHaveAttribute(
    'aria-invalid',
    'true',
  );
  await expect(page.getByText('72 byte UTF-8', { exact: false })).toHaveCount(0);
});

test('shows workspace loading, error, retry, empty state and the total node count', async ({
  page,
}) => {
  await authenticate(page);
  let mode: 'pending' | 'error' | 'empty' | 'data' = 'pending';
  let release: (() => void) | undefined;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/roadmaps', async (route) => {
    if (mode === 'pending') await pending;
    if (mode === 'error') {
      await route.fulfill({
        status: 503,
        json: { error: { code: 'DATABASE_UNAVAILABLE', message: 'Chưa tải được dữ liệu.' } },
      });
      return;
    }
    await route.fulfill({ json: { data: { roadmaps: mode === 'empty' ? [] : [summary] } } });
  });
  await page.goto('/roadmaps');
  await expect(page.getByText('Đang tải roadmap…', { exact: true })).toBeVisible();
  await expect(page.getByText('0 roadmap', { exact: true })).toHaveCount(0);
  mode = 'error';
  release?.();
  await expect(page.getByRole('alert')).toContainText('Không thể tải danh sách');
  await expect(page.getByText('0 roadmap', { exact: true })).toHaveCount(0);
  mode = 'empty';
  await page.getByRole('button', { name: 'Thử lại' }).click();
  await expect(page.getByRole('heading', { name: 'Bạn chưa có roadmap nào' })).toBeVisible();
  mode = 'data';
  await page.reload();
  await expect(page.locator('.step-count')).toHaveText('8 bước');
  await expect(page.getByText('+5 bước khác', { exact: true })).toBeVisible();
  const sort = page.getByRole('combobox', { name: 'Sắp xếp' });
  await sort.focus();
  await sort.press('Enter');
  await page.getByRole('option', { name: 'Tên A-Z' }).click();
  await expect(sort).toHaveText('Tên A-Z');
  await expect(sort).toBeFocused();
});

test('preserves a Playground draft across navigation and reload, and jumps to a syntax error', async ({
  page,
}) => {
  await authenticate(page);
  await page.goto('/playground');
  const editor = page.getByRole('textbox', { name: 'Markdown', exact: true });
  const draft = '# Bản nháp của tôi\n## [a] Bước A\na -> missing';
  await editor.fill(draft);
  await page.getByRole('button', { name: /Dòng 3, cột 1/ }).click();
  await expect(editor).toBeFocused();
  expect(await editor.evaluate((input: HTMLTextAreaElement) => input.selectionStart)).toBe(
    draft.lastIndexOf('a ->'),
  );
  await page.getByRole('link', { name: 'Quay lại danh sách roadmap' }).click();
  const leave = page.getByRole('dialog', { name: 'Markdown chưa được lưu thành roadmap' });
  await expect(leave).toBeVisible();
  await leave.getByRole('button', { name: 'Tiếp tục chỉnh sửa' }).click();
  await expect(editor).toHaveValue(draft);
  await page.getByRole('link', { name: 'Quay lại danh sách roadmap' }).click();
  await leave.getByRole('button', { name: 'Rời khỏi trang' }).click();
  await expect(page).toHaveURL('/roadmaps');
  await page.getByRole('link', { name: 'Playground', exact: true }).click();
  await expect(editor).toHaveValue(draft);
  page.once('dialog', (dialog) => dialog.accept());
  await page.reload();
  await expect(editor).toHaveValue(draft);
});

test('keeps step drafts across selection, restores deleted connections and saves before export', async ({
  page,
  isMobile,
}, testInfo) => {
  await authenticate(page);
  let roadmap = roadmapFixture();
  let failSave = true;
  let exportCount = 0;
  await page.route('**/api/roadmaps/10', async (route) => {
    if (route.request().method() === 'PUT') {
      if (failSave) {
        await route.fulfill({
          status: 500,
          json: { error: { code: 'SAVE_FAILED', message: 'Lưu thất bại. Vui lòng thử lại.' } },
        });
        return;
      }
      roadmap = { ...roadmap, ...(route.request().postDataJSON() as Partial<TestRoadmap>) };
    }
    await route.fulfill({ json: { data: { roadmap } } });
  });
  await page.route('**/api/roadmaps/10/export?*', async (route) => {
    exportCount++;
    expect(roadmap.nodes[0]?.data.label).toBe('Bước A đã sửa');
    await route.fulfill({
      contentType: 'text/markdown',
      headers: { 'Content-Disposition': 'attachment; filename="roadmap.md"' },
      body: '# Roadmap mẫu\n## [a] Bước A đã sửa',
    });
  });
  await page.goto('/roadmaps/10');
  const label = page.getByRole('textbox', { name: 'Tên bước' });
  await label.fill('Bước A đã sửa');
  await page.locator('.react-flow__node[data-id="b"]').click();
  await expect(label).toHaveValue('Bước B');
  if (isMobile) {
    expect(
      await page
        .getByRole('heading', { name: 'Chi tiết bước' })
        .evaluate((element) => element.getBoundingClientRect().top),
    ).toBeLessThan(120);
  }
  await page.locator('.react-flow__node[data-id="a"]').click();
  await expect(label).toHaveValue('Bước A đã sửa');
  await page.getByRole('button', { name: 'Xóa bước', exact: true }).click();
  await expect(page.locator('.react-flow__node')).toHaveCount(1);
  await expect(page.locator('.react-flow__edge')).toHaveCount(0);
  await page.getByRole('button', { name: 'Hoàn tác', exact: true }).click();
  await expect(page.locator('.react-flow__node')).toHaveCount(2);
  await expect(page.locator('.react-flow__edge')).toHaveCount(1);
  await page.locator('.react-flow__node[data-id="a"]').click();
  await expect(label).toHaveValue('Bước A đã sửa');
  await page.getByRole('button', { name: 'Tải xuống', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Tải xuống', exact: true });
  await dialog.getByRole('checkbox', { name: 'Lưu thay đổi rồi tải' }).check();
  await dialog.getByRole('button', { name: 'Markdown (.md)' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Lưu thất bại. Vui lòng thử lại.');
  expect(exportCount).toBe(0);
  failSave = false;
  const downloaded = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Markdown (.md)' }).click();
  await downloaded;
  expect(exportCount).toBe(1);
  await dialog.getByRole('button', { name: 'Đóng', exact: true }).click();
  await expect(page.getByText('Đã lưu', { exact: true })).toBeVisible();
  await expect(label).toHaveValue('Bước A đã sửa');
  await page.screenshot({ path: testInfo.outputPath('canvas-ux.png'), fullPage: true });
});

test('connects steps through accessible selects and undoes keyboard deletion', async ({ page }) => {
  await authenticate(page);
  const roadmap = { ...roadmapFixture(), edges: [] };
  await page.route('**/api/roadmaps/10', (route) => route.fulfill({ json: { data: { roadmap } } }));
  await page.goto('/roadmaps/10');
  await page.getByRole('combobox', { name: 'Đến bước', exact: true }).click();
  await page.getByRole('option', { name: 'Bước B', exact: true }).click();
  await page.getByRole('button', { name: 'Tạo kết nối', exact: true }).click();
  await expect(page.locator('.react-flow__edge')).toHaveCount(1);
  await page.getByRole('combobox', { name: 'Kiểu nối', exact: true }).click();
  await page.getByRole('option', { name: 'Đường cong', exact: true }).click();
  await expect(page.getByRole('combobox', { name: 'Kiểu nối', exact: true })).toHaveText(
    'Đường cong',
  );
  const node = page.locator('.react-flow__node[data-id="a"]');
  await node.click();
  await node.focus();
  await node.press('Delete');
  await expect(page.locator('.react-flow__node')).toHaveCount(1);
  await page.getByRole('button', { name: 'Hoàn tác', exact: true }).click();
  await expect(page.locator('.react-flow__node')).toHaveCount(2);
  await expect(page.locator('.react-flow__edge')).toHaveCount(1);
});

test('offers one copy action with a manual fallback and renders a shared empty state', async ({
  page,
}, testInfo) => {
  await authenticate(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async () => {
          throw new Error('Clipboard blocked');
        },
      },
    });
  });
  await page.goto('/roadmaps');
  await page.getByRole('button', { name: 'Tùy chọn cho Roadmap mẫu' }).click();
  await page.getByRole('menuitem', { name: 'Chia sẻ' }).click();
  const share = page.getByRole('dialog', { name: 'Chia sẻ roadmap', exact: true });
  await expect(share.getByRole('button', { name: /Sao chép/ })).toHaveCount(1);
  await share.getByRole('button', { name: 'Sao chép liên kết', exact: true }).click();
  await expect(share.getByRole('alert')).toContainText('Liên kết đã được chọn');
  await expect(share.getByLabel('Liên kết chỉ xem')).toBeFocused();
  const selection = await share
    .getByLabel('Liên kết chỉ xem')
    .evaluate((input: HTMLInputElement) => input.selectionEnd! - input.selectionStart!);
  expect(selection).toBeGreaterThan(0);
  await page.screenshot({ path: testInfo.outputPath('share-ux.png'), fullPage: true });
  await share.getByRole('button', { name: 'Đóng', exact: true }).last().click();
  await page.route('**/api/share/ux2026', (route) =>
    route.fulfill({
      json: {
        data: {
          roadmap: { title: summary.title, nodes: [], edges: [], updatedAt: user.createdAt },
        },
      },
    }),
  );
  await page.goto('/share/ux2026');
  await expect(page.getByRole('heading', { name: 'Roadmap này chưa có bước nào' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Phóng to' })).toHaveCount(0);
});
