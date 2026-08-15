const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  shell,
  Tray
} = require('electron');
const { ClipboardStore } = require('./store');

const isTestMode = process.argv.includes('--test-mode');
const customUserData = process.env.CLIPNEST_USER_DATA;
if (customUserData) app.setPath('userData', customUserData);

let mainWindow = null;
let tray = null;
let store = null;
let pollTimer = null;
let isQuitting = false;
let lastObservedHash = '';
let captureSuspendedUntil = 0;
let registeredShortcut = '';
let previousForegroundHandle = '0';
let trayIconInfo = { loaded: false, width: 0, height: 0 };

const gotSingleInstanceLock = isTestMode || app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => showWindow());
  app.whenReady().then(bootstrap);
}

function hashClipboard(kind, value) {
  const hash = crypto.createHash('sha256');
  hash.update(kind);
  hash.update(value);
  return hash.digest('hex');
}

function makeTrayIcon() {
  const candidates = ['tray-icon.png', 'icon.png'];
  for (const fileName of candidates) {
    const imagePath = path.join(app.getAppPath(), 'assets', fileName);
    const loaded = nativeImage.createFromPath(imagePath);
    if (!loaded.isEmpty()) {
      const image = loaded.resize({ width: 16, height: 16, quality: 'best' });
      const size = image.getSize();
      trayIconInfo = { loaded: !image.isEmpty(), width: size.width, height: size.height };
      return image;
    }
  }
  throw new Error('Could not load the tray icon');
}

async function bootstrap() {
  store = new ClipboardStore(app.getPath('userData'));
  store.init();

  createWindow();
  createTray();
  setupIpc();
  registerConfiguredShortcut();
  applyStartupSetting(store.getSettings().launchAtStartup);
  startClipboardMonitor();

  if (!process.argv.includes('--hidden')) showWindow();
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1040,
    height: 700,
    minWidth: 760,
    minHeight: 520,
    show: false,
    icon: path.join(__dirname, '..', '..', 'assets', 'icon.ico'),
    backgroundColor: '#eef2f3',
    autoHideMenuBar: true,
    title: '剪藏',
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#182225',
      symbolColor: '#f2f7f6',
      height: 42
    },
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  mainWindow.on('close', (event) => {
    if (!isQuitting && store.getSettings().closeToTray) {
      event.preventDefault();
      mainWindow.hide();
    }
  });
  mainWindow.on('minimize', (event) => {
    event.preventDefault();
    mainWindow.hide();
  });
}

function createTray() {
  const trayIcon = makeTrayIcon();
  tray = new Tray(trayIcon);
  tray.setImage(trayIcon);
  tray.setToolTip('剪藏');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '打开剪藏', click: showWindow },
    { type: 'separator' },
    {
      label: '退出',
      click: () => {
        isQuitting = true;
        app.quit();
      }
    }
  ]));
  tray.on('click', showWindow);
  tray.on('double-click', showWindow);
}

async function showWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (!mainWindow.isVisible() || !mainWindow.isFocused()) {
    try {
      const handle = await getForegroundWindowHandle();
      const ownHandle = getOwnWindowHandle();
      if (handle !== '0' && handle !== ownHandle) previousForegroundHandle = handle;
    } catch (error) {
      console.warn('Could not capture the previous window:', error.message);
    }
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  mainWindow.webContents.send('window-shown');
}

function broadcastDataChanged() {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('data-changed');
}

function startClipboardMonitor() {
  inspectClipboard();
  pollTimer = setInterval(inspectClipboard, 450);
}

function inspectClipboard() {
  if (Date.now() < captureSuspendedUntil) return;

  try {
    const formats = clipboard.availableFormats('clipboard');
    const filePaths = extractFilePaths(formats);
    if (filePaths.length) {
      const fingerprint = hashClipboard('files', filePaths.join('\0'));
      if (fingerprint !== lastObservedHash) {
        lastObservedHash = fingerprint;
        store.addFiles(filePaths, { formats });
        broadcastDataChanged();
      }
      return;
    }

    const image = clipboard.readImage('clipboard');
    const hasImageFormat = formats.some((format) => /image|bitmap|dib/i.test(format));
    if (hasImageFormat && !image.isEmpty()) {
      const png = image.toPNG();
      const fingerprint = hashClipboard('image', png);
      if (fingerprint !== lastObservedHash) {
        lastObservedHash = fingerprint;
        const size = image.getSize();
        const previewWidth = Math.min(420, Math.max(1, size.width));
        const thumb = image.resize({ width: previewWidth, quality: 'good' }).toPNG();
        store.addImage(png, thumb, { ...size, formats });
        broadcastDataChanged();
      }
      return;
    }

    const text = clipboard.readText('clipboard');
    if (text && text.trim()) {
      const fingerprint = hashClipboard('text', text);
      if (fingerprint !== lastObservedHash) {
        lastObservedHash = fingerprint;
        store.addText(text, { formats });
        broadcastDataChanged();
      }
    }
  } catch (error) {
    console.error('Clipboard inspection failed:', error);
  }
}

