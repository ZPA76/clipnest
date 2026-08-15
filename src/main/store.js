const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const DATA_VERSION = 3;
const DEFAULT_PAGE_SIZE = 100;
const MAX_PAGE_SIZE = 200;
const MAX_TEXT_LENGTH = 5_000_000;
const MAX_IMAGE_BYTES = 64 * 1024 * 1024;

const DEFAULT_SETTINGS = Object.freeze({
  shortcut: 'Ctrl+Shift+V',
  launchAtStartup: false,
  autoPaste: true,
  closeToTray: true
});

function defaultData() {
  return {
    version: DATA_VERSION,
    settings: { ...DEFAULT_SETTINGS },
    categories: [],
    items: []
  };
}

function isLikelyCorruptedText(value, formats = []) {
  const text = String(value || '');
  if (!text.trim()) return true;
  if (text.includes('\uFFFD') || /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(text)) return true;

  const visible = [...text].filter((character) => !/\s/.test(character));
  if (visible.length < 8) return false;
  const halfWidthCount = visible.filter((character) => {
    const code = character.codePointAt(0);
    return code >= 0xFF00 && code <= 0xFFEF;
  }).length;
  const ratio = halfWidthCount / visible.length;
  const boxCount = visible.filter((character) => /[\u25A0\u25A1\u25AA\u25AB]/.test(character)).length;
  return ratio >= 0.8 || (!formats.length && ratio >= 0.45) || (boxCount >= 2 && boxCount / visible.length >= 0.08);
}

function normalizeCategoryName(value) {
  return String(value || '').trim().replace(/\s+/g, ' ').slice(0, 40);
}

function atomicWriteFile(targetPath, data) {
  const temporary = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
  let descriptor = null;
  try {
    descriptor = fs.openSync(temporary, 'w');
    fs.writeFileSync(descriptor, data, Buffer.isBuffer(data) ? undefined : 'utf8');
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = null;
    fs.renameSync(temporary, targetPath);
  } finally {
    if (descriptor !== null) fs.closeSync(descriptor);
    fs.rmSync(temporary, { force: true });
  }
}

class ClipboardStore {
  constructor(rootDir, options = {}) {
    this.rootDir = rootDir;
    this.dataFile = path.join(rootDir, 'clipnest-data.json');
    this.backupFile = path.join(rootDir, 'clipnest-data.backup.json');
    this.imageDir = path.join(rootDir, 'images');
    this.data = defaultData();
    this._saveTimer = null;
    this._onError = typeof options.onError === 'function' ? options.onError : () => {};
    this.diagnostics = {
      recoveredFromBackup: false,
      removedInvalidItems: 0,
      lastSaveError: ''
    };
  }

  init() {
    fs.mkdirSync(this.imageDir, { recursive: true });
    if (!fs.existsSync(this.dataFile)) {
      this.saveNow({ skipBackup: true });
      return;
    }

    try {
      const normalized = this._normalizeData(this._readData(this.dataFile));
      this.data = normalized.data;
      this.diagnostics.removedInvalidItems = normalized.removed;
      if (normalized.changed) {
        fs.copyFileSync(this.dataFile, `${this.dataFile}.migration-${Date.now()}`);
        this.saveNow({ skipBackup: true });
      }
      return;
    } catch (primaryError) {
      this._reportError(primaryError, 'load-primary');
      try {
        fs.copyFileSync(this.dataFile, `${this.dataFile}.corrupt-${Date.now()}`);
      } catch (copyError) {
        this._reportError(copyError, 'backup-corrupt-primary');
      }
    }

    for (const candidate of [this.backupFile, `${this.dataFile}.tmp`]) {
      if (!fs.existsSync(candidate)) continue;
      try {
        const normalized = this._normalizeData(this._readData(candidate));
        this.data = normalized.data;
        this.diagnostics.recoveredFromBackup = true;
        this.diagnostics.removedInvalidItems = normalized.removed;
        this.saveNow({ skipBackup: true });
        return;
      } catch (error) {
        this._reportError(error, `load-recovery:${path.basename(candidate)}`);
      }
    }

    this.data = defaultData();
    this.saveNow({ skipBackup: true });
  }

  _readData(filePath) {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  }

