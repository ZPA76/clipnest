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

  const seededItems = Array.from({ length: 240 }, (_value, index) => ({
    id: `seed-${index}`,
    type: 'text',
    text: `历史压力测试记录 ${String(index).padStart(3, '0')}｜中文内容`,
    createdAt: new Date(Date.now() - index * 1000).toISOString(),
    pinned: index === 3,
    favoriteAt: index === 3 ? new Date().toISOString() : null,
    formats: ['text/plain']
  }));
  fs.writeFileSync(path.join(profile, 'clipnest-data.json'), JSON.stringify({
    version: 3,
    settings: {
      shortcut: 'Ctrl+Shift+V',
      launchAtStartup: false,
      autoPaste: true,
      closeToTray: true
    },
    categories: [],
    items: seededItems
  }), 'utf8');

  const electronApp = await electron.launch({
    executablePath: packagedExecutable || require('electron'),
    args: packagedExecutable ? ['--test-mode'] : [projectRoot, '--test-mode'],
    env: { ...process.env, CLIPNEST_USER_DATA: profile }
  });
  let page = await electronApp.firstWindow();
  const previousClipboard = await electronApp.evaluate(({ clipboard }) => ({
    text: clipboard.readText(),
    image: clipboard.readImage().isEmpty() ? '' : clipboard.readImage().toDataURL()
  }));

  try {
    await page.setViewportSize({ width: 842, height: 676 });
    await page.locator('.text-item').first().waitFor({ timeout: 5000 });
    assert.ok(Number(await page.locator('#history-count').textContent()) >= 240);
    await page.locator('#settings-button').waitFor({ state: 'visible' });

    const content = page.locator('#content');
    const beforeScroll = await content.evaluate((element) => ({
      top: element.scrollTop,
      height: element.clientHeight,
      scrollHeight: element.scrollHeight
    }));
    assert.ok(beforeScroll.scrollHeight > beforeScroll.height);
    await content.hover();
    await page.mouse.wheel(0, 900);
    await page.waitForTimeout(350);
    const afterScroll = await content.evaluate((element) => element.scrollTop);
    assert.ok(afterScroll > beforeScroll.top, `wheel did not scroll: ${beforeScroll.top} -> ${afterScroll}`);

    const unicodeText = 'ClipNest 中文编码测试｜地层压力｜𠀀｜✓\n第二行内容\n第三行应在双击后显示';
    await electronApp.evaluate(({ clipboard }, text) => clipboard.writeText(text), unicodeText);
    const unicodeCard = page.locator('.text-item').filter({ hasText: unicodeText });
    await unicodeCard.waitFor({ timeout: 5000 });
    assert.equal(await unicodeCard.locator('.item-text').textContent(), unicodeText);

    const clamp = await unicodeCard.locator('.item-text').evaluate((element) => ({
      clientHeight: element.clientHeight,
      lineHeight: Number.parseFloat(getComputedStyle(element).lineHeight),
      lineClamp: getComputedStyle(element).webkitLineClamp
    }));
    assert.equal(clamp.lineClamp, '2');
    assert.ok(clamp.clientHeight <= clamp.lineHeight * 2 + 1, JSON.stringify(clamp));
    await unicodeCard.dblclick();
    await page.locator('#detail-dialog').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#detail-text').textContent(), unicodeText);
    await page.locator('#close-detail-button').click();

    const countBeforeInternalCopy = Number(await page.locator('#history-count').textContent());
    await unicodeCard.getByRole('button', { name: '复制' }).click();
    const unicodeItemId = await unicodeCard.getAttribute('data-id');
    for (let attempt = 0; attempt < 24; attempt += 1) {
      await page.evaluate((id) => window.clipApi.copyItem(id), unicodeItemId);
    }
    await page.waitForTimeout(250);
    assert.equal(await electronApp.evaluate(({ clipboard }) => clipboard.readText().replace(/\r\n/g, '\n')), unicodeText);
    await page.waitForTimeout(3300);
    assert.equal(Number(await page.locator('#history-count').textContent()), countBeforeInternalCopy);

    const countBeforeBinary = Number(await page.locator('#history-count').textContent());
    await electronApp.evaluate(({ clipboard }) => {
      clipboard.clear();
      clipboard.writeBuffer('application/x-clipnest-binary-test', Buffer.from([0xff, 0xfe, 0xfd, 0xfc]));
    });
    await page.waitForTimeout(900);
    assert.equal(Number(await page.locator('#history-count').textContent()), countBeforeBinary);

    await page.locator('#settings-button').click();
    assert.equal(await page.locator('#settings-dialog').getAttribute('open'), '');
    await page.locator('#data-path').waitFor();
    assert.ok((await page.locator('#data-path').textContent()).includes('clipnest-e2e-'));
    assert.match(await page.locator('#app-version').textContent(), /ClipNest v1\.2\.0/);
    await page.locator('#shortcut-input').click();
    await page.keyboard.press('Control+Alt+F9');
    await page.locator('#save-settings-button').click();
    await page.locator('#settings-dialog').waitFor({ state: 'hidden' });
    const shortcutRegistered = await electronApp.evaluate(({ globalShortcut }) => globalShortcut.isRegistered('Ctrl+Alt+F9'));
    assert.equal(shortcutRegistered, true);

    await page.locator('[data-tab="favorites"]').click();
    await page.locator('#add-category-button').click();
    await page.locator('#category-name-input').fill('工作模板');
    await page.locator('#save-category-button').click();
    await page.locator('#category-edit-dialog').waitFor({ state: 'hidden' });
    await page.locator('.category-row').filter({ hasText: '工作模板' }).waitFor();
    const favoriteCard = page.locator('.text-item').first();
    await favoriteCard.getByRole('button', { name: '移动到分类' }).click();
    await page.locator('.category-picker-option').filter({ hasText: '工作模板' }).click();
    await page.locator('#category-picker-dialog').waitFor({ state: 'hidden' });
    const workCategory = page.locator('.category-row').filter({ hasText: '工作模板' });
    await workCategory.click();
    await page.waitForTimeout(180);
    assert.equal(await page.locator('.text-item').count(), 1);
    await workCategory.getByRole('button', { name: '重命名分类' }).click();
    await page.locator('#category-name-input').fill('固定回复');
    await page.locator('#save-category-button').click();
    await page.locator('.category-row').filter({ hasText: '固定回复' }).waitFor();

    const repairedBounds = await electronApp.evaluate(async ({ app, BrowserWindow, screen }) => {
      const window = BrowserWindow.getAllWindows().find((candidate) => candidate.getTitle() === '剪藏');
      const area = screen.getPrimaryDisplay().workArea;
      const bounds = window.getBounds();
      window.setBounds({ ...bounds, x: area.x - 190 });
      app.emit('activate');
      await new Promise((resolve) => setTimeout(resolve, 350));
      return { bounds: window.getBounds(), area };
    });
    assert.ok(repairedBounds.bounds.x >= repairedBounds.area.x, JSON.stringify(repairedBounds));

    await electronApp.evaluate(({ clipboard, nativeImage }) => {
      const png = nativeImage.createFromDataURL('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=');
      clipboard.writeImage(png);
    });
    await page.locator('[data-tab="nontext"]').click();
    await page.locator('.image-item').first().waitFor({ timeout: 5000 });

    const appInfo = await page.evaluate(() => window.clipApi.getAppInfo());
    assert.equal(appInfo.trayReady, true);
    assert.deepEqual(appInfo.trayIcon, { loaded: true, width: 16, height: 16 });
    assert.ok(appInfo.storage.itemCount >= 241);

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

    await page.screenshot({ path: screenshot });

    const recoveryState = await electronApp.evaluate(async ({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows().find((candidate) => candidate.getTitle() === '剪藏');
      window.webContents.forcefullyCrashRenderer();
      await new Promise((resolve) => setTimeout(resolve, 1800));
      return {
        crashed: window.webContents.isCrashed(),
        loading: window.webContents.isLoading(),
        url: window.webContents.getURL()
      };
    });
    assert.equal(recoveryState.crashed, false, JSON.stringify(recoveryState));
    assert.match(recoveryState.url, /src\/renderer\/index\.html$/);
    console.log(JSON.stringify({
      ok: true,
      screenshot,
      profile,
      scroll: { before: beforeScroll.top, after: afterScroll },
      repairedBounds,
      recoveryState,
      appInfo
    }, null, 2));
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
