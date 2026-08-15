const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ClipboardStore } = require('../src/main/store');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'clipnest-stress-'));
const startedAt = Date.now();

try {
  const store = new ClipboardStore(root);
  store.init();
  for (let index = 0; index < 10_000; index += 1) {
    const item = store.addText(`长期运行压力记录 ${index}｜中文｜Unicode ✓｜${'x'.repeat(index % 80)}`, {
      formats: ['text/plain']
    });
    assert.ok(item);
  }
  const categories = Array.from({ length: 40 }, (_value, index) => store.createCategory(`压力分类 ${index}`));
  const history = store.list('history');
  for (let index = 0; index < 2_000; index += 1) {
    store.toggleFavorite(history[index].id);
    store.setFavoriteCategory(history[index].id, categories[index % categories.length].id);
  }
  assert.equal(store.close(), true);

  const reloaded = new ClipboardStore(root);
  reloaded.init();
  assert.equal(reloaded.list('history').length, 10_000);
  assert.equal(reloaded.list('favorites').length, 2_000);
  assert.equal(reloaded.listCategories().items.length, 40);
  assert.equal(reloaded.listCategories().items.reduce((total, category) => total + category.count, 0), 2_000);
  assert.equal(reloaded.snapshot('history', '', { offset: 9900, limit: 100 }).items.length, 100);
  assert.doesNotThrow(() => JSON.parse(fs.readFileSync(reloaded.dataFile, 'utf8')));
  const info = reloaded.storageInfo();
  assert.equal(info.itemCount, 10_000);
  console.log(JSON.stringify({
    ok: true,
    records: info.itemCount,
    favorites: reloaded.list('favorites').length,
    categories: reloaded.listCategories().items.length,
    dataBytes: info.dataBytes,
    elapsedMs: Date.now() - startedAt
  }, null, 2));
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
