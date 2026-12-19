/* 화면 그리기. 데이터는 전부 main 프로세스가 MetaTFT에서 받아 넘겨준다. */
const CDN = 'https://cdn.metatft.com/cdn-cgi/image/width=96,height=96,format=auto/https://cdn.metatft.com/file/metatft/';
const TIERS = ['S', 'A', 'B', 'C', 'D'];
const MIN_PICK = 0.25; // 픽률이 너무 낮은 덱은 표본이 적어 숨긴다 (%)
const RARITY_KO = { Silver: '실버', Gold: '골드', Prismatic: '프리즘' };
const TAB_TITLE = { comps: '덱', augments: '증강', items: '아이템' };
const CHEVRON = '<svg class="chev" viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>';
const COPY = '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M15 5.5A2.5 2.5 0 0 0 12.5 3h-7A2.5 2.5 0 0 0 3 5.5v7A2.5 2.5 0 0 0 5.5 15"/></svg>';
const CHECK = '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const MAG = '<svg class="mag" viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg>';

let D = null;
let lastError = null;
const S = {
  tab: 'comps', fx: 'tab', mode: 'full', // 창 크기: full(전체) · compact(간략화) · bar(최소화)
  q: '', chips: [], open: null, detail: {}, detailErr: {}, boardLevel: 'main', selUnit: null, selUnitGlobal: null,
  queue: Number(localStorage.getItem('queue')) === 1160 ? 1160 : 1100, // 1100 솔랭 · 1160 더블업
  pinned: null, pinQ: '',
  augQ: '', augStage: '', augRarity: '',
  itemQ: '', itemUnit: null, itemDetail: null, itemSort: 'delta', itemLoading: false,
};

const $ = (id) => document.getElementById(id);
const await0 = (p) => p && p.catch && p.catch(() => {});
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, '');
const tokens = (q) => String(q || '').split(/[\s,]+/).map(norm).filter(Boolean);
const fmt = (n, d = 2) => Number(n).toFixed(d);
const signed = (n) => (n > 0 ? '+' : '') + fmt(n);
const deltaClass = (n) => (n < -0.02 ? 'good' : n > 0.02 ? 'bad' : 'muted');

const unitInfo = (key) => D.units[key] || D.units[D.alias[key]] || { n: String(key).replace(/^DA_/, ''), c: 0, t: [], k: String(key).toLowerCase() };
const itemName = (id) => (D.items[id] ? D.items[id].n : String(id).replace(/^DA_/, ''));
const augInfo = (id) => D.augments[id] || { n: String(id).replace(/^DA_/, ''), r: '', d: '', rounds: [], tr: [] };
const pinnedComp = () => (D && S.pinned ? D.comps.find((c) => c.id === S.pinned) : null);
const openComp = () => (D && S.open ? D.comps.find((c) => c.id === S.open) : null);
// 배치판이 보여 주는 덱: 간략화에서는 사용 중인 덱, 전체 화면에서는 열어 본 덱
// 팀 덱: 더블업에서만 쓴다. 같은 팀원이 하기로 한 덱을 따로 저장해 두고, 위쪽 칸과 간략화에서 내 덱과 나란히 본다
const teamComp = () => (D && S.queue === 1160 && S.team ? D.comps.find((c) => c.id === S.team) : null);
// 간략화에서 보여 줄 덱: 내 덱이 기본, '팀 덱'으로 돌려 두었으면 팀 덱. 한쪽만 있으면 있는 쪽
const compactComp = () => { const p = pinnedComp(); const t = teamComp(); return S.cwho === 'team' && t ? t : (p || t); };
const boardComp = () => (S.mode === 'compact' ? compactComp() : openComp());
localStorage.removeItem('theme'); // 예전 버전의 테마 설정은 더 이상 쓰지 않는다
/* ---------- 테마: 글래스(기본) ↔ 메탈(산업용 장비 느낌) ---------- */
const SKINS = [['glass', '글래스'], ['metal', '메탈']];
const skinName = () => (SKINS.find(([k]) => k === document.body.dataset.theme) || SKINS[0])[1];
function applySkin(name, boot) {
  if (!SKINS.some(([k]) => k === name)) name = 'metal';
  document.body.dataset.theme = name;
  localStorage.setItem('skin', name);
  if (window.__glass) window.__glass.request();
}
function nextSkin() {
  const i = SKINS.findIndex(([k]) => k === document.body.dataset.theme);
  applySkin(SKINS[(i + 1) % SKINS.length][0], true);
  mount(); $('view').scrollTop = 0; fit();
  bootFx();
}
const themeBtnHtml = () => `<button class="themebtn" data-act="theme" title="눌러서 테마 바꾸기"><i class="knob"></i><span>테마 · ${skinName()}</span></button>`;
applySkin(localStorage.getItem('skin') || 'metal', false); // 처음 켜면 메탈 테마
// 메탈 테마의 각인: 덱 번호로 만든 바코드(같은 덱은 항상 같은 무늬)
function barcode(id) {
  const d = String(id).replace(/\D/g, '') || '0'; let x = 0; const stops = [];
  for (let i = 0; i < 22; i++) {
    const n = Number(d[i % d.length]) + i; const w = 1 + (n % 3); const g = 1 + ((n * 7) % 2);
    stops.push(`currentColor ${x}px ${x + w}px`, `transparent ${x + w}px ${x + w + g}px`); x += w + g;
  }
  return `width:${x}px;background:linear-gradient(90deg,${stops.join(',')})`;
}
const mxMeta = (c, cls = '') => `<div class="mx mx-meta${cls}"><span class="mx-id">CMP-${esc(c.id)}</span><i class="mx-bar" style="${barcode(c.id)}"></i><span class="mx-r">TOP4 ${fmt(c.top4, 0)}%</span></div>`;
// 사용 중인 덱은 솔랭·더블업 따로 기억한다
const pinKey = () => (S.queue === 1160 ? 'pinned-1160' : 'pinned');
S.pinned = localStorage.getItem(pinKey()) || null;
S.team = localStorage.getItem('team-1160') || null; S.cwho = 'me';
function setTeam(id) {
  S.team = id;
  if (id) localStorage.setItem('team-1160', id); else localStorage.removeItem('team-1160');
  if (!id) S.cwho = 'me';
}
function setPinned(id) {
  S.pinned = id;
  if (id) localStorage.setItem(pinKey(), id); else localStorage.removeItem(pinKey());
}

/* ---------- 게임 모드: 솔랭 ↔ 더블업 ---------- */
const QUEUE_NAME = { 1100: '솔랭', 1160: '더블업' };
const Q_ICON = {
  1100: '<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="3.4"/><path d="M5.5 19.5c.8-3.4 3.4-5.2 6.5-5.2s5.7 1.8 6.5 5.2"/></svg>',
  1160: '<svg viewBox="0 0 24 24"><circle cx="9" cy="8.5" r="3"/><path d="M3.5 19c.7-3 2.8-4.6 5.5-4.6s4.8 1.6 5.5 4.6"/><circle cx="16.5" cy="7.5" r="2.6"/><path d="M15.6 13.1c2.6-.2 4.5 1.3 5.1 4.2"/></svg>',
};
// 토글 스위치: 왼쪽 사람 1명(솔랭) · 오른쪽 2명(더블업). 누르면 유리 손잡이가 물방울처럼 늘어났다 출렁이며 건너간다
function queueSwitchHtml() {
  const duo = S.queue === 1160;
  return `<button class="qswitch${duo ? ' duo' : ''}" data-act="queue-toggle" role="switch" aria-checked="${duo}" title="${duo ? '더블업' : '솔랭'} 통계 · 눌러서 ${duo ? '솔랭' : '더블업'}으로">` +
    `<i class="qknob"></i><span class="qic solo">${Q_ICON[1100]}</span><span class="qic duo">${Q_ICON[1160]}</span></button>`;
}
// 물방울 손잡이: 스프링을 실제로 계산해 프레임을 만든다. 빠르게 움직일수록 옆으로 늘어나고 위아래로 납작해지며,
// 도착하면 살짝 넘쳤다가 쫀득하게 돌아온다. transform만 쓰므로 그래픽 카드가 따로 돌려 끊기지 않는다.
const KNOB_X = 30;
function knobFrames(from, to) {
  const k = 220, c = 15.5, dt = 1 / 120; // 단단함 · 감쇠 (감쇠비 약 0.53: 한 번 쫀득하게 넘침)
  let x = from; let v = 0; let t = 0; let pressed = 0;
  const f = [];
  while (t < 1.4) {
    const a = -k * (x - to) - c * v; v += a * dt; x += v * dt; t += dt;
    pressed = Math.max(0, 1 - t / 0.12); // 누르는 순간 살짝 움츠렸다가 출발
    const s = Math.min(0.62, Math.abs(v) / 520);
    const sx = 1 + s - pressed * 0.06; const sy = 1 - s * 0.42 - pressed * 0.06;
    f.push({ transform: `translateX(${x.toFixed(2)}px) scale(${sx.toFixed(3)}, ${sy.toFixed(3)})` });
    if (t > 0.3 && Math.abs(x - to) < 0.04 && Math.abs(v) < 1.5) break;
  }
  f.push({ transform: `translateX(${to}px) scale(1, 1)` });
  return { frames: f, ms: Math.round((f.length / 120) * 1000) };
}
let knobAnim = null;
function syncQueueSwitch(animate) {
  const duo = S.queue === 1160;
  document.querySelectorAll('.qswitch').forEach((el) => {
    el.classList.toggle('duo', duo);
    el.setAttribute('aria-checked', String(duo));
    el.title = `${duo ? '더블업' : '솔랭'} 통계 · 눌러서 ${duo ? '솔랭' : '더블업'}으로`;
    if (!animate) return;
    const knob = el.querySelector('.qknob');
    // 이전 움직임이 진행 중이면 지금 위치에서 이어서 출발
    let from = duo ? 0 : KNOB_X;
    if (knobAnim) { const tf = getComputedStyle(knob).transform; if (tf && tf !== 'none') from = new DOMMatrix(tf).m41; knobAnim.cancel(); }
    const { frames, ms } = knobFrames(from, duo ? KNOB_X : 0);
    knobAnim = knob.animate(frames, { duration: ms, easing: 'linear' });
    knobAnim.onfinish = () => { knobAnim = null; };
    knobMs = ms;
  });
  return knobMs;
}
let knobMs = 0;
let switchSeq = 0;
async function switchQueue(q) {
  q = Number(q) === 1160 ? 1160 : 1100;
  if (q === S.queue) return;
  S.queue = q; localStorage.setItem('queue', String(q));
  const seq = ++switchSeq;
  const ms = syncQueueSwitch(true) || 0;
  // 손잡이가 건너가는 동안은 화면을 다시 그리지 않는다(애니메이션이 끊기지 않게). 데이터는 그동안 받아 둔다
  S.switching = true;
  const [p] = await Promise.all([window.api.setQueue(q), new Promise((r) => setTimeout(r, ms + 20))]);
  if (seq !== switchSeq) return; // 그 사이 또 눌렀으면 마지막 것만
  S.switching = false;
  const late = S.lateData; S.lateData = null;
  S.pinned = localStorage.getItem(pinKey()) || null;
  S.open = null; S.detail = {}; S.detailErr = {}; S.selUnit = null; S.boardLevel = 'main'; S.planLevel = null;
  D = null; lastError = null;
  const got = late && late.queue === S.queue ? late : p;
  if (isMetal()) S.fx = 'pop'; // 메탈 테마: 모드가 바뀌면 컷 전환으로 다시 들어온다
  if (got && got.queue === S.queue && (got.data || got.error)) onData(got); else mount();
}

/* ---------- 작은 조각들 ---------- */
// 챔피언 아이콘. star: 3성 목표 표시
function av(key, opt = {}) {
  const u = unitInfo(key);
  return `<span class="av c${u.c}${opt.cls ? ' ' + opt.cls : ''}${opt.hit ? ' hit' : ''}" title="${esc(u.n)} · ${u.c}코스트"${opt.act ? ` data-act="${opt.act}" data-id="${esc(key)}"` : ''}>` +
    `<img src="${CDN}champions/${esc(u.k)}.png" alt="">${opt.star ? '<i class="st">★</i>' : ''}</span>`;
}
const itemImg = (id) => `<img class="icon" src="${CDN}items/${esc(String(id).toLowerCase())}.png" title="${esc(itemName(id))}" alt="">`;
// 증강 아이콘: 등급(실버 · 골드 · 프리즘)에 맞는 색으로 물들인다
const augImg = (id) => `<span class="icon aug r-${esc(String(augInfo(id).r || "").toLowerCase())}" style="--img:url(${CDN}augments/${esc(String(id).toLowerCase())}.png)"></span>`;
const dot = (t) => `<span class="tdot t-${esc(t || 'X')}">${esc(t || '–')}</span>`;

let augTierMap = {};
function champList() {
  const seen = new Set(); const out = [];
  for (const u of D.unitList) {
    const info = unitInfo(u.key);
    if (seen.has(info.n)) continue;
    seen.add(info.n); out.push({ name: info.n, key: u.key, cost: info.c });
  }
  return out.sort((x, y) => x.cost - y.cost || x.name.localeCompare(y.name, 'ko'));
}
function reindex() {
  augTierMap = {};
  for (const t of D.augmentTiers) for (const id of t.ids) augTierMap[id] = t.label;
  if (S.pinned && !D.comps.some((c) => c.id === S.pinned)) setPinned(null); // 메타가 바뀌어 덱이 사라졌으면 해제
  if (S.queue === 1160 && S.team && !D.comps.some((c) => c.id === S.team)) setTeam(null);
  if (S.open && !D.comps.some((c) => c.id === S.open)) S.open = null;
  S.detail = {}; S.detailErr = {};
  if (S.open) loadDetail(S.open);
  const have = new Set(champList().map((c) => c.name));
  S.chips = S.chips.filter((n) => have.has(n));
}

/* ---------- 게임에 붙여넣는 팀 코드 ---------- */
function teamCode(units) {
  const codes = units.map((k) => unitInfo(k).code).filter(Boolean).slice(0, 10);
  if (!codes.length) return '';
  let out = '02';
  for (let i = 0; i < 10; i++) out += codes[i] || '000';
  return out + D.set;
}
// 지금 배치판에 보이는 구성(선택한 레벨)의 챔피언들
function shownUnits(c) {
  const det = S.detail[c.id];
  const b = det && S.boardLevel !== 'main' ? det.boards.find((x) => String(x.level) === String(S.boardLevel)) : null;
  return b ? b.units : c.units;
}
async function copyCode(c, units, btn) {
  const code = teamCode(units);
  if (!code) return;
  await window.api.copy(code);
  if (!btn) return;
  const old = btn.innerHTML;
  btn.classList.add('done'); btn.innerHTML = CHECK + '<span>복사됨</span>';
  setTimeout(() => { btn.classList.remove('done'); btn.innerHTML = old; }, 1800);
}

