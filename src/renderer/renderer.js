const api = window.clipApi;
const PAGE_SIZE = 100;

const state = {
  tab: 'history',
  query: '',
  snapshot: { items: [], offset: 0, totalAvailable: 0, counts: {}, categories: { items: [], uncategorizedCount: 0 }, settings: {} },
  categoryId: 'all',
  editingCategoryId: null,
  categoryPickerItemId: null,
  detailItemId: null,
  selectedIndex: 0,
  shortcutCandidate: 'Ctrl+Shift+V',
  recordingShortcut: false,
  refreshTimer: null,
  refreshSequence: 0,
  loadingMore: false
};

const titles = {
  history: ['历史记录', '暂无文本记录'],
  favorites: ['常用内容', '还没有常用内容'],
  nontext: ['非文本内容', '暂无图片或文件']
};

const elements = {
  content: document.querySelector('#content'),
  categoryPane: document.querySelector('#category-pane'),
  categoryList: document.querySelector('#category-list'),
  addCategory: document.querySelector('#add-category-button'),
  title: document.querySelector('#section-title'),
  subtitle: document.querySelector('#section-subtitle'),
  search: document.querySelector('#search-input'),
  clear: document.querySelector('#clear-button'),
  settingsButton: document.querySelector('#settings-button'),
  settingsDialog: document.querySelector('#settings-dialog'),
  shortcutInput: document.querySelector('#shortcut-input'),
  shortcutChip: document.querySelector('#shortcut-chip'),
  startupToggle: document.querySelector('#startup-toggle'),
  autopasteToggle: document.querySelector('#autopaste-toggle'),
  saveSettings: document.querySelector('#save-settings-button'),
  dataFolder: document.querySelector('#data-folder-button'),
  dataPath: document.querySelector('#data-path'),
  storageSummary: document.querySelector('#storage-summary'),
  appVersion: document.querySelector('#app-version'),
  storageHealth: document.querySelector('#storage-health'),
  confirmDialog: document.querySelector('#confirm-dialog'),
  confirmMessage: document.querySelector('#confirm-message'),
  detailDialog: document.querySelector('#detail-dialog'),
  detailText: document.querySelector('#detail-text'),
  detailMeta: document.querySelector('#detail-meta'),
  categoryEditDialog: document.querySelector('#category-edit-dialog'),
  categoryEditTitle: document.querySelector('#category-edit-title'),
  categoryNameInput: document.querySelector('#category-name-input'),
  categoryPickerDialog: document.querySelector('#category-picker-dialog'),
  categoryPickerList: document.querySelector('#category-picker-list'),
  toast: document.querySelector('#toast')
};

function refreshIcons() {
  if (window.lucide) window.lucide.createIcons({ attrs: { 'stroke-width': 1.8 } });
}

function formatTime(iso) {
  const value = new Date(iso);
  const now = new Date();
  const sameDay = value.toDateString() === now.toDateString();
  return new Intl.DateTimeFormat('zh-CN', sameDay
    ? { hour: '2-digit', minute: '2-digit' }
    : { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }
  ).format(value);
}

function formatBytes(bytes) {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function iconButton(icon, title, className, handler) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `action-button ${className || ''}`.trim();
  button.title = title;
  button.setAttribute('aria-label', title);
  button.innerHTML = `<i data-lucide="${icon}"></i>`;
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    handler();
  });
  return button;
}

function metadata(item, details = []) {
  const wrapper = document.createElement('div');
  wrapper.className = 'item-meta';
  const time = document.createElement('span');
  time.innerHTML = '<i data-lucide="clock-3"></i>';
  time.append(document.createTextNode(formatTime(item.createdAt)));
  wrapper.append(time);
  for (const detail of details.filter(Boolean)) {
    const span = document.createElement('span');
    span.textContent = detail;
    wrapper.append(span);
  }
  return wrapper;
}

