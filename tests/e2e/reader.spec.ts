import {
  test,
  expect,
  _electron as electron,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import { mkdtemp, writeFile, rm, copyFile, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { join, resolve } from 'node:path';
let dir: string, app: ElectronApplication, page: Page;
async function launch() {
  app = await electron.launch({
    executablePath: process.env.READER_EXECUTABLE,
    args: process.env.READER_EXECUTABLE
      ? [`--user-data-dir=${join(dir, 'data')}`]
      : ['.'],
    env: {
      ...process.env,
      READER_TEST_DATA: join(dir, 'data'),
      ELECTRON_RUN_AS_NODE: '',
    },
  });
  page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  await expect(
    page.getByRole('button', { name: '打开 TXT', exact: true }),
  ).toBeEnabled();
}
async function choose(path: string | null) {
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (async () => ({
      canceled: path === null,
      filePaths: path ? [path] : [],
    })) as any;
  }, path);
  await page.getByRole('button', { name: '打开 TXT', exact: true }).click();
}
async function importText(name: string, text: string) {
  const path = join(dir, name);
  await writeFile(path, text);
  await choose(path);
  await page.getByRole('button', { name: '确认导入并阅读' }).click();
  await expect(page.getByTestId('reader-scroll')).toBeVisible();
  await page.waitForTimeout(400);
  return path;
}
async function topParagraph(): Promise<number> {
  await expect(page.getByTestId('reader-scroll')).toHaveAttribute(
    'aria-busy',
    'false',
  );
  return page.getByTestId('reader-scroll').evaluate((el) => {
    const top = el.getBoundingClientRect().top;
    const item = [...el.querySelectorAll<HTMLElement>('[data-paragraph]')].find(
      (p) => p.getBoundingClientRect().bottom > top + 1,
    );
    return Number(item?.dataset.paragraph ?? 0);
  });
}
async function scrollDown(amount = 4000) {
  await expect(page.getByTestId('reader-scroll')).toHaveAttribute(
    'aria-busy',
    'false',
  );
  await page.getByTestId('reader-scroll').evaluate((el, value) => {
    el.scrollTop += value;
  }, amount);
  await page.waitForTimeout(500);
}
async function triggerSaveFailure(enabled: boolean) {
  const db = new DatabaseSync(join(dir, 'data', 'reader.sqlite'));
  if (enabled)
    db.exec(
      "CREATE TRIGGER fail_progress BEFORE UPDATE ON reading_progress BEGIN SELECT RAISE(ABORT,'模拟存储空间不足'); END;",
    );
  else db.exec('DROP TRIGGER IF EXISTS fail_progress');
  db.close();
}
test.beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'reader-e2e-'));
  await launch();
});
test.afterEach(async () => {
  await app?.close();
  await rm(dir, { recursive: true, force: true });
});

test('UTF-8 import, secure bridge, duplicate identity, restart and independent progress', async ({}, testInfo) => {
  await expect(page.getByText('你的下一段旅程，从这里开始')).toBeVisible();
  expect(await page.evaluate(() => typeof (window as any).require)).toBe(
    'undefined',
  );
  expect(await page.evaluate(() => typeof (window as any).process)).toBe(
    'undefined',
  );
  await page.screenshot({ path: testInfo.outputPath('library-empty.png') });
  const content = Array.from(
    { length: 500 },
    (_, i) => `第${i}段：${'安静阅读，文字流淌。'.repeat(8)}`,
  ).join('\r\n');
  const source = await importText('中文小说.txt', '\uFEFF' + content);
  await expect(page.getByLabel('书籍正文')).toContainText('第0段');
  await page.screenshot({ path: testInfo.outputPath('reader.png') });
  await scrollDown();
  const anchor = await topParagraph();
  expect(anchor).toBeGreaterThan(0);
  await page.getByRole('button', { name: '书架' }).click();
  await expect(
    page.getByRole('heading', { name: '中文小说', exact: true }),
  ).toBeVisible();
  await expect(page.locator('.topbar')).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollTop)).toBe(0);
  await page.screenshot({ path: testInfo.outputPath('library.png') });
  const duplicate = join(dir, '重命名.txt');
  await copyFile(source, duplicate);
  await unlink(source);
  await choose(duplicate);
  await expect(page.getByTestId('reader-scroll')).toBeVisible();
  await page.waitForTimeout(500);
  expect(await topParagraph()).toBe(anchor);
  await page.getByRole('button', { name: '书架' }).click();
  await importText('中文小说.txt', '同名但不同内容\n独立书籍');
  await expect(page.getByLabel('书籍正文')).toContainText('独立书籍');
  await page.getByRole('button', { name: '书架' }).click();
  await expect(
    page.getByRole('button', { name: '继续阅读 中文小说', exact: true }),
  ).toHaveCount(2);
  const summaries = await page.evaluate(async () => {
    const r = await window.reader.list();
    if (!r.ok) throw Error(r.error);
    return r.value;
  });
  const original = summaries.find((b) => b.paragraphCount === 500)!;
  await app.close();
  await launch();
  // The original file was deleted. All reading and persistence still work with no network.
  await page.route('https://**/*', (route) => route.abort());
  await page
    .getByRole('button', { name: '继续阅读 中文小说', exact: true })
    .nth(1)
    .click();
  await page.waitForTimeout(500);
  expect(await topParagraph()).toBe(anchor);
  const stored = await page.evaluate(async (id) => {
    const r = await window.reader.open(id);
    if (!r.ok) throw Error(r.error);
    return r.value.position;
  }, original.id);
  expect(stored.paragraph).toBe(anchor);
});

