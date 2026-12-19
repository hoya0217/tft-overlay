// MetaTFT에서 매번 새로 받아오는 데이터 모듈.
// 시즌 이름, 패치, 덱 묶음 번호는 전부 사이트 응답에서 읽어오므로 메타/시즌이 바뀌어도 수정할 필요가 없다.
const API = 'https://api-hc.metatft.com';
const DATA = 'https://data.metatft.com';
const RANKS = 'CHALLENGER,DIAMOND,GRANDMASTER,MASTER'; // 다이아 이상만

async function getJson(url) {
  const res = await fetch(url, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}
const optional = (p) => p.catch(() => null);

const sum = (a) => a.reduce((x, y) => x + y, 0);
function placeStats(places) {
  const p = places.slice(0, 8);
  const count = sum(p);
  if (!count) return null;
  return {
    count,
    avg: p.reduce((acc, n, i) => acc + n * (i + 1), 0) / count,
    top4: (sum(p.slice(0, 4)) / count) * 100,
    win: (p[0] / count) * 100,
  };
}

// 평균 등수로 티어를 매긴다 (낮을수록 좋음).
function tierOf(avg) {
  if (avg <= 4.25) return 'S';
  if (avg <= 4.45) return 'A';
  if (avg <= 4.75) return 'B';
  if (avg <= 5.1) return 'C';
  return 'D';
}

function cleanDesc(a) {
  const cv = a.curveValues || {};
  return String(a.desc || '')
    .replace(/<TFTCurveTable[^>]*row="([^"]+)"[^>]*format="percent"[^>]*\/>/g, (_, r) =>
      cv[r] && cv[r][0] ? Math.round(cv[r][0][1] * 100) + '%' : '?')
    .replace(/<TFTCurveTable[^>]*row="([^"]+)"[^>]*\/>/g, (_, r) => (cv[r] && cv[r][0] ? String(cv[r][0][1]) : '?'))
    .replace(/<[^>]+>/g, '')
    .replace(/\s*\r?\n\s*/g, ' ')
    .trim();
}