function actionGroup(item) {
  const actions = document.createElement('div');
  actions.className = 'item-actions';
  if (item.type === 'text') {
    const favorite = iconButton('star', item.pinned ? '移出常用' : '加入常用', `favorite ${item.pinned ? 'active' : ''}`, async () => {
      await api.toggleFavorite(item.id);
      showToast(item.pinned ? '已移出常用内容' : '已加入常用内容');
    });
    actions.append(favorite);
    if (item.pinned) {
      actions.append(iconButton('folder-input', '移动到分类', '', () => openCategoryPicker(item)));
    }
  }
  actions.append(iconButton('copy', '复制', '', async () => {
    try {
      await api.copyItem(item.id);
      showToast('已复制到剪贴板');
    } catch (error) {
      showToast(error.message, true);
    }
  }));
  actions.append(iconButton('clipboard-paste', '粘贴到上一个窗口', '', () => activateItem(item)));
  actions.append(iconButton('trash-2', '删除', 'delete', () => deleteItem(item)));
  return actions;
}

function textCard(item, index) {
  const card = document.createElement('article');
  card.className = 'clip-item text-item';
  card.dataset.id = item.id;
  card.dataset.index = index;
  card.tabIndex = -1;

  const main = document.createElement('div');
  main.className = 'item-main';
  const text = document.createElement('p');
  text.className = 'item-text';
  text.textContent = item.text;
  main.append(text, metadata(item, [`${item.text.length} 字符`]));
  card.append(main, actionGroup(item));
  attachCardEvents(card, item, index);
  return card;
}

async function imageCard(item, index) {
  const card = document.createElement('article');
  card.className = 'clip-item image-item';
  card.dataset.id = item.id;
  card.dataset.index = index;
  card.tabIndex = -1;

  const preview = document.createElement('div');
  preview.className = 'image-preview';
  const image = document.createElement('img');
  image.alt = `剪贴板图片 ${item.width} × ${item.height}`;
  const source = await api.getImagePreview(item.id);
  if (source) image.src = source;
  preview.append(image);

  const footer = document.createElement('div');
  footer.className = 'image-footer';
  footer.append(metadata(item, [`${item.width} × ${item.height}`, formatBytes(item.byteSize)]), actionGroup(item));
  card.append(preview, footer);
  attachCardEvents(card, item, index);
  return card;
}

function fileCard(item, index) {
  const card = document.createElement('article');
  card.className = 'clip-item text-item file-item';
  card.dataset.id = item.id;
  card.dataset.index = index;
  card.tabIndex = -1;

  const main = document.createElement('div');
  main.className = 'item-main';
  const summary = document.createElement('div');
  summary.className = 'file-summary';
  summary.innerHTML = '<i data-lucide="files"></i>';
  const names = document.createElement('div');
  names.className = 'file-names';
  const title = document.createElement('strong');
  title.textContent = item.files.length === 1 ? item.files[0].split(/[\\/]/).pop() : `${item.files.length} 个文件`;
  const detail = document.createElement('span');
  detail.textContent = item.files.join(' · ');
  names.append(title, detail);
  summary.append(names);
  main.append(summary, metadata(item));
  card.append(main, actionGroup(item));
  attachCardEvents(card, item, index);
  return card;
}

function attachCardEvents(card, item, index) {
  card.addEventListener('click', () => selectIndex(index));
  card.addEventListener('dblclick', () => {
    if (item.type === 'text') openDetail(item);
    else activateItem(item);
  });
}

function openDetail(item) {
  state.detailItemId = item.id;
  elements.detailText.textContent = item.text;
  elements.detailMeta.textContent = `${formatTime(item.createdAt)} · ${item.text.length} 字符`;
  elements.detailDialog.showModal();
  refreshIcons();
}

async function activateItem(item) {
  try {
    await api.pasteItem(item.id);
  } catch (error) {
    showToast(error.message, true);
  }
}

function deleteItem(item) {
  elements.confirmMessage.textContent = '该条记录将从本机永久删除。';
  elements.confirmDialog.showModal();
  const confirm = document.querySelector('#confirm-action');
  confirm.onclick = async () => {
    await api.deleteItem(item.id);
    elements.confirmDialog.close();
    showToast('记录已删除');
  };
}

