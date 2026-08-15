const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');

(async () => {
  const projectRoot = path.resolve(__dirname, '..');
  const outputDir = path.join(projectRoot, 'docs', 'images');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'clipnest-docs-'));
  fs.mkdirSync(outputDir, { recursive: true });

  const electronApp = await electron.launch({
    executablePath: require('electron'),
    args: [projectRoot, '--test-mode'],
    env: { ...process.env, CLIPNEST_USER_DATA: profile }
  });
  const page = await electronApp.firstWindow();
  const previousClipboard = await electronApp.evaluate(({ clipboard }) => ({
    text: clipboard.readText(),
    image: clipboard.readImage().isEmpty() ? '' : clipboard.readImage().toDataURL()
  }));

  try {
    await page.evaluate(async () => {
      await window.clipApi.clearTab('history');
      await window.clipApi.clearTab('nontext');
    });

    const samples = [
      '感谢您的反馈，我们会尽快处理并回复。',
      '会议时间：周五 14:30\n地点：第一会议室',
      'https://github.com/example/clipnest'
    ];
    for (const sample of samples) {
      await electronApp.evaluate(({ clipboard }, text) => clipboard.writeText(text), sample);
      await page.waitForTimeout(650);
    }

    await page.locator('[data-tab="history"]').click();
    await page.locator('.text-item').filter({ hasText: '感谢您的反馈' }).locator('.favorite').click();
    await page.waitForTimeout(180);
    await page.setViewportSize({ width: 1040, height: 700 });
    await page.screenshot({ path: path.join(outputDir, 'history.png') });

    await page.locator('.text-item').filter({ hasText: '会议时间' }).dblclick();
    await page.locator('#detail-dialog').waitFor({ state: 'visible' });
    await page.screenshot({ path: path.join(outputDir, 'history-detail.png') });
    await page.locator('#close-detail-button').click();

    await page.locator('[data-tab="favorites"]').click();
    await page.locator('#add-category-button').click();
    await page.locator('#category-name-input').fill('固定回复');
    await page.locator('#save-category-button').click();
    const favorite = page.locator('.text-item').filter({ hasText: '感谢您的反馈' });
    await favorite.getByRole('button', { name: '移动到分类' }).click();
    await page.locator('.category-picker-option').filter({ hasText: '固定回复' }).click();
    await page.locator('.category-row').filter({ hasText: '固定回复' }).click();
    await page.screenshot({ path: path.join(outputDir, 'favorites.png') });

    const iconData = fs.readFileSync(path.join(projectRoot, 'assets', 'icon.png')).toString('base64');
    await electronApp.evaluate(({ clipboard, nativeImage }, dataUrl) => {
      clipboard.writeImage(nativeImage.createFromDataURL(dataUrl));
    }, `data:image/png;base64,${iconData}`);
    await page.waitForTimeout(700);
    await page.locator('[data-tab="nontext"]').click();
    await page.locator('.image-item').waitFor({ timeout: 5000 });
    await page.screenshot({ path: path.join(outputDir, 'nontext.png') });

    await page.locator('#settings-button').click();
    await page.locator('#settings-dialog').waitFor();
    await page.screenshot({ path: path.join(outputDir, 'settings.png') });
    console.log(`Created documentation screenshots in ${outputDir}`);
  } finally {
    await electronApp.evaluate(({ clipboard, nativeImage }, previous) => {
      if (previous.image) clipboard.writeImage(nativeImage.createFromDataURL(previous.image));
      else if (previous.text) clipboard.writeText(previous.text);
      else clipboard.clear();
    }, previousClipboard).catch(() => {});
    await electronApp.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
