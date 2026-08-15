const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { ClipboardStore } = require('../src/main/store');

function makeStore(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'clipnest-store-'));
  const store = new ClipboardStore(root);
  store.init();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return store;
}

test('keeps text history and favorites independently', (t) => {
  const store = makeStore(t);
  const first = store.addText('第一条复制内容');
  store.addText('第二条复制内容');
  store.toggleFavorite(first.id);

  assert.equal(store.list('history').length, 2);
  assert.equal(store.list('favorites').length, 1);
  assert.equal(store.list('favorites')[0].text, '第一条复制内容');
  assert.deepEqual(store.counts(), { history: 2, favorites: 1, nontext: 0 });
});

test('persists settings and records', (t) => {
  const store = makeStore(t);
  store.addText('需要持久化的内容');
  store.updateSettings({ shortcut: 'Ctrl+Alt+Space', autoPaste: false });
  store.close();

  const reloaded = new ClipboardStore(store.rootDir);
  reloaded.init();
  assert.equal(reloaded.list('history')[0].text, '需要持久化的内容');
  assert.equal(reloaded.getSettings().shortcut, 'Ctrl+Alt+Space');
  assert.equal(reloaded.getSettings().autoPaste, false);
});

test('stores images in non-text history and removes their assets', (t) => {
  const store = makeStore(t);
  const item = store.addImage(Buffer.from('full-image'), Buffer.from('thumbnail'), { width: 40, height: 20 });
  const fullPath = store.resolveImage(item, false);
  const thumbPath = store.resolveImage(item, true);

  assert.equal(store.list('nontext').length, 1);
  assert.ok(fs.existsSync(fullPath));
  assert.ok(fs.existsSync(thumbPath));
  store.deleteItem(item.id);
  assert.equal(fs.existsSync(fullPath), false);
  assert.equal(fs.existsSync(thumbPath), false);
});

test('clearing history keeps favorites, clearing favorites only unpins them', (t) => {
  const store = makeStore(t);
  const favorite = store.addText('常用回复');
  store.toggleFavorite(favorite.id);
  store.addText('临时文本');

  assert.equal(store.clearTab('history'), 1);
  assert.equal(store.list('history').length, 1);
  assert.equal(store.clearTab('favorites'), 1);
  assert.equal(store.list('history').length, 1);
  assert.equal(store.list('favorites').length, 0);
});