function selectIndex(index, shouldScroll = true) {
  const cards = [...elements.content.querySelectorAll('.clip-item')];
  if (!cards.length) return;
  state.selectedIndex = Math.max(0, Math.min(index, cards.length - 1));
  cards.forEach((card, cardIndex) => card.classList.toggle('selected', cardIndex === state.selectedIndex));
  if (shouldScroll) cards[state.selectedIndex].scrollIntoView({ block: 'nearest' });
}

function emptyState() {
  const wrapper = document.createElement('div');
  wrapper.className = 'empty-state';
  const icon = state.tab === 'favorites' ? 'star' : state.tab === 'nontext' ? 'images' : 'clipboard';
  wrapper.innerHTML = `<div class="empty-icon"><i data-lucide="${icon}"></i></div>`;
  const heading = document.createElement('h2');
  heading.textContent = state.query ? '没有匹配的内容' : titles[state.tab][1];
  const text = document.createElement('p');
  text.textContent = state.query ? '换个关键词再试试' : '新的剪贴板内容会自动显示在这里';
  wrapper.append(heading, text);
  return wrapper;
}

function categoryRow(id, name, count, icon, editable = false) {
  const row = document.createElement('div');
  row.setAttribute('role', 'button');
  row.tabIndex = 0;
  row.className = `category-row ${state.categoryId === id ? 'active' : ''}`;
  row.dataset.categoryId = id;
  row.innerHTML = `<i data-lucide="${icon}"></i>`;
  const label = document.createElement('span');
  label.className = 'category-row-name';
  label.textContent = name;
  const suffix = document.createElement('span');
  suffix.className = 'category-row-count';
  suffix.textContent = count;
  row.append(label, suffix);

  if (editable) {
    const actions = document.createElement('span');
    actions.className = 'category-row-actions';
    const rename = iconButton('pencil', '重命名分类', 'category-row-action', () => openCategoryEditor(id, name));
    const remove = iconButton('trash-2', '删除分类', 'category-row-action delete', () => confirmDeleteCategory(id, name));
    actions.append(rename, remove);
    row.append(actions);
  }
  row.addEventListener('click', () => {
    state.categoryId = id;
    state.selectedIndex = 0;
    refresh({ preserveScroll: false });
  });
  row.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      row.click();
    }
  });
  return row;
}

function renderCategories() {
  const categories = state.snapshot.categories || { items: [], uncategorizedCount: 0 };
  const total = state.snapshot.counts?.favorites || 0;
  elements.categoryList.replaceChildren(
    categoryRow('all', '全部', total, 'folders'),
    categoryRow('uncategorized', '未分类', categories.uncategorizedCount || 0, 'folder')
  );
  for (const category of categories.items || []) {
    elements.categoryList.append(categoryRow(category.id, category.name, category.count || 0, 'folder-closed', true));
  }
}

function openCategoryEditor(id = null, name = '') {
  state.editingCategoryId = id;
  elements.categoryEditTitle.textContent = id ? '重命名分类' : '新建分类';
  elements.categoryNameInput.value = name;
  elements.categoryEditDialog.showModal();
  setTimeout(() => elements.categoryNameInput.focus(), 20);
  refreshIcons();
}

function confirmDeleteCategory(id, name) {
  elements.confirmMessage.textContent = `删除分类“${name}”后，其中的内容会移到“未分类”，内容本身不会被删除。`;
  elements.confirmDialog.showModal();
  document.querySelector('#confirm-action').onclick = async () => {
    try {
      await api.deleteCategory(id);
      if (state.categoryId === id) state.categoryId = 'uncategorized';
      elements.confirmDialog.close();
      showToast('分类已删除，内容已移到未分类');
    } catch (error) {
      showToast(error.message, true);
    }
  };
}

