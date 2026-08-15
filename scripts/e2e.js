const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');

(async () => {
  const projectRoot = path.resolve(__dirname, '..');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'clipnest-e2e-'));
  const packagedExecutable = process.env.CLIPNEST_EXECUTABLE || '';
  const screenshotName = packagedExecutable ? 'clipnest-packaged.png' : 'clipnest-main.png';
  const screenshot = path.join(projectRoot, 'test-artifacts', screenshotName);
  fs.mkdirSync(path.dirname(screenshot), { recursive: true });

  const electronApp = await electron.launch({
    executablePath: packagedExecutable || require('electron'),
    args: packagedExecutable ? ['--test-mode'] : [projectRoot, '--test-mode'],
    env: { ...process.env, CLIPNEST_USER_DATA: profile }
  });
  const page = await electronApp.firstWindow();
  const previousClipboard = await electronApp.evaluate(({ clipboard }) => ({
    text: clipboard.readText(),
    image: clipboard.readImage().isEmpty() ? '' : clipboard.readImage().toDataURL()
  }));

  try {
    await electronApp.evaluate(({ clipboard }) => clipboard.writeText('ClipNest 自动测试文本'));
    const testTextCard = page.locator('.text-item').filter({ hasText: 'ClipNest 自动测试文本' });
    await testTextCard.waitFor({ timeout: 5000 });
    assert.ok(Number(await page.locator('#history-count').textContent()) >= 1);

    await testTextCard.locator('.favorite').click();
    await page.locator('[data-tab="favorites"]').click();
    await page.locator('.text-item').filter({ hasText: 'ClipNest 自动测试文本' }).waitFor();

    await page.locator('[data-tab="history"]').click();
    await page.locator('.text-item').filter({ hasText: 'ClipNest 自动测试文本' }).locator('.action-button[title="复制"]').click();
    const copied = await electronApp.evaluate(({ clipboard }) => clipboard.readText());
    assert.equal(copied, 'ClipNest 自动测试文本');

    await page.waitForTimeout(1800);
    const imageClipboard = await electronApp.evaluate(({ clipboard, nativeImage }) => {
      const png = nativeImage.createFromDataURL('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=');
      clipboard.writeImage(png);
      return { empty: png.isEmpty(), size: png.getSize(), formats: clipboard.availableFormats() };
    });
    assert.equal(imageClipboard.empty, false, JSON.stringify(imageClipboard));
    await page.locator('[data-tab="nontext"]').click();
    await page.locator('.image-item').waitFor({ timeout: 5000 });
    assert.ok(Number(await page.locator('#nontext-count').textContent()) >= 1);
    const imageFooterBackground = await page.locator('.image-footer').evaluate((element) => getComputedStyle(element).backgroundColor);
    assert.equal(imageFooterBackground, 'rgb(255, 255, 255)');
    const imageLayout = await page.locator('.image-item').evaluate((card) => {
      const preview = card.querySelector('.image-preview');
      const image = card.querySelector('img');
      const footer = card.querySelector('.image-footer');
      return {
        card: card.getBoundingClientRect().toJSON(),
        preview: preview.getBoundingClientRect().toJSON(),
        image: image.getBoundingClientRect().toJSON(),
        footer: footer.getBoundingClientRect().toJSON()
      };
    });
    assert.ok(imageLayout.image.height >= 168 && imageLayout.image.height <= 170);

    await page.locator('#settings-button').click();
    assert.equal(await page.locator('#settings-dialog').getAttribute('open'), '');
    await page.locator('#shortcut-input').click();
    await page.keyboard.press('Control+Alt+F9');
    await page.locator('#save-settings-button').click();
    await page.locator('#settings-dialog').waitFor({ state: 'hidden' });
    const shortcutRegistered = await electronApp.evaluate(({ globalShortcut }) => globalShortcut.isRegistered('Ctrl+Alt+F9'));
    assert.equal(shortcutRegistered, true);

    const appInfo = await page.evaluate(() => window.clipApi.getAppInfo());
    assert.equal(appInfo.trayReady, true);
    assert.deepEqual(appInfo.trayIcon, { loaded: true, width: 16, height: 16 });

    const minimizeState = await electronApp.evaluate(async ({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows().find((candidate) => candidate.getTitle() === '剪藏');
      window.minimize();
      await new Promise((resolve) => setTimeout(resolve, 180));
      return { visible: window.isVisible(), minimized: window.isMinimized() };
    });
    assert.equal(minimizeState.visible, false);
    await electronApp.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows().find((candidate) => candidate.getTitle() === '剪藏');
      window.show();
      window.focus();
    });

    await page.setViewportSize({ width: 1040, height: 700 });
    await page.screenshot({ path: screenshot });
    console.log(JSON.stringify({ ok: true, screenshot, profile, imageFooterBackground, imageLayout }, null, 2));
  } finally {
    await electronApp.evaluate(({ clipboard, nativeImage }, previous) => {
      if (previous.image) clipboard.writeImage(nativeImage.createFromDataURL(previous.image));
      else if (previous.text) clipboard.writeText(previous.text);
      else clipboard.clear();
    }, previousClipboard);
    await electronApp.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