/* ---------- 덱: 운영 방식 ---------- */
function plan(c) {
  const lv = String(c.level || '');
  let m = /lvl\s*([\d&\s]+)/i.exec(lv);
  if (m) { const n = m[1].trim().replace(/\s*&\s*/g, '·'); return { kind: '리롤', short: n + '레벨', long: `<b>${esc(n)}레벨</b>에서 리롤해 3성을 완성한 뒤 레벨을 올립니다.` }; }
  m = /fast\s*(\d+)/i.exec(lv);
  if (m) return { kind: '고밸류', short: m[1] + '레벨', long: `<b>${esc(m[1])}레벨</b>까지 빠르게 올린 뒤 리롤로 덱을 완성합니다.` + (Number(m[1]) < 9 ? ' 여유가 되면 9레벨로 갑니다.' : '') };
  return { kind: '표준', short: '8레벨', long: '무리하지 않고 레벨을 올려 <b>8레벨</b>에서 덱을 완성합니다.' };
}
const starTargets = (c) => { const inComp = new Set(c.units); return c.stars.filter((k) => inComp.has(k)); };

function deckAugTier(comp, id) {
  const own = comp.augments.find((x) => x.id === id);
  if (own) return { tier: own.tier, why: '덱 추천' };
  const set = new Set(comp.traits);
  if (augInfo(id).tr.some((t) => set.has(t))) return { tier: augTierMap[id] || 'B', why: '덱 특성' };
  return { tier: augTierMap[id] || '', why: '' };
}
function compAugRows(comp) {
  let rows = comp.augments.map((a) => ({ id: a.id, tier: a.tier }));
  if (!rows.length) {
    const set = new Set(comp.traits);
    rows = Object.keys(D.augments).filter((id) => augTierMap[id] && D.augments[id].tr.some((t) => set.has(t))).map((id) => ({ id, tier: augTierMap[id] }));
  }
  return rows.sort((a, b) => TIERS.indexOf(a.tier) - TIERS.indexOf(b.tier)).slice(0, 6);
}
const augRowHtml = (id, tier, extra = '') => {
  const a = augInfo(id);
  return `<div class="cell" title="${esc(a.d)}">${dot(tier)}${augImg(id)}<div class="cell-main"><div class="cell-title">${esc(a.n)}${extra}</div>` +
    `<div class="cell-sub rar r-${esc(String(a.r || '').toLowerCase())}">${esc(RARITY_KO[a.r] || '')}</div></div></div>`;
};

/* ---------- 덱 목록 ---------- */
function compMatch(comp, chips, toks) {
  const hits = new Set();
  const names = comp.units.map((k) => [k, unitInfo(k).n]);
  for (const chip of chips) {
    const f = names.find(([, n]) => n === chip);
    if (!f) return null;
    hits.add(f[0]);
  }
  for (const t of toks) {
    let ok = false;
    for (const [k, n] of names) if (norm(n).includes(t)) { hits.add(k); ok = true; }
    if (!ok && norm(comp.name).includes(t)) ok = true;
    if (!ok) return null;
  }
  return hits;
}
// 메탈 테마: 덱 판 오른쪽에 주력 챔피언 일러스트를 깐다 (화면에 들어올 때만 받는다)
const SPLASH_SM = 'https://cdn.metatft.com/cdn-cgi/image/width=420,format=auto/https://cdn.metatft.com/file/metatft/championsplashes/';
function deckArt(c) {
  if (document.body.dataset.theme !== 'metal') return '';
  return '<i class="mx mx-art"><img loading="lazy" src="' + SPLASH_SM + esc(unitInfo(carryOf(c)).k) + '.png" alt=""></i>';
}
const unitArt = (k) => (document.body.dataset.theme === 'metal' ? '<i class="mx mx-art"><img loading="lazy" src="' + SPLASH_SM + esc(unitInfo(k).k) + '.png" alt=""></i>' : '');
function compRow(c, hits) {
  const stars = new Set(starTargets(c));
  const p = plan(c);
  const units = c.units.slice().sort((x, y) => unitInfo(x).c - unitInfo(y).c).map((k) => av(k, { hit: hits.has(k), star: stars.has(k) })).join('');
  return `<div class="cell tap deck${c.id === S.pinned ? ' using' : ''}" data-act="open" data-id="${esc(c.id)}"><i class="tbar tb-${esc(c.tier)}"></i>${deckArt(c)}
    <div class="cell-main" data-t="${esc(c.tier)}">${mxMeta(c)}
      <div class="deck-top"><span class="deck-name"><span class="cell-title">${esc(c.name)}</span></span><span class="deck-num">${fmt(c.avg)}<small>등</small></span></div>
      <div class="cell-sub">${p.kind} · ${esc(p.short)}${stars.size ? ' · 3성 ' + stars.size + '명' : ''} · 픽 ${fmt(c.pick, 1)}%</div>
      <div class="avs">${units}</div>
    </div>${CHEVRON}</div>`;
}
function footnote() {
  const t = new Date(D.fetched);
  const hhmm = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
  const ranks = /EMERALD/.test(D.rankFilter || '') ? '에메랄드 이상' : '다이아 이상';
  return `<div class="footnote${lastError ? ' err' : ''}">MetaTFT · ${QUEUE_NAME[S.queue]} · ${ranks} · 패치 ${esc(D.patch)} · ${hhmm} 갱신${lastError ? ' · 새로 받기 실패, 이전 데이터' : ''}</div>`;
}
function renderCompList(anim) {
  const box = $('comp-list');
  if (!box) return;
  const toks = tokens(S.q);
  let h = (!toks.length && !S.chips.length) ? heroHtml(bestComp(), 'top') : '';
  let first = true;
  for (const t of TIERS) {
    const rows = [];
    for (const c of D.comps.filter((x) => x.tier === t && x.pick >= MIN_PICK).sort((x, y) => y.pick - x.pick)) {
      const hits = compMatch(c, S.chips, toks);
      if (hits) rows.push(compRow(c, hits));
    }
    if (!rows.length) continue;
    // 솔랭/더블업 토글은 첫 티어 줄(보통 S티어)의 오른쪽 끝
    h += `<section class="sec${anim ? ' enter' : ''}" data-tier="${t}"><div class="sec-head"><i class="mx mx-stripe"><i></i></i>${dot(t)}<span>티어</span><small class="mx mx-count">${String(rows.length).padStart(2, '0')} 덱</small>${first ? queueSwitchHtml() : ''}</div><div class="stack">${rows.join('')}</div></section>`;
    first = false;
  }
  box.innerHTML = h ? h + `<div class="foot"><span class="mx mx-patch">${esc(D.patch)}</span><i class="mx mx-haz"></i>${footnote()}${themeBtnHtml()}</div>` : `<div class="sec-head only-switch">${queueSwitchHtml()}</div><div class="empty">${esc([...S.chips, S.q].filter(Boolean).join(' + '))}<br>이 조합이 들어간 덱이 지금 메타에 없습니다.</div>`;
  syncRail(); watchDecks(box); if (anim) decodeNums(box);
}
function suggestions() {
  const t = norm(S.q);
  if (!t) return [];
  return champList().filter((c) => norm(c.name).includes(t) && !S.chips.includes(c.name)).slice(0, 8);
}
function renderChips() {
  $('chips').innerHTML = S.chips.map((n) => `<span class="token" data-act="chip-del" data-id="${esc(n)}">${esc(n)}<i>×</i></span>`).join('');
  const sug = suggestions();
  $('sug').innerHTML = sug.map((c) => `<span class="sugg" data-act="chip-add" data-id="${esc(c.name)}">${av(c.key)}${esc(c.name)}</span>`).join('');
}
function addChip(name) {
  if (!S.chips.includes(name)) S.chips.push(name);
  S.q = ''; if ($('q')) $('q').value = '';
  renderChips(); renderCompList();
  if ($('q')) $('q').focus();
}
function deckListPage() {
  return `<div class="search">${MAG}<span id="chips"></span><input type="text" id="q" placeholder="챔피언 검색" value="${esc(S.q)}"></div>
    <div id="sug"></div><div id="comp-list"></div>`;
}
function bindDeckList() {
  $('q').addEventListener('input', (e) => { S.q = e.target.value; renderChips(); renderCompList(); });
  $('q').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { const s = suggestions(); if (s.length) addChip(s[0].name); }
    else if (e.key === 'Backspace' && !e.target.value && S.chips.length) { S.chips.pop(); renderChips(); renderCompList(); }
  });
  renderChips(); renderCompList(true);
}