  _normalizeData(loaded) {
    const categories = [];
    const categoryIds = new Set();
    const categoryNames = new Set();
    for (const source of Array.isArray(loaded?.categories) ? loaded.categories : []) {
      const name = normalizeCategoryName(source?.name);
      const id = typeof source?.id === 'string' && source.id ? source.id : crypto.randomUUID();
      const nameKey = name.toLocaleLowerCase('zh-CN');
      if (!name || categoryIds.has(id) || categoryNames.has(nameKey)) continue;
      categoryIds.add(id);
      categoryNames.add(nameKey);
      categories.push({
        id,
        name,
        createdAt: Number.isFinite(Date.parse(source.createdAt))
          ? new Date(source.createdAt).toISOString()
          : new Date().toISOString()
      });
    }

    const sourceItems = Array.isArray(loaded?.items) ? loaded.items : [];
    const items = [];
    const ids = new Set();
    let removed = 0;

    for (const source of sourceItems) {
      const item = this._normalizeItem(source);
      if (!item || ids.has(item.id)) {
        removed += 1;
        continue;
      }
      if (item.categoryId && !categoryIds.has(item.categoryId)) item.categoryId = null;
      ids.add(item.id);
      items.push(item);
    }

    const sourceSettings = loaded?.settings && typeof loaded.settings === 'object' ? loaded.settings : {};
    const settings = {
      shortcut: typeof sourceSettings.shortcut === 'string' && sourceSettings.shortcut.trim()
        ? sourceSettings.shortcut
        : DEFAULT_SETTINGS.shortcut,
      launchAtStartup: Boolean(sourceSettings.launchAtStartup),
      autoPaste: sourceSettings.autoPaste !== false,
      closeToTray: true
    };

    return {
      data: { version: DATA_VERSION, settings, categories, items },
      removed,
      changed: loaded?.version !== DATA_VERSION || removed > 0 || !Array.isArray(loaded?.items)
        || !Array.isArray(loaded?.categories)
    };
  }

  _normalizeItem(source) {
    if (!source || typeof source !== 'object') return null;
    const id = typeof source.id === 'string' && source.id ? source.id : crypto.randomUUID();
    const createdAt = Number.isFinite(Date.parse(source.createdAt))
      ? new Date(source.createdAt).toISOString()
      : new Date().toISOString();
    const formats = Array.isArray(source.formats) ? source.formats.map(String).slice(0, 64) : [];
    const common = {
      id,
      createdAt,
      pinned: Boolean(source.pinned),
      favoriteAt: source.pinned && Number.isFinite(Date.parse(source.favoriteAt))
        ? new Date(source.favoriteAt).toISOString()
        : null,
      categoryId: source.pinned && typeof source.categoryId === 'string' ? source.categoryId : null,
      formats
    };

    if (source.type === 'text') {
      const text = String(source.text || '').replace(/\r\n/g, '\n');
      if (!text.trim() || text.length > MAX_TEXT_LENGTH || isLikelyCorruptedText(text, formats)) return null;
      return { ...common, type: 'text', text, sourceApp: String(source.sourceApp || '') };
    }

    if (source.type === 'files') {
      const files = [...new Set((Array.isArray(source.files) ? source.files : []).map(String).filter(Boolean))];
      return files.length ? { ...common, type: 'files', files } : null;
    }

    if (source.type === 'image') {
      const imageName = path.basename(String(source.imageName || ''));
      const thumbnailName = path.basename(String(source.thumbnailName || ''));
      if (!imageName || !thumbnailName) return null;
      return {
        ...common,
        type: 'image',
        imageName,
        thumbnailName,
        width: Math.max(0, Number(source.width) || 0),
        height: Math.max(0, Number(source.height) || 0),
        byteSize: Math.max(0, Number(source.byteSize) || 0)
      };
    }

    return null;
  }

  getSettings() {
    return { ...this.data.settings };
  }

  updateSettings(patch) {
    this.data.settings = { ...this.data.settings, ...patch, closeToTray: true };
    this.scheduleSave();
    return this.getSettings();
  }

  addText(text, metadata = {}) {
    const normalized = String(text || '').replace(/\r\n/g, '\n');
    const formats = Array.isArray(metadata.formats) ? metadata.formats : [];
    if (!normalized.trim() || normalized.length > MAX_TEXT_LENGTH || isLikelyCorruptedText(normalized, formats)) return null;
    return this._insert({
      type: 'text',
      text: normalized,
      sourceApp: metadata.sourceApp || '',
      formats
    });
  }

  addImage(pngBuffer, thumbnailBuffer, metadata = {}) {
    if (!Buffer.isBuffer(pngBuffer) || pngBuffer.length === 0 || pngBuffer.length > MAX_IMAGE_BYTES) return null;
    const id = crypto.randomUUID();
    const imageName = `${id}.png`;
    const thumbnailName = `${id}.thumb.png`;
    const imagePath = path.join(this.imageDir, imageName);
    const thumbnailPath = path.join(this.imageDir, thumbnailName);
    try {
      atomicWriteFile(imagePath, pngBuffer);
      atomicWriteFile(thumbnailPath, thumbnailBuffer || pngBuffer);
    } catch (error) {
      fs.rmSync(imagePath, { force: true });
      fs.rmSync(thumbnailPath, { force: true });
      this._reportError(error, 'save-image');
      return null;
    }
    return this._insert({
      id,
      type: 'image',
      imageName,
      thumbnailName,
      width: metadata.width || 0,
      height: metadata.height || 0,
      byteSize: pngBuffer.length,
      formats: metadata.formats || []
    });
  }

