const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { ClipboardStore, DATA_VERSION, isLikelyCorruptedText } = require('../src/main/store');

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

test('rejects transient mojibake and migrates existing invalid records with a backup', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'clipnest-migrate-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const corruptText = '﾿￉ￒￔﾴﾴﾽﾨￖￇￄￜￌ￥ﾼﾯ￈ﾺￏ￮ￄ﾿ﾣﾬﾶￔﾲﾻￍﾬﾵￄ';
  fs.writeFileSync(path.join(root, 'clipnest-data.json'), JSON.stringify({
    version: 1,
    settings: {},
    items: [
      { id: 'good', type: 'text', text: '正常中文内容', createdAt: new Date().toISOString(), formats: ['text/plain'] },
      { id: 'bad', type: 'text', text: corruptText, createdAt: new Date().toISOString(), formats: [] }
    ]
  }), 'utf8');

  const store = new ClipboardStore(root);
  store.init();
  assert.equal(isLikelyCorruptedText(corruptText, []), true);
  assert.equal(store.addText(corruptText, { formats: [] }), null);
  assert.equal(store.list('history').length, 1);
  assert.equal(store.list('history')[0].text, '正常中文内容');
  assert.equal(store.diagnostics.removedInvalidItems, 1);
  assert.equal(JSON.parse(fs.readFileSync(store.dataFile, 'utf8')).version, DATA_VERSION);
  assert.equal(fs.readdirSync(root).some((name) => name.includes('.migration-')), true);
});

test('recovers the main data file from an atomic backup', (t) => {
  const store = makeStore(t);
  store.addText('需要恢复的记录');
  store.close();
  store.close();
  fs.writeFileSync(store.dataFile, '{not-json', 'utf8');

  const recovered = new ClipboardStore(store.rootDir);
  recovered.init();
  assert.equal(recovered.list('history')[0].text, '需要恢复的记录');
  assert.equal(recovered.diagnostics.recoveredFromBackup, true);
  assert.doesNotThrow(() => JSON.parse(fs.readFileSync(store.dataFile, 'utf8')));
});

test('paginates large histories without discarding old records', (t) => {
  const store = makeStore(t);
  for (let index = 0; index < 275; index += 1) store.addText(`压力记录 ${index}`);
  const first = store.snapshot('history', '', { offset: 0, limit: 100 });
  const third = store.snapshot('history', '', { offset: 200, limit: 100 });
  assert.equal(first.items.length, 100);
  assert.equal(first.totalAvailable, 275);
  assert.equal(third.items.length, 75);
  assert.equal(store.list('history').length, 275);
});

test('organizes favorites into durable categories without deleting content', (t) => {
  const store = makeStore(t);
  const first = store.addText('项目回复模板');
  const second = store.addText('学习资料地址');
  store.toggleFavorite(first.id);
  store.toggleFavorite(second.id);
  const category = store.createCategory('工作');
  store.setFavoriteCategory(first.id, category.id);

  assert.equal(store.list('favorites', '', { categoryId: category.id }).length, 1);
  assert.equal(store.list('favorites', '', { categoryId: 'uncategorized' }).length, 1);
  assert.equal(store.listCategories().items[0].count, 1);
  assert.equal(store.renameCategory(category.id, '常用工作').name, '常用工作');
  store.close();

  const reloaded = new ClipboardStore(store.rootDir);
  reloaded.init();
  assert.equal(reloaded.listCategories().items[0].name, '常用工作');
  assert.equal(reloaded.deleteCategory(category.id), true);
  assert.equal(reloaded.list('favorites', '', { categoryId: 'uncategorized' }).length, 2);
  assert.equal(reloaded.list('history').length, 2);
});

test('clears only the selected favorite category', (t) => {
  const store = makeStore(t);
  const categorized = store.addText('分类内内容');
  const uncategorized = store.addText('未分类内容');
  store.toggleFavorite(categorized.id);
  store.toggleFavorite(uncategorized.id);
  const category = store.createCategory('分类 A');
  store.setFavoriteCategory(categorized.id, category.id);

  assert.equal(store.clearTab('favorites', { categoryId: category.id }), 1);
  assert.equal(store.list('favorites').length, 1);
  assert.equal(store.list('history').length, 2);
});

test('rejects box-heavy clipboard corruption', () => {
  const corruptText = '□□¬μ□□乱￿□□编码□□内容';
  assert.equal(isLikelyCorruptedText(corruptText, ['text/plain']), true);
});