/* ---------- 덱 상세 ---------- */
// 배치판: 앞줄이 위, 뒷줄이 아래 (게임 화면과 같은 방향)
const SPARE_CELLS = [11, 10, 12, 9, 13, 8, 14, 4, 3, 5, 2, 6, 1, 7, 18, 17, 19, 16, 20, 15, 21, 25, 24, 26, 23, 27, 22, 28];
function boardHtml(c, det, anim) {
  const stars = new Set(c.stars);
  let units = c.units; let added = new Set(); let note = '';
  const boards = det ? det.boards : [];
  const i = boards.findIndex((b) => String(b.level) === String(S.boardLevel));
  if (S.boardLevel !== 'main' && i >= 0) {
    units = boards[i].units;
    const prev = i > 0 ? boards[i - 1].units : null;
    if (prev) {
      const pn = new Set(prev.map((k) => unitInfo(k).n)); const cn = new Set(units.map((k) => unitInfo(k).n));
      added = new Set(units.filter((k) => !pn.has(unitInfo(k).n)));
      const out = prev.filter((k) => !cn.has(unitInfo(k).n));
note = ''; // 레벨별 추가 챔피언은 배치판의 초록 테두리로만 보여 준다 (아래 글줄은 누른 챔피언 정보처럼 보여 헷갈렸다)
    }
  }
  const cellOf = {}; const used = new Set(); const placed = new Set();
  for (const k of units) {
    const cell = det && det.positions[k];
    if (cell && !used.has(cell)) { cellOf[cell] = k; used.add(cell); placed.add(k); }
  }
  for (const k of units) {
    if (placed.has(k)) continue;
    const free = SPARE_CELLS.find((x) => !used.has(x));
    if (free) { cellOf[free] = k; used.add(free); placed.add(k); }
  }
  const seg = (val, label) => `<button class="${String(S.boardLevel) === String(val) ? 'on' : ''}" data-act="level" data-id="${val}">${label}</button>`;
  let h = det ? `<div class="seg">${seg('main', '대표')}${boards.map((b) => seg(b.level, b.level + '레벨')).join('')}</div>` : '';
  h += `<div class="board${anim ? ' fx' : ''}">`;
  for (let r = 0; r < 4; r++) {
    h += `<div class="hexrow${r % 2 ? ' off' : ''}">`;
    for (let col = 0; col < 7; col++) {
      const k = cellOf[(3 - r) * 7 + col + 1];
      if (!k) { h += '<span class="hex"><b class="hx"></b></span>'; continue; }
      const u = unitInfo(k);
      h += `<span class="hex on c${u.c}${S.selUnit === k ? ' sel' : ''}${added.has(k) ? ' added' : ''}" data-act="unit" data-id="${esc(k)}" title="${esc(u.n)}">` +
        `<b class="hx"><img src="${CDN}champions/${esc(u.k)}.png" alt=""></b>${stars.has(k) ? '<i class="st">★</i>' : ''}<em>${esc(u.n)}</em></span>`;
    }
    h += '</div>';
  }
  return h + '</div>' + note;
}
function unitItemsHtml(det, anim) {
  const k = S.selUnit;
  if (!k) return '<div class="cap">챔피언을 누르면 어울리는 아이템이 나옵니다.</div>';
  const u = unitInfo(k);
  // 이 덱에서 이 챔피언의 핵심 아이템 (덱에 정해진 조합이 있을 때만): 이름 오른쪽 끝에 보여 준다
  const bc = boardComp(); const core = bc && (bc.builds || []).find((b) => b.unit === k);
  const coreHtml = core && core.items.length ? `<div class="icons core" title="핵심 아이템">${core.items.map(itemImg).join('')}</div>` : '';
  let rows = (det && det.unitItems[k]) || [];
  if (rows.length < 3) {
    if (S.selUnitGlobal && S.selUnitGlobal.key === k) rows = S.selUnitGlobal.rows;
    else return `<div class="group pad"><div class="cell-title">${esc(u.n)}</div><div class="cell-sub">아이템 불러오는 중…</div></div>`;
  }
  let h = `<div class="group${anim ? ' fx' : ''}"><div class="cell">${av(k, { cls: 'lg' })}<div class="cell-main"><div class="cell-title">${esc(u.n)}</div><div class="cell-sub">추천 아이템</div></div>${coreHtml}</div>`;
  let any = false;
  for (const t of ['S', 'A', 'B']) {
    const list = rows.filter((r) => r.tier === t).slice(0, 6);
    if (!list.length) continue;
    any = true;
    h += `<div class="cell top">${dot(t)}<div class="items">` + list.map((r) =>
      `<span class="item" title="평균 ${fmt(r.avg)}등 · 등수 변화 ${signed(r.delta)}">${itemImg(r.id)}<span>${esc(itemName(r.id))}</span></span>`).join('') + '</div></div>';
  }
  if (!any) h += '<div class="cell"><div class="cell-sub">아이템 통계가 부족합니다.</div></div>';
  return h + '</div>';
}
// 운영: 레벨 버튼을 누르면 그 레벨에 많이 쓰는 기물 조합이 아래로 펼쳐진다
function levelPlanBody(c, det) {
  const p = (det.levelPlans || []).find((x) => x.level === S.planLevel);
  if (!p) return '';
  const final = new Set(c.units.map((k) => unitInfo(k).n));
  let temp = false;
  const rows = p.list.map((o) => {
    const avs = o.units.slice().sort((x, y) => unitInfo(x).c - unitInfo(y).c).map((k) => {
      const t = !final.has(unitInfo(k).n); if (t) temp = true;
      return '<span class="avn' + (t ? ' temp' : '') + '">' + av(k, { cls: t ? 'temp' : '' }) + '<em>' + esc(unitInfo(k).n) + '</em></span>'; // 초상 아래에 챔피언 이름
    }).join('');
    return `<div class="lvopt"><div class="avs">${avs}</div><div class="lvstat"><b>${fmt(o.avg)}</b>등<i>${fmt(o.pcnt, 0)}%</i></div></div>`;
  }).join('');
  return `<div class="lvpanel"><div class="lvhead">${p.level}레벨 · ${p.kind}</div>${rows}` +
    (temp ? '<div class="lvnote">흐린 기물은 최종 덱에 남지 않는 임시 기물입니다.</div>' : '') + '</div>';
}
function levelPlanHtml(c, det) {
  const plans = det.levelPlans || [];
  if (!plans.length) {
    return det.timing.length ? '<div class="timing">' + det.timing.map((x) => `<span><b>${x.level}</b>레벨<i>${esc(x.at)}</i></span>`).join('') + '</div>' : '';
  }
  const btns = plans.map((p) => `<button class="${S.planLevel === p.level ? 'on' : ''}" data-act="plan-level" data-id="${p.level}">` +
    `<b>${p.level}</b>레벨<i>${p.at ? esc(p.at) : '&nbsp;'}</i></button>`).join('');
  return `<div class="timing tap">${btns}</div><div id="lv-body">${levelPlanBody(c, det)}</div>`;
}
function deckDetailPage(c) {
  const det = S.detail[c.id];
  const p = plan(c);
  const targets = starTargets(c);
  const using = S.pinned === c.id;
  const duo = S.queue === 1160; const teamOn = duo && S.team === c.id;
  const timing = det ? levelPlanHtml(c, det) : '';
  const builds = c.builds.map((b) => `<div class="cell build">${unitArt(b.unit)}${av(b.unit, { cls: 'lg' })}<div class="cell-main"><div class="cell-title">${esc(unitInfo(b.unit).n)}</div></div><div class="icons">${b.items.map(itemImg).join('')}</div></div>`).join('');
  const augs = compAugRows(c).map((r) => augRowHtml(r.id, r.tier)).join('');
  return `${mxMeta(c, " lg")}<h1 class="large">${esc(c.name)}</h1>
    ${heroHtml(c, 'detail')}
    <div class="statline">${dot(c.tier)}<span>평균 <b>${fmt(c.avg)}</b>등</span><span>순방 <b>${fmt(c.top4, 0)}</b>%</span><span>픽 <b>${fmt(c.pick, 1)}</b>%</span></div>
    <div class="actrow"><button class="copybtn" data-act="copy" data-id="${esc(c.id)}">${COPY}<span>팀 코드 복사</span></button><button class="primary${using ? ' off' : ''}" data-act="use" data-id="${esc(c.id)}">${using ? '사용 해제' : '이 덱 사용'}</button>${duo ? `<button class="primary off teambtn${teamOn ? ' on' : ''}" data-act="team" data-id="${esc(c.id)}">${teamOn ? '팀 덱 해제' : '팀 덱 저장'}</button>` : ''}</div>
    <div class="sec-label">운영</div>
    <div class="group pad planbox" data-lv="${esc((p.short.match(/\d+/) || [''])[0])}"><div class="plan"><span class="kind">${p.kind}</span>${p.long}</div>${timing}</div>
    <div class="sec-label">3성 목표</div>
    <div class="group">${targets.length ? targets.map((k) => `<div class="cell star3" style="--p:${det && det.unitStats[k] ? Math.round(det.unitStats[k].star3) : 0}">${unitArt(k)}${det && det.unitStats[k] ? '<b class="mx mx-pct">' + fmt(det.unitStats[k].star3, 0) + '<small>%</small></b>' : ''}${av(k, { cls: 'lg', star: true })}<div class="cell-main"><div class="cell-title">${esc(unitInfo(k).n)}</div></div>` +
      (det && det.unitStats[k] ? `<span class="trail">${fmt(det.unitStats[k].star3, 0)}%가 3성</span>` : '') + '</div>').join('')
      : '<div class="cell"><div class="cell-sub">3성을 노리지 않는 덱입니다. 전부 2성으로 맞추세요.</div></div>'}</div>
    ${targets.length ? '<div class="cap">나머지 챔피언은 2성이면 충분합니다.</div>' : ''}
    <div class="sec-label">배치</div>
    <div id="board-wrap">${boardHtml(c, det, false)}</div>
    <div id="unit-items">${unitItemsHtml(det, false)}</div>
    ${builds ? `<div class="sec-label">핵심 아이템</div><div class="group">${builds}</div>` : ''}
    <div class="sec-label">증강</div><div class="search dq">${MAG}<input type="text" id="dq" placeholder="증강 이름으로 이 덱에서의 티어 보기" value="${esc(S.pinQ)}"></div><div class="group" id="dq-results"${S.pinQ ? '' : ' hidden'}>${S.pinQ ? pinResultsHtml(c) : ''}</div>
    ${augs ? `<div class="sec-label sub">추천 증강</div><div class="group">${augs}</div>` : ''}
`;
}
function renderBoard(anim) {
  const c = boardComp(); if (!c || !$('board-wrap')) return;
  $('board-wrap').innerHTML = boardHtml(c, S.detail[c.id], anim);
  syncSel();
}
// 배치에서 고른 챔피언 표시만 바꾼다: 판을 통째로 다시 그리면 그림이 깜빡인다
function syncSel() {
  const w = $('board-wrap'); if (!w) return;
  let any = false;
  w.querySelectorAll('.hex.on').forEach((h) => { const on = !!S.selUnit && h.dataset.id === S.selUnit; h.classList.toggle('sel', on); if (on) any = true; });
  w.classList.toggle('has-sel', any);
}
function renderUnitItems(anim) {
  const c = boardComp(); if (!c || !$('unit-items')) return;
  $('unit-items').innerHTML = unitItemsHtml(S.detail[c.id], anim);
}
async function loadDetail(id) {
  if (S.detail[id]) return;
  try { S.detail[id] = await window.api.compDetail(id); delete S.detailErr[id]; } catch (e) { S.detailErr[id] = true; }
  if (S.mode === 'compact') { const cc = compactComp(); if (cc && cc.id === id) { renderCompact(); fit(); } }
  else if (S.open === id && S.tab === 'comps') { const y = $('view').scrollTop; S.fx = null; mount(); $('view').scrollTop = y; }
}
// 덱 위에 마우스가 잠깐 머물면 그 덱의 상세(운영·배치·아이템)를 미리 받아 둔다.
// 눌렀을 때 운영 칸이 늦게 뜨지 않게 하려는 것. 솔랭·더블업 모두 같고, 스쳐 지나가는 덱은 받지 않는다
(() => {
  let t = 0; let last = null;
  document.addEventListener('mouseover', (e) => {
    const el = e.target.closest ? e.target.closest('.cell.tap.deck[data-id], .mx-hero2.top[data-id], [data-act="open"][data-id]') : null;
    const id = el ? el.dataset.id : null;
    if (id === last) return;
    last = id; clearTimeout(t);
    if (!id || S.detail[id] || $('view').classList.contains('scrolling')) return;
    t = setTimeout(() => { if (last === id) loadDetail(id); }, 160);
  }, { passive: true });
})();
async function selectUnit(key) {
  S.selUnit = S.selUnit === key ? null : key;
  syncSel(); renderUnitItems(true); fit();
  if (!S.selUnit) return;
  const bc = boardComp(); const det = bc && S.detail[bc.id];
  if (det && (det.unitItems[key] || []).length >= 3) return;
  try { S.selUnitGlobal = { key, rows: await window.api.unitItemTiers(key) }; } catch (e) { S.selUnitGlobal = { key, rows: [] }; }
  if (S.selUnit === key) { renderUnitItems(true); fit(); }
}
function openDeck(id) {
  S.guide = null; S.tab = 'comps'; S.open = id; S.boardLevel = 'main'; S.planLevel = null; S.selUnit = null; S.fx = 'push'; S.pinQ = '';
  if (S.mode !== 'full') setMode('full'); else mount();
  $('view').scrollTop = 0; loadDetail(id);
}

/* ---------- 증강 탭 ---------- */
function augPass(id) {
  const a = augInfo(id);
  if (S.augRarity && a.r !== S.augRarity) return false;
  if (S.augStage && a.rounds.length && !a.rounds.includes(S.augStage)) return false;
  return true;
}
function renderAugList() {
  const box = $('aug-list');
  if (!box) return;
  const toks = tokens(S.augQ);
  let h = '';
  if (toks.length) {
    const found = Object.keys(D.augments).filter((id) => augTierMap[id] && toks.some((t) => norm(D.augments[id].n).includes(t)));
    found.sort((a, b) => TIERS.indexOf(augTierMap[a]) - TIERS.indexOf(augTierMap[b]));
    h = found.length ? `<div class="group">${found.slice(0, 30).map((id) => augRowHtml(id, augTierMap[id])).join('')}</div>` : '<div class="empty">일치하는 증강이 없습니다.</div>';
  } else {
    for (const t of D.augmentTiers) {
      const ids = t.ids.filter(augPass);
      if (!ids.length) continue;
      h += `<section class="sec"><div class="sec-head">${dot(t.label)}<span>티어</span><small>${ids.length}</small></div><div class="group two">` +
        ids.map((id) => `<div class="cell" title="${esc(augInfo(id).d)}">${augImg(id)}<div class="cell-main"><div class="cell-title sm">${esc(augInfo(id).n)}</div></div></div>`).join('') + '</div></section>';
    }
    if (!D.augmentTiers.length) h = '<div class="empty">MetaTFT 증강 티어를 불러오지 못했습니다.</div>';
  }
  box.innerHTML = h;
}
function augPage() {
  const b = (group, val, label) => `<button class="${S[group] === val ? 'on' : ''}" data-act="chip" data-group="${group}" data-id="${val}">${label}</button>`;
  return `<h1 class="large">증강</h1>
    <div class="search">${MAG}<input type="text" id="aq" placeholder="증강 검색" value="${esc(S.augQ)}"></div>
    <div class="seg mt">${b('augStage', '', '전체')}${b('augStage', '2-1', '2-1')}${b('augStage', '3-2', '3-2')}${b('augStage', '4-2', '4-2')}</div>
    <div class="seg">${b('augRarity', '', '전체')}${b('augRarity', 'Silver', '실버')}${b('augRarity', 'Gold', '골드')}${b('augRarity', 'Prismatic', '프리즘')}</div>
    <div id="aug-list"></div>`;
}

/* ---------- 아이템 탭 ---------- */
function renderItemBody() {
  const box = $('item-body');
  if (!box) return;
  if (S.itemUnit) {
    const u = unitInfo(S.itemUnit);
    const det = S.itemDetail;
    let h = `<div class="group"><div class="cell">${av(S.itemUnit, { cls: 'lg' })}<div class="cell-main"><div class="cell-title">${esc(u.n)}</div><div class="cell-sub">${esc(u.t.join(' · '))}${det ? ' · 평균 ' + fmt(det.baseAvg) + '등' : ''}</div></div>` +
      '<button class="link" data-act="item-back">다른 챔피언</button></div></div>';
    if (S.itemLoading) h += '<div class="empty">불러오는 중…</div>';
    else if (!det) h += '<div class="empty">불러오지 못했습니다.</div>';
    else {
      if (det.builds.length) h += '<div class="sec-label">성적 좋은 3아이템 조합</div><div class="group">' + det.builds.slice(0, 5).map((b) =>
        `<div class="cell"><div class="icons">${b.items.map(itemImg).join('')}</div><div class="cell-main"></div><span class="trail ${deltaClass(b.delta)}">${signed(b.delta)}</span></div>`).join('') + '</div>';
      const rows = det.items.map((r) => ({ ...r, pick: det.games ? (r.count / det.games) * 100 : 0 }));
      if (S.itemSort === 'pick') rows.sort((a, b) => b.pick - a.pick); else rows.sort((a, b) => a.delta - b.delta);
      h += `<div class="sec-label">아이템별 효율</div><div class="seg"><button class="${S.itemSort === 'delta' ? 'on' : ''}" data-act="sort" data-id="delta">효율순</button><button class="${S.itemSort === 'pick' ? 'on' : ''}" data-act="sort" data-id="pick">많이 쓰는 순</button></div><div class="group">` +
        rows.slice(0, 25).map((r) => `<div class="cell">${itemImg(r.id)}<div class="cell-main"><div class="cell-title sm">${esc(itemName(r.id))}</div><div class="cell-sub">장착 ${fmt(r.pick, 0)}% · 평균 ${fmt(r.avg)}등</div></div><span class="trail ${deltaClass(r.delta)}">${signed(r.delta)}</span></div>`).join('') +
        '</div><div class="cap">숫자는 등수 변화입니다. −일수록 좋습니다.</div>';
    }
    box.innerHTML = h;
    return;
  }
  const toks = tokens(S.itemQ);
  const list = D.unitList.filter((u) => !toks.length || toks.some((t) => norm(unitInfo(u.key).n).includes(t)))
    .sort((a, b) => unitInfo(a.key).c - unitInfo(b.key).c || unitInfo(a.key).n.localeCompare(unitInfo(b.key).n, 'ko'));
  box.innerHTML = list.length ? `<div class="grid">${list.map((u) => `<span class="pickunit" data-act="item-unit" data-id="${esc(u.key)}">${av(u.key, { cls: 'xl' })}<em>${esc(unitInfo(u.key).n)}</em></span>`).join('')}</div>` : '<div class="empty">일치하는 챔피언이 없습니다.</div>';
}
async function openItemUnit(key) {
  S.itemUnit = key; S.itemDetail = null; S.itemLoading = true;
  renderItemBody();
  try { S.itemDetail = await window.api.unitDetail(key); } catch (e) { S.itemDetail = null; }
  if (S.itemUnit !== key) return;
  S.itemLoading = false;
  renderItemBody();
}
function itemPage() {
  return `<h1 class="large">아이템</h1><div class="search">${MAG}<input type="text" id="iq" placeholder="챔피언 검색" value="${esc(S.itemQ)}"></div><div id="item-body"></div>`;
}