  addFiles(files, metadata = {}) {
    const cleanFiles = [...new Set((files || []).map(String).filter(Boolean))];
    if (!cleanFiles.length) return null;
    return this._insert({ type: 'files', files: cleanFiles, formats: metadata.formats || [] });
  }

  _insert(item) {
    const fullItem = {
      id: item.id || crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      pinned: false,
      favoriteAt: null,
      ...item
    };
    this.data.items.unshift(fullItem);
    this.scheduleSave();
    return { ...fullItem };
  }

  getItem(id) {
    return this.data.items.find((item) => item.id === id) || null;
  }

  toggleFavorite(id) {
    const item = this.getItem(id);
    if (!item || item.type !== 'text') return null;
    item.pinned = !item.pinned;
    item.favoriteAt = item.pinned ? new Date().toISOString() : null;
    if (!item.pinned) item.categoryId = null;
    this.scheduleSave();
    return { ...item };
  }

  listCategories() {
    const counts = new Map(this.data.categories.map((category) => [category.id, 0]));
    let uncategorizedCount = 0;
    for (const item of this.data.items) {
      if (item.type !== 'text' || !item.pinned) continue;
      if (item.categoryId && counts.has(item.categoryId)) {
        counts.set(item.categoryId, counts.get(item.categoryId) + 1);
      } else {
        uncategorizedCount += 1;
      }
    }
    return {
      items: this.data.categories.map((category) => ({ ...category, count: counts.get(category.id) || 0 })),
      uncategorizedCount
    };
  }

  createCategory(name) {
    const normalized = normalizeCategoryName(name);
    if (!normalized) throw new Error('分类名称不能为空');
    if (this.data.categories.some((category) => category.name.localeCompare(normalized, 'zh-CN', { sensitivity: 'accent' }) === 0)) {
      throw new Error('已经存在同名分类');
    }
    const category = { id: crypto.randomUUID(), name: normalized, createdAt: new Date().toISOString() };
    this.data.categories.push(category);
    this.scheduleSave();
    return { ...category, count: 0 };
  }

  renameCategory(id, name) {
    const category = this.data.categories.find((candidate) => candidate.id === id);
    if (!category) throw new Error('分类不存在');
    const normalized = normalizeCategoryName(name);
    if (!normalized) throw new Error('分类名称不能为空');
    if (this.data.categories.some((candidate) => candidate.id !== id
      && candidate.name.localeCompare(normalized, 'zh-CN', { sensitivity: 'accent' }) === 0)) {
      throw new Error('已经存在同名分类');
    }
    category.name = normalized;
    this.scheduleSave();
    return { ...category };
  }

  deleteCategory(id) {
    const index = this.data.categories.findIndex((category) => category.id === id);
    if (index < 0) return false;
    this.data.categories.splice(index, 1);
    for (const item of this.data.items) {
      if (item.categoryId === id) item.categoryId = null;
    }
    this.scheduleSave();
    return true;
  }

  setFavoriteCategory(id, categoryId) {
    const item = this.getItem(id);
    if (!item || item.type !== 'text' || !item.pinned) throw new Error('常用内容不存在');
    const normalizedId = categoryId || null;
    if (normalizedId && !this.data.categories.some((category) => category.id === normalizedId)) {
      throw new Error('分类不存在');
    }
    item.categoryId = normalizedId;
    this.scheduleSave();
    return { ...item };
  }

  deleteItem(id) {
    const index = this.data.items.findIndex((item) => item.id === id);
    if (index < 0) return false;
    const [item] = this.data.items.splice(index, 1);
    this._deleteAsset(item);
    this.scheduleSave();
    return true;
  }

  clearTab(tab, options = {}) {
    const shouldDelete = (item) => {
      if (tab === 'favorites') {
        if (item.type !== 'text' || !item.pinned) return false;
        if (options.categoryId === 'uncategorized') return !item.categoryId;
        if (options.categoryId && options.categoryId !== 'all') return item.categoryId === options.categoryId;
        return true;
      }
      if (tab === 'nontext') return item.type !== 'text';
      return item.type === 'text' && !item.pinned;
    };
    const removed = this.data.items.filter(shouldDelete);
    if (tab === 'favorites') {
      for (const item of removed) {
        item.pinned = false;
        item.favoriteAt = null;
        item.categoryId = null;
      }
    } else {
      this.data.items = this.data.items.filter((item) => !shouldDelete(item));
      removed.forEach((item) => this._deleteAsset(item));
    }
    this.scheduleSave();
    return removed.length;
  }

