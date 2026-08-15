const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');

(async () => {
  const projectRoot = path.resolve(__dirname, '..');
  const executablePath = path.join(projectRoot, 'release', 'win-unpacked', '剪藏.exe');
  assert.ok(fs.existsSync(executablePath), 'Packaged executable was not found');

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'clipnest-startup-'));
  fs.writeFileSync(path.join(profile, 'clipnest-data.json'), JSON.stringify({
    version: 1,
    settings: {
      shortcut: 'Ctrl+Alt+F10',
      launchAtStartup: true,
      autoPaste: true,
      closeToTray: true
    },
    items: []
  }), 'utf8');

  const electronApp = await electron.launch({
    executablePath,
    args: ['--hidden'],
    env: { ...process.env, CLIPNEST_USER_DATA: profile }
  });
  const page = await electronApp.firstWindow();

  try {
    const enabledState = await electronApp.evaluate(({ app }) => app.getLoginItemSettings({
      path: process.execPath,
      args: ['--hidden']
    }));
    assert.equal(enabledState.openAtLogin, true);

    const disabled = await page.evaluate(() => window.clipApi.saveSettings({
      shortcut: 'Ctrl+Alt+F10',
      launchAtStartup: false,
      autoPaste: true
    }));
    assert.equal(disabled.ok, true);

    const disabledState = await electronApp.evaluate(({ app }) => app.getLoginItemSettings({
      path: process.execPath,
      args: ['--hidden']
    }));
    assert.equal(disabledState.openAtLogin, false);
    console.log(JSON.stringify({ ok: true, enabled: true, cleanedUp: true }, null, 2));
  } finally {
    await electronApp.evaluate(({ app }) => app.setLoginItemSettings({
      openAtLogin: false,
      path: process.execPath,
      args: ['--hidden']
    })).catch(() => {});
    await electronApp.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