/* ---------- 사용 중인 덱: 증강 이름을 치면 그 덱 기준 티어 ---------- */
function pinResultsHtml(c) {
  const toks = tokens(S.pinQ);
  if (!toks.length) return '';
  // 단어마다 후보를 찾는다: 이름이 정확히 같으면 그것만, 아니면 이름이 짧은(가장 비슷한) 순
  const groups = toks.map((t) => {
    const hit = Object.keys(D.augments).filter((id) => norm(D.augments[id].n).includes(t) && (augTierMap[id] || c.augments.some((x) => x.id === id)));
    hit.sort((x, y) => norm(augInfo(x).n).length - norm(augInfo(y).n).length);
    const exact = hit.filter((id) => norm(augInfo(id).n) === t);
    return exact.length ? exact : hit.slice(0, 4);
  }).filter((g) => g.length);
  if (!groups.length) return '<div class="cell"><div class="cell-sub">일치하는 증강이 없습니다.</div></div>';
  // 한 번의 증강 선택은 같은 등급이므로, 가장 많이 겹치는 등급으로 맞춘다
  const votes = {};
  for (const g of groups) votes[augInfo(g[0]).r] = (votes[augInfo(g[0]).r] || 0) + 1;
  const rarity = Object.keys(votes).sort((x, y) => votes[y] - votes[x])[0];
  const seen = new Set(); const rows = [];
  for (const g of groups) {
    const same = groups.length > 1 ? g.filter((id) => augInfo(id).r === rarity) : [];
    for (const id of (same.length ? same : g).slice(0, groups.length > 1 ? 1 : 4)) {
      if (seen.has(id)) continue;
      seen.add(id); rows.push({ id, ...deckAugTier(c, id) });
    }
  }
  const rank = (r) => { const i = TIERS.indexOf(r.tier); return (i < 0 ? 9 : i) - (r.why === '덱 추천' ? 0.5 : r.why ? 0.25 : 0); };
  rows.sort((x, y) => rank(x) - rank(y));
  return rows.slice(0, 6).map((r, i) => augRowHtml(r.id, r.tier, (r.why ? `<span class="why">${r.why}</span>` : ''))).join('');
}
function renderPinResults() {
  const c = pinnedComp(); const box = $('pin-results');
  if (!c || !box) return;
  box.innerHTML = pinResultsHtml(c);
  fit();
}
function renderPinned() {
  const c = pinnedComp(); const t = teamComp();
  const host = $('pinned');
  if (S.queue === 1160 && (c || t) && S.mode === 'full') { // 더블업: 내 덱과 팀 덱을 위아래로 같이 띄우고, 헷갈리지 않게 MY / TEAM 뱃지를 단다
    const row = (d, team) => `<div class="group pin${team ? ' team' : ''}" data-id="${esc(d.id)}" data-tier="${esc(d.tier)}">${deckArt(d)}<div class="cell">${dot(d.tier)}<div class="cell-main"><div class="cell-title"><span class="pbadge ${team ? 'team' : 'my'}">${team ? 'TEAM' : 'MY'}</span>${esc(d.name)}</div><div class="cell-sub">${team ? '팀 덱' : '사용 중'}</div></div>` +
      `<button class="iconbtn" data-act="copy-pin" data-id="${esc(d.id)}" title="팀 코드 복사">${COPY}</button><button class="link" data-act="pin-open" data-id="${esc(d.id)}">보기</button><button class="link" data-act="${team ? 'team' : 'use'}" data-id="${esc(d.id)}">해제</button></div></div>`;
    const key = 'duo|' + (c ? c.id : '') + '|' + (t ? t.id : '');
    if (host.dataset.k !== key) { host.dataset.k = key; host.innerHTML = (c ? row(c, false) : '') + (t ? row(t, true) : ''); }
    renderPinResults();
    return;
  }
  if (host.dataset.k) { host.dataset.k = ''; host.innerHTML = ''; }
  if (!c) {
    host.innerHTML = S.mode === 'bar' ? '<button class="group pin none" data-act="mode" data-id="full"><span class="pn-title">사용 중인 덱이 없어요</span><span class="pn-sub">눌러서 펼치고 덱을 골라 주세요</span></button>' : '';
    return;
  }
  // 같은 덱이면 입력창을 다시 만들지 않는다 (입력 중 포커스 유지)
  if (!host.firstElementChild || host.firstElementChild.dataset.id !== c.id) {
    host.innerHTML = `<div class="group pin" data-id="${esc(c.id)}" data-tier="${esc(c.tier)}">${deckArt(c)}<div class="cell">${dot(c.tier)}<div class="cell-main"><div class="cell-title">${esc(c.name)}</div><div class="cell-sub">사용 중</div></div>` +
      `<button class="iconbtn" data-act="copy-pin" data-id="${esc(c.id)}" title="팀 코드 복사">${COPY}</button><button class="link" data-act="pin-open" data-id="${esc(c.id)}">보기</button><button class="link" data-act="use" data-id="${esc(c.id)}">해제</button></div>` +
      `</div>`;
  }
  renderPinResults();
}

