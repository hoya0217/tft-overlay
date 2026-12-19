const { app, BrowserWindow, globalShortcut, ipcMain, screen, clipboard, desktopCapturer } = require('electron');
const path = require('path');
const fs = require('fs');
const { loadAll, loadUnitDetail, loadCompDetail, loadUnitItemTiers } = require('./data');

const REFRESH_MS = 10 * 60 * 1000; // 10분마다 MetaTFT에서 다시 받아온다
const HOTKEY = 'Control+Shift+Space';

let win = null;
// 게임 모드: 1100 = 솔로 랭크, 1160 = 더블업. 모드마다 데이터와 캐시를 따로 둔다.
const QUEUES = [1100, 1160];
let queue = 1100;
const store = {};
for (const q of QUEUES) store[q] = { latest: null, lastError: null, loading: false, at: 0, unit: new Map(), comp: new Map(), unitTier: new Map() };
const cur = () => store[queue];

const cacheFile = (q) => path.join(app.getPath('userData'), q === 1100 ? 'last-data.json' : `last-data-${q}.json`);
const send = (channel, payload) => { if (win && !win.isDestroyed()) win.webContents.send(channel, payload); };
const payload = (q) => ({ data: store[q].latest, error: store[q].lastError, loading: store[q].loading, queue: q });

async function refresh(q = queue) {
  const s = store[q];
  if (s.loading) return;
  s.loading = true;
  if (q === queue) send('status', { loading: true, queue: q });
  try {
    s.latest = await loadAll(q);
    s.lastError = null; s.at = Date.now();
    s.unit.clear(); s.comp.clear(); s.unitTier.clear();
    fs.promises.writeFile(cacheFile(q), JSON.stringify(s.latest)).catch(() => {});
  } catch (e) {
    s.lastError = e.message;
    // 인터넷이 잠깐 끊겼을 때는 마지막으로 받아둔 데이터를 보여준다.
    if (!s.latest) {
      try { s.latest = JSON.parse(fs.readFileSync(cacheFile(q), 'utf8')); } catch (_) { /* 저장본 없음 */ }
    }
  }
  s.loading = false;
  if (q === queue) send('data', payload(q));
  // 지금 모드를 받고 나면 다른 모드도 미리 받아 둔다: 토글을 누르면 기다림 없이 바로 바뀌게
  for (const o of QUEUES) if (o !== q && !store[o].latest && !store[o].loading) setTimeout(() => refresh(o), 2000);
}
// 모드 바꾸기: 받아 둔 게 있으면 바로 보여 주고, 없거나 오래됐으면 새로 받는다
function setQueue(q) {
  q = Number(q);
  if (!QUEUES.includes(q)) q = 1100;
  queue = q;
  const s = cur();
  if (!s.latest || Date.now() - s.at > REFRESH_MS) refresh(q);
  return payload(q);
}

