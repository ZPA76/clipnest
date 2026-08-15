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
  screen,
  shell,
  Tray
} = require('electron');
const { ClipboardStore, isLikelyCorruptedText } = require('./store');
const { AppLogger } = require('./logger');

const isTestMode = process.argv.includes('--test-mode');
const customUserData = process.env.CLIPNEST_USER_DATA;
if (customUserData) app.setPath('userData', customUserData);

let mainWindow = null;
let tray = null;
let store = null;
let pollTimer = null;
let isQuitting = false;
let lastObservedHash = '';
let pendingClipboard = null;
let captureSuspendedUntil = 0;
let internalClipboardWrite = null;
let registeredShortcut = '';
let previousForegroundHandle = '0';
let trayIconInfo = { loaded: false, width: 0, height: 0 };
let logger = null;
let handlingFatalError = false;

const gotSingleInstanceLock = isTestMode || app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => showWindow());
  app.whenReady().then(bootstrap).catch(handleFatalError);
}

function hashClipboard(kind, value) {
  const hash = crypto.createHash('sha256');
  hash.update(kind);
  hash.update(value);
  return hash.digest('hex');
}

function normalizeClipboardText(value) {
  return String(value || '').replace(/\r\n/g, '\n');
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
  logger = new AppLogger(app.getPath('userData'));
  logger.info('app-start', { version: app.getVersion(), recoveredLaunch: process.argv.includes('--recovered') });
  store = new ClipboardStore(app.getPath('userData'), {
    onError: (error, details) => logger.error('store-error', error, details)
  });
  store.init();
  const storage = store.storageInfo();
  if (storage.diagnostics.removedInvalidItems || storage.diagnostics.recoveredFromBackup) {
    logger.info('store-recovery', storage.diagnostics);
  }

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
    center: true,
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
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    logger?.error('renderer-process-gone', new Error(details.reason), details);
    if (isQuitting || details.reason === 'clean-exit') return;
    setTimeout(() => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.reload();
    }, 600);
  });
  mainWindow.webContents.on('unresponsive', () => logger?.info('renderer-unresponsive'));
  mainWindow.webContents.on('responsive', () => logger?.info('renderer-responsive'));
  mainWindow.webContents.on('preload-error', (_event, preloadPath, error) => {
    logger?.error('preload-error', error, { preloadPath });
  });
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
  ensureWindowVisible();
  mainWindow.show();
  mainWindow.focus();
  mainWindow.webContents.send('window-shown');
}

function ensureWindowVisible() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const bounds = mainWindow.getBounds();
  const workArea = screen.getDisplayMatching(bounds).workArea;
  const width = Math.min(bounds.width, workArea.width);
  const height = Math.min(bounds.height, workArea.height);
  const x = Math.min(Math.max(bounds.x, workArea.x), workArea.x + workArea.width - width);
  const y = Math.min(Math.max(bounds.y, workArea.y), workArea.y + workArea.height - height);
  if (x !== bounds.x || y !== bounds.y || width !== bounds.width || height !== bounds.height) {
    mainWindow.setBounds({ x, y, width, height });
    logger?.info('window-bounds-repaired', { from: bounds, to: { x, y, width, height } });
  }
}

function broadcastDataChanged() {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('data-changed');
}

function startClipboardMonitor() {
  inspectClipboard();
  pollTimer = setInterval(inspectClipboard, 250);
}

function inspectClipboard() {
  if (Date.now() < captureSuspendedUntil) return;

  try {
    const formats = clipboard.availableFormats('clipboard');
    if (!formats.length) {
      pendingClipboard = null;
      return;
    }
    const filePaths = extractFilePaths(formats);
    if (filePaths.length) {
      const fingerprint = hashClipboard('files', filePaths.join('\0'));
      return stageClipboardCandidate({ kind: 'files', fingerprint, formats, filePaths });
    }

    const image = clipboard.readImage('clipboard');
    const hasImageFormat = formats.some((format) => /image|bitmap|dib/i.test(format));
    if (hasImageFormat && !image.isEmpty()) {
      const png = image.toPNG();
      const fingerprint = hashClipboard('image', png);
      const size = image.getSize();
      const previewWidth = Math.min(420, Math.max(1, size.width));
      const thumb = image.resize({ width: previewWidth, quality: 'good' }).toPNG();
      return stageClipboardCandidate({ kind: 'image', fingerprint, formats, png, thumb, size });
    }

    const hasPlainText = formats.some((format) => /^text\/plain(?:$|;)/i.test(format) || /unicode.*text/i.test(format));
    if (!hasPlainText) {
      pendingClipboard = null;
      return;
    }
    const text = normalizeClipboardText(clipboard.readText('clipboard'));
    if (text && text.trim()) {
      const fingerprint = hashClipboard('text', text);
      return stageClipboardCandidate({ kind: 'text', fingerprint, formats, text });
    }
    pendingClipboard = null;
  } catch (error) {
    logger?.error('clipboard-inspection-failed', error);
  }
}