  list(tab = 'history', query = '', options = {}) {
    const needle = String(query || '').trim().toLocaleLowerCase('zh-CN');
    let items = this.data.items;
    if (tab === 'favorites') {
      items = items.filter((item) => item.type === 'text' && item.pinned);
      if (options.categoryId === 'uncategorized') items = items.filter((item) => !item.categoryId);
      else if (options.categoryId && options.categoryId !== 'all') {
        items = items.filter((item) => item.categoryId === options.categoryId);
      }
      items = [...items].sort((a, b) => String(b.favoriteAt).localeCompare(String(a.favoriteAt)));
    } else if (tab === 'nontext') {
      items = items.filter((item) => item.type !== 'text');
    } else {
      items = items.filter((item) => item.type === 'text');
    }
    if (needle) {
      items = items.filter((item) => {
        const haystack = item.type === 'text'
          ? item.text
          : item.type === 'files'
            ? item.files.join(' ')
            : `${item.width}x${item.height} image`;
        return haystack.toLocaleLowerCase('zh-CN').includes(needle);
      });
    }
    return items.map((item) => ({ ...item, files: item.files ? [...item.files] : undefined }));
  }

  counts() {
    return this.data.items.reduce((counts, item) => {
      if (item.type === 'text') {
        counts.history += 1;
        if (item.pinned) counts.favorites += 1;
      } else {
        counts.nontext += 1;
      }
      return counts;
    }, { history: 0, favorites: 0, nontext: 0 });
  }

  resolveImage(item, thumbnail = false) {
    if (!item || item.type !== 'image') return null;
    return path.join(this.imageDir, thumbnail ? item.thumbnailName : item.imageName);
  }

  snapshot(tab, query, options = {}) {
    const allItems = this.list(tab, query, options);
    const offset = Math.max(0, Number(options.offset) || 0);
    const requestedLimit = Number(options.limit) || DEFAULT_PAGE_SIZE;
    const limit = Math.max(1, Math.min(requestedLimit, MAX_PAGE_SIZE));
    return {
      items: allItems.slice(offset, offset + limit),
      offset,
      totalAvailable: allItems.length,
      counts: this.counts(),
      categories: this.listCategories(),
      settings: this.getSettings()
    };
  }

  storageInfo() {
    const imageFiles = fs.existsSync(this.imageDir)
      ? fs.readdirSync(this.imageDir, { withFileTypes: true }).filter((entry) => entry.isFile())
      : [];
    const imageBytes = imageFiles.reduce((total, entry) => {
      try {
        return total + fs.statSync(path.join(this.imageDir, entry.name)).size;
      } catch (_error) {
        return total;
      }
    }, 0);
    return {
      dataFile: this.dataFile,
      dataBytes: fs.existsSync(this.dataFile) ? fs.statSync(this.dataFile).size : 0,
      imageBytes,
      itemCount: this.data.items.length,
      diagnostics: { ...this.diagnostics }
    };
  }

  scheduleSave() {
    clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => {
      try {
        this.saveNow();
      } catch (error) {
        this.diagnostics.lastSaveError = error.message;
        this._reportError(error, 'scheduled-save');
      }
    }, 180);
  }

  saveNow(options = {}) {
    fs.mkdirSync(this.rootDir, { recursive: true });
    if (!options.skipBackup && fs.existsSync(this.dataFile)) {
      atomicWriteFile(this.backupFile, fs.readFileSync(this.dataFile, 'utf8'));
    }
    atomicWriteFile(this.dataFile, JSON.stringify(this.data, null, 2));
    this.diagnostics.lastSaveError = '';
    return true;
  }

  close() {
    clearTimeout(this._saveTimer);
    try {
      return this.saveNow();
    } catch (error) {
      this.diagnostics.lastSaveError = error.message;
      this._reportError(error, 'close-save');
      return false;
    }
  }

  _deleteAsset(item) {
    if (!item || item.type !== 'image') return;
    for (const fileName of [item.imageName, item.thumbnailName]) {
      if (!fileName) continue;
      try {
        fs.unlinkSync(path.join(this.imageDir, path.basename(fileName)));
      } catch (error) {
        if (error.code !== 'ENOENT') this._reportError(error, 'delete-image');
      }
    }
  }

  _reportError(error, operation) {
    this._onError(error, { operation });
  }
}

module.exports = { ClipboardStore, DEFAULT_SETTINGS, DATA_VERSION, isLikelyCorruptedText };
