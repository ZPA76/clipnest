const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_SETTINGS = Object.freeze({
  shortcut: 'Ctrl+Shift+V',
  launchAtStartup: false,
  autoPaste: true,
  closeToTray: true
});

class ClipboardStore {
  constructor(rootDir) {
    this.rootDir = rootDir;
    this.dataFile = path.join(rootDir, 'clipnest-data.json');
    this.imageDir = path.join(rootDir, 'images');
    this.data = {
      version: 1,
      settings: { ...DEFAULT_SETTINGS },
      items: []
    };
    this._saveTimer = null;
  }

  init() {
    fs.mkdirSync(this.imageDir, { recursive: true });
    if (!fs.existsSync(this.dataFile)) {
      this.saveNow();
      return;
    }

    try {
      const loaded = JSON.parse(fs.readFileSync(this.dataFile, 'utf8'));
      this.data = {
        version: 1,
        settings: { ...DEFAULT_SETTINGS, ...(loaded.settings || {}) },
        items: Array.isArray(loaded.items) ? loaded.items : []
      };
    } catch (error) {
      const backup = `${this.dataFile}.corrupt-${Date.now()}`;
      fs.copyFileSync(this.dataFile, backup);
      this.saveNow();
    }
  }

  getSettings() {
    return { ...this.data.settings };
  }

  updateSettings(patch) {
    this.data.settings = { ...this.data.settings, ...patch };
    this.scheduleSave();
    return this.getSettings();
  }

  addText(text, metadata = {}) {
    const normalized = String(text || '').replace(/\r\n/g, '\n');
    if (!normalized.trim()) return null;
    return this._insert({
      type: 'text',
      text: normalized,
      sourceApp: metadata.sourceApp || '',
      formats: metadata.formats || []
    });
  }

  addImage(pngBuffer, thumbnailBuffer, metadata = {}) {
    if (!Buffer.isBuffer(pngBuffer) || pngBuffer.length === 0) return null;
    const id = crypto.randomUUID();
    const imageName = `${id}.png`;
    const thumbnailName = `${id}.thumb.png`;
    fs.writeFileSync(path.join(this.imageDir, imageName), pngBuffer);
    fs.writeFileSync(path.join(this.imageDir, thumbnailName), thumbnailBuffer || pngBuffer);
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
    return this._insert({
      type: 'files',
      files: cleanFiles,
      formats: metadata.formats || []
    });
  }

  _insert(item) {
    const createdAt = new Date().toISOString();
    const fullItem = {
      id: item.id || crypto.randomUUID(),
      createdAt,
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

  clearTab(tab) {
    const shouldDelete = (item) => {
      if (tab === 'favorites') return item.type === 'text' && item.pinned;
      if (tab === 'nontext') return item.type !== 'text';
      return item.type === 'text' && !item.pinned;
    };

    const removed = this.data.items.filter(shouldDelete);
    if (tab === 'favorites') {
      for (const item of removed) {
        item.pinned = false;
        item.favoriteAt = null;
      }
    } else {
      this.data.items = this.data.items.filter((item) => !shouldDelete(item));
      removed.forEach((item) => this._deleteAsset(item));
    }
    this.scheduleSave();
    return removed.length;
  }

  list(tab = 'history', query = '') {
    const needle = String(query || '').trim().toLocaleLowerCase('zh-CN');
    let items = this.data.items;
    if (tab === 'favorites') {
      items = items.filter((item) => item.type === 'text' && item.pinned);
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
    return items.map((item) => ({ ...item }));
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

  snapshot(tab, query) {
    return {
      items: this.list(tab, query),
      counts: this.counts(),
      settings: this.getSettings()
    };
  }

  scheduleSave() {
    clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => this.saveNow(), 120);
  }

  saveNow() {
    fs.mkdirSync(this.rootDir, { recursive: true });
    const temporary = `${this.dataFile}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(this.data, null, 2), 'utf8');
    fs.renameSync(temporary, this.dataFile);
  }

  close() {
    clearTimeout(this._saveTimer);
    this.saveNow();
  }

  _deleteAsset(item) {
    if (!item || item.type !== 'image') return;
    for (const fileName of [item.imageName, item.thumbnailName]) {
      if (!fileName) continue;
      try {
        fs.unlinkSync(path.join(this.imageDir, fileName));
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
  }
}

module.exports = { ClipboardStore, DEFAULT_SETTINGS };