// queue: 1100 = 솔로 랭크, 1160 = 더블업. 덱 통계와 덱 상세는 모드별로 따로 받는다.
async function loadAll(queue = 1100) {
  const compsData = await getJson(`${API}/tft-comps-api/comps_data?queue=${queue}`);
  const set = compsData.tft_set;
  const clusterId = compsData.cluster_id;

  const [stats, lookup, augTiers, compAug, unitItems, patch] = await Promise.all([
    getJson(`${API}/tft-comps-api/comps_stats?queue=${queue}&patch=current&days=3&rank=${RANKS}&permit_filter_adjustment=true`),
    getJson(`${DATA}/lookups/${set}_latest_ko_kr.json`),
    optional(getJson(`${API}/tft-stat-api/augments_tiers`)),
    optional(getJson(`${API}/tft-comps-api/comp_augment_tiers?cluster_id=${clusterId}`)),
    optional(getJson(`${API}/tft-comps-api/unit_items_processed`)),
    optional(getJson(`${API}/tft-stat-api/patch`)),
  ]);

  // ---- 이름표 ----
  const units = {};
  for (const u of lookup.units || []) {
    units[u.apiName] = {
      n: u.name,
      c: u.cost || 0,
      t: u.traits || [],
      k: String(u.characterName || u.apiName).toLowerCase(),
      code: u.code || '', // 게임 팀 구성 도우미용 코드
    };
  }
  const alias = lookup.unitAssetNames || {};
  const traits = {};
  for (const t of lookup.traits || []) traits[t.apiName] = { n: t.name };
  const items = {};
  for (const it of lookup.items || []) items[it.apiName] = { n: it.name, comp: it.composition || [] };
  const augments = {};
  for (const a of lookup.augments || []) {
    augments[a.apiName] = { n: a.name, r: a.rarity, d: cleanDesc(a), rounds: a.rounds || [], tr: a.associatedTraits || [] };
  }

  const anyName = (api) =>
    (units[api] || units[alias[api]] || traits[api] || items[api] || {}).n || api.replace(/^DA_/, '');

  // ---- 덱 ----
  const details = compsData.results.data.cluster_details || {};
  const totalRow = stats.results.find((r) => r.cluster === '');
  const total = totalRow ? totalRow.places[0] : 0;
  const comps = [];
  for (const row of stats.results) {
    const d = details[row.cluster];
    if (!d) continue;
    const s = placeStats(row.places || []);
    if (!s) continue;
    const ca = compAug && compAug.results && compAug.results[row.cluster];
    comps.push({
      id: row.cluster,
      name: (d.name || []).map((x) => anyName(x.name)).join(' '),
      units: String(d.units_string || '').split(', ').filter(Boolean),
      traits: String(d.traits_string || '').split(', ').filter(Boolean).map((t) => t.replace(/_\d+$/, '')),
      stars: d.stars || [],
      avg: s.avg,
      top4: s.top4,
      win: s.win,
      count: s.count,
      pick: total ? (s.count / total) * 100 : 0,
      tier: tierOf(s.avg),
      level: d.levelling || '',
      builds: (d.builds || []).map((b) => ({ unit: b.unit, items: b.buildName || [], avg: b.avg, pc: b.place_change })),
      augments: ca ? ca.augments || [] : [],
    });
  }
  comps.sort((a, b) => a.avg - b.avg);

  // ---- 증강 티어 ----
  let augmentTiers = [];
  try {
    augmentTiers = augTiers.content.content.tierList.map((t) => ({
      label: t.label,
      color: t.color,
      ids: t.content.filter((c) => c.type === 'augment').map((c) => c.id),
    }));
  } catch (e) { /* 증강 티어가 없으면 빈 목록 */ }

  // ---- 챔피언 목록 (아이템 통계용) ----
  const unitList = [];
  if (unitItems && unitItems.units) {
    for (const key of Object.keys(unitItems.units)) {
      const u = unitItems.units[key];
      const info = units[key] || units[alias[key]];
      if (!info || !info.c) continue;
      unitList.push({ key, avg: u.avg, top: (u.items || []).map((i) => i.itemName) });
    }
  }

  return {
    set, clusterId, queue,
    // 표본이 적으면(더블업 등) MetaTFT가 에메랄드까지 넓힌다: 실제로 쓴 범위를 기록
    rankFilter: (stats.filter_adjustment && (stats.filter_adjustment.new_rank_filter || stats.filter_adjustment.rank_filter)) || RANKS,
    rankAdjusted: !!(stats.filter_adjustment && stats.filter_adjustment.override_applied),
    patch: (patch && patch.patch) || (stats.resolved_patch && stats.resolved_patch.patch) || '',
    updated: stats.updated || Date.now(),
    fetched: Date.now(),
    sample: total,
    units, alias, traits, items, augments,
    comps, augmentTiers, unitList,
  };
}

// 챔피언 한 명의 아이템별 성적 (필요할 때만 불러온다).
async function loadUnitDetail(unitKey, queue = 1100) {
  const d = await getJson(`${API}/tft-stat-api/unit_detail?unit=${encodeURIComponent(unitKey)}&queue=${queue}`);
  const all = [0, 0, 0, 0, 0, 0, 0, 0];
  for (const lv of d.levels || []) lv.places.forEach((n, i) => { all[i] += n; });
  const base = placeStats(all) || { avg: 4.5, count: 0 };

  const itemRows = [];
  for (const it of d.items || []) {
    if (/Component/i.test(it.itemName)) continue;
    const s = placeStats(it.places || []);
    if (!s) continue;
    itemRows.push({ id: it.itemName, count: s.count, avg: s.avg, top4: s.top4, delta: s.avg - base.avg });
  }
  itemRows.sort((a, b) => b.count - a.count);
  const maxCount = itemRows.length ? itemRows[0].count : 0;
  const itemsOut = itemRows.filter((r) => r.count >= Math.max(100, maxCount * 0.01)).slice(0, 60);

  const builds = [];
  for (const b of d.builds || []) {
    const names = String(b.buildNames || '').split('|').filter(Boolean);
    if (names.length !== 3) continue;
    const s = placeStats(b.places || []);
    if (!s) continue;
    builds.push({ items: names, count: s.count, avg: s.avg, delta: s.avg - base.avg });
  }
  builds.sort((a, b) => b.count - a.count);
  const topBuilds = builds.slice(0, 25).sort((a, b) => a.avg - b.avg).slice(0, 8);

  return { unit: unitKey, baseAvg: base.avg, games: base.count, items: itemsOut, builds: topBuilds };
}