// 창 크기 3단계: 전체 → 간략화 → 최소화(바). 줄이거나 펼칠 때 사용자가 옮겨 둔 자리(오른쪽 위 모서리)를 유지한다.
let mini = false;
let fullBounds = null;
// 기준점: 창의 오른쪽 위 모서리. 사용자가 창을 직접 끌어 옮겼을 때만 바뀐다.
// 모드를 바꿀 때마다 '지금 창 위치'에서 다시 계산하면, 화면 밖으로 안 나가게 밀어 준 값이 쌓여 자리가 점점 어긋난다.
let anchor = null;
let placing = false;
const ORB = 160; // 최소화했을 때 물방울이 들어가는 칸
let orbDir = null; // 물방울이 열려 있는 방향 (left/right/up/down)
function noteAnchor() {
  if (!win || win.isDestroyed() || placing) return;
  const b = win.getBounds();
  // 물방울이 열린 채로 끌어 옮겼으면, 창 전체가 아니라 물방울 칸의 오른쪽 위를 기준점으로 삼는다
  anchor = { right: orbDir === 'right' ? b.x + ORB : b.x + b.width, top: orbDir === 'up' ? b.y + b.height - ORB : b.y };
}
// 물방울 열기: 화면에서 공간이 가장 넓은 쪽으로 창을 늘린다. 물방울 자체는 제자리에 있다.
function orbOpen(ext) {
  if (!win || !mini) return null;
  if (!anchor) noteAnchor();
  ext = Math.max(60, Math.min(400, Math.round(Number(ext) || 170)));
  const ox = anchor.right - ORB; const oy = anchor.top;
  const area = screen.getDisplayMatching({ x: ox, y: oy, width: ORB, height: ORB }).workArea;
  const room = { left: ox - area.x, right: area.x + area.width - (ox + ORB), up: oy - area.y, down: area.y + area.height - (oy + ORB) };
  const dir = Object.keys(room).sort((a, b) => room[b] - room[a])[0];
  if (room[dir] < ext) return null; // 열 자리가 없다
  orbDir = dir;
  const b = dir === 'left' ? { x: ox - ext, y: oy, width: ORB + ext, height: ORB }
    : dir === 'right' ? { x: ox, y: oy, width: ORB + ext, height: ORB }
    : dir === 'up' ? { x: ox, y: oy - ext, width: ORB, height: ORB + ext }
    : { x: ox, y: oy, width: ORB, height: ORB + ext };
  placing = true; win.setBounds(b); setTimeout(() => { placing = false; }, 250);
  return dir;
}
// 물방울 상태일 때: 마우스가 가까이 오면 열고 멀어지면 닫도록 화면에 알려 준다. 꾹 눌러 끄는 동안은 창이 마우스를 따라간다
let orbOn = false; let orbNear = false; let orbTimer = null; let drag = null;
function orbWatch(on) {
  orbOn = !!on; orbNear = false; drag = null;
  if (orbTimer) { clearInterval(orbTimer); orbTimer = null; }
  if (!orbOn) return;
  orbTimer = setInterval(() => {
    if (!win || win.isDestroyed() || !mini) return;
    const c = screen.getCursorScreenPoint();
    if (drag) { // 끌어 옮기기
      placing = true;
      win.setPosition(Math.round(drag.x + c.x - drag.cx), Math.round(drag.y + c.y - drag.cy));
      return;
    }
    if (!anchor) return;
    const ox = anchor.right - ORB / 2; const oy = anchor.top + ORB / 2; // 물방울 한가운데
    const b = win.getBounds();
    // 닫혀 있을 땐 물방울 둘레, 열려 있을 땐 늘어난 창 둘레에 여유를 두고 본다
    const near = orbDir
      ? c.x > b.x - 50 && c.x < b.x + b.width + 50 && c.y > b.y - 50 && c.y < b.y + b.height + 50
      : Math.hypot(c.x - ox, c.y - oy) < 120;
    if (near !== orbNear) { orbNear = near; send('orb-near', near); }
  }, 50);
}
function orbClose() {
  if (!win || !mini || !orbDir) return;
  orbDir = null;
  placeAt(ORB, ORB);
}
function placeAt(w, h) {
  if (!anchor) noteAnchor();
  const area = screen.getDisplayMatching({ x: anchor.right - w, y: anchor.top, width: w, height: h }).workArea;
  // 보이는 자리만 화면 안으로 밀어 넣고, 기준점은 그대로 둔다
  const x = Math.max(area.x, Math.min(anchor.right - w, area.x + area.width - w));
  const y = Math.max(area.y, Math.min(anchor.top, area.y + area.height - h));
  placing = true;
  win.setBounds({ x: Math.round(x), y: Math.round(y), width: Math.round(w), height: Math.round(h) });
  setTimeout(() => { placing = false; }, 250);
}
function setMini(on, height, width) {
  if (!win) return;
  if (!anchor) noteAnchor();
  const area = screen.getDisplayMatching(win.getBounds()).workArea;
  if (on) {
    if (!mini) fullBounds = win.getBounds();
    mini = true;
    win.setMinimumSize(100, 44);
    const w = Math.max(100, Math.min(700, Math.round(Number(width) || 492)));
    const h = Math.max(48, Math.min(area.height - 20, Math.round(Number(height) || 56)));
    // 물방울이 열려 있는 동안 들어온 크기 맞춤은 무시한다 (열린 창을 물방울 크기로 도로 줄여 버튼이 잘리고 안 눌렸다)
    if (orbDir && w === ORB && h === ORB) return;
    orbDir = null;
    placeAt(w, h);
  } else if (mini) {
    mini = false; orbDir = null;
    win.setMinimumSize(460, 420);
    if (fullBounds) placeAt(fullBounds.width, Math.min(fullBounds.height, area.height - 20));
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
    // --left / --center / --at=X 는 소개 사진 찍을 때만 쓰는 위치 지정
    x: process.argv.some((v) => v.startsWith('--at=')) ? area.x + Number(process.argv.find((v) => v.startsWith('--at=')).slice(5)) : process.argv.includes('--left') ? area.x + 120 : process.argv.includes('--center') ? area.x + Math.round((area.width - width) / 2) : area.x + area.width - width - 16,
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
  win.on('move', noteAnchor); // 사용자가 끌어 옮긴 자리를 기준점으로 기억
  win.once('show', noteAnchor);
  win.setAlwaysOnTop(true, 'screen-saver'); // 테두리 없는 창 모드 게임 위에 떠 있도록
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  // 소개 영상 녹화용: --rec=폴더 [--rec-ms=길이]. 폴더의 timeline.json 대로 누르고 올리며, 화면을 초당 30장으로 raw 파일에 쌓는다
  const rec = process.argv.find((v) => v.startsWith('--rec='));
  if (rec) {
    const dir = rec.slice(6);
    const total = Number((process.argv.find((v) => v.startsWith('--rec-ms=')) || '').slice(9)) || 20000;
    const tl = JSON.parse(fs.readFileSync(path.join(dir, 'timeline.json'), 'utf8'));
    win.webContents.once('did-finish-load', () => {
      const t0 = Date.now(); const out = fs.openSync(path.join(dir, 'frames.bgra'), 'w'); let written = 0; let size = null;
      for (const ev of tl) setTimeout(async () => {
        try {
          if (ev.js) await win.webContents.executeJavaScript(ev.js);
          if (ev.hover) {
            const r = await win.webContents.executeJavaScript('(()=>{const e=document.querySelectorAll(' + JSON.stringify(ev.hover) + ')[' + (ev.nth || 0) + ']; if(!e) return null; const r=e.getBoundingClientRect(); return [r.left+r.width*' + (ev.fx == null ? 0.5 : ev.fx) + ', r.top+r.height*' + (ev.fy == null ? 0.5 : ev.fy) + ']})()');
            if (r) win.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(r[0]), y: Math.round(r[1]) });
          }
          if (ev.away) win.webContents.sendInputEvent({ type: 'mouseMove', x: 4, y: 4 });
        } catch (e) { /* 녹화는 계속 */ }
      }, ev.t);
      const loop = async () => {
        const t = Date.now() - t0;
        if (t > total) {
          fs.closeSync(out); const b = win.getBounds();
          fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ bounds: b, size, frames: written, scale: screen.getDisplayMatching(b).scaleFactor }));
          app.quit(); return;
        }
        const img = await win.webContents.capturePage();
        if (!size) size = img.getSize();
        const buf = img.toBitmap();
        const want = Math.floor(t / (1000 / 30)) + 1; // 지금까지 있어야 할 장수
        while (written < want) { fs.writeSync(out, buf); written++; }
        setTimeout(loop, 4);
      };
      loop();
    });
  }

  // 화면 확인용: --shot=파일.png [--js="실행할 코드"]
  const shot = process.argv.find((a) => a.startsWith('--shot='));
  if (shot) {
    const js = process.argv.find((a) => a.startsWith('--js='));
    // 확인용: 진짜 입력 경로로 마우스 누르기 (이동 → 누름 → 뗌)
    ipcMain.on('dbg-near', (_e, v) => send('orb-near', !!v));
    ipcMain.handle('dbg-drag', async (_e, x, y, dx) => {
      const wc = win.webContents; x = Math.round(x); y = Math.round(y); const w = (ms) => new Promise((r) => setTimeout(r, ms));
      wc.sendInputEvent({ type: 'mouseMove', x, y }); await w(100);
      wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 }); await w(80);
      for (let i = 1; i <= 5; i++) { wc.sendInputEvent({ type: 'mouseMove', x: x + dx * i / 5, y, button: 'left', modifiers: ['leftButtonDown'] }); await w(60); }
      wc.sendInputEvent({ type: 'mouseUp', x: x + dx, y, button: 'left', clickCount: 1 });
    });
    ipcMain.handle('dbg-move', async (_e, x, y) => { const wc = win.webContents; wc.sendInputEvent({ type: 'mouseMove', x: Math.round(x) - 4, y: Math.round(y) }); await new Promise((r) => setTimeout(r, 60)); wc.sendInputEvent({ type: 'mouseMove', x: Math.round(x), y: Math.round(y) }); });
    ipcMain.handle('dbg-click', async (_e, x, y) => {
      const wc = win.webContents; x = Math.round(x); y = Math.round(y);
      wc.sendInputEvent({ type: 'mouseMove', x, y }); await new Promise((r) => setTimeout(r, 120));
      wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 }); await new Promise((r) => setTimeout(r, 60));
      wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
    });
    win.webContents.once('did-finish-load', async () => {
      await new Promise((r) => setTimeout(r, 6000));
      if (js) { await win.webContents.executeJavaScript(js.slice(5)).catch((e) => console.error(e)); }
      const hold = process.argv.find((a) => a.startsWith('--hold='));
      await new Promise((r) => setTimeout(r, hold ? Number(hold.slice(7)) : 4000));
      const img = await win.webContents.capturePage();
      fs.writeFileSync(shot.slice(7), img.toPNG());
      const b = win.getBounds(); fs.writeFileSync(shot.slice(7) + '.json', JSON.stringify({ bounds: b, scale: screen.getDisplayMatching(b).scaleFactor }));
      app.quit();
    });
  }
}