function stageClipboardCandidate(candidate) {
  if (internalClipboardWrite) {
    const sameInternalContent = candidate.kind === internalClipboardWrite.kind
      && candidate.fingerprint === internalClipboardWrite.fingerprint;
    if (sameInternalContent) {
      lastObservedHash = candidate.fingerprint;
      pendingClipboard = null;
      return;
    }
    const stillSettling = Date.now() < internalClipboardWrite.settleUntil;
    if (stillSettling && candidate.kind === 'text'
      && isLikelyCorruptedText(candidate.text, candidate.formats)) {
      pendingClipboard = null;
      logger?.info('internal-clipboard-transient-rejected', { formats: candidate.formats });
      return;
    }
    internalClipboardWrite = null;
  }

  if (candidate.fingerprint === lastObservedHash) {
    pendingClipboard = null;
    return;
  }
  const formatKey = [...candidate.formats].sort().join('|');
  const signature = `${candidate.kind}:${candidate.fingerprint}:${formatKey}`;
  if (!pendingClipboard || pendingClipboard.signature !== signature) {
    pendingClipboard = { signature, observations: 1, candidate };
    return;
  }
  pendingClipboard.observations += 1;
  pendingClipboard.candidate = candidate;
  if (pendingClipboard.observations < 2) return;

  let inserted = null;
  if (candidate.kind === 'text') inserted = store.addText(candidate.text, { formats: candidate.formats });
  if (candidate.kind === 'files') inserted = store.addFiles(candidate.filePaths, { formats: candidate.formats });
  if (candidate.kind === 'image') {
    inserted = store.addImage(candidate.png, candidate.thumb, { ...candidate.size, formats: candidate.formats });
  }
  lastObservedHash = candidate.fingerprint;
  pendingClipboard = null;
  if (inserted) broadcastDataChanged();
  else logger?.info('clipboard-candidate-rejected', { kind: candidate.kind, formats: candidate.formats });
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

async function writeItemToClipboard(item) {
  captureSuspendedUntil = Date.now() + 3000;
  pendingClipboard = null;
  if (item.type === 'text') {
    const text = normalizeClipboardText(item.text);
    const fingerprint = hashClipboard('text', text);
    internalClipboardWrite = { kind: 'text', fingerprint, settleUntil: Date.now() + 8000 };
    await writeUnicodeText(text);
    lastObservedHash = fingerprint;
    return;
  }
  if (item.type === 'image') {
    const imagePath = store.resolveImage(item, false);
    const image = nativeImage.createFromPath(imagePath);
    if (image.isEmpty()) return Promise.reject(new Error('图片文件不存在或无法读取'));
    const png = image.toPNG();
    clipboard.writeImage(image);
    lastObservedHash = hashClipboard('image', png);
    internalClipboardWrite = { kind: 'image', fingerprint: lastObservedHash, settleUntil: Date.now() + 8000 };
    return;
  }
  if (item.type === 'files') {
    lastObservedHash = hashClipboard('files', item.files.join('\0'));
    internalClipboardWrite = { kind: 'files', fingerprint: lastObservedHash, settleUntil: Date.now() + 8000 };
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

function runNativeHelper(args, input = '') {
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
    child.stdin.end(input, 'utf8');
  });
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function writeUnicodeText(text) {
  let lastError = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      if (attempt === 1) clipboard.writeText(text);
      else await runNativeHelper(['set-text'], text);
      await delay(60 + attempt * 50);
      const roundTrip = normalizeClipboardText(clipboard.readText('clipboard'));
      if (roundTrip === text) return;
      lastError = new Error('写入剪贴板后的文本校验不一致');
      logger?.info('clipboard-text-roundtrip-mismatch', {
        attempt: attempt + 1,
        expectedLength: text.length,
        actualLength: roundTrip.length
      });
    } catch (error) {
      lastError = error;
      logger?.error('clipboard-text-write-failed', error, { attempt: attempt + 1 });
    }
    await delay(120 * (attempt + 1));
  }
  internalClipboardWrite = null;
  throw lastError || new Error('无法写入系统剪贴板');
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
  ipcMain.handle('state:get', (_event, { tab, query, options } = {}) => store.snapshot(tab, query, options));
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
  ipcMain.handle('tab:clear', (_event, { tab, options } = {}) => {
    const count = store.clearTab(tab, options);
    broadcastDataChanged();
    return count;
  });
  ipcMain.handle('category:create', (_event, name) => {
    const category = store.createCategory(name);
    broadcastDataChanged();
    return category;
  });
  ipcMain.handle('category:rename', (_event, { id, name } = {}) => {
    const category = store.renameCategory(id, name);
    broadcastDataChanged();
    return category;
  });
  ipcMain.handle('category:delete', (_event, id) => {
    const deleted = store.deleteCategory(id);
    broadcastDataChanged();
    return deleted;
  });
  ipcMain.handle('item:set-category', (_event, { id, categoryId } = {}) => {
    const item = store.setFavoriteCategory(id, categoryId);
    broadcastDataChanged();
    return item;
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
    trayIcon: { ...trayIconInfo },
    userDataPath: app.getPath('userData'),
    logPath: logger?.logFile || '',
    storage: store.storageInfo()
  }));
}

function handleFatalError(error) {
  if (handlingFatalError) return;
  handlingFatalError = true;
  logger?.error('main-process-fatal', error);
  try {
    if (store) store.close();
  } catch (_storeError) {}
  if (!isTestMode && app.isReady() && !process.argv.includes('--recovered')) {
    app.relaunch({ args: [...process.argv.slice(1), '--recovered'] });
  }
  app.exit(1);
}

process.on('uncaughtException', handleFatalError);
process.on('unhandledRejection', (reason) => {
  logger?.error('unhandled-rejection', reason instanceof Error ? reason : new Error(String(reason)));
});

app.on('child-process-gone', (_event, details) => {
  if (details.reason !== 'clean-exit') logger?.error('child-process-gone', new Error(details.reason), details);
});

app.on('before-quit', () => {
  isQuitting = true;
  clearInterval(pollTimer);
  globalShortcut.unregisterAll();
  if (store) store.close();
  logger?.info('app-stop');
});

app.on('activate', showWindow);