function extractFilePaths(formats) {
  try {
    const fileNameFormat = formats.find((format) => /^FileNameW$/i.test(format));
    if (fileNameFormat) {
      const value = clipboard.readBuffer(fileNameFormat).toString('utf16le');
      return value.split('\0').map((item) => item.trim()).filter((item) => path.isAbsolute(item));
    }

    const dropFormat = formats.find((format) => /^CF_HDROP$/i.test(format));
    if (dropFormat) {
      const data = clipboard.readBuffer(dropFormat);
      if (data.length >= 20) {
        const offset = data.readUInt32LE(0);
        const isWide = Boolean(data.readUInt32LE(16));
        const value = isWide ? data.subarray(offset).toString('utf16le') : data.subarray(offset).toString('latin1');
        return value.split('\0').map((item) => item.trim()).filter((item) => path.isAbsolute(item));
      }
    }
  } catch (error) {
    console.warn('Could not read file clipboard format:', error.message);
  }
  return [];
}

function writeItemToClipboard(item) {
  captureSuspendedUntil = Date.now() + 1600;
  if (item.type === 'text') {
    clipboard.writeText(item.text);
    lastObservedHash = hashClipboard('text', item.text);
    return Promise.resolve();
  }
  if (item.type === 'image') {
    const imagePath = store.resolveImage(item, false);
    const image = nativeImage.createFromPath(imagePath);
    if (image.isEmpty()) return Promise.reject(new Error('图片文件不存在或无法读取'));
    const png = image.toPNG();
    clipboard.writeImage(image);
    lastObservedHash = hashClipboard('image', png);
    return Promise.resolve();
  }
  if (item.type === 'files') {
    lastObservedHash = hashClipboard('files', item.files.join('\0'));
    return setFileClipboard(item.files);
  }
  return Promise.reject(new Error('不支持的剪贴板类型'));
}

function encodePowerShell(script) {
  return Buffer.from(script, 'utf16le').toString('base64');
}

function runPowerShell(script) {
  return new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', [
      '-NoProfile',
      '-STA',
      '-NonInteractive',
      '-WindowStyle', 'Hidden',
      '-EncodedCommand', encodePowerShell(script)
    ], { windowsHide: true });
    child.once('error', reject);
    child.once('exit', (code) => code === 0 ? resolve() : reject(new Error(`PowerShell exited with ${code}`)));
  });
}

function nativeHelperPath() {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'app.asar.unpacked', 'assets', 'ClipNest.Native.exe');
  }
  return path.join(__dirname, '..', '..', 'assets', 'ClipNest.Native.exe');
}

function runNativeHelper(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(nativeHelperPath(), args, { windowsHide: true });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.once('error', reject);
    child.once('exit', (code) => {
      if (code === 0) resolve(stdout.trim());
      else reject(new Error(stderr.trim() || `Native helper exited with ${code}`));
    });
  });
}

async function getForegroundWindowHandle() {
  const output = await runNativeHelper(['foreground']);
  const handle = output.match(/\d+/)?.[0] || '0';
  return handle;
}

function getOwnWindowHandle() {
  const buffer = mainWindow.getNativeWindowHandle();
  return process.arch === 'x64'
    ? buffer.readBigUInt64LE(0).toString()
    : String(buffer.readUInt32LE(0));
}

function setFileClipboard(files) {
  const escaped = files.map((file) => `'${file.replace(/'/g, "''")}'`).join(',');
  return runPowerShell(`
    Add-Type -AssemblyName System.Windows.Forms
    $items = New-Object System.Collections.Specialized.StringCollection
    $items.AddRange([string[]]@(${escaped}))
    [System.Windows.Forms.Clipboard]::SetFileDropList($items)
  `);
}