/* ---------- 틀 ---------- */
// 창 크기 3단계: 전체 → 간략화(레벨별 배치도 + 챔피언 아이템) → 최소화(바만)
let fullW = Math.max(480, Math.min(700, Number(localStorage.getItem('fullW')) || 620)); // 전체 화면일 때의 창 폭 (마지막으로 쓰던 값)
const MODE_W = { get compact() { return fullW; }, get bar() { return fullW; } }; // 최소화는 큰 물방울 하나 (지름 84 + 여백)
const orbOpenW = () => 132 + (pinnedComp() ? 2 : 1) * 96 + 20; // 열렸을 때: 버튼 수만큼 넓어진다
let COMPACT_PAD = 6; // 간략화에서 내용 아래에 두는 여백
function modeHeight() {
  const base = $('bar').offsetHeight + 72 + 8; // 72 = 유리판 바깥 그림자 여백 위아래
  if (S.mode === 'bar') return 84 + 72; // 최소화: 덱 칸 하나와 버튼 둘이 위아래 같은 여백(각 11~12)으로 들어가는 높이 + 유리판 바깥 여백
  const inner = $('compact-inner');
  return base + $('pinned').offsetHeight + (inner ? inner.offsetHeight + COMPACT_PAD : 0);
}
function fit() { if (S.mode === 'compact') window.api.setMini(true, modeHeight(), MODE_W[S.mode]); }
// 최소화: 화면 오른쪽 아래 구석에 숨는다. 마우스가 구석에 닿으면 카드가 슬쩍 나오고, 올리면 펼치기 · 간략화를 고를 수 있다
function renderCorner() {
  let host = $('corner');
  if (S.mode !== 'bar') { if (host && host.dataset.h) { host.innerHTML = ''; host.dataset.h = ''; } return; }
  if (!host) { host = document.createElement('div'); host.id = 'corner'; host.dataset.st = 'hide'; document.body.appendChild(host); }
  const pc = compactComp(); const c = pc || (D ? bestComp() : null);
  const h = '<div class="cn-card"' + (c ? ' data-tier="' + esc(c.tier) + '"' : '') + '>' +
    (c ? '<img class="cn-art" src="' + SPLASH_SM + esc(unitInfo(carryOf(c)).k) + '.png" alt="" draggable="false">' : '') +
    '<div class="cn-txt"><span class="cn-sub">' + (pc ? '사용 중' : c ? '평균 등수 1위 덱' : '롤체 오버레이') + '</span><span class="cn-name">' + (c ? esc(c.name) : '') + '</span></div>' +
    '<div class="cn-btns"><button data-act="mode" data-id="full">' + ORB_ICON.full + '<span>펼치기</span></button>' +
    (pc ? '<button data-act="mode" data-id="compact">' : '<button class="off" disabled title="덱을 사용 중일 때 쓸 수 있어요">') + ORB_ICON.compact + '<span>간략화</span></button></div></div>';
  if (host.dataset.h !== h) { host.dataset.h = h; host.innerHTML = h; }
}
window.api.onCornerState((st) => { const host = $('corner'); if (host) host.dataset.st = st; });
function renderCompact() {
  const c = compactComp(); const host = $('compact');
  if (!c || S.mode !== 'compact') { host.innerHTML = ''; return; }
  const det = S.detail[c.id];
  host.innerHTML = '<div id="compact-inner"><div id="board-wrap">' + boardHtml(c, det, false) + '</div><div id="unit-items">' + unitItemsHtml(det, false) + '</div></div>';
}
function setMode(mode) {
  if (mode === 'compact' && !compactComp()) mode = 'bar'; // 사용 중인 덱이 없으면 간략화할 내용이 없다
  const was = S.mode;
  if (was === 'full' && mode !== 'full' && window.innerWidth >= 460) { fullW = Math.min(700, window.innerWidth); localStorage.setItem('fullW', String(fullW)); } // 전체 화면을 떠날 때 그 폭을 기억한다
  if (mode !== was && (mode === 'compact' || was === 'compact') && S.open !== S.pinned) { S.boardLevel = 'main'; S.selUnit = null; }
  S.mode = mode;
  document.body.classList.toggle('mini', mode !== 'full');
  document.body.classList.toggle('mode-compact', mode === 'compact');
  document.body.classList.toggle('mode-corner', mode === 'bar'); // 최소화: 화면 오른쪽 아래 구석에 숨는다
  if (mode === 'bar') { if (was !== 'bar') window.api.corner(true); mount(); return; }
  // 구석에서 나올 때: 창을 안 보이게 한 채로 원래 자리 · 크기로 돌려놓고, 다 그린 뒤에 보인다 (엉뚱한 자리에 번쩍 나타나지 않게)
  const fromCorner = was === 'bar';
  if (fromCorner) { window.api.corner(false); const cn = $('corner'); if (cn) cn.dataset.st = 'hide'; }
  if (mode === 'full') { window.api.setMini(false); mount(); $('view').scrollTop = 0; focusSearch(); if (fromCorner) setTimeout(() => window.api.reveal(), 90); return; }
  window.api.setMini(true, modeHeight(), MODE_W[mode]); // 폭부터 맞춘 뒤, 그 폭에서 다시 높이를 잰다
  mount();
  setTimeout(fit, 120); setTimeout(fit, 400);
  if (fromCorner) setTimeout(() => window.api.reveal(), 230);
}
function cycleMode() { setMode(S.mode === 'full' ? 'compact' : S.mode === 'compact' ? 'bar' : 'full'); }
/* ---------- 메탈 테마의 히어로: 주력 챔피언 일러스트 + 그 둘레를 도는 3D 글자 고리 ---------- */
const SPLASH = 'https://cdn.metatft.com/cdn-cgi/image/width=760,format=auto/https://cdn.metatft.com/file/metatft/championsplashes/';
const isMetal = () => document.body.dataset.theme === 'metal';
const byCost = (x, y) => unitInfo(x).c - unitInfo(y).c;
const carryOf = (c) => (c.builds[0] && c.builds[0].unit) || c.units.slice().sort(byCost).pop();
// 평균 등수가 가장 좋은 덱 (픽률이 너무 낮은 덱은 빼고)
function bestComp() {
  const pool = D.comps.filter((x) => x.pick >= 1);
  return (pool.length ? pool : D.comps.filter((x) => x.pick >= MIN_PICK)).slice().sort((a, b) => a.avg - b.avg)[0] || null;
}
function ringHtml(text) {
  const chars = [...text];
  return '<div class="hx-ring"><div class="hx-spin" style="--n:' + chars.length + '">' +
    chars.map((ch, i) => '<span style="--i:' + i + '">' + (ch === ' ' ? '&nbsp;' : esc(ch)) + '</span>').join('') + '</div></div>';
}
function heroHtml(c, kind) {
  if (!isMetal() || !c) return '';
  const u = unitInfo(carryOf(c));
  const wide = kind === 'top' ? 'NO.1' : esc(c.tier) + ' TIER';
  const roster = c.units.slice().sort(byCost).map((x, i) => `<span>${String(i + 1).padStart(2, '0')} ${esc(unitInfo(x).n)} <i>${unitInfo(x).c}</i></span>`).join('');
  const ring = `${c.name} · AVG ${fmt(c.avg)} · TOP4 ${fmt(c.top4, 0)}% · PICK ${fmt(c.pick, 1)}% · `;
  const p = plan(c);
  return `<div class="mx mx-hero2 ${kind}" data-tier="${esc(c.tier)}"${kind === 'top' ? ` data-act="open" data-id="${esc(c.id)}"` : ''}>${kind === 'top' ? '<i class="hx-foil"><i></i></i>' : ''}
    <div class="hx-art"><img src="${SPLASH}${esc(u.k)}.png" alt=""></div><i class="hx-shade"></i>
    ${ringHtml(ring)}
    <div class="hx-wide" aria-hidden="true"><span>${wide}</span>${kind === 'top' ? '<i class="ff"><i></i></i>' : ''}<span>${wide}</span></div>
    <div class="hx-roster">${roster}</div>
    <div class="hx-info"><span class="hx-tag">${kind === 'top' ? '평균 등수 1위 덱' : esc(p.kind) + ' · ' + esc(p.short)}${kind === 'top' ? '<i class="ff"><i></i></i>' : ''}</span><b class="hx-name">${esc(c.name)}</b>
      <div class="hx-nums"><div><i>평균 등수</i><b class="dec">${fmt(c.avg)}</b></div><div><i>순방</i><b class="dec">${fmt(c.top4, 0)}<small>%</small></b></div><div><i>픽률</i><b class="dec">${fmt(c.pick, 1)}<small>%</small></b></div></div></div>
    <div class="hx-code"><i class="mx-bar" style="${barcode(c.id)}"></i><span>CMP-${esc(c.id)}</span></div>
    <b class="hx-tier t-${esc(c.tier)}">${esc(c.tier)}${kind === 'top' ? '<i class="ff"><i></i></i>' : ''}</b>
  </div>`;
}
// 전원이 켜지는 시퀀스: 큰 글자가 들어오고 카운터가 올라간 뒤 화면이 열린다
let bootTimer = 0;
function bootRelease() { document.body.classList.remove('mx-boot', 'mx-hold'); const el = $('boot'); if (el) el.innerHTML = ''; }
function bootFx(hold) {
  if (!isMetal() || S.mode !== 'full') return;
  const el = $('boot'); if (!el) return;
  const info = D ? `${esc(String(D.set || '').replace(/^TFTSet/i, 'SET '))} / PATCH ${esc(D.patch)} / ${S.queue === 1160 ? 'DOUBLE UP' : 'RANKED'} / ${D.comps.filter((x) => x.pick >= MIN_PICK).length} COMPS` : 'LOADING';
  const BOOT_HTML = (t) => `<div class="bt-wide"><span>TFT</span><span>OVERLAY</span></div><div class="bt-row"><i class="bt-bar" style="${barcode('4310059271')}"></i><b class="bt-num">000</b></div><i class="bt-haz"></i><p class="bt-log">${t}</p><i class="bt-line"></i>`;
  if (hold) { // 켜자마자: 데이터를 받는 동안 로딩 화면을 덮어 둔다 (사라지는 움직임은 멈춰 둔다)
    el.innerHTML = BOOT_HTML('LOADING'); document.body.classList.add('mx-boot', 'mx-hold');
    clearTimeout(bootTimer); bootTimer = setTimeout(bootRelease, 20000); return;
  }
  if (document.body.classList.contains('mx-hold') && el.querySelector('.bt-log')) {
    // 덮어 둔 로딩 화면을 그대로 이어서 쓴다: 다시 그리지 않고 글자만 바꾼 뒤 사라지게 한다 (깜빡임 없음)
    el.querySelector('.bt-log').innerHTML = info; document.body.classList.remove('mx-hold');
  } else {
    el.innerHTML = BOOT_HTML(info);
    document.body.classList.remove('mx-boot', 'mx-hold'); void document.body.offsetWidth; document.body.classList.add('mx-boot');
  }
  const num = el.querySelector('.bt-num'); const t0 = performance.now();
  const step = () => { const k = Math.min(1, (performance.now() - t0) / 760); if (num.isConnected) num.textContent = String(Math.round(k * k * 100)).padStart(3, '0'); if (k < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
  clearTimeout(bootTimer);
  bootTimer = setTimeout(() => { document.body.classList.remove('mx-boot'); el.innerHTML = ''; }, 2300);
  setTimeout(() => decodeNums($('view')), 1000);
}
// 히어로는 마우스를 따라 입체적으로 기울고, 일러스트는 반대쪽으로 살짝 밀린다 (메탈 테마)
(() => {
  const view = $('view'); if (!view) return;
  let hero = null; let queued = false; let rx = 0; let ry = 0;
  const reset = () => { if (hero) { hero.style.setProperty('--rx', '0deg'); hero.style.setProperty('--ry', '0deg'); hero.style.setProperty('--px', '0px'); hero.style.setProperty('--py', '0px'); hero = null; } };
  view.addEventListener('mousemove', (e) => {
    const el = isMetal() && e.target.closest ? e.target.closest('.mx-hero2') : null;
    if (el !== hero) { reset(); hero = el; }
    if (!hero) return;
    const r = hero.getBoundingClientRect();
    ry = ((e.clientX - r.left) / r.width - 0.5) * 9; rx = (0.5 - (e.clientY - r.top) / r.height) * 7;
    if (queued) return; queued = true;
    requestAnimationFrame(() => { queued = false; if (!hero) return;
      hero.style.setProperty('--rx', rx.toFixed(2) + 'deg'); hero.style.setProperty('--ry', ry.toFixed(2) + 'deg');
      hero.style.setProperty('--px', (-ry * 1.6).toFixed(1) + 'px'); hero.style.setProperty('--py', (rx * 1.6).toFixed(1) + 'px'); });
  }, { passive: true });
  view.addEventListener('mouseleave', reset);
})();
// 마우스가 올라간 금속판의 깎인 테두리와 표면에 빛이 맺혀 따라 움직인다 (메탈 테마)
(() => {
  const shell = $('shell'); if (!shell) return;
  const PLATES = '.deck, .copybtn, .foot, .mx-hero2, .group, .board, .primary';
  let cur = null; let x = 0; let y = 0; let queued = false;
  const clear = () => { if (cur) { cur.style.removeProperty('--mx'); cur.style.removeProperty('--my'); cur = null; } };
  shell.addEventListener('mousemove', (e) => {
    if (!isMetal()) { clear(); return; }
    const el = e.target.closest ? e.target.closest(PLATES) : null;
    if (el !== cur) { clear(); cur = el; }
    if (!cur) return;
    const r = cur.getBoundingClientRect(); x = e.clientX - r.left; y = e.clientY - r.top;
    if (queued) return; queued = true;
    requestAnimationFrame(() => { queued = false; if (cur) { cur.style.setProperty('--mx', x.toFixed(0) + 'px'); cur.style.setProperty('--my', y.toFixed(0) + 'px'); } });
  }, { passive: true });
  shell.addEventListener('mouseleave', clear);
})();
/* ---------- 메탈 테마의 왼쪽 레일: 티어 바로가기 · 세로로 흐르는 글자 · 모드 스위치 ---------- */
function railTypeText() {
  const set = esc(String(D.set || '').replace(/^TFTSet/i, 'SET '));
  return `<b>${S.queue === 1160 ? 'DOUBLE UP' : 'RANKED'}</b> ${esc(D.patch)} <i></i> ${set} <i></i> `;
}
function renderRail() {
  const rail = $('rail');
  if (!rail) return;
  if (!rail.firstElementChild) {
    rail.innerHTML = '<div class="rl-led"><i></i></div><div class="rl-tiers">' +
      TIERS.map((t) => `<button class="rl-key" data-act="jump" data-id="${t}" title="${t}티어로">${t}</button>`).join('') +
      '</div><div class="rl-type"><span class="rl-run"></span></div><div class="rl-q">' + queueSwitchHtml() + '</div><i class="rl-dots"></i>';
  }
  const run = rail.querySelector('.rl-run');
  const txt = D ? railTypeText().repeat(4) : '';
  if (run.dataset.t !== txt) { run.dataset.t = txt; run.innerHTML = txt; }
  syncRail();
}
// 레일의 티어 키: 덱이 없는 티어는 꺼 두고, 지금 화면에 보이는 티어에 불을 켠다
function syncRail() {
  const rail = $('rail');
  if (!rail || !rail.firstElementChild) return;
  const view = $('view');
  const secs = [...view.querySelectorAll('.sec[data-tier]')];
  const have = new Set(secs.map((x) => x.dataset.tier));
  let cur = null;
  if (!openComp()) for (const x of secs) { if (x.offsetTop - view.scrollTop <= 120) cur = x.dataset.tier; }
  if (!cur && secs.length && !openComp()) cur = secs[0].dataset.tier;
  if (secs.length && !openComp() && view.scrollTop + view.clientHeight >= view.scrollHeight - 6) cur = secs[secs.length - 1].dataset.tier; // 맨 아래까지 내렸으면 마지막 티어
  rail.querySelectorAll('.rl-key').forEach((b) => {
    b.classList.toggle('off', !openComp() && !have.has(b.dataset.id));
    b.classList.toggle('on', b.dataset.id === cur);
  });
}
function jumpTier(t) {
  if (S.mode !== 'full') return;
  if (openComp()) { S.open = null; S.fx = 'pop'; mount(); }
  const view = $('view');
  const sec = view.querySelector('.sec[data-tier="' + t + '"]');
  if (!sec) return;
  view.scrollTo({ top: Math.max(0, sec.offsetTop - 14), behavior: 'smooth' });
  const head = sec.querySelector('.sec-head');
  head.classList.remove('hit'); void head.offsetWidth; head.classList.add('hit'); // 도착한 머리판이 번쩍
}
// 스크롤해서 화면에 들어오는 덱 판은 내용이 끊기듯 맞춰 들어온다 (한 번만 재생, 메탈 테마)
let deckWatch = null;
function watchDecks(root) {
  if (deckWatch) { deckWatch.disconnect(); deckWatch = null; }
  if (root) root.classList.remove('watch');
  if (!isMetal() || !root) return;
  root.classList.add('watch'); // 지켜보는 동안에만 '아직 안 들어온 판'을 숨긴다
  deckWatch = new IntersectionObserver((list) => {
    for (const e of list) if (e.isIntersecting) { e.target.classList.add('in'); deckWatch.unobserve(e.target); }
  }, { root: $('view'), rootMargin: '0px 0px -6% 0px' });
  root.querySelectorAll('.deck').forEach((el) => deckWatch.observe(el));
}
// 숫자 해독: 처음 나타날 때 숫자가 잠깐 마구 돌다가 제 값으로 멈춘다 (메탈 테마에서만)
function decodeNums(root) {
  if (document.body.dataset.theme !== 'metal' || !root) return;
  const els = [...root.querySelectorAll('.deck-num, .mx-ro b.dec')].slice(0, 14);
  els.forEach((el, i) => {
    const node = el.firstChild;
    if (!node || node.nodeType !== 3) return;
    const final = node.nodeValue; let n = 0; const total = 7 + i;
    const tick = () => {
      if (!node.isConnected) return;
      if (n++ >= total) { node.nodeValue = final; return; }
      node.nodeValue = final.replace(/\d/g, () => String(Math.floor(Math.random() * 10)));
      setTimeout(tick, 38);
    };
    tick();
  });
}
// 메탈 테마 위쪽의 흘러가는 글자 띠: 지금 보고 있는 데이터가 무엇인지
function tickerText() {
  const set = esc(String(D.set || '').replace(/^TFTSet/i, 'SET '));
  const ranks = /EMERALD/.test(D.rankFilter || '') ? 'EMERALD+' : 'DIAMOND+';
  const n = D.comps.filter((x) => x.pick >= MIN_PICK).length;
  return `<b>${set}</b> // PATCH ${esc(D.patch)} // <b>${S.queue === 1160 ? 'DOUBLE UP' : 'RANKED'}</b> // ${ranks} // ${n} COMPS // SOURCE METATFT // `.replace(/ /g, '&nbsp;');
}
/* ---------- 최소화: 작은 물방울. 마우스를 올리면 옆으로 늘어나며 버튼이 나온다 ---------- */
const ORB_ICON = {
  // 펼치기: 네 귀퉁이로 벌어지는 화살표 / 간략화: 배치도(육각 칸)
  full: '<svg viewBox="0 0 24 24"><path d="M14.5 4H20v5.5M20 4l-6.2 6.2M9.5 20H4v-5.5M4 20l6.2-6.2"/></svg>',
  compact: '<svg viewBox="0 0 24 24"><path d="M7.6 4.2l3.3 1.9v3.8L7.6 11.8 4.3 9.9V6.1zM16.4 4.2l3.3 1.9v3.8l-3.3 1.9-3.3-1.9V6.1zM12 12.2l3.3 1.9v3.8L12 19.8l-3.3-1.9v-3.8z"/></svg>',
  close: '<svg viewBox="0 0 24 24"><path d="M7 7l10 10M17 7L7 17"/></svg>',
  logo: '<svg viewBox="0 0 24 24"><path d="M12 2.8l8 4.6v9.2l-8 4.6-8-4.6V7.4z"/><circle cx="12" cy="12" r="2.6" fill="currentColor" stroke="none"/></svg>',
};
function renderOrb() {
  const host = $('orb'); if (!host) return;
  if (true) { /* 예전 최소화 카드는 쓰지 않는다: 항상 비운다 */ if (host.dataset.h) window.api.orbWatch(false); host.innerHTML = ''; host.dataset.h = ''; document.body.classList.remove('orb-open', 'orb-wide', 'orb-near'); delete document.body.dataset.orb; orbFx.open = false; orbFx.s = []; orbFx.v = []; if (window.__glass) window.__glass.setBlobs(null); { const cv = document.getElementById('orbdots'); if (cv) cv.remove(); } return; }
  const c = pinnedComp();
  // 최소화 카드: 덱 일러스트가 카드 전체에 깔리고, 왼쪽 아래에 덱 이름을 금속에 새긴 것처럼 넣는다
  const CARD = 'M50 1H175Q187 1 187 13V92Q187 104 175 104H137L126 115H13Q1 115 1 103V49Q1 43 5 39L40 5Q44 1 50 1Z'; // 왼쪽 위는 비스듬히 깎이고, 오른쪽 아래는 한 단 올라간 모양
  const face = '<span class="mc">' + (c ? '<img src="' + SPLASH_SM + esc(unitInfo(carryOf(c)).k) + '.png" alt="" draggable="false">' : '') +
    '<i class="mc-metal"></i>' +
    '<svg class="mc-rim" viewBox="0 0 188 116"><defs><linearGradient id="mcg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".95"/><stop offset=".38" stop-color="#fff" stop-opacity=".5"/><stop offset=".7" stop-color="#fff" stop-opacity=".12"/><stop offset="1" stop-color="#fff" stop-opacity=".4"/></linearGradient></defs><path d="' + CARD + '" fill="none" stroke="url(#mcg)" stroke-width="1.3"/></svg></span>' +
    '<svg class="mc-rb" viewBox="0 0 188 116"><defs><linearGradient id="mcrb" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="240" y2="90" spreadMethod="repeat">' +
    ['#ffa3ba', '#ffd0a6', '#fff3b8', '#b6ffd3', '#b0eaff', '#cbc2ff', '#ffb8ea', '#ffa3ba'].map((col, i) => '<stop offset="' + (i / 7).toFixed(3) + '" stop-color="' + col + '"/>').join('') +
    '<animateTransform attributeName="gradientTransform" type="translate" from="0 0" to="240 90" dur="1.8s" repeatCount="indefinite"/></linearGradient></defs>' +
    '<path class="rb-glow" d="' + CARD + '" fill="none" stroke="url(#mcrb)" stroke-width="7"/><path class="rb-line" d="' + CARD + '" fill="none" stroke="url(#mcrb)" stroke-width="1.8"/></svg>';
  // 끈적하게 붙었다 떨어지는 물방울 층(.goo) 위에, 가만히 있는 초상과 버튼을 얹는다. 아이콘만으로는 헷갈리니 글자를 같이 둔다
  const opts = (c ? [['compact', ORB_ICON.compact, '간략화', '간략화 · 배치도와 아이템만 보기']] : []).concat([['full', ORB_ICON.full, '펼치기', '펼치기 · 전체 화면으로']]);
  // 카드 뒤에 꽂힌 판 두 장(간략화 · 펼치기): 마우스를 대면 높이를 달리해 올라오고, 그중 한 장을 골라 누른다
  const html = '<div class="orb-cell">' +
    opts.map((o, i) => '<button class="orb-opt orb-sheet" style="--k:' + (i + 1) + '" data-act="mode" data-id="' + o[0] + '" title="' + o[3] + '" aria-label="' + o[2] + '"><em class="sh-name">' + o[2] + '</em>' + o[1] + '<svg class="mc-rb sh-rb"><rect class="rb-glow" x="0" y="0" width="100%" height="100%" rx="9" fill="none" stroke="url(#mcrb)" stroke-width="7"/><rect class="rb-line" x="0" y="0" width="100%" height="100%" rx="9" fill="none" stroke="url(#mcrb)" stroke-width="1.8"/></svg></button>').join('') +
    '<button class="orb-main" title="' + (c ? esc(c.name) : '롤토체스 오버레이') + '">' + face + '</button></div>';
  if (!host.dataset.h) window.api.orbWatch(true);
  if (host.dataset.h !== html) { host.dataset.h = html; host.innerHTML = html; }
  orbStart();
}
// 물방울 움직임: 스프링으로 계산한 위치를 유리 효과(붙었다 떨어지는 원들)와 버튼에 똑같이 넘긴다
const orbFx = { open: false, dir: [-1, 0], s: [], v: [], mag: [], magM: 1, mx: null, my: null, raf: 0, t0: 0, last: 0, drawn: 0, hover: -1 };
const ORB_R = 64; const OPT_R = 38; const CAP_R = 50; const ORB_STEP = 84; // 큰 방울 · 버튼 방울 반지름과 간격
const ORB_VEC = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };
function orbLoop() { orbFx.raf = 0; } // (예전 물방울 움직임 계산. 지금은 카드와 판의 움직임을 CSS가 맡는다)

function orbStart() { if (!orbFx.raf) { orbFx.last = 0; orbFx.raf = requestAnimationFrame(orbLoop); } }
(() => {
  const host = $('orb'); let shrinkT = 0; let seq = 0;
  // 마우스가 물방울 가까이 오면 열리고, 멀어지면 닫힌다 (창 밖의 마우스 위치는 main이 알려 준다)
  const orbNearFn = (near) => {
    // 창 크기와 위치는 그대로 둔다. 판이 올라올 자리는 창 안에 처음부터 잡혀 있어서, 어디에 두어도 잘리거나 창이 움직이지 않는다
    if (S.mode !== 'bar' || document.body.classList.contains('orb-drag')) return;
    clearTimeout(shrinkT);
    // 마우스를 대기만 하면 카드가 커질 뿐 열리지 않는다. 카드를 눌러야 판이 펼쳐지고, 마우스가 멀어지면 다시 접힌다
    if (near) document.body.classList.add('orb-near');
    else shrinkT = setTimeout(() => { orbFx.open = false; document.body.classList.remove('orb-near', 'orb-open'); }, 40);
  };
  window.api.onOrbNear(orbNearFn);
  // 판이 펼쳐질 방향 (화면 가장자리에서는 반대쪽으로): main이 카드 위치를 보고 알려 준다
  window.api.onOrbSide((sd) => { document.body.dataset.orbv = sd && sd.v === 'down' ? 'down' : 'up'; document.body.dataset.orbh = sd && sd.h === 'right' ? 'right' : 'left'; });
  // 판이 펼쳐져 있는지를 main에 알린다 (펼쳐져 있는 동안은 판 위에 마우스가 있어도 '가까이 있음'으로 쳐야 한다)
  new MutationObserver(() => window.api.orbState(document.body.classList.contains('orb-open'))).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  host.addEventListener('mousemove', (e) => { orbFx.mx = e.clientX; orbFx.my = e.clientY; }, { passive: true });
  host.addEventListener('mouseleave', () => { orbFx.mx = null; orbFx.my = null; });
  host.addEventListener('mouseover', (e) => { const el = e.target.closest ? e.target.closest('.orb-opt') : null; orbFx.hover = el ? [...host.querySelectorAll('.orb-opt')].indexOf(el) : -1; });
  // 큰 물방울: 짧게 누르면 열기(간략화/펼치기), 꾹 누른 채 움직이면 창이 따라온다
  let press = null;
  host.addEventListener('pointerdown', (e) => {
    const main = e.target.closest ? e.target.closest('.orb-main') : null;
    if (!main || e.button !== 0) return;
    press = { x: e.screenX, y: e.screenY, moved: false, el: main };
    main.setPointerCapture(e.pointerId);
  });
  host.addEventListener('pointermove', (e) => {
    if (!press || press.moved) return;
    if (Math.hypot(e.screenX - press.x, e.screenY - press.y) > 9) {
      press.moved = true; document.body.classList.add('orb-drag');
      // 끄는 동안은 접어 둔다. 놓은 자리에서 방향을 새로 정해 다시 열린다
      seq++; clearTimeout(shrinkT); orbFx.open = false; document.body.classList.remove('orb-open', 'orb-near');
      window.api.orbDrag(true);
    }
  });
  const end = (e) => {
    if (!press) return;
    const p = press; press = null;
    if (p.moved) { window.api.orbDrag(false); document.body.classList.remove('orb-drag'); host.dataset.skip = '1'; setTimeout(() => { delete host.dataset.skip; }, 80); }
    else if (e && e.type === 'pointerup') { orbFx.open = !document.body.classList.contains('orb-open'); document.body.classList.add('orb-near'); document.body.classList.toggle('orb-open', orbFx.open); } // 카드를 누르면 판이 펼쳐진다 (한 번 더 누르면 접힌다)
  };
  host.addEventListener('pointerup', end); host.addEventListener('pointercancel', end);
  // 끌다가 놓는 신호를 놓쳐도(창이 움직이며 잡은 게 풀림) 끌기가 계속 붙어 있지 않게
  host.addEventListener('lostpointercapture', end); window.addEventListener('mouseup', end); window.addEventListener('blur', end);
  // 끌고 난 직후의 클릭은 '누르기'로 치지 않는다
  host.addEventListener('click', (e) => { if (host.dataset.skip) { e.stopPropagation(); e.preventDefault(); } }, true);
})();
// 이 창을 쓰고 있을 때만 창 버튼에 색이 들어온다
window.addEventListener('blur', () => document.body.classList.add('inactive'));
window.addEventListener('focus', () => document.body.classList.remove('inactive'));

/* ---------- 게임 가이드: 리롤 확률(기물 수) · 보상/확률 · 골드/경험치 · 피해량 공식 ---------- */
S.guide = null; S.guideReward = 0;
const GUIDES = [
  // 기물 수 · 리롤 확률: 받침 위에 떠 있는 구슬
  { id: 'reroll', name: '기물 수 · 리롤 확률', icon: '<svg viewBox="0 0 24 24"><circle cx="12" cy="9" r="5.2"/><path d="M9.2 11.6c2.6-.4 4.6-2.4 5.4-5.2"/><ellipse cx="12" cy="18.6" rx="7" ry="2.4"/></svg>' },
  // 보상/확률: 선물 상자
  { id: 'rewards', name: '보상 · 확률', icon: '<svg viewBox="0 0 24 24"><path d="M4.5 10h15v9.5h-15zM3.5 6.5h17V10h-17zM12 6.5v13M12 6.5c-1.2-2.6-4.6-3-4.6-.9 0 1.2 2 .9 4.6.9zm0 0c1.2-2.6 4.6-3 4.6-.9 0 1.2-2 .9-4.6.9z"/></svg>' },
  // 골드/경험치: 동전 더미
  { id: 'gold', name: '골드 · 경험치', icon: '<svg viewBox="0 0 24 24"><ellipse cx="12" cy="7" rx="6.5" ry="2.8"/><path d="M5.5 7v5c0 1.5 2.9 2.8 6.5 2.8s6.5-1.3 6.5-2.8V7M5.5 12v5c0 1.5 2.9 2.8 6.5 2.8s6.5-1.3 6.5-2.8v-5"/></svg>' },
  // 피해량 공식: 칼
  { id: 'damage', name: '피해량 공식', icon: '<svg viewBox="0 0 24 24"><path d="M19.5 4.5l-9.6 9.6M19.5 4.5H15L7.2 12.3l2.5 2.5 9.8-7.8zM6.2 13.2l4.6 4.6M8.4 15.6l-3.9 3.9"/></svg>' },
];
const gTitle = (t, sub) => '<div class="g-head"><h1 class="g-title">' + t + '</h1>' + (sub ? '<p class="g-sub">' + sub + '</p>' : '') + '</div>';
const gRows = (rows, heads) => '<div class="group gt">' + (heads ? '<div class="gt-row gt-head"><span>' + heads[0] + '</span><b>' + heads[1] + '</b></div>' : '') + rows.map((r) => '<div class="gt-row"><span>' + esc(String(r[0])) + '</span><b>' + esc(String(r[1])) + '</b></div>').join('') + '</div>';
function guidePage(id) {
  const G = window.GUIDE; if (!G) return '<div class="empty">가이드 자료를 불러오지 못했습니다.</div>';
  const src = '<p class="g-src">세트 ' + esc(G.set) + ' 기준 · 자료: ' + esc(G.source) + '</p>';
  if (id === 'reroll') {
    const R = G.reroll;
    // 유닛 수는 가장 잘 보이게: 코스트마다 큰 숫자 칸으로 따로 뺀다
    const tiles = R.costs.map((c) => '<div class="g-pool c' + c.c + '"><i>' + c.c + '코스트</i><b>' + c.n + '</b><small>챔피언당</small></div>').join('') +
      '<div class="g-pool c7"><i>' + R.extra.c + '코스트</i><b>' + R.extra.n + '</b><small>' + R.extra.kinds + '종</small></div>';
    const head = '<div class="g-odds-row g-odds-head"><span>레벨</span>' + R.costs.map((c) => '<b class="c' + c.c + '">' + c.c + '</b>').join('') + '</div>';
    const body = R.odds.map((o) => '<div class="g-odds-row"><span>' + o[0] + '</span>' + o.slice(1).map((v, i) => '<b class="c' + (i + 1) + (v ? '' : ' zero') + '">' + (v ? v + '<small>%</small>' : '–') + '</b>').join('') + '</div>').join('');
    return gTitle('기물 수 · 리롤 확률', '코스트별로 챔피언 한 명이 몇 개씩 있는지와, 레벨별 상점 등장 확률입니다.') +
      '<div class="sec-label">챔피언 한 명당 기물 수</div><div class="g-pools">' + tiles + '</div>' +
      '<div class="sec-label">레벨별 상점 확률</div><div class="group g-odds">' + head + body + '</div>' +
      '<p class="g-note">7코스트 챔피언은 ' + R.extra.kinds + '종이며 각 ' + R.extra.n + '개씩 있습니다. 상점 확률표에는 따로 칸이 없습니다.</p>' + src;
  }
  if (id === 'gold') {
    const O = G.gold;
    return gTitle('골드 · 경험치', '라운드 수입, 이자, 연승 · 연패 보너스와 레벨별 필요 경험치입니다.') +
      '<div class="g-cols"><div><div class="sec-label">라운드 기본 수입</div>' + gRows(O.round, ['라운드', '골드']) + '</div>' +
      '<div><div class="sec-label">이자</div>' + gRows(O.interest, ['보유 골드', '이자']) + '</div></div>' +
      '<div class="g-cols"><div><div class="sec-label">연승 · 연패</div>' + gRows(O.streak, ['연속', '보너스']) + '</div>' +
      '<div><div class="sec-label">승리 보너스</div>' + gRows(O.win, ['결과', '보너스']) +
      '<div class="sec-label">레벨별 필요 경험치</div>' + gRows(O.xp.map((x) => ['레벨 ' + x[0], x[1]]), ['레벨', '경험치']) + '<p class="g-note">' + esc(O.xpNote) + '</p></div></div>' + src;
  }
  if (id === 'damage') {
    const M = G.damage;
    return gTitle('피해량 공식', '전투에서 졌을 때 받는 피해는 살아남은 적 유닛 수와 지금 스테이지로 정해집니다.') +
      '<div class="group g-formula"><span>살아남은 유닛당 피해</span><i>+</i><span>스테이지 기본 피해</span><i>=</i><b>받는 피해</b></div>' +
      '<div class="g-cols"><div><div class="sec-label">살아남은 유닛당 피해</div>' + gRows(M.unit.map((n) => ['유닛 ' + n + '개', n]), ['유닛', '피해']) + '</div>' +
      '<div><div class="sec-label">스테이지 기본 피해</div>' + gRows(M.stage.map((x) => ['스테이지 ' + x[0], x[1]]), ['스테이지', '피해']) + '</div></div>' + src;
  }
  // 보상 · 확률: 항목을 골라 그 표를 본다
  const list = G.rewards; const cur = list[Math.min(S.guideReward, list.length - 1)];
  const kinds = [['trait', '특성 보상'], ['aug', '증강 보상'], ['etc', '기타 보상']];
  const picker = kinds.map(([k, label]) => '<div class="g-pick"><em>' + label + '</em><div class="g-chips">' + list.map((r, i) => r.kind === k ? '<button class="g-chip' + (r === cur ? ' on' : '') + '" data-act="gpick" data-id="' + i + '">' + esc(r.n) + '</button>' : '').join('') + '</div></div>').join('');
  const table = '<div class="group g-rw">' + '<div class="g-rw-row g-rw-head"><span>' + esc(cur.th[0] || '조건') + '</span><b>' + esc(cur.th[1] || '보상') + '</b></div>' +
    cur.g.map((g) => '<div class="g-rw-row"><span>' + esc(g.k) + '</span><b>' + g.v.map((v) => '<i>' + esc(v) + '</i>').join('') + '</b></div>').join('') + '</div>';
  return gTitle('보상 · 확률', '특성과 증강이 주는 보상표입니다. 한 칸에 여러 줄이 있으면 그중 하나가 나옵니다.') + picker +
    '<div class="sec-label">' + esc(cur.n) + '</div>' + (cur.d ? '<p class="g-desc">' + esc(cur.d) + '</p>' : '') + table + src;
}
// 간략화 머리줄의 '내 덱 ↔ 팀 덱' 스위치 (더블업에서 둘 다 있을 때만). 솔랭/더블업 스위치와 같은 모양
function cwhoSwitchHtml() {
  if (!(pinnedComp() && teamComp())) return '';
  const team = S.cwho === 'team';
  return `<button class="qswitch cwsw${team ? ' duo' : ''}" data-act="cwho-toggle" role="switch" aria-checked="${team}" title="${team ? '팀 덱' : '내 덱'} 보는 중 · 눌러서 ${team ? '내 덱' : '팀 덱'}으로">` +
    `<i class="qknob"></i><span class="qic solo">${Q_ICON[1100]}</span><span class="qic duo">${Q_ICON[1160]}</span></button>`;
}
function renderNav() {
  const c = S.mode === 'compact' ? compactComp() : (pinnedComp() || teamComp());
  const back = S.mode === 'full' && (S.guide || (S.tab === 'comps' && S.open));
  const qtag = `<span class="qtag" title="${QUEUE_NAME[S.queue]} 통계">${Q_ICON[S.queue]}</span>`;
  const MODE_ICON = { bar: '<svg viewBox="0 0 24 24"><path d="M5 12h14"/></svg>', compact: ORB_ICON.compact, full: ORB_ICON.full };
  const mb = (mode, title, off) => '<button class="mb' + (S.mode === mode ? ' on' : '') + (off ? ' off' : '') + '"' + (off ? ' disabled' : ' data-act="mode" data-id="' + mode + '"') + ' title="' + title + '" aria-label="' + title + '">' + MODE_ICON[mode] + '</button>';
  const seg = '<span class="modeseg">' + mb('full', '펼치기') + mb('compact', c ? '간략화' : '간략화 (덱을 사용 중일 때)', !c) + mb('bar', '최소화') +
    '<i class="gsep"></i><span class="qv">' + queueSwitchHtml() + '</span>' + GUIDES.map((g) => '<button class="mb gb' + (S.guide === g.id && S.mode === 'full' ? ' act' : '') + '" data-act="guide" data-id="' + g.id + '" title="' + g.name + '" aria-label="' + g.name + '">' + g.icon + '</button>').join('') +
    '<span class="rlabel">' + (D ? '<span class="rt-run"><span>' + tickerText() + '</span><span>' + tickerText() + '</span></span>' : '') + '</span><i class="sep"></i><button class="mb xb" data-act="orb-quit" title="닫기" aria-label="닫기">' + ORB_ICON.close + '</button></span>'; // 오른쪽 세로 칸: 위에서부터 닫기 · 펼치기 · 간략화 · 최소화 · 솔랭/더블업 전환
  // 단계 버튼은 윗줄 왼쪽 끝, 닫기는 원래 자리인 오른쪽 끝: 게임 중에 단계 버튼을 누르다 실수로 닫지 않게 서로 반대쪽에 둔다
  const closeBtn = '<button class="mb xb" data-act="orb-quit" title="닫기" aria-label="닫기">' + ORB_ICON.close + '</button>';
  { let mr = $('moderail'); if (!mr) { mr = document.createElement('div'); mr.id = 'moderail'; $('shell').appendChild(mr); } if (mr.dataset.h !== seg) { mr.dataset.h = seg; mr.innerHTML = seg; } }
  $('nav').innerHTML = (S.mode === 'bar'
    ? '<span class="appname">' + qtag + '</span>' + (D ? '<span class="mx mx-head"><span class="mx-tick"><b>' + (S.queue === 1160 ? 'DOUBLE UP' : 'RANKED') + '</b>&nbsp;&nbsp;PATCH&nbsp;' + esc(D.patch) + '</span></span>' : '<span class="appname">롤토체스</span>')
    : S.mode !== 'full'
    ? '<span class="appname">' + qtag + (c ? dot(c.tier) + '<b>' + esc(c.name) + '</b>' : '롤토체스') + '</span>' + (S.mode === 'compact' ? cwhoSwitchHtml() : '')
    : (back ? '<button class="back" data-act="close"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>덱</button>' : '') +
      (D ? '<span class="mx mx-head"><span class="mx-tick"><b>' + (S.queue === 1160 ? 'DOUBLE UP' : 'RANKED') + '</b>&nbsp;&nbsp;PATCH&nbsp;' + esc(D.patch) + '</span></span>' : '') + (isMetal() ? '<span class="navq">' + queueSwitchHtml() + '</span>' : ''));
  // 맥 스타일 창 버튼: 초록은 간략화 ↔ 펼치기 (사용 중인 덱이 없으면 간략화할 게 없어 꺼 둔다)
  const zoom = document.querySelector('.lt-zoom');
  if (zoom) { zoom.classList.toggle('off', S.mode === 'full' && !c); zoom.title = S.mode === 'full' ? '간략화' : '펼치기'; }
  renderOrb();
  const b = (mode, label, title) => '<button class="txt" data-act="mode" data-id="' + mode + '" title="' + title + '">' + label + '</button>';
  const toCompact = c ? b('compact', '간략화', '배치도와 아이템만 보기') : '';
  const toBar = b('bar', '최소화', '바만 남기기');
  const toFull = b('full', '펼치기', '전체 화면으로');
  $('mode-btns').innerHTML = S.mode === 'full' ? toCompact + toBar : S.mode === 'compact' ? toBar + toFull : toCompact + toFull;
}
function mount() {
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === S.tab));
  $('tabs').dataset.i = String(['comps', 'augments', 'items'].indexOf(S.tab));
  renderNav(); renderPinned(); renderRail(); syncCut(); renderCorner();
  const view = $('view');
  if (S.mode === 'compact') {
    // 같은 배치판이 두 군데 생기지 않게 전체 화면 내용은 비우고, 간략화 칸에만 그린다
    view.innerHTML = '';
    const pc = compactComp();
    if (!pc) { setMode('bar'); return; }
    renderCompact(); loadDetail(pc.id); fit();
    return;
  }
  $('compact').innerHTML = '';
  if (!D) { view.innerHTML = `<div class="empty">${lastError ? '불러오기 실패<br>' + esc(lastError) : 'MetaTFT에서 받아오는 중…'}</div>`; return; }
  const backRow = '<div class="pg-back"><button class="back" data-act="close"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>덱 목록</button></div>';
  if (S.guide) { S.fx = null; view.innerHTML = `<div class="page guide" data-guide="${S.guide}">${backRow}${guidePage(S.guide)}</div>`; return; }
  const fx = S.fx ? ' fx-' + S.fx : ''; S.fx = null;
  const c = S.tab === 'comps' ? openComp() : null;
  const html = S.tab === 'comps' ? (c ? backRow + deckDetailPage(c) : deckListPage()) : S.tab === 'augments' ? augPage() : itemPage();
  view.innerHTML = `<div class="page${fx}">${html}</div>`;
  if (c && fx) decodeNums(view);
  if (S.tab === 'comps' && !c) bindDeckList();
  else if (S.tab === 'augments') { $('aq').addEventListener('input', (e) => { S.augQ = e.target.value; renderAugList(); }); renderAugList(); }
  else if (S.tab === 'items') {
    $('iq').addEventListener('input', (e) => {
      S.itemQ = e.target.value; S.itemUnit = null;
      const toks = tokens(S.itemQ);
      const exact = toks.length === 1 ? D.unitList.filter((u) => norm(unitInfo(u.key).n) === toks[0]) : [];
      if (exact.length === 1) openItemUnit(exact[0].key); else renderItemBody();
    });
    renderItemBody();
  }
}
function focusSearch() {
  const el = $('q') || $('aq') || $('iq') || $('pq');
  if (el) { el.focus({ preventScroll: true }); el.select(); }
}
let bootedOnce = false;
function onData(p) {
  if (p && p.queue && p.queue !== S.queue) return; // 모드를 바꾼 뒤 늦게 도착한 다른 모드 데이터
  if (S.switching) { S.lateData = p; return; } // 토글이 움직이는 중: 끝나고 그린다
  if (p && p.data) { D = p.data; reindex(); }
  lastError = (p && p.error) || null;
  const active = document.activeElement && document.activeElement.id;
  const y = $('view').scrollTop;
  mount();
  $('view').scrollTop = y;
  if (!bootedOnce && D) { bootedOnce = true; bootFx(); }
  else if (!D && lastError && document.body.classList.contains('mx-hold')) bootRelease(); // 받아오기 실패: 로딩 화면을 걷고 오류를 보여 준다
  if (active && $(active)) { const el = $(active); el.focus(); if (el.setSelectionRange) el.setSelectionRange(el.value.length, el.value.length); }
}