test('cancel, invalid imports, GB18030 preview, encoding confirmation and removal', async () => {
  await choose(null);
  await expect(page.getByText('你的下一段旅程，从这里开始')).toBeVisible();
  const invalid = join(dir, 'wrong.pdf');
  await writeFile(invalid, 'text');
  await choose(invalid);
  await expect(page.getByRole('alert')).toContainText('.txt');
  const empty = join(dir, 'empty.txt');
  await writeFile(empty, ' \r\n ');
  await choose(empty);
  await expect(page.getByRole('dialog', { name: '编码预览' })).toContainText(
    '空白',
  );
  await expect(
    page.getByRole('button', { name: '确认导入并阅读' }),
  ).toBeDisabled();
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await choose(resolve('tests/fixtures/gb18030.txt'));
  await expect(page.getByRole('dialog', { name: '编码预览' })).toContainText(
    '切换编码',
  );
  await page.getByLabel('文本编码').selectOption('gb18030');
  await expect(page.locator('.preview-text')).toContainText('𠀀，你好！');
  await page.getByRole('button', { name: '确认导入并阅读' }).click();
  await expect(page.getByLabel('书籍正文')).toContainText('中文阅读');
  await page.waitForTimeout(400);
  await expect(page.getByTestId('progress')).toHaveText('100.0%');
  await page.getByRole('button', { name: '切换编码', exact: true }).click();
  await page.getByRole('button', { name: '使用此编码' }).click();
  await expect(
    page.getByText('切换编码会重置这本书的阅读进度。确认后将从头开始。'),
  ).toBeVisible();
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await expect(page.getByTestId('progress')).toHaveText('100.0%');
  await page.getByRole('button', { name: '切换编码', exact: true }).click();
  await page.getByRole('button', { name: '使用此编码' }).click();
  await page.getByRole('button', { name: '确认重置并切换' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: '书架' }).click();
  await page.getByRole('button', { name: '移除 gb18030' }).click();
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await expect(
    page.getByRole('button', { name: '继续阅读 gb18030' }),
  ).toBeVisible();
  await page.getByRole('button', { name: '移除 gb18030' }).click();
  await page.getByRole('button', { name: '确认移除' }).click();
  await expect(page.getByText('你的下一段旅程，从这里开始')).toBeVisible();
});

