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
let fullH = 0; // 펼쳤을 때의 높이: 사용자가 직접 늘리고 줄인 값만 기억한다 (화면에 맞추려고 잠깐 줄인 값은 기억하지 않는다)
// 기준점: 창의 오른쪽 위 모서리. 사용자가 창을 직접 끌어 옮겼을 때만 바뀐다.
// 모드를 바꿀 때마다 '지금 창 위치'에서 다시 계산하면, 화면 밖으로 안 나가게 밀어 준 값이 쌓여 자리가 점점 어긋난다.
let anchor = null;
let placing = false;
const ORB_W = 440; const ORB_H = 570; // 최소화했을 때 카드가 들어가는 칸 (카드 188×116 + 둘레 여백 24 + 위로 올라오는 판 두 장 자리 106)
// 최소화 창 안에서 카드가 놓인 자리. 창은 카드 둘레로 판이 펼쳐질 자리를 사방에 넉넉히 두고, 카드는 그 한가운데에 있다
const CARD_W = 241; const CARD_H = 149; const CARD_L = Math.round((ORB_W - CARD_W) / 2); const CARD_T = Math.round((ORB_H - CARD_H) / 2);
const EDGE = 36; // 전체 · 간략화 창에서 유리판 바깥의 투명한 여백
let orbCard = false; // 지금 창이 최소화 카드 모양인지. (창 크기로 판단하면 안 된다: 화면 배율 때문에 440×570이 442×572로 잡혀 어긋났고, 그래서 놓을 때마다 창이 밀려났다)
let orbOpenState = false; // 판이 펼쳐져 있는지 (화면 쪽이 알려 준다)
// 카드가 화면(어느 모니터든, 카드가 올라가 있는 모니터)의 작업 영역 밖으로 나가지 않게 창 위치를 고친다.
// 기준은 창이 아니라 카드다: 창의 투명한 여백은 화면 밖으로 나가도 되므로, 카드를 화면 맨 끝 · 맨 위까지 붙일 수 있다
function orbFit(x, y) {
  const a = screen.getDisplayNearestPoint({ x: Math.round(x + CARD_L + CARD_W / 2), y: Math.round(y + CARD_T + CARD_H / 2) }).bounds; // 모니터 전체 (작업 표시줄 자리까지): 게임 중에는 화면 맨 아래까지 내릴 수 있어야 한다
  const gap = 6;
  x = Math.max(a.x + gap - CARD_L, Math.min(x, a.x + a.width - gap - CARD_L - CARD_W));
  y = Math.max(a.y + gap - CARD_T, Math.min(y, a.y + a.height - gap - CARD_T - CARD_H));
  // 판이 펼쳐질 방향: 위쪽 · 왼쪽에 자리가 모자라면 반대쪽으로 펼친다
  const side = { v: (y + CARD_T) - a.y >= 205 ? 'up' : 'down', h: (x + CARD_L) - a.x >= 70 ? 'left' : 'right' }; // 판이 위로 다 펼쳐지려면 카드 위로 205쯤 필요하다
  return { x: Math.round(x), y: Math.round(y), side };
}
let orbDir = null; // 물방울이 열려 있는 방향 (left/right/up/down)
let lastPlaced = null; // 프로그램이 마지막으로 창을 놓은 자리
function noteAnchor() {
  if (!win || win.isDestroyed() || placing || corner) return;
  const b = win.getBounds();
  if (lastPlaced && Math.abs(b.x - lastPlaced.x) <= 2 && Math.abs(b.y - lastPlaced.y) <= 2) return;
  // 물방울이 열린 채로 끌어 옮겼으면, 창 전체가 아니라 물방울 칸의 오른쪽 위를 기준점으로 삼는다
  // 기준점은 언제나 '전체 · 간략화 창의 오른쪽 위'로 적어 둔다. 최소화 중이면 카드의 오른쪽 위가 그 유리판의 오른쪽 위와 겹치게 환산한다
  anchor = mini && orbCard ? { right: b.x + CARD_L + CARD_W + EDGE, top: b.y + CARD_T - EDGE } : { right: b.x + b.width, top: b.y };
}
// 물방울 열기: 화면에서 공간이 가장 넓은 쪽으로 창을 늘린다. 물방울 자체는 제자리에 있다.
function orbOpen(ext) {
  if (!win || !mini) return null;
  if (!anchor) noteAnchor();
  ext = Math.max(60, Math.min(400, Math.round(Number(ext) || 170)));
  const ox = anchor.right - ORB_W; const oy = anchor.top;
  const area = screen.getDisplayMatching({ x: ox, y: oy, width: ORB_W, height: ORB_H }).workArea;
  const room = { left: ox - area.x, right: area.x + area.width - (ox + ORB_W), up: oy - area.y, down: area.y + area.height - (oy + ORB_H) };
  const dir = Object.keys(room).sort((a, b) => room[b] - room[a])[0];
  if (room[dir] < ext) return null; // 열 자리가 없다
  orbDir = dir;
  const b = dir === 'left' ? { x: ox - ext, y: oy, width: ORB_W + ext, height: ORB_H }
    : dir === 'right' ? { x: ox, y: oy, width: ORB_W + ext, height: ORB_H }
    : dir === 'up' ? { x: ox, y: oy - ext, width: ORB_W, height: ORB_H + ext }
    : { x: ox, y: oy, width: ORB_W, height: ORB_H + ext };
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
    const b = win.getBounds();
    // 닫혀 있을 땐 카드 둘레만, 판이 펼쳐져 있을 땐 창 전체(판이 펼쳐지는 자리 포함)를 본다
    const cx = b.x + CARD_L, cy = b.y + CARD_T; const m = 26;
    const near = orbOpenState
      ? c.x > b.x && c.x < b.x + b.width && c.y > b.y && c.y < b.y + b.height
      : c.x > cx - m && c.x < cx + CARD_W + m && c.y > cy - m && c.y < cy + CARD_H + m;
    if (near !== orbNear) { orbNear = near; send('orb-near', near); }
  }, 50);
}
function orbClose() {
  if (!win || !mini || !orbDir) return;
  orbDir = null;
  placeAt(ORB_W, ORB_H);
}
function placeAt(w, h) {
  if (!anchor) noteAnchor();
  orbCard = !!mini && w === ORB_W && h === ORB_H;
  if (orbCard) { // 최소화 카드: 카드 기준으로 놓는다
    const f = orbFit(anchor.right - EDGE - CARD_W - CARD_L, anchor.top + EDGE - CARD_T);
    placing = true; win.setBounds({ x: f.x, y: f.y, width: ORB_W, height: ORB_H }); setTimeout(() => { placing = false; }, 250);
    send('orb-side', f.side);
    return;
  }
  const area = screen.getDisplayMatching({ x: anchor.right - w, y: anchor.top, width: w, height: h }).workArea;
  // 보이는 자리만 화면 안으로 밀어 넣고, 기준점은 그대로 둔다
  const x = Math.max(area.x, Math.min(anchor.right - w, area.x + area.width - w));
  // 창의 오른쪽 위는 그 자리에 둔 채 아래로만 늘고 준다. 화면 아래에 자리가 모자랄 때만 모자란 만큼 위로 올린다(창을 자르지 않는다).
  // 기준점(anchor)은 바꾸지 않으므로, 다시 작게 하면 원래 놓았던 자리로 돌아간다
  if (h > area.height) h = area.height;
  const y = Math.max(area.y, Math.min(anchor.top, area.y + area.height - h));
  placing = true; lastPlaced = { x: Math.round(x), y: Math.round(y) };
  win.setBounds({ x: Math.round(x), y: Math.round(y), width: Math.round(w), height: Math.round(h) });
  setTimeout(() => { placing = false; }, 250);
}
// 최소화(모서리): 창을 화면 오른쪽 아래 구석에 숨겨 둔다. 마우스가 구석에 닿으면 카드가 슬쩍 나오고, 올리면 다 나온다.
// 숨어 있는 동안은 마우스 입력을 그대로 통과시켜 게임을 가리지 않는다.
const COR_W = 300; const COR_H = 230; // 구석에 두는 창 (카드 250×150 + 그림자 자리)
const COR_CARD = { w: 250, h: 150 }; const COR_PEEK = { w: 88, h: 72 };
let corner = false; let corTimer = null; let corState = 'hide'; let corSince = 0; let corForce = null; let corIgnore = null;
let corFake = null; // 시험용: 가짜 마우스 자리 (구석에서 떨어진 거리)
let fadeT = null; let fadeSafe = null;
function winFade(to) {
  clearInterval(fadeT); clearTimeout(fadeSafe);
  if (!win || win.isDestroyed()) return;
  if (!to) { win.setOpacity(0); fadeSafe = setTimeout(() => winFade(1), 700); return; } // 화면 쪽 신호가 안 와도 창이 안 보인 채로 남지 않게
  let o = win.getOpacity();
  fadeT = setInterval(() => { o = Math.min(1, o + 0.2); if (win && !win.isDestroyed()) win.setOpacity(o); if (o >= 1) clearInterval(fadeT); }, 16);
}
function corSet(st) {
  if (st === corState) return;
  corState = st; corSince = Date.now(); send('corner-state', st);
}
function corTick() {
  if (!win || win.isDestroyed() || !corner) return;
  const b = win.getBounds(); const c = corFake ? { x: b.x + b.width - 1 - corFake.dx, y: b.y + b.height - 1 - corFake.dy } : screen.getCursorScreenPoint();
  const dx = b.x + b.width - 1 - c.x; const dy = b.y + b.height - 1 - c.y; // 구석에서 떨어진 거리
  const inside = (r, m) => dx >= -2 && dy >= -2 && dx < r.w + m && dy < r.h + m;
  if (!corForce) {
    if (corState === 'hide') { if (dx >= -2 && dy >= -2 && dx <= 5 && dy <= 5) corSet('open'); } // 중간에 멈추지 않고 한 번에 나온다
    else if (corState === 'peek') {
      if (!inside(COR_PEEK, 26)) corSet('hide');
      else if (dx > 9 || dy > 9 || Date.now() - corSince > 320) corSet('open');
    } else if (!inside(COR_CARD, 22)) corSet('hide');
  }
  const ig = corState === 'hide' || !inside(corState === 'open' ? COR_CARD : COR_PEEK, 0);
  if (ig !== corIgnore) { corIgnore = ig; win.setIgnoreMouseEvents(ig); }
}
function setCorner(on) {
  if (!win || win.isDestroyed()) return;
  if (on) {
    if (corner) return;
    if (!anchor) noteAnchor();
    const cur0 = win.getBounds();
    if (!mini) fullBounds = cur0;
    mini = true; corner = true; orbDir = null; orbCard = false;
    const d = screen.getDisplayMatching(cur0).bounds; // 모니터 전체: 작업 표시줄 위, 화면의 진짜 구석
    winFade(0);
    win.setMinimumSize(100, 44);
    placing = true; win.setBounds({ x: d.x + d.width - COR_W, y: d.y + d.height - COR_H, width: COR_W, height: COR_H });
    corState = 'hide'; corIgnore = true; win.setIgnoreMouseEvents(true); send('corner-state', 'hide');
    setTimeout(() => winFade(1), 160);
    clearInterval(corTimer); corTimer = setInterval(corTick, 33);
  } else if (corner) {
    corner = false; corForce = null; clearInterval(corTimer); corTimer = null;
    corIgnore = null; win.setIgnoreMouseEvents(false);
    winFade(0); // 원래 자리로 옮겨 다 그린 뒤에 다시 보인다 (화면 쪽이 reveal 을 보낸다)
  }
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
    if (orbDir && w === ORB_W && h === ORB_H) return;
    orbDir = null;
    placeAt(w, h);
  } else if (mini) {
    mini = false; orbDir = null; orbCard = false;
    win.setMinimumSize(460, 420);
    if (fullBounds) placeAt(fullBounds.width, Math.min(fullH || fullBounds.height, area.height - 20));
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
  const width = 620; // 왼쪽에 단계 버튼 칸(48)을 두려고 창을 왼쪽으로 넓혔다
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
    maximizable: false, fullscreenable: false,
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
  fullH = win.getBounds().height;
  win.on('resize', () => { if (!mini && !placing && !win.isDestroyed()) fullH = win.getBounds().height; });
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
    ipcMain.on('dbg-corner', (_e, st) => { corForce = st || null; if (st) corSet(st); });
    ipcMain.on('dbg-cursor', (_e, dx, dy) => { corFake = dx == null ? null : { dx, dy }; });
    ipcMain.handle('dbg-info', () => ({ ignore: corIgnore, bounds: win.getBounds(), opacity: win.getOpacity(), corner, corState, anchor }));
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
  ipcMain.on('corner', (_e, on) => setCorner(!!on));
  ipcMain.on('reveal', () => winFade(1));
  ipcMain.on('orb-watch', (_e, on) => orbWatch(on));
  ipcMain.on('orb-state', (_e, open) => { orbOpenState = !!open; });
  // 오른쪽 칸을 잡고 끌기: 마우스를 따라 창을 옮긴다 (크기는 그대로 둔 채)
  let wdrag = null; let wdragT = null;
  ipcMain.on('win-drag', (_e, on) => {
    if (on && win) {
      const c = screen.getCursorScreenPoint(); const b = win.getBounds(); wdrag = { x: b.x, y: b.y, w: b.width, h: b.height, cx: c.x, cy: c.y };
      clearInterval(wdragT);
      wdragT = setInterval(() => { if (!wdrag || !win || win.isDestroyed()) return; const p = screen.getCursorScreenPoint(); win.setBounds({ x: Math.round(wdrag.x + p.x - wdrag.cx), y: Math.round(wdrag.y + p.y - wdrag.cy), width: wdrag.w, height: wdrag.h }); }, 16);
    } else { clearInterval(wdragT); wdragT = null; wdrag = null; placing = false; lastPlaced = null; noteAnchor(); }
  });
  const orbDragSet = (on) => {
    if (on && win) {
      // 열린 채로 끌면 예전 방향으로 늘어난 창이 그대로 따라가 화면 밖으로 잘린다: 먼저 둥근 물방울로 접고 끈다
      if (orbDir) orbClose();
      const c = screen.getCursorScreenPoint(); const b = win.getBounds(); drag = { x: b.x, y: b.y, cx: c.x, cy: c.y };
    } else if (drag) {
      drag = null; placing = false; noteAnchor();
      // 화면 밖으로 반쯤 나가게 놓았으면 화면 안으로 들인다 (안 그러면 열릴 때 잘린다)
      // 놓은 자리가 화면 밖이면 카드가 화면 안에 들어오게 고친다 (어느 모니터에 놓았든 그 모니터 기준)
      if (anchor) placeAt(ORB_W, ORB_H);
      noteAnchor();
      orbNear = false; // 옮긴 자리에서 방향을 새로 정해 다시 열리게
    }
  };
  ipcMain.on('orb-drag', (_e, on) => orbDragSet(on));
  // 시험용: 마우스 없이 '끌어서 (dx, dy)만큼 옮기고 놓기'를 그대로 흉내 낸다
  if (process.argv.some((v) => v.startsWith('--shot='))) ipcMain.handle('dbg-dragwin', async (_e, dx, dy) => {
    const w = (ms) => new Promise((r) => setTimeout(r, ms));
    orbDragSet(true); const b = win.getBounds(); placing = true; win.setPosition(Math.round(b.x + dx), Math.round(b.y + dy)); const mid = win.getBounds();
    drag = { x: mid.x, y: mid.y, cx: screen.getCursorScreenPoint().x, cy: screen.getCursorScreenPoint().y }; await w(150);
    const before = win.getBounds(); orbDragSet(false); await w(450);
    const d = screen.getDisplayNearestPoint({ x: b.x + 200, y: b.y + 200 });
    return { asked: { x: b.x + dx, y: b.y + dy }, whileDragging: before, after: win.getBounds(), display: d.bounds, workArea: d.workArea };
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