document.addEventListener('error', (e) => { if (e.target && e.target.tagName === 'IMG') e.target.style.visibility = 'hidden'; }, true);
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (S.mode === 'full' && S.tab === 'comps' && S.open) { S.open = null; S.fx = 'pop'; mount(); }
  else if (S.mode === 'full') setMode('compact');
  else if (S.mode === 'compact') setMode('bar');
});
$('tabs').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-tab]');
  if (!b) return;
  if (b.dataset.tab === S.tab && S.tab === 'comps' && S.open) { S.open = null; S.fx = 'pop'; } else S.fx = 'tab';
  S.tab = b.dataset.tab; mount(); $('view').scrollTop = 0; focusSearch();
});
document.body.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act; const id = el.dataset.id;
  if (act === 'mode') { setMode(id); return; }
  if (act === 'theme') { nextSkin(); return; }
  if (act === 'jump') { jumpTier(id); return; }
  if (act === 'lt-zoom') { setMode(S.mode === 'full' ? 'compact' : 'full'); return; }
  if (act === 'orb-quit') { window.api.quit(); return; }
  if (act === 'guide') { S.guide = S.mode === 'full' && S.guide === id ? null : id; if (S.mode !== 'full') setMode('full'); else mount(); $('view').scrollTop = 0; return; }
  if (act === 'queue-toggle') { switchQueue(S.queue === 1160 ? 1100 : 1160); return; }
  if (!D) return;
  if (act === 'open' || act === 'pin-open') openDeck(id);
  else if (act === 'close') { if (S.guide) { S.guide = null; mount(); $('view').scrollTop = 0; } else { S.open = null; S.fx = 'pop'; mount(); } }
  else if (act === 'gpick') { S.guideReward = Number(id) || 0; const y = $('view').scrollTop; mount(); $('view').scrollTop = y; }
  else if (act === 'copy') { const c = openComp(); if (c) copyCode(c, shownUnits(c), el); }
  else if (act === 'copy-pin') { const c = (D && id && D.comps.find((x) => x.id === id)) || pinnedComp(); if (c) { await0(window.api.copy(teamCode(c.units))); el.classList.add('done'); el.innerHTML = CHECK; setTimeout(() => { el.classList.remove('done'); el.innerHTML = COPY; }, 1800); } }
  else if (act === 'unit') selectUnit(id);
  else if (act === 'level') { S.boardLevel = id; renderBoard(true); fit(); }
  else if (act === 'plan-level') {
    const lv = Number(id); S.planLevel = S.planLevel === lv ? null : lv;
    const c = openComp(); const det = c && S.detail[c.id];
    if (det) {
      el.parentNode.querySelectorAll('button').forEach((b) => b.classList.toggle('on', Number(b.dataset.id) === S.planLevel));
      $('lv-body').innerHTML = levelPlanBody(c, det);
    }
  }
  else if (act === 'chip-add') addChip(id);
  else if (act === 'chip-del') { S.chips = S.chips.filter((n) => n !== id); renderChips(); renderCompList(); }
  else if (act === 'cwho-toggle') { S.cwho = S.cwho === 'team' ? 'me' : 'team'; S.boardLevel = 'main'; S.selUnit = null; mount(); }
  else if (act === 'use' || act === 'team') { const isTeam = act === 'team'; const off = (isTeam ? S.team : S.pinned) === id; if (isTeam) setTeam(off ? null : id); else setPinned(off ? null : id); S.pinQ = ''; const view = $('view'); const y = view.scrollTop; const topOf = () => { const p = view.querySelector('.page'); return p ? p.getBoundingClientRect().top + view.scrollTop : 0; }; const top0 = topOf(); // 목록 내용이 시작하는 자리 (스크롤과 무관하게)
    const listOnly = S.mode === 'full' && S.tab === 'comps' && !S.guide && !openComp() && !!view.querySelector('.cell.tap.deck');
    if (listOnly) { // 덱 목록에서는 목록을 다시 만들지 않는다 (그림을 전부 다시 그리느라 끊겼다): 위쪽 칸과 표시만 바꾼다
      renderNav(); renderPinned(); renderRail(); syncCut(); renderCorner();
      view.querySelectorAll('.cell.tap.deck').forEach((el) => el.classList.toggle('using', el.dataset.id === S.pinned));
    } else { mount(); view.scrollTop = y; }
    { // 위쪽 '사용 중' 칸이 생기거나 없어지면 목록이 그 높이만큼 밀린다. 스크롤로 상쇄해서 보던 자리를 그대로 두고, 상쇄가 안 되는 만큼(맨 위 근처)은 미끄러지듯 옮긴다
      const d = topOf() - top0; const page = view.querySelector('.page');
      if (d && document.body.classList.contains('over')) {
        // 맨 위에 있을 때는 스크롤로 상쇄하지 않는다: 그러면 맨 윗줄(뒤로가기 버튼 등)이 새로 생긴 칸 밑에 깔린다. 대신 내용이 미끄러져 내려온다
        const want = y < 2 ? y : y + d; view.scrollTop = Math.max(0, want);
        const rest = d - (view.scrollTop - y); // 화면에서 실제로 움직이게 되는 양
        if (page && Math.abs(rest) > 1) {
          view.classList.add('shifting');
          const an = page.animate([{ transform: 'translateY(' + (-rest) + 'px)' }, { transform: 'translateY(0)' }], { duration: 240, easing: 'cubic-bezier(.2,.8,.2,1)' });
          an.onfinish = an.oncancel = () => view.classList.remove('shifting');
        }
      }
    }
    fit(); if (!off && !isTeam && $('pq')) $('pq').focus(); }
  else if (act === 'chip') { S[el.dataset.group] = id; const y = $('view').scrollTop; mount(); $('view').scrollTop = y; }
  else if (act === 'item-unit') openItemUnit(id);
  else if (act === 'item-back') { S.itemUnit = null; S.itemDetail = null; renderItemBody(); }
  else if (act === 'sort') { S.itemSort = id; renderItemBody(); }
});
$('btn-quit').addEventListener('click', () => window.api.quit());
$('lt-close').addEventListener('click', () => window.api.quit());
$('view').addEventListener('scroll', () => { if (document.body.dataset.theme === 'metal') syncRail(); }, { passive: true });
window.api.onToggleMini(cycleMode);
window.api.onExpand(() => setMode('full'));
window.api.onData(onData);
window.api.onFocusSearch(focusSearch);
mount();
if (!D) bootFx(true); // 처음 켤 때: 데이터가 올 때까지 로딩 화면으로 덮어 둔다
// 처음 켤 때: 마지막으로 보던 모드(솔랭/더블업)의 데이터를 요청한다
window.api.setQueue(S.queue).then((p) => { if (p && (p.data || p.error)) onData(p); });