// "이 아이템을 꼈을 때 평균 등수 − 안 꼈을 때 평균 등수"로 아이템 티어를 매긴다 (−일수록 좋음).
function itemTier(delta) {
  if (delta <= -0.35) return 'S';
  if (delta <= -0.18) return 'A';
  if (delta <= -0.05) return 'B';
  if (delta <= 0.1) return 'C';
  return 'D';
}

// 덱 하나의 상세: 배치, 레벨별 구성, 리롤 구간, 챔피언별 아이템 티어.
async function loadCompDetail(compId, clusterId, queue = 1100) {
  const res = await getJson(`${API}/tft-comps-api/comp_details?comp=${encodeURIComponent(compId)}&cluster_id=${encodeURIComponent(clusterId)}&queue=${queue}`);
  const d = res.results || {};

  // 배치: 챔피언마다 가장 많이 놓인 칸을 겹치지 않게 배정
  const cand = [];
  const posUnits = (d.positioning && d.positioning.units) || {};
  for (const unit of Object.keys(posUnits)) {
    for (const p of posUnits[unit].positions || []) {
      const cell = parseInt(String(p.cell).split('_')[1], 10);
      if (cell >= 1 && cell <= 28) cand.push({ unit, cell, count: p.count });
    }
  }
  cand.sort((a, b) => b.count - a.count);
  const positions = {};
  const usedCells = new Set();
  for (const c of cand) {
    if (positions[c.unit] || usedCells.has(c.cell)) continue;
    positions[c.unit] = c.cell;
    usedCells.add(c.cell);
  }

  // 레벨별 가장 대표적인 구성
  const boards = [];
  const options = d.options || {};
  for (const lv of Object.keys(options).map(Number).filter((n) => n <= 10).sort((a, b) => a - b)) {
    const list = (options[lv] || []).slice().sort((a, b) => b.score - a.score);
    if (!list.length) continue;
    const top = list[0];
    boards.push({ level: lv, units: String(top.units_list || '').split('&').filter(Boolean), avg: top.avg, count: top.count });
  }

  // 리롤을 가장 많이 돌리는 레벨
  const rr = d.rerolls || {};
  let rerollLevel = null; let rerollMax = 0; let rerollTotal = 0;
  for (const lv of Object.keys(rr)) {
    const n = Number(lv); const v = rr[lv].rerolls || 0;
    if (n < 4 || v <= 0) continue;
    rerollTotal += v;
    if (v > rerollMax) { rerollMax = v; rerollLevel = n; }
  }

  const timing = (d.levels || []).filter((l) => l.stage).map((l) => ({ level: l.level, at: `${l.stage}-${l.round}` }));

  // 레벨별 기물 선택지: 낮은 레벨은 빠른 시작(early_options), 높은 레벨은 최종 선택지(options)
  const atOf = {};
  for (const t of timing) atOf[t.level] = t.at;
  const levelPlans = [];
  const early = d.early_options || {};
  const lvSet = new Set([...Object.keys(early), ...Object.keys(options)].map(Number));
  for (const lv of [...lvSet].filter((n) => n >= 3 && n <= 10).sort((a, b) => a - b)) {
    const useEarly = (early[lv] || []).length && !(lv >= 8 && (options[lv] || []).length);
    // 같은 기물 조합(상징만 다른 경우)은 하나로 합친다
    const merged = {};
    for (const o of useEarly ? early[lv] : options[lv] || []) {
      const key = String(o.unit_list || o.units_list || '').split('&').filter(Boolean).sort().join('&');
      const m = merged[key] || (merged[key] = { units: key, sumPlace: 0, count: 0 });
      m.sumPlace += o.avg * o.count; m.count += o.count;
    }
    const raw = Object.values(merged).map((m) => ({ units: m.units, avg: m.sumPlace / (m.count || 1), count: m.count }));
    const total = sum(raw.map((o) => o.count)) || 1;
    const top = Math.max(0, ...raw.map((o) => o.count));
    const list = raw.filter((o) => o.count >= Math.max(20, top * 0.08))
      .sort((a, b) => b.count - a.count).slice(0, 4)
      .map((o) => ({ units: String(o.units || '').split('&').filter(Boolean), avg: o.avg, pcnt: (o.count / total) * 100 }));
    if (list.length) levelPlans.push({ level: lv, kind: useEarly ? '빠른 시작' : '선택지', at: atOf[lv] || '', list });
  }
  const finalTotal = sum((d.final_levels || []).map((f) => f.count)) || 1;
  const finals = (d.final_levels || []).map((f) => ({ level: Number(f.level), avg: f.avg, pcnt: (f.count / finalTotal) * 100 }))
    .sort((a, b) => a.level - b.level);

  // 챔피언별 3성 비율
  const unitStats = {};
  for (const u of d.unit_stats || []) {
    const t3 = (u.tiers || []).find((t) => t.tier === 3);
    unitStats[u.unit] = { count: u.count, avg: u.avg, pcnt: u.pcnt * 100, star3: t3 ? t3.pcnt * 100 : 0 };
  }

  // 챔피언별 아이템 티어 (이 덱 안에서의 성적)
  const unitItems = {};
  for (const it of d.itemNames || []) {
    if (/Component/i.test(it.itemNames)) continue;
    for (const u of it.units || []) {
      const us = unitStats[u.units];
      if (!us || u.count < 50) continue;
      const rest = us.count - u.count;
      const without = rest > 20 ? (us.avg * us.count - u.avg * u.count) / rest : us.avg;
      const delta = u.avg - without;
      (unitItems[u.units] = unitItems[u.units] || []).push({
        id: it.itemNames, count: u.count, avg: u.avg, pick: (u.count / us.count) * 100, delta, tier: itemTier(delta),
      });
    }
  }
  for (const k of Object.keys(unitItems)) {
    unitItems[k] = unitItems[k].filter((r) => r.pick >= 1).sort((a, b) => a.delta - b.delta);
  }

  return {
    id: String(compId), positions, boards, timing, levelPlans, finals, unitStats, unitItems,
    rerollLevel, rerollShare: rerollTotal ? (rerollMax / rerollTotal) * 100 : 0,
  };
}