// 이미 켜져 있을 때 아이콘을 또 누르면 새로 띄우지 않고 켜져 있는 창을 앞으로 가져온다
if (!app.requestSingleInstanceLock() && !process.argv.some((a) => a.startsWith('--shot') || a.startsWith('--rec'))) { app.quit(); }
app.on('second-instance', () => {
  if (!win || win.isDestroyed()) return;
  if (!win.isVisible()) win.show();
  if (mini) send('expand');
  win.focus();
});

app.whenReady().then(async () => {
  ipcMain.handle('get-data', () => payload(queue));
  ipcMain.handle('refresh', () => refresh());
  ipcMain.handle('set-queue', (_e, q) => setQueue(q));
  ipcMain.handle('unit-detail', async (_e, key) => {
    const q = queue; const s = store[q];
    if (!s.unit.has(key)) s.unit.set(key, await loadUnitDetail(String(key), q));
    return s.unit.get(key);
  });
  ipcMain.handle('comp-detail', async (_e, id) => {
    const q = queue; const s = store[q];
    if (!s.latest) throw new Error('데이터 없음');
    if (!s.comp.has(id)) s.comp.set(id, await loadCompDetail(String(id), s.latest.clusterId, q));
    return s.comp.get(id);
  });
  ipcMain.handle('unit-item-tiers', async (_e, key) => {
    const q = queue; const s = store[q];
    if (!s.unitTier.has(key)) s.unitTier.set(key, await loadUnitItemTiers(String(key), q));
    return s.unitTier.get(key);
  });
  ipcMain.on('mini', (_e, on, h, w) => setMini(!!on, h, w));
  ipcMain.handle('orb-open', (_e, ext) => orbOpen(ext));
  ipcMain.on('orb-close', () => orbClose());
  ipcMain.on('orb-watch', (_e, on) => orbWatch(on));
  ipcMain.on('orb-drag', (_e, on) => {
    if (on && win) {
      // 열린 채로 끌면 예전 방향으로 늘어난 창이 그대로 따라가 화면 밖으로 잘린다: 먼저 둥근 물방울로 접고 끈다
      if (orbDir) orbClose();
      const c = screen.getCursorScreenPoint(); const b = win.getBounds(); drag = { x: b.x, y: b.y, cx: c.x, cy: c.y };
    } else if (drag) {
      drag = null; placing = false; noteAnchor();
      // 화면 밖으로 반쯤 나가게 놓았으면 화면 안으로 들인다 (안 그러면 열릴 때 잘린다)
      if (anchor) {
        const a = screen.getDisplayMatching({ x: anchor.right - ORB, y: anchor.top, width: ORB, height: ORB }).workArea;
        anchor.right = Math.max(a.x + ORB, Math.min(anchor.right, a.x + a.width));
        anchor.top = Math.max(a.y, Math.min(anchor.top, a.y + a.height - ORB));
        placeAt(ORB, ORB);
      }
      orbNear = false; // 옮긴 자리에서 방향을 새로 정해 다시 열리게
    }
  });
  ipcMain.on('quit', () => app.quit());
  ipcMain.handle('glass-source', () => glassSource());
  ipcMain.handle('copy', (_e, text) => { clipboard.writeText(String(text)); return true; });
  ipcMain.on('opacity', (_e, v) => win && win.setOpacity(Math.max(0.3, Math.min(1, Number(v) || 1))));

  createWindow();
  globalShortcut.register(HOTKEY, toggle);
  // 처음 데이터는 화면이 고른 모드(set-queue)로 받는다. 화면이 늦게 뜨면 솔랭부터.
  setTimeout(() => { if (!cur().latest && !cur().loading) refresh(); }, 1500);
  setInterval(() => refresh(), REFRESH_MS);
});

app.on('will-quit', () => { globalShortcut.unregisterAll(); });
app.on('window-all-closed', () => app.quit());
