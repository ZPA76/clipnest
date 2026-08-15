const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');

(async () => {
  const projectRoot = path.resolve(__dirname, '..');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'clipnest-ui-'));
  const packagedExecutable = process.env.CLIPNEST_EXECUTABLE || '';
  const mainApp = await electron.launch({
    executablePath: packagedExecutable || require('electron'),
    args: packagedExecutable ? ['--test-mode'] : [projectRoot, '--test-mode'],
    env: { ...process.env, CLIPNEST_USER_DATA: profile }
  });
  const mainPage = await mainApp.firstWindow();
  const previousClipboard = await mainApp.evaluate(({ clipboard }) => ({
    text: clipboard.readText(),
    image: clipboard.readImage().isEmpty() ? '' : clipboard.readImage().toDataURL()
  }));

  await mainApp.evaluate(({ clipboard }) => clipboard.writeText('ClipNest 跨应用自动粘贴测试'));
  await mainPage.locator('.text-item').filter({ hasText: 'ClipNest 跨应用自动粘贴测试' }).waitFor({ timeout: 5000 });

  const targetApp = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(projectRoot, 'tests', 'paste-target-app')]
  });
  const targetPage = await targetApp.firstWindow();
  await targetPage.locator('#target').click();
  await targetPage.bringToFront();

  let cleaned = false;
  async function cleanup() {
    if (cleaned) return;
    cleaned = true;
    await mainApp.evaluate(({ clipboard, nativeImage }, previous) => {
      if (previous.image) clipboard.writeImage(nativeImage.createFromDataURL(previous.image));
      else if (previous.text) clipboard.writeText(previous.text);
      else clipboard.clear();
    }, previousClipboard).catch(() => {});
    await targetApp.close().catch(() => {});
    await mainApp.close().catch(() => {});
    fs.rmSync(profile, { recursive: true, force: true });
  }

  process.once('SIGINT', () => cleanup().finally(() => process.exit(0)));
  process.once('SIGTERM', () => cleanup().finally(() => process.exit(0)));
  console.log('READY: ClipNest and paste target are running');
  await new Promise((resolve) => setTimeout(resolve, 120000));
  await cleanup();
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