// 챔피언 전체 통계 기준 아이템 티어 (덱 안 표본이 부족할 때 사용).
async function loadUnitItemTiers(unitKey, queue = 1100) {
  const det = await loadUnitDetail(unitKey, queue);
  return det.items.map((r) => {
    const rest = det.games - r.count;
    const without = rest > 20 ? (det.baseAvg * det.games - r.avg * r.count) / rest : det.baseAvg;
    const delta = r.avg - without;
    return { id: r.id, count: r.count, avg: r.avg, pick: det.games ? (r.count / det.games) * 100 : 0, delta, tier: itemTier(delta) };
  }).filter((r) => r.pick >= 1).sort((a, b) => a.delta - b.delta);
}

// ---- 화면에서 읽은 글자 줄 → 증강 찾기 ----
const normName = (s) => String(s || '').toLowerCase().replace(/[^0-9a-z가-힣+]/g, '');
function lev(a, b) {
  const m = a.length; const n = b.length;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}
// 한 번의 증강 선택은 같은 등급(실버/골드/프리즘) 3개다.
// 이름이 비슷한 다른 등급 증강(+, II 등)을 잘못 고르지 않도록 화면에서 가장 많이 보이는 등급으로 맞추고 3개까지만 돌려준다.
function matchAugments(lines, augments, preferred) {
  const names = Object.keys(augments).map((id) => ({ id, n: normName(augments[id].n), r: augments[id].r })).filter((x) => x.n.length >= 2);
  const found = []; // 줄마다 후보 목록
  for (const raw of lines) {
    const t = normName(raw);
    if (t.length < 2 || t.length > 22) continue;
    const need = t.length <= 3 ? 1 : 0.74;
    const cands = [];
    for (const a of names) {
      if (Math.abs(a.n.length - t.length) > 2) continue;
      let sc = a.n === t ? 1 : 1 - lev(a.n, t) / Math.max(a.n.length, t.length);
      if (sc < need) continue;
      if (preferred && preferred.has(a.id)) sc += 0.001;
      cands.push({ id: a.id, r: a.r, sc });
    }
    if (!cands.length) continue;
    cands.sort((x, y) => y.sc - x.sc);
    found.push(cands.filter((c) => c.sc >= cands[0].sc - 0.12));
  }
  if (!found.length) return [];
  const votes = {};
  for (const c of found) votes[c[0].r] = (votes[c[0].r] || 0) + 1;
  const rarity = Object.keys(votes).sort((x, y) => votes[y] - votes[x])[0];
  const out = [];
  for (const c of found) {
    const pick = c.find((x) => x.r === rarity);
    if (pick && !out.includes(pick.id)) out.push(pick.id);
  }
  return out.slice(0, 3);
}