/* ---------- 덱 목록 (메탈): 마우스를 올린 덱 뒤로 번지는 빛 + 스크롤하는 동안에는 강조 끄기 ---------- */
(() => {
  const view = $('view'); if (!view) return;
  let glow = null; let cur = null; let scrollT = 0; let mx = -1; let my = -1; let hot = null;
  // 스크롤이 멈추면 마우스를 안 움직여도 그 밑의 덱을 바로 강조한다 (브라우저는 마우스가 움직여야 '올림'으로 쳐 준다)
  const setHot = (el) => { if (hot && hot !== el) hot.classList.remove('hot'); hot = el || null; if (hot) hot.classList.add('hot'); view.classList.toggle('has-hot', !!hot && hot.classList.contains('deck')); };
  // 창(패널) 오른쪽 끝을 넘어가는 빛: 패널 밖 투명한 여백에 같은 빛을 한 번 더 그려서, 패널 끝에서 잘리지 않고 밖으로 번지게 한다
  let outWrap = null; let out = null;
  // 나머지를 어둡게: 덱 수십 개의 투명도를 하나하나 바꾸면 끊긴다. 목록 전체를 덮는 어두운 막 한 장만 켜고 끈다
  let scrim = null;
  let litSec = null; // 올려 둔 덱이 속한 티어 구역 (그 머리글만 밝게 남는다)
  const hide = () => { cur = null; if (glow) glow.classList.remove('on'); if (out) out.classList.remove('on'); if (scrim) scrim.classList.remove('on'); document.body.classList.remove('deckdim'); if (litSec) { litSec.classList.remove('lit'); litSec = null; } };
  view.addEventListener('mousemove', (e) => { mx = e.clientX; my = e.clientY; }, { passive: true });
  const show = (el) => {
    if (!isMetal() || view.classList.contains('scrolling')) return;
    if (!glow || !glow.isConnected) { glow = document.createElement('i'); glow.className = 'deckglow'; view.appendChild(glow); }
    cur = el;
    const r = el.getBoundingClientRect(); const v = view.getBoundingClientRect();
    // 판이 커지는 중이어도 원래 크기 기준으로 잰다 (가운데는 같으므로 가운데에서 원래 크기만큼)
    const ow = el.offsetWidth; const oh = el.offsetHeight;
    glow.style.left = (r.left + r.width / 2 - ow / 2 - v.left + view.scrollLeft) + 'px'; glow.style.top = (r.top + r.height / 2 - oh / 2 - v.top + view.scrollTop) + 'px';
    glow.style.width = ow + 'px'; glow.style.height = oh + 'px';
    const sec = el.closest('.sec[data-tier]');
    glow.dataset.tier = el.classList.contains('mx-hero2') ? 'hero' : (sec ? sec.dataset.tier : '');
    // 1위 덱: 테두리 바깥에서 음파처럼 출렁이는 매끈한 선 두 줄
    const isHero = false; // 출렁이는 선 · 막대는 뺐다 (또렷한 테두리와 번지는 빛만 남긴다)
    if (!isHero) { if (glow.firstChild) glow.innerHTML = ''; }
    else {
      const M = 26; // 선이 출렁일 바깥 여백
      if (!glow.querySelector('svg')) glow.innerHTML = '<svg class="wv"><path class="w2"/><path class="w1"/></svg>';
      const svg = glow.querySelector('svg'); const W = r.width; const H = r.height;
      svg.setAttribute('width', W + M * 2); svg.setAttribute('height', H + M * 2); svg.style.left = svg.style.top = -M + 'px';
      const [p2, p1] = svg.querySelectorAll('path');
      const pathAt = (t, ph, amp) => {
        // 둘레를 따라 점을 찍고, 바깥쪽으로 파도만큼 밀어낸다. 모서리에서는 파도가 0이 되어 깔끔하게 이어진다
        const sides = [[0, 0, 1, 0, 0, -1, W], [W, 0, 0, 1, 1, 0, H], [W, H, -1, 0, 0, 1, W], [0, H, 0, -1, -1, 0, H]];
        let d = ''; let run = 0;
        for (const [x0, y0, dx, dy, nx, ny, len] of sides) {
          const n = Math.max(8, Math.round(len / 7));
          for (let i = 0; i < n; i++) {
            const u = i / n; const sdist = run + u * len;
            const wave = Math.sin(sdist * 0.045 - t * 3.1 + ph) * 0.55 + Math.sin(sdist * 0.11 + t * 4.3 + ph * 2) * 0.3 + Math.sin(sdist * 0.021 - t * 1.7) * 0.35;
            const off = 5 + amp * Math.sin(Math.PI * u) * (0.5 + 0.5 * wave);
            d += (d ? 'L' : 'M') + (M + x0 + dx * len * u + nx * off).toFixed(1) + ' ' + (M + y0 + dy * len * u + ny * off).toFixed(1);
          }
          run += len;
        }
        return d + 'Z';
      };
      const my = (glow.__wv = (glow.__wv || 0) + 1);
      const tick = (now) => {
        if (glow.__wv !== my || !glow.isConnected || !glow.classList.contains('on') || glow.dataset.tier !== 'hero') return;
        const t = now / 1000;
        p1.setAttribute('d', pathAt(t, 0, 15)); p2.setAttribute('d', pathAt(t * 0.8, 2.1, 21));
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }
    if (false) {
      glow.innerHTML = h;
    }
    const cp = getComputedStyle(el).clipPath; // 판의 깎인 모서리 모양을 빛도 그대로 따른다
    glow.style.setProperty('--cp', cp && cp !== 'none' ? cp : 'inset(0)');
    glow.classList.add('on');
    if (!scrim || !scrim.isConnected) { scrim = document.createElement('i'); scrim.className = 'deckscrim'; view.insertBefore(scrim, view.firstChild); }
    scrim.style.top = view.scrollTop + 'px'; scrim.style.height = view.clientHeight + 'px'; // 보이는 만큼만 덮는다 (목록 전체 크기의 막은 처음 만들 때 무겁다)
    scrim.classList.add('on');
    { const sec = el.closest('.sec'); if (sec !== litSec) { if (litSec) litSec.classList.remove('lit'); litSec = sec; if (sec) sec.classList.add('lit'); } }
    document.body.classList.add('deckdim'); // 위에 고정된 덱 칸도 같이 어두워진다
    // 빛은 밖으로 번지지 않고 판 안쪽 가장자리로 들어온다: 판 위에 같은 모양의 '안쪽 빛' 층을 얹는다
    if (!out || !out.isConnected) { out = document.createElement('i'); out.className = 'deckglow-in'; view.appendChild(out); }
    out.style.left = glow.style.left; out.style.top = glow.style.top; out.style.width = glow.style.width; out.style.height = glow.style.height;
    out.dataset.tier = glow.dataset.tier; out.style.setProperty('--cp', glow.style.getPropertyValue('--cp'));
    out.classList.add('on');
  };
  view.addEventListener('mouseover', (e) => {
    const el = e.target.closest ? e.target.closest('.cell.tap.deck, .mx-hero2.top') : null;
    if (hot && el !== hot) setHot(null);
    if (el === cur) return;
    if (el) show(el); else hide();
  });
  view.addEventListener('mouseleave', () => { mx = my = -1; setHot(null); hide(); });
  // 앱을 켠 직후, 시작 화면이 덮고 있는 동안 1위 배너의 '올린 상태'를 한 번 미리 그려 둔다.
  // 처음 올릴 때 한꺼번에 준비하느라 뚝 끊기던 것을 미리 치러 두는 것
  let warmed = false; let warmTries = 0;
  const warm = () => {
    if (warmed || ++warmTries > 60) return;
    const el = isMetal() ? view.querySelector('.mx-hero2.top') : null;
    const img = el && el.querySelector('.hx-art img');
    if (!el || !img || !img.complete) { setTimeout(warm, 120); return; }
    warmed = true;
    el.classList.add('hot'); show(el);
    requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => { if (hot !== el) el.classList.remove('hot'); if (cur === el && !el.matches(':hover')) hide(); }, 90)));
  };
  setTimeout(warm, 250);
  // 스크롤하는 동안에는 덱이 마우스 밑을 지나가도 강조하지 않는다. 멈추고 잠깐 뒤에 다시 켠다
  view.addEventListener('scroll', () => {
    if (!view.classList.contains('scrolling')) { view.classList.add('scrolling'); setHot(null); hide(); }
    clearTimeout(scrollT);
    scrollT = setTimeout(() => {
      view.classList.remove('scrolling');
      if (mx < 0 || !isMetal()) return;
      const t = document.elementFromPoint(mx, my);
      const el = t && t.closest ? t.closest('.cell.tap.deck, .mx-hero2.top') : null;
      if (el && view.contains(el)) { setHot(el); show(el); }
    }, 300); // 스크롤이 멈추고 이만큼 지나야 마우스 밑의 덱이 선택된다 (너무 바로 뜨면 정신없다)
  }, { passive: true });
})();