function openCategoryPicker(item) {
  state.categoryPickerItemId = item.id;
  const categories = state.snapshot.categories?.items || [];
  elements.categoryPickerList.replaceChildren();
  const options = [{ id: null, name: '未分类' }, ...categories];
  for (const category of options) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `category-picker-option ${(item.categoryId || null) === category.id ? 'active' : ''}`;
    button.innerHTML = '<i data-lucide="folder"></i>';
    const name = document.createElement('span');
    name.textContent = category.name;
    button.append(name);
    if ((item.categoryId || null) === category.id) button.insertAdjacentHTML('beforeend', '<i class="check" data-lucide="check"></i>');
    button.addEventListener('click', async () => {
      try {
        await api.setItemCategory(item.id, category.id);
        elements.categoryPickerDialog.close();
        await refresh();
        showToast(`已移动到${category.name}`);
      } catch (error) {
        showToast(error.message, true);
      }
    });
    elements.categoryPickerList.append(button);
  }
  elements.categoryPickerDialog.showModal();
  refreshIcons();
}

async function render() {
  const { items, totalAvailable, counts, settings } = state.snapshot;
  elements.title.textContent = titles[state.tab][0];
  elements.subtitle.textContent = `${totalAvailable ?? items.length} 项`;
  elements.shortcutChip.textContent = settings.shortcut ? settings.shortcut.replaceAll('+', ' + ') : '';
  document.querySelector('#history-count').textContent = counts.history || 0;
  document.querySelector('#favorites-count').textContent = counts.favorites || 0;
  document.querySelector('#nontext-count').textContent = counts.nontext || 0;
  document.querySelectorAll('.module').forEach((button) => button.classList.toggle('active', button.dataset.tab === state.tab));
  elements.categoryPane.hidden = state.tab !== 'favorites';
  if (state.tab === 'favorites') renderCategories();

  elements.content.replaceChildren();
  elements.content.classList.toggle('image-grid', state.tab === 'nontext' && items.some((item) => item.type === 'image'));
  if (!items.length) {
    elements.content.append(emptyState());
  } else {
    const cards = await Promise.all(items.map((item, index) => {
      if (item.type === 'image') return imageCard(item, index);
      if (item.type === 'files') return fileCard(item, index);
      return textCard(item, index);
    }));
    elements.content.append(...cards);
    selectIndex(Math.min(state.selectedIndex, items.length - 1), false);
  }
  refreshIcons();
}

async function refresh(options = {}) {
  const preserveScroll = options.preserveScroll !== false;
  const previousScrollTop = preserveScroll ? elements.content.scrollTop : 0;
  const sequence = ++state.refreshSequence;
  try {
    const snapshot = await api.getState(state.tab, state.query, {
      offset: 0,
      limit: PAGE_SIZE,
      categoryId: state.tab === 'favorites' ? state.categoryId : 'all'
    });
    if (sequence !== state.refreshSequence) return;
    state.snapshot = snapshot;
    await render();
    if (sequence !== state.refreshSequence) return;
    if (preserveScroll) elements.content.scrollTop = previousScrollTop;
  } catch (error) {
    showToast(`读取记录失败：${error.message}`, true);
  } finally {
    state.loadingMore = false;
  }
}

async function loadMore() {
  if (state.loadingMore || state.snapshot.items.length >= state.snapshot.totalAvailable) return;
  state.loadingMore = true;
  try {
    const offset = state.snapshot.items.length;
    const next = await api.getState(state.tab, state.query, {
      offset,
      limit: PAGE_SIZE,
      categoryId: state.tab === 'favorites' ? state.categoryId : 'all'
    });
    if (!next.items.length) return;
    const cards = await Promise.all(next.items.map((item, pageIndex) => {
      const index = offset + pageIndex;
      if (item.type === 'image') return imageCard(item, index);
      if (item.type === 'files') return fileCard(item, index);
      return textCard(item, index);
    }));
    state.snapshot.items.push(...next.items);
    state.snapshot.totalAvailable = next.totalAvailable;
    elements.content.append(...cards);
    refreshIcons();
  } catch (error) {
    showToast(`加载更多记录失败：${error.message}`, true);
  } finally {
    state.loadingMore = false;
  }
}

function scheduleRefresh() {
  clearTimeout(state.refreshTimer);
  state.refreshTimer = setTimeout(refresh, 80);
}

function showToast(message, isError = false) {
  elements.toast.textContent = message;
  elements.toast.classList.toggle('error', isError);
  elements.toast.classList.add('show');
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => elements.toast.classList.remove('show'), 1800);
}

