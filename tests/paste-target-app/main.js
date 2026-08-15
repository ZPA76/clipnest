const { app, BrowserWindow } = require('electron');

app.whenReady().then(async () => {
  const window = new BrowserWindow({
    width: 520,
    height: 260,
    title: 'ClipNest Paste Target',
    autoHideMenuBar: true
  });
  await window.loadURL('data:text/html;charset=utf-8,<textarea id="target" autofocus style="width:90vw;height:70vh;font-size:18px"></textarea>');
  window.show();
  window.focus();
});

app.on('window-all-closed', () => app.quit());