/* ---------- 덱 상세의 증강 검색: 이 덱에서의 증강 티어를 바로 찾아본다 ---------- */
function renderDeckAugSearch() {
  const box = $('dq-results'); const c = openComp();
  if (!box || !c) return;
  const html = S.pinQ ? pinResultsHtml(c) : '';
  box.innerHTML = html; box.hidden = !html;
}
document.addEventListener('input', (e) => { if (e.target && e.target.id === 'dq') { S.pinQ = e.target.value; renderDeckAugSearch(); } });
document.addEventListener('keydown', (e) => { if (e.target && e.target.id === 'dq' && e.key === 'Escape' && S.pinQ) { e.stopPropagation(); S.pinQ = ''; e.target.value = ''; renderDeckAugSearch(); } }, true);

/* ---------- 위쪽 잘라내기 (메탈): 사용 중인 덱이 있으면, 창 버튼 · 모드 전환 · 덱 칸만 남기고 그 높이까지 창 바탕을 잘라낸다 ---------- */
function syncCut() {
  if (!$('topgrip')) { const g = document.createElement('i'); g.id = 'topgrip'; $('shell').appendChild(g); } // 판 맨 위의 잡는 띠 (펼치기 상태)
  // 목록은 창 맨 위까지 깔리고, 위쪽 바와 사용 중인 덱 칸은 그 위에 떠 있다. 목록이 처음에 가려지지 않게 그 높이만큼만 띄운다
  const pin = $('pinned'); const shell = $('shell'); const bar = $('bar');
  const on = isMetal() && S.mode === 'full';
  document.body.classList.toggle('over', !!on);
  // 덱을 열어 보는 동안(간략화에서는 사용 중인 덱) 화면의 포인트 색을 그 덱의 티어 색으로 맞춘다
  { const dc = S.mode === 'compact' ? compactComp() : (S.mode === 'full' && S.tab === 'comps' ? openComp() : null); document.body.dataset.dtier = dc ? String(dc.tier || '') : ''; }
  document.body.classList.remove('cut');
  if (!on) return;
  // 위쪽 바는 그대로 막혀 있고, 그 아래 덱 칸이 차지하는 높이만 잰다
  const barB = bar.offsetParent ? bar.getBoundingClientRect().bottom : shell.getBoundingClientRect().top;
  const h = pin && pin.firstElementChild ? Math.max(0, pin.getBoundingClientRect().bottom - barB) : 0;
  document.body.style.setProperty('--cut-in', Math.round(h) + 'px');
}
window.addEventListener('resize', () => requestAnimationFrame(syncCut));
new ResizeObserver(() => syncCut()).observe($('pinned'));

// 오른쪽 세로 칸(버튼들이 있는 여백) 위에서 휠을 굴려도 목록이 스크롤되게 한다
$('shell').addEventListener('wheel', (e) => {
  if (S.mode !== 'full') return;
  const r = $('shell').getBoundingClientRect();
  const onRail = (e.target.closest && e.target.closest('#moderail')) || (e.target === $('shell') && e.clientX > r.right - 48);
  if (onRail) $('view').scrollTop += e.deltaY;
}, { passive: true });


// 창 옮기기: 누를 수 없는 빈 곳(판의 여백, 오른쪽 칸, 사용 중인 덱 칸, 티어 머리글, 목록 사이 틈) 어디든 잡고 끌면 창이 따라온다.
// 눌렀다 바로 떼면 원래 누르던 동작 그대로다(덱이 없을 때의 안내 칸은 눌러서 펼치기). 조금(5픽셀) 움직여야 옮기기가 시작된다
(() => {
  let press = null; let on = false; let moved = false;
  const HIT = 'input, textarea, select, a, label, [contenteditable], .tap, .hex, .qswitch, .seg, .g-chip, button:not(.pin.none), [data-act]:not(.pin.none)';
  const canGrab = (t, e) => {
    if (!t || !t.closest || !t.closest('#shell')) return false;
    if (t.closest(HIT)) return false;
    const view = $('view');
    if (t === view && e.offsetX > view.clientWidth) return false; // 목록 오른쪽의 스크롤 막대
    return true;
  };
  const stop = () => {
    if (on) { on = false; document.body.classList.remove('win-drag'); window.api.winDrag(false); }
    press = null;
  };
  document.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !canGrab(e.target, e)) return;
    press = { x: e.clientX, y: e.clientY, id: e.pointerId, el: e.target }; moved = false;
  }, true);
  document.addEventListener('pointermove', (e) => {
    if (!press || on) return;
    if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < 5) return;
    on = true; moved = true; document.body.classList.add('win-drag'); window.api.winDrag(true);
    try { press.el.setPointerCapture(press.id); } catch (_) {}
    const sel = window.getSelection && window.getSelection(); if (sel) sel.removeAllRanges();
  });
  // 끌고 난 직후의 클릭은 누른 것으로 치지 않는다 (안내 칸을 끌다 놓았는데 펼쳐지지 않게)
  document.addEventListener('click', (e) => { if (moved) { moved = false; e.stopPropagation(); e.preventDefault(); } }, true);
  document.addEventListener('pointerup', stop); document.addEventListener('pointercancel', stop);
  document.addEventListener('lostpointercapture', stop, true); window.addEventListener('blur', stop);
})();

// 덱 목록에서 '사용 중인 덱' 표시: 그 판 바로 뒤에 같은 모양의 흰 판을 깔아 테두리가 빛나 보이게 한다.
// 어두운 막(다른 덱에 올렸을 때)보다 아래에 있어서, 다른 덱을 고르면 나머지와 같이 어두워진다
(() => {
  const view = $('view'); let box = null; let raf = 0;
  const place = () => {
    raf = 0;
    const el = isMetal() ? view.querySelector('.cell.tap.deck.using') : null;
    if (!el) { if (box && box.isConnected) box.remove(); return; }
    if (!box) { box = document.createElement('i'); box.className = 'deckuse'; }
    if (box.parentNode !== view || view.firstChild !== box) view.insertBefore(box, view.firstChild);
    // 화면에 보이는 자리가 아니라 배치된 자리로 잰다: 목록이 들어올 때의 움직임(잠깐 밀려 있는 상태)에 속지 않게
    let x = 0; let y = 0; for (let n = el; n && n !== view; n = n.offsetParent) { x += n.offsetLeft; y += n.offsetTop; }
    const cp = getComputedStyle(el).clipPath;
    const st = [x + 'px', y + 'px', el.offsetWidth + 'px', el.offsetHeight + 'px', cp && cp !== 'none' ? cp : 'inset(0)'].join('|');
    if (box.dataset.st === st) return;
    box.dataset.st = st; const p = st.split('|');
    box.style.left = p[0]; box.style.top = p[1]; box.style.width = p[2]; box.style.height = p[3]; box.style.setProperty('--cp', p[4]);
  };
  const ask = () => { if (!raf) raf = requestAnimationFrame(place); };
  let later = 0; const askSoon = () => { ask(); clearTimeout(later); later = setTimeout(ask, 500); }; // 그림이 늦게 떠서 자리가 밀리는 경우까지 한 번 더 맞춘다
  new MutationObserver(askSoon).observe(view, { childList: true, subtree: true });
  view.addEventListener('load', ask, true);
  new MutationObserver(ask).observe(document.body, { attributes: true, attributeFilter: ['data-theme', 'class'] });
  new ResizeObserver(ask).observe(view);
  ask();
})();
