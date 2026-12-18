const { app, BrowserWindow, globalShortcut, ipcMain, screen, clipboard, desktopCapturer } = require('electron');
const path = require('path');
const fs = require('fs');
const { loadAll, loadUnitDetail, loadCompDetail, loadUnitItemTiers } = require('./data');

const REFRESH_MS = 10 * 60 * 1000; // 10분마다 MetaTFT에서 다시 받아온다
const HOTKEY = 'Control+Shift+Space';

let win = null;
let latest = null;
let lastError = null;
let loading = false;
const unitCache = new Map();
const compCache = new Map();
const unitTierCache = new Map();

const cacheFile = () => path.join(app.getPath('userData'), 'last-data.json');
const send = (channel, payload) => { if (win && !win.isDestroyed()) win.webContents.send(channel, payload); };

async function refresh() {
  if (loading) return;
  loading = true;
  send('status', { loading: true });
  try {
    latest = await loadAll();
    lastError = null;
    unitCache.clear(); compCache.clear(); unitTierCache.clear();
    fs.promises.writeFile(cacheFile(), JSON.stringify(latest)).catch(() => {});
  } catch (e) {
    lastError = e.message;
    // 인터넷이 잠깐 끊겼을 때는 마지막으로 받아둔 데이터를 보여준다.
    if (!latest) {
      try { latest = JSON.parse(fs.readFileSync(cacheFile(), 'utf8')); } catch (_) { /* 저장본 없음 */ }
    }
  }
  loading = false;
  send('data', { data: latest, error: lastError });
}

// 접어도 창이 사라지지 않는다: 작은 막대(미니 모드)로 줄었다가 다시 펼쳐진다.
let mini = false;
let fullBounds = null;
function setMini(on, height) {
  if (!win) return;
  const h = Math.max(48, Math.min(760, Math.round(Number(height) || 56)));
  if (on) {
    if (!mini) fullBounds = win.getBounds();
    mini = true;
    win.setMinimumSize(300, 44);
    const w = 492;
    win.setBounds({ x: fullBounds.x + fullBounds.width - w, y: fullBounds.y, width: w, height: h }, true);
  } else if (mini) {
    mini = false;
    win.setMinimumSize(460, 420);
    if (fullBounds) win.setBounds(fullBounds, true);
  }
}
// 유리가 놓인 자리: 창과 그 창이 올라가 있는 모니터의 위치 (화면 캡처에서 잘라낼 영역 계산용)
function glassPlace() {
  if (!win || win.isDestroyed()) return null;
  const b = win.getBounds();
  const d = screen.getDisplayMatching(b);
  return { win: b, display: d.bounds, scale: d.scaleFactor, displayId: String(d.id) };
}
async function glassSource() {
  const place = glassPlace();
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
  const src = sources.find((x) => String(x.display_id) === place.displayId) || sources[0];
  return { id: src ? src.id : null, place };
}
function toggle() {
  if (!win) return;
  if (!win.isVisible()) win.show();
  win.focus();
  send('toggle-mini');
}

function createWindow() {
  const area = screen.getPrimaryDisplay().workArea;
  const width = 572;
  const height = Math.min(1000, area.height - 40);
  win = new BrowserWindow({
    width, height,
    x: process.argv.includes('--left') ? area.x + 120 : process.argv.includes('--center') ? area.x + Math.round((area.width - width) / 2) : area.x + area.width - width - 16,
    y: area.y + 20,
    minWidth: 480, minHeight: 420,
    icon: path.join(__dirname, 'icon.ico'),
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    roundedCorners: true,
    alwaysOnTop: true,
    skipTaskbar: false,
    show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  // 유리: 창 뒤 화면을 받아 직접 흐리고 굴절시켜 그린다. 이 창 자신은 캡처에서 빠진다.
  win.setContentProtection(true);
  win.on('show', () => { win.setContentProtection(true); setTimeout(() => win && !win.isDestroyed() && win.setContentProtection(true), 500); });
  const sendPlace = () => send('place', glassPlace());
  win.on('move', sendPlace); win.on('resize', sendPlace);
  win.setAlwaysOnTop(true, 'screen-saver'); // 테두리 없는 창 모드 게임 위에 떠 있도록
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  // 화면 확인용: --shot=파일.png [--js="실행할 코드"]
  const shot = process.argv.find((a) => a.startsWith('--shot='));
  if (shot) {
    const js = process.argv.find((a) => a.startsWith('--js='));
    win.webContents.once('did-finish-load', async () => {
      await new Promise((r) => setTimeout(r, 6000));
      if (js) { await win.webContents.executeJavaScript(js.slice(5)).catch((e) => console.error(e)); }
      await new Promise((r) => setTimeout(r, 4000));
      const img = await win.webContents.capturePage();
      fs.writeFileSync(shot.slice(7), img.toPNG());
      const b = win.getBounds(); fs.writeFileSync(shot.slice(7) + '.json', JSON.stringify({ bounds: b, scale: screen.getDisplayMatching(b).scaleFactor }));
      app.quit();
    });
  }
}

// 이미 켜져 있을 때 아이콘을 또 누르면 새로 띄우지 않고 켜져 있는 창을 앞으로 가져온다
if (!app.requestSingleInstanceLock() && !process.argv.some((a) => a.startsWith('--shot'))) { app.quit(); }
app.on('second-instance', () => {
  if (!win || win.isDestroyed()) return;
  if (!win.isVisible()) win.show();
  if (mini) send('toggle-mini');
  win.focus();
});

app.whenReady().then(async () => {
  ipcMain.handle('get-data', () => ({ data: latest, error: lastError, loading }));
  ipcMain.handle('refresh', () => refresh());
  ipcMain.handle('unit-detail', async (_e, key) => {
    if (!unitCache.has(key)) unitCache.set(key, await loadUnitDetail(String(key)));
    return unitCache.get(key);
  });
  ipcMain.handle('comp-detail', async (_e, id) => {
    if (!latest) throw new Error('데이터 없음');
    if (!compCache.has(id)) compCache.set(id, await loadCompDetail(String(id), latest.clusterId));
    return compCache.get(id);
  });
  ipcMain.handle('unit-item-tiers', async (_e, key) => {
    if (!unitTierCache.has(key)) unitTierCache.set(key, await loadUnitItemTiers(String(key)));
    return unitTierCache.get(key);
  });
  ipcMain.on('mini', (_e, on, h) => setMini(!!on, h));
  ipcMain.on('quit', () => app.quit());
  ipcMain.handle('glass-source', () => glassSource());
  ipcMain.handle('copy', (_e, text) => { clipboard.writeText(String(text)); return true; });
  ipcMain.on('opacity', (_e, v) => win && win.setOpacity(Math.max(0.3, Math.min(1, Number(v) || 1))));

  createWindow();
  globalShortcut.register(HOTKEY, toggle);
  refresh();
  setInterval(refresh, REFRESH_MS);
});

app.on('will-quit', () => { globalShortcut.unregisterAll(); });
app.on('window-all-closed', () => app.quit());