test('5 MB virtualization, stable typography/window anchors, persisted settings and bottom restoration', async () => {
  await importText(
    '长篇.txt',
    Array.from(
      { length: 2400 },
      (_, i) => `第${i}段 ${'中文长篇内容，滚动阅读。'.repeat(70)}`,
    ).join('\n'),
  );
  expect(await page.locator('[data-paragraph]').count()).toBeLessThan(40);
  await scrollDown(8000);
  const anchor = await topParagraph();
  expect(anchor).toBeGreaterThan(0);
  await page.getByRole('button', { name: '阅读设置', exact: true }).click();
  await page.getByRole('button', { name: '特大', exact: true }).click();
  await page.waitForTimeout(500);
  expect(await topParagraph()).toBe(anchor);
  await page.getByRole('button', { name: '宽松', exact: true }).click();
  await page.waitForTimeout(500);
  expect(await topParagraph()).toBe(anchor);
  await page.getByRole('button', { name: '☾ 深色', exact: true }).click();
  await page.getByRole('button', { name: '关闭设置' }).click();
  await page.setViewportSize({ width: 760, height: 650 });
  await page.waitForTimeout(500);
  expect(await topParagraph()).toBe(anchor);
  await page.getByRole('button', { name: '书架' }).click();
  await page.getByRole('button', { name: '继续阅读 长篇' }).click();
  await page.waitForTimeout(500);
  expect(await topParagraph()).toBe(anchor);
  // Repeated end scrolling accommodates dynamic measurements.
  for (let i = 0; i < 4; i++) {
    await page.getByTestId('reader-scroll').evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await page.waitForTimeout(150);
  }
  await expect(page.getByTestId('progress')).toHaveText('100.0%');
  await page.getByRole('button', { name: '书架' }).click();
  await app.close();
  await launch();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('button', { name: '继续阅读 长篇' }).click();
  await page.waitForTimeout(500);
  await expect(page.getByTestId('progress')).toHaveText('100.0%');
  await page.getByRole('button', { name: '阅读设置', exact: true }).click();
  await expect(
    page.getByRole('button', { name: '特大', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(
    page.getByRole('button', { name: '宽松', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
});

test('failed save reports unsaved, preserves old record, and retries latest memory position', async () => {
  await importText(
    '保存测试.txt',
    Array.from(
      { length: 400 },
      (_, i) => `${i} ${'正文阅读。'.repeat(30)}`,
    ).join('\n'),
  );
  await triggerSaveFailure(true);
  await scrollDown(5000);
  await expect(page.getByText('未保存', { exact: false })).toBeVisible();
  const pendingAnchor = await topParagraph();
  const db = new DatabaseSync(join(dir, 'data', 'reader.sqlite'));
  const previous = db
    .prepare('SELECT paragraph FROM reading_progress')
    .get()?.paragraph;
  db.close();
  expect(previous).toBe(0);
  await triggerSaveFailure(false);
  await page.getByRole('button', { name: '重试保存' }).click();
  await expect(page.getByText('已保存', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '书架' }).click();
  await page.getByRole('button', { name: '继续阅读 保存测试' }).click();
  await page.waitForTimeout(500);
  expect(await topParagraph()).toBe(pendingAnchor);
});

test('very long single paragraph stays virtualized and literal HTML stays inert', async () => {
  await importText(
    '单段.txt',
    '<img src=x onerror="window.pwned=true">' +
      '超长单段落中文。'.repeat(30000),
  );
  expect(await page.locator('[data-paragraph]').count()).toBeLessThan(20);
  expect(await page.locator('article img')).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).pwned)).toBeUndefined();
  await scrollDown(12000);
  await page.screenshot({ path: join(dir, 'long-paragraph.png') });
});

test('active-book quit flushes pending position, and confirmed encoding switch resets it', async () => {
  await importText(
    'lifecycle.txt',
    Array.from(
      { length: 600 },
      (_, i) => `Paragraph ${i}: ${'Quiet reading. '.repeat(20)}`,
    ).join('\n'),
  );
  await scrollDown(3000);
  await scrollDown(1500);
  const anchor = await topParagraph();
  expect(anchor).toBeGreaterThan(0);
  await app.close();
  await launch();
  await page.getByRole('button', { name: '继续阅读 lifecycle' }).click();
  await page.waitForTimeout(500);
  expect(await topParagraph()).toBe(anchor);
  await page.getByRole('button', { name: '切换编码', exact: true }).click();
  await page.getByLabel('文本编码').selectOption('gb18030');
  await page.getByRole('button', { name: '使用此编码' }).click();
  await page.getByRole('button', { name: '取消', exact: true }).click();
  expect(await topParagraph()).toBe(anchor);
  await page.getByRole('button', { name: '切换编码', exact: true }).click();
  await page.getByLabel('文本编码').selectOption('gb18030');
  await page.getByRole('button', { name: '使用此编码' }).click();
  await page.getByRole('button', { name: '确认重置并切换' }).click();
  await page.waitForTimeout(500);
  expect(await topParagraph()).toBe(0);
  await expect(page.getByTestId('progress')).toHaveText('0.0%');
  await expect(page.locator('.reading-footer')).toContainText('GB18030');
  await page.getByRole('button', { name: '书架' }).click();
  await page.getByRole('button', { name: '继续阅读 lifecycle' }).click();
  await page.waitForTimeout(500);
  expect(await topParagraph()).toBe(0);
});
