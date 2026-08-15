const api = window.clipApi;

const state = {
  tab: 'history',
  query: '',
  snapshot: { items: [], counts: {}, settings: {} },
  selectedIndex: 0,
  shortcutCandidate: 'Ctrl+Shift+V',
  recordingShortcut: false,
  refreshTimer: null
};

const titles = {
  history: ['历史记录', '暂无文本记录'],
  favorites: ['常用内容', '还没有常用内容'],
  nontext: ['非文本内容', '暂无图片或文件']
};

const elements = {
  content: document.querySelector('#content'),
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
  confirmDialog: document.querySelector('#confirm-dialog'),
  confirmMessage: document.querySelector('#confirm-message'),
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
  card.addEventListener('dblclick', () => activateItem(item));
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

function selectIndex(index) {
  const cards = [...elements.content.querySelectorAll('.clip-item')];
  if (!cards.length) return;
  state.selectedIndex = Math.max(0, Math.min(index, cards.length - 1));
  cards.forEach((card, cardIndex) => card.classList.toggle('selected', cardIndex === state.selectedIndex));
  cards[state.selectedIndex].scrollIntoView({ block: 'nearest' });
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

async function render() {
  const { items, counts, settings } = state.snapshot;
  elements.title.textContent = titles[state.tab][0];
  elements.subtitle.textContent = `${items.length} 项`;
  elements.shortcutChip.textContent = settings.shortcut ? settings.shortcut.replaceAll('+', ' + ') : '';
  document.querySelector('#history-count').textContent = counts.history || 0;
  document.querySelector('#favorites-count').textContent = counts.favorites || 0;
  document.querySelector('#nontext-count').textContent = counts.nontext || 0;
  document.querySelectorAll('.module').forEach((button) => button.classList.toggle('active', button.dataset.tab === state.tab));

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
    selectIndex(Math.min(state.selectedIndex, items.length - 1));
  }
  refreshIcons();
}

async function refresh() {
  state.snapshot = await api.getState(state.tab, state.query);
  await render();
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

function openSettings() {
  const settings = state.snapshot.settings;
  state.shortcutCandidate = settings.shortcut;
  elements.shortcutInput.textContent = settings.shortcut.replaceAll('+', ' + ');
  elements.startupToggle.checked = settings.launchAtStartup;
  elements.autopasteToggle.checked = settings.autoPaste;
  elements.settingsDialog.showModal();
  refreshIcons();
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
    state.selectedIndex = 0;
    refresh();
  });
});

elements.search.addEventListener('input', () => {
  state.query = elements.search.value;
  state.selectedIndex = 0;
  scheduleRefresh();
});

elements.clear.addEventListener('click', () => {
  const count = state.snapshot.items.length;
  if (!count) return showToast('当前模块没有可清空的内容');
  const action = state.tab === 'favorites' ? '移出常用' : '永久删除';
  elements.confirmMessage.textContent = `将${action}当前模块中的 ${count} 条记录。`;
  elements.confirmDialog.showModal();
  document.querySelector('#confirm-action').onclick = async () => {
    const removed = await api.clearTab(state.tab);
    elements.confirmDialog.close();
    showToast(`已处理 ${removed} 条记录`);
  };
});

elements.settingsButton.addEventListener('click', openSettings);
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
    if (elements.settingsDialog.open || elements.confirmDialog.open) return;
    api.hide();
  }
  if (event.ctrlKey && event.key.toLowerCase() === 'f') {
    event.preventDefault();
    elements.search.focus();
  }
  if (elements.settingsDialog.open || elements.confirmDialog.open || document.activeElement === elements.search) return;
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

refresh().then(refreshIcons);
