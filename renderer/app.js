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
  pinned: localStorage.getItem('pinned') || null, pinQ: '',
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
const boardComp = () => (S.mode === 'compact' ? pinnedComp() : openComp());
function setPinned(id) {
  S.pinned = id;
  if (id) localStorage.setItem('pinned', id); else localStorage.removeItem('pinned');
}

/* ---------- 작은 조각들 ---------- */
// 챔피언 아이콘. star: 3성 목표 표시
function av(key, opt = {}) {
  const u = unitInfo(key);
  return `<span class="av c${u.c}${opt.cls ? ' ' + opt.cls : ''}${opt.hit ? ' hit' : ''}" title="${esc(u.n)} · ${u.c}코스트"${opt.act ? ` data-act="${opt.act}" data-id="${esc(key)}"` : ''}>` +
    `<img src="${CDN}champions/${esc(u.k)}.png" alt="">${opt.star ? '<i class="st">★</i>' : ''}</span>`;
}
const itemImg = (id) => `<img class="icon" src="${CDN}items/${esc(String(id).toLowerCase())}.png" title="${esc(itemName(id))}" alt="">`;
const augImg = (id) => `<img class="icon" src="${CDN}augments/${esc(String(id).toLowerCase())}.png" alt="">`;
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
    `<div class="cell-sub">${esc(RARITY_KO[a.r] || '')}</div></div></div>`;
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
function compRow(c, hits) {
  const stars = new Set(starTargets(c));
  const p = plan(c);
  const units = c.units.slice().sort((x, y) => unitInfo(x).c - unitInfo(y).c).map((k) => av(k, { hit: hits.has(k), star: stars.has(k) })).join('');
  return `<div class="cell tap deck" data-act="open" data-id="${esc(c.id)}"><i class="tbar tb-${esc(c.tier)}"></i>
    <div class="cell-main">
      <div class="deck-top"><span class="deck-name"><span class="cell-title">${esc(c.name)}</span></span><span class="deck-num">${fmt(c.avg)}<small>등</small></span></div>
      <div class="cell-sub">${p.kind} · ${esc(p.short)}${stars.size ? ' · 3성 ' + stars.size + '명' : ''} · 픽 ${fmt(c.pick, 1)}%</div>
      <div class="avs">${units}</div>
    </div>${CHEVRON}</div>`;
}
function footnote() {
  const t = new Date(D.fetched);
  const hhmm = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
  return `<div class="footnote${lastError ? ' err' : ''}">MetaTFT · 다이아 이상 · 패치 ${esc(D.patch)} · ${hhmm} 갱신${lastError ? ' · 새로 받기 실패, 이전 데이터' : ''}</div>`;
}
function renderCompList(anim) {
  const box = $('comp-list');
  if (!box) return;
  const toks = tokens(S.q);
  let h = '';
  for (const t of TIERS) {
    const rows = [];
    for (const c of D.comps.filter((x) => x.tier === t && x.pick >= MIN_PICK).sort((x, y) => y.pick - x.pick)) {
      const hits = compMatch(c, S.chips, toks);
      if (hits) rows.push(compRow(c, hits));
    }
    if (rows.length) h += `<section class="sec${anim ? ' enter' : ''}"><div class="sec-head">${dot(t)}<span>티어</span></div><div class="stack">${rows.join('')}</div></section>`;
  }
  box.innerHTML = h ? h + footnote() : `<div class="empty">${esc([...S.chips, S.q].filter(Boolean).join(' + '))}<br>이 조합이 들어간 덱이 지금 메타에 없습니다.</div>`;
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
  return `<h1 class="large">덱</h1>
    <div class="search">${MAG}<span id="chips"></span><input type="text" id="q" placeholder="챔피언 검색" value="${esc(S.q)}"></div>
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
      note = `<div class="level-note"><span><i class="plus">+</i>${esc([...added].map((k) => unitInfo(k).n).join(', ') || '변화 없음')}</span>` +
        (out.length ? `<span><i class="minus">−</i>${esc(out.map((k) => unitInfo(k).n).join(', '))}</span>` : '') + '</div>';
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
  h += `<div class="board${anim ? ' fx' : ''}"><div class="rowcap">앞줄 · 적 쪽</div>`;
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
  return h + '<div class="rowcap">뒷줄 · 내 쪽</div></div>' + note;
}
function unitItemsHtml(det, anim) {
  const k = S.selUnit;
  if (!k) return '<div class="cap">챔피언을 누르면 어울리는 아이템이 나옵니다.</div>';
  const u = unitInfo(k);
  let rows = (det && det.unitItems[k]) || [];
  if (rows.length < 3) {
    if (S.selUnitGlobal && S.selUnitGlobal.key === k) rows = S.selUnitGlobal.rows;
    else return `<div class="group pad"><div class="cell-title">${esc(u.n)}</div><div class="cell-sub">아이템 불러오는 중…</div></div>`;
  }
  let h = `<div class="group${anim ? ' fx' : ''}"><div class="cell">${av(k, { cls: 'lg' })}<div class="cell-main"><div class="cell-title">${esc(u.n)}</div><div class="cell-sub">추천 아이템</div></div></div>`;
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
function deckDetailPage(c) {
  const det = S.detail[c.id];
  const p = plan(c);
  const targets = starTargets(c);
  const using = S.pinned === c.id;
  const timing = det && det.timing.length ? '<div class="timing">' + det.timing.map((x) => `<span><b>${x.level}</b>레벨<i>${esc(x.at)}</i></span>`).join('') + '</div>' : '';
  const builds = c.builds.map((b) => `<div class="cell">${av(b.unit, { cls: 'lg' })}<div class="cell-main"><div class="cell-title">${esc(unitInfo(b.unit).n)}</div></div><div class="icons">${b.items.map(itemImg).join('')}</div></div>`).join('');
  const augs = compAugRows(c).map((r) => augRowHtml(r.id, r.tier)).join('');
  return `<h1 class="large">${esc(c.name)}</h1>
    <div class="statline">${dot(c.tier)}<span>평균 <b>${fmt(c.avg)}</b>등</span><span>순방 <b>${fmt(c.top4, 0)}</b>%</span><span>픽 <b>${fmt(c.pick, 1)}</b>%</span></div>
    <button class="copybtn" data-act="copy" data-id="${esc(c.id)}">${COPY}<span>팀 코드 복사</span></button>
    <div class="cap center">복사한 뒤 게임의 팀 구성 도우미에서 붙여넣으세요. 아래 배치에서 레벨을 고르면 그 구성으로 복사됩니다.</div>
    <div class="sec-label">운영</div>
    <div class="group pad"><div class="plan"><span class="kind">${p.kind}</span>${p.long}</div>${timing}</div>
    <div class="sec-label">3성 목표</div>
    <div class="group">${targets.length ? targets.map((k) => `<div class="cell">${av(k, { cls: 'lg', star: true })}<div class="cell-main"><div class="cell-title">${esc(unitInfo(k).n)}</div></div>` +
      (det && det.unitStats[k] ? `<span class="trail">${fmt(det.unitStats[k].star3, 0)}%가 3성</span>` : '') + '</div>').join('')
      : '<div class="cell"><div class="cell-sub">3성을 노리지 않는 덱입니다. 전부 2성으로 맞추세요.</div></div>'}</div>
    ${targets.length ? '<div class="cap">나머지 챔피언은 2성이면 충분합니다.</div>' : ''}
    <div class="sec-label">배치</div>
    <div id="board-wrap">${boardHtml(c, det, false)}</div>
    <div id="unit-items">${unitItemsHtml(det, false)}</div>
    ${builds ? `<div class="sec-label">핵심 아이템</div><div class="group">${builds}</div>` : ''}
    ${augs ? `<div class="sec-label">추천 증강</div><div class="group">${augs}</div>` : ''}
    <button class="primary${using ? ' off' : ''}" data-act="use" data-id="${esc(c.id)}">${using ? '사용 해제' : '이 덱 사용'}</button>
    <div class="cap center">사용하면 위쪽에 증강 검색이 생깁니다.</div>`;
}
function renderBoard(anim) {
  const c = boardComp(); if (!c || !$('board-wrap')) return;
  $('board-wrap').innerHTML = boardHtml(c, S.detail[c.id], anim);
}
function renderUnitItems(anim) {
  const c = boardComp(); if (!c || !$('unit-items')) return;
  $('unit-items').innerHTML = unitItemsHtml(S.detail[c.id], anim);
}
async function loadDetail(id) {
  if (S.detail[id]) return;
  try { S.detail[id] = await window.api.compDetail(id); delete S.detailErr[id]; } catch (e) { S.detailErr[id] = true; }
  if (S.mode === 'compact') { if (S.pinned === id) { renderCompact(); fit(); } }
  else if (S.open === id && S.tab === 'comps') { const y = $('view').scrollTop; S.fx = null; mount(); $('view').scrollTop = y; }
}
async function selectUnit(key) {
  S.selUnit = S.selUnit === key ? null : key;
  renderBoard(false); renderUnitItems(true); fit();
  if (!S.selUnit) return;
  const bc = boardComp(); const det = bc && S.detail[bc.id];
  if (det && (det.unitItems[key] || []).length >= 3) return;
  try { S.selUnitGlobal = { key, rows: await window.api.unitItemTiers(key) }; } catch (e) { S.selUnitGlobal = { key, rows: [] }; }
  if (S.selUnit === key) { renderUnitItems(true); fit(); }
}
function openDeck(id) {
  S.tab = 'comps'; S.open = id; S.boardLevel = 'main'; S.selUnit = null; S.fx = 'push';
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
  return rows.slice(0, 6).map((r, i) => augRowHtml(r.id, r.tier, (r.why ? `<span class="why">${r.why}</span>` : '') + (i === 0 && rows.length > 1 ? '<span class="best">추천</span>' : ''))).join('');
}
function renderPinResults() {
  const c = pinnedComp(); const box = $('pin-results');
  if (!c || !box) return;
  box.innerHTML = pinResultsHtml(c);
  fit();
}
function renderPinned() {
  const c = pinnedComp();
  const host = $('pinned');
  if (!c) { host.innerHTML = ''; return; }
  // 같은 덱이면 입력창을 다시 만들지 않는다 (입력 중 포커스 유지)
  if (!host.firstElementChild || host.firstElementChild.dataset.id !== c.id) {
    host.innerHTML = `<div class="group pin" data-id="${esc(c.id)}"><div class="cell">${dot(c.tier)}<div class="cell-main"><div class="cell-title">${esc(c.name)}</div><div class="cell-sub">사용 중</div></div>` +
      `<button class="iconbtn" data-act="copy-pin" data-id="${esc(c.id)}" title="팀 코드 복사">${COPY}</button><button class="link" data-act="pin-open" data-id="${esc(c.id)}">보기</button><button class="link" data-act="use" data-id="${esc(c.id)}">해제</button></div>` +
      `<div class="cell"><div class="search inset">${MAG}<input type="text" id="pq" placeholder="증강 이름으로 이 덱 티어 보기" value="${esc(S.pinQ)}"></div></div><div id="pin-results"></div></div>`;
    $('pq').addEventListener('input', (e) => { S.pinQ = e.target.value; renderPinResults(); });
    $('pq').addEventListener('keydown', (e) => { if (e.key === 'Escape' && S.pinQ) { e.stopPropagation(); S.pinQ = ''; e.target.value = ''; renderPinResults(); } });
  }
  renderPinResults();
}

/* ---------- 틀 ---------- */
// 창 크기 3단계: 전체 → 간략화(증강 검색 + 레벨별 배치도 + 챔피언 아이템) → 최소화(바만)
const MODE_W = { compact: 520, bar: 440 };
function modeHeight() {
  const base = $('bar').offsetHeight + 72 + 8; // 72 = 유리판 바깥 그림자 여백 위아래
  if (S.mode === 'bar') return base;
  const inner = $('compact-inner');
  return base + $('pinned').offsetHeight + (inner ? inner.offsetHeight + 12 : 0);
}
function fit() { if (S.mode !== 'full') window.api.setMini(true, modeHeight(), MODE_W[S.mode]); }
function renderCompact() {
  const c = pinnedComp(); const host = $('compact');
  if (!c || S.mode !== 'compact') { host.innerHTML = ''; return; }
  const det = S.detail[c.id];
  host.innerHTML = '<div id="compact-inner"><div id="board-wrap">' + boardHtml(c, det, false) + '</div><div id="unit-items">' + unitItemsHtml(det, false) + '</div></div>';
}
function setMode(mode) {
  if (mode === 'compact' && !pinnedComp()) mode = 'bar'; // 사용 중인 덱이 없으면 간략화할 내용이 없다
  const was = S.mode;
  if (mode !== was && (mode === 'compact' || was === 'compact') && S.open !== S.pinned) { S.boardLevel = 'main'; S.selUnit = null; }
  S.mode = mode;
  document.body.classList.toggle('mini', mode !== 'full');
  document.body.classList.toggle('mode-compact', mode === 'compact');
  document.body.classList.toggle('mode-bar', mode === 'bar');
  if (mode === 'full') { window.api.setMini(false); mount(); $('view').scrollTop = 0; focusSearch(); return; }
  window.api.setMini(true, modeHeight(), MODE_W[mode]); // 폭부터 맞춘 뒤, 그 폭에서 다시 높이를 잰다
  mount();
  setTimeout(fit, 120); setTimeout(fit, 400);
  if (mode === 'compact' && $('pq')) $('pq').focus();
}
function cycleMode() { setMode(S.mode === 'full' ? 'compact' : S.mode === 'compact' ? 'bar' : 'full'); }
function renderNav() {
  const c = pinnedComp();
  const back = S.mode === 'full' && S.tab === 'comps' && S.open;
  $('nav').innerHTML = back ? '<button class="back" data-act="close"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>덱</button>'
    : S.mode === 'bar' ? '<span class="appname">' + (c ? dot(c.tier) + '<b>' + esc(c.name) + '</b>' : '롤토체스') + '</span>'
    : S.mode === 'compact' ? '<span class="appname">간략화</span>' : '';
  const b = (mode, label, title) => '<button class="txt" data-act="mode" data-id="' + mode + '" title="' + title + '">' + label + '</button>';
  const toCompact = c ? b('compact', '간략화', '증강 검색과 배치도만 보기') : '';
  const toBar = b('bar', '최소화', '바만 남기기');
  const toFull = b('full', '펼치기', '전체 화면으로');
  $('mode-btns').innerHTML = S.mode === 'full' ? toCompact + toBar : S.mode === 'compact' ? toBar + toFull : toCompact + toFull;
}
function mount() {
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === S.tab));
  $('tabs').dataset.i = String(['comps', 'augments', 'items'].indexOf(S.tab));
  renderNav(); renderPinned();
  const view = $('view');
  if (S.mode === 'compact') {
    // 같은 배치판이 두 군데 생기지 않게 전체 화면 내용은 비우고, 간략화 칸에만 그린다
    view.innerHTML = '';
    const pc = pinnedComp();
    if (!pc) { setMode('bar'); return; }
    renderCompact(); loadDetail(pc.id); fit();
    return;
  }
  $('compact').innerHTML = '';
  if (!D) { view.innerHTML = `<div class="empty">${lastError ? '불러오기 실패<br>' + esc(lastError) : 'MetaTFT에서 받아오는 중…'}</div>`; return; }
  const fx = S.fx ? ' fx-' + S.fx : ''; S.fx = null;
  const c = S.tab === 'comps' ? openComp() : null;
  const html = S.tab === 'comps' ? (c ? deckDetailPage(c) : deckListPage()) : S.tab === 'augments' ? augPage() : itemPage();
  view.innerHTML = `<div class="page${fx}">${html}</div>`;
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
function onData(p) {
  if (p && p.data) { D = p.data; reindex(); }
  lastError = (p && p.error) || null;
  const active = document.activeElement && document.activeElement.id;
  const y = $('view').scrollTop;
  mount();
  $('view').scrollTop = y;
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
  if (!D) return;
  if (act === 'open' || act === 'pin-open') openDeck(id);
  else if (act === 'close') { S.open = null; S.fx = 'pop'; mount(); }
  else if (act === 'copy') { const c = openComp(); if (c) copyCode(c, shownUnits(c), el); }
  else if (act === 'copy-pin') { const c = pinnedComp(); if (c) { await0(window.api.copy(teamCode(c.units))); el.classList.add('done'); el.innerHTML = CHECK; setTimeout(() => { el.classList.remove('done'); el.innerHTML = COPY; }, 1800); } }
  else if (act === 'unit') selectUnit(id);
  else if (act === 'level') { S.boardLevel = id; renderBoard(true); fit(); }
  else if (act === 'chip-add') addChip(id);
  else if (act === 'chip-del') { S.chips = S.chips.filter((n) => n !== id); renderChips(); renderCompList(); }
  else if (act === 'use') { const off = S.pinned === id; setPinned(off ? null : id); S.pinQ = ''; const y = $('view').scrollTop; mount(); $('view').scrollTop = y; fit(); if (!off && $('pq')) $('pq').focus(); }
  else if (act === 'chip') { S[el.dataset.group] = id; const y = $('view').scrollTop; mount(); $('view').scrollTop = y; }
  else if (act === 'item-unit') openItemUnit(id);
  else if (act === 'item-back') { S.itemUnit = null; S.itemDetail = null; renderItemBody(); }
  else if (act === 'sort') { S.itemSort = id; renderItemBody(); }
});
$('btn-quit').addEventListener('click', () => window.api.quit());
window.api.onToggleMini(cycleMode);
window.api.onExpand(() => setMode('full'));
window.api.onData(onData);
window.api.onFocusSearch(focusSearch);
mount();
window.api.getData().then((p) => { if (p && (p.data || p.error)) onData(p); });