async function openSettings() {
  const settings = state.snapshot.settings;
  state.shortcutCandidate = settings.shortcut || 'Ctrl+Shift+V';
  elements.shortcutInput.textContent = state.shortcutCandidate.replaceAll('+', ' + ');
  elements.startupToggle.checked = settings.launchAtStartup;
  elements.autopasteToggle.checked = settings.autoPaste;
  elements.settingsDialog.showModal();
  refreshIcons();
  try {
    const info = await api.getAppInfo();
    const storage = info.storage || {};
    const totalBytes = Number(storage.dataBytes || 0) + Number(storage.imageBytes || 0);
    elements.dataPath.textContent = info.userDataPath || storage.dataFile || '无法读取数据目录';
    elements.storageSummary.textContent = `${storage.itemCount || 0} 条记录 · ${formatBytes(totalBytes) || '0 B'} · 日志与备份保存在同一目录`;
    elements.appVersion.textContent = `ClipNest v${info.version}`;
    const diagnostics = storage.diagnostics || {};
    const needsAttention = Boolean(diagnostics.lastSaveError);
    elements.storageHealth.textContent = needsAttention ? '存储需要检查' : '运行正常';
    elements.storageHealth.classList.toggle('warning', needsAttention);
  } catch (error) {
    elements.storageSummary.textContent = `读取软件信息失败：${error.message}`;
    elements.storageHealth.textContent = '信息不可用';
    elements.storageHealth.classList.add('warning');
  }
}

function shortcutFromEvent(event) {
  const parts = [];
  if (event.ctrlKey) parts.push('Ctrl');
  if (event.altKey) parts.push('Alt');
  if (event.shiftKey) parts.push('Shift');
  if (event.metaKey) parts.push('Super');
  const ignored = new Set(['Control', 'Alt', 'Shift', 'Meta']);
  if (!ignored.has(event.key)) {
    let key = event.key.length === 1 ? event.key.toUpperCase() : event.key;
    const aliases = { ' ': 'Space', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Escape: 'Esc' };
    key = aliases[key] || key;
    parts.push(key);
  }
  return parts;
}

document.querySelectorAll('.module').forEach((button) => {
  button.addEventListener('click', () => {
    state.tab = button.dataset.tab;
    if (state.tab !== 'favorites') state.categoryId = 'all';
    state.selectedIndex = 0;
    refresh({ preserveScroll: false });
  });
});

elements.search.addEventListener('input', () => {
  state.query = elements.search.value;
  state.selectedIndex = 0;
  scheduleRefresh();
});

elements.content.addEventListener('scroll', () => {
  const nearBottom = elements.content.scrollTop + elements.content.clientHeight >= elements.content.scrollHeight - 240;
  if (!nearBottom || state.loadingMore || state.snapshot.items.length >= state.snapshot.totalAvailable) return;
  loadMore();
});

elements.clear.addEventListener('click', () => {
  const count = state.snapshot.items.length;
  if (!count) return showToast('当前模块没有可清空的内容');
  const action = state.tab === 'favorites' ? '移出常用' : '永久删除';
  elements.confirmMessage.textContent = `将${action}当前模块中的 ${count} 条记录。`;
  elements.confirmDialog.showModal();
  document.querySelector('#confirm-action').onclick = async () => {
    const removed = await api.clearTab(state.tab, {
      categoryId: state.tab === 'favorites' ? state.categoryId : 'all'
    });
    elements.confirmDialog.close();
    showToast(`已处理 ${removed} 条记录`);
  };
});

elements.settingsButton.addEventListener('click', openSettings);
elements.addCategory.addEventListener('click', () => openCategoryEditor());
elements.dataFolder.addEventListener('click', () => api.openDataFolder());
elements.shortcutInput.addEventListener('click', () => {
  state.recordingShortcut = true;
  elements.shortcutInput.classList.add('recording');
  elements.shortcutInput.textContent = '请按组合键';
});