module.exports = { loadAll, loadUnitDetail, loadCompDetail, loadUnitItemTiers, matchAugments };

// `npm run check` 로 데이터가 제대로 들어오는지만 빠르게 확인.
if (require.main === module) {
  (async () => {
    const d = await loadAll();
    console.log(`시즌 ${d.set} / 패치 ${d.patch} / 덱 ${d.comps.length}개 / 증강 ${Object.keys(d.augments).length}개 / 챔피언 ${d.unitList.length}명`);
    for (const c of d.comps.slice(0, 5)) {
      console.log(` [${c.tier}] ${c.name}  평균 ${c.avg.toFixed(2)}  픽률 ${c.pick.toFixed(1)}%  증강 ${c.augments.length}  빌드 ${c.builds.length}`);
    }
    console.log(' 증강 티어:', d.augmentTiers.map((t) => `${t.label}:${t.ids.length}`).join(' '));
    const u = d.unitList[0];
    const det = await loadUnitDetail(u.key);
    const cdet = await loadCompDetail(d.comps[0].id, d.clusterId);
    console.log(' 배치:', JSON.stringify(cdet.positions));
    console.log(' 레벨별:', cdet.boards.map((b) => `${b.level}레벨 ${b.units.length}명`).join(', '), '/ 리롤', cdet.rerollLevel, `(${cdet.rerollShare.toFixed(0)}%)`, '/ 타이밍', cdet.timing.map((t) => `${t.level}@${t.at}`).join(' '));
    for (const k of Object.keys(cdet.unitItems).slice(0, 2)) console.log(' 아이템', k, cdet.unitItems[k].slice(0, 6).map((r) => `${r.tier}:${d.items[r.id] ? d.items[r.id].n : r.id}(${r.delta.toFixed(2)},${r.pick.toFixed(0)}%)`).join(' '));
    console.log(' 인식 시험:', matchAugments(['대 출 선지급', '복제', '아이템을 획득합니다', '가지 뻗기+', '판도라의 아이댐'], d.augments).map((id) => d.augments[id].n).join(' / '));
    console.log(` ${d.units[u.key] ? d.units[u.key].n : u.key}: 아이템 ${det.items.length}개, 빌드 ${det.builds.length}개, 기준 평균 ${det.baseAvg.toFixed(2)}`);
  })().catch((e) => { console.error('실패:', e.message); process.exit(1); });
}