function sendPasteKeystroke() {
  return runNativeHelper(['paste', previousForegroundHandle]);
}

function registerConfiguredShortcut() {
  const shortcut = store.getSettings().shortcut;
  const result = tryRegisterShortcut(shortcut);
  if (!result.ok) console.error(result.error);
}

function tryRegisterShortcut(shortcut) {
  if (registeredShortcut) globalShortcut.unregister(registeredShortcut);
  try {
    const registered = globalShortcut.register(shortcut, showWindow);
    if (!registered) throw new Error(`快捷键 ${shortcut} 已被其他程序占用`);
    registeredShortcut = shortcut;
    return { ok: true, shortcut };
  } catch (error) {
    if (registeredShortcut && registeredShortcut !== shortcut) {
      globalShortcut.register(registeredShortcut, showWindow);
    }
    return { ok: false, error: error.message };
  }
}

function applyStartupSetting(enabled) {
  if (isTestMode) return;
  const executable = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
  const options = {
    openAtLogin: Boolean(enabled),
    path: executable,
    args: ['--hidden']
  };
  if (!app.isPackaged) options.args.unshift(app.getAppPath());
  app.setLoginItemSettings(options);
}

function imageDataUrl(item) {
  const imagePath = store.resolveImage(item, true);
  if (!imagePath || !fs.existsSync(imagePath)) return null;
  return `data:image/png;base64,${fs.readFileSync(imagePath).toString('base64')}`;
}

function setupIpc() {
  ipcMain.handle('state:get', (_event, { tab, query } = {}) => store.snapshot(tab, query));
  ipcMain.handle('image:get-preview', (_event, id) => imageDataUrl(store.getItem(id)));
  ipcMain.handle('item:favorite', (_event, id) => {
    const item = store.toggleFavorite(id);
    broadcastDataChanged();
    return item;
  });
  ipcMain.handle('item:delete', (_event, id) => {
    const deleted = store.deleteItem(id);
    broadcastDataChanged();
    return deleted;
  });
  ipcMain.handle('tab:clear', (_event, tab) => {
    const count = store.clearTab(tab);
    broadcastDataChanged();
    return count;
  });
  ipcMain.handle('item:copy', async (_event, id) => {
    const item = store.getItem(id);
    if (!item) throw new Error('记录不存在');
    await writeItemToClipboard(item);
    return true;
  });
  ipcMain.handle('item:paste', async (_event, id) => {
    const item = store.getItem(id);
    if (!item) throw new Error('记录不存在');
    await writeItemToClipboard(item);
    mainWindow.hide();
    if (store.getSettings().autoPaste) await sendPasteKeystroke();
    return true;
  });
  ipcMain.handle('settings:save', (_event, patch) => {
    const current = store.getSettings();
    const nextShortcut = String(patch.shortcut || current.shortcut);
    if (nextShortcut !== current.shortcut) {
      const previousShortcut = registeredShortcut;
      const result = tryRegisterShortcut(nextShortcut);
      if (!result.ok) {
        registeredShortcut = previousShortcut;
        if (previousShortcut) globalShortcut.register(previousShortcut, showWindow);
        return { ok: false, error: result.error, settings: current };
      }
    }

    const settings = store.updateSettings({
      shortcut: nextShortcut,
      launchAtStartup: Boolean(patch.launchAtStartup),
      autoPaste: Boolean(patch.autoPaste),
      closeToTray: true
    });
    applyStartupSetting(settings.launchAtStartup);
    broadcastDataChanged();
    return { ok: true, settings };
  });
  ipcMain.handle('app:open-data-folder', () => shell.openPath(app.getPath('userData')));
  ipcMain.handle('app:hide', () => mainWindow.hide());
  ipcMain.handle('app:info', () => ({
    version: app.getVersion(),
    packaged: app.isPackaged,
    trayReady: Boolean(tray && !tray.isDestroyed()),
    trayIcon: { ...trayIconInfo }
  }));
}

app.on('before-quit', () => {
  isQuitting = true;
  clearInterval(pollTimer);
  globalShortcut.unregisterAll();
  if (store) store.close();
});

app.on('activate', showWindow);