elements.saveSettings.addEventListener('click', async () => {
  const result = await api.saveSettings({
    shortcut: state.shortcutCandidate,
    launchAtStartup: elements.startupToggle.checked,
    autoPaste: elements.autopasteToggle.checked
  });
  if (!result.ok) return showToast(result.error, true);
  elements.settingsDialog.close();
  showToast('设置已保存');
  await refresh();
});

document.querySelector('#save-category-button').addEventListener('click', async () => {
  const name = elements.categoryNameInput.value.trim();
  const editingCategoryId = state.editingCategoryId;
  try {
    if (editingCategoryId) await api.renameCategory(editingCategoryId, name);
    else await api.createCategory(name);
    elements.categoryEditDialog.close();
    await refresh();
    showToast(editingCategoryId ? '分类已重命名' : '分类已创建');
  } catch (error) {
    showToast(error.message, true);
  }
});

elements.categoryNameInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    document.querySelector('#save-category-button').click();
  }
});

document.querySelector('#close-detail-button').addEventListener('click', () => elements.detailDialog.close());
document.querySelector('#detail-copy-button').addEventListener('click', async () => {
  try {
    await api.copyItem(state.detailItemId);
    showToast('已复制到剪贴板');
  } catch (error) {
    showToast(error.message, true);
  }
});
document.querySelector('#detail-paste-button').addEventListener('click', async () => {
  const item = state.snapshot.items.find((candidate) => candidate.id === state.detailItemId);
  if (item) await activateItem(item);
});
document.querySelector('#close-category-picker').addEventListener('click', () => elements.categoryPickerDialog.close());

document.addEventListener('keydown', (event) => {
  if (state.recordingShortcut) {
    event.preventDefault();
    event.stopPropagation();
    const parts = shortcutFromEvent(event);
    elements.shortcutInput.textContent = parts.join(' + ') || '请按组合键';
    const hasModifier = parts.some((part) => ['Ctrl', 'Alt', 'Shift', 'Super'].includes(part));
    const hasKey = parts.some((part) => !['Ctrl', 'Alt', 'Shift', 'Super'].includes(part));
    if (hasModifier && hasKey) {
      state.shortcutCandidate = parts.join('+');
      state.recordingShortcut = false;
      elements.shortcutInput.classList.remove('recording');
    }
    return;
  }

  if (event.key === 'Escape') {
    if (elements.settingsDialog.open || elements.confirmDialog.open || elements.detailDialog.open
      || elements.categoryEditDialog.open || elements.categoryPickerDialog.open) return;
    api.hide();
  }
  if (event.ctrlKey && event.key.toLowerCase() === 'f') {
    event.preventDefault();
    elements.search.focus();
  }
  if (elements.settingsDialog.open || elements.confirmDialog.open || elements.detailDialog.open
    || elements.categoryEditDialog.open || elements.categoryPickerDialog.open
    || document.activeElement === elements.search) return;
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    selectIndex(state.selectedIndex + 1);
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault();
    selectIndex(state.selectedIndex - 1);
  }
  if (event.key === 'Enter' && state.snapshot.items[state.selectedIndex]) {
    event.preventDefault();
    activateItem(state.snapshot.items[state.selectedIndex]);
  }
  if (event.key === '1' && event.altKey) document.querySelector('[data-tab="history"]').click();
  if (event.key === '2' && event.altKey) document.querySelector('[data-tab="favorites"]').click();
  if (event.key === '3' && event.altKey) document.querySelector('[data-tab="nontext"]').click();
});

elements.settingsDialog.addEventListener('close', () => {
  state.recordingShortcut = false;
  elements.shortcutInput.classList.remove('recording');
});

api.onDataChanged(scheduleRefresh);
api.onWindowShown(() => {
  scheduleRefresh();
  setTimeout(() => document.body.focus(), 20);
});

window.addEventListener('error', (event) => showToast(`界面错误：${event.message}`, true));
window.addEventListener('unhandledrejection', (event) => {
  const message = event.reason?.message || String(event.reason || '未知错误');
  showToast(`操作失败：${message}`, true);
});

refresh({ preserveScroll: false }).then(refreshIcons);
