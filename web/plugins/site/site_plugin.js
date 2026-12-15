// 상권 분석 (SitePlugin 웹판) - 데스크탑 LotCAD SitePlugin 과 같은 규칙 · 같은 점수.
//
//   site            패널 열기 (리본 '플러그인' 탭 상권 분석 단추도 같다)
//
// 흐름 (패널 세 탭):
//   찾기    주소 (예: 역삼동 737 3층) → 필지 고르기 (또는 장면에서 고른 건물) → 반경 → 주변 고객 → 고객 체크 → 후보지로 저장
//   가게    할 가게 글 (인테리어 배치의 설정표) · 경쟁으로 셀 업종 · 고객 성별 · 연령대 → 분석 (배치 · 경쟁 가게 · 주민)
//   후보지  순위 · 이유 · 가중치 · 보고서 (HTML, 인쇄하면 PDF) · 내보내기 / 가져오기 (데스크탑 site_candidates.json 과 같은 모양)
// 자료는 지도 칸 (api.geo - docs/geo_tiles.md) 에서 그때그때 받는다. 장면에는 건물 (geo) · 반경 원 · 후보지 기둥 · 가상 배치 가구를 놓는다.
// 후보지 목록 · 설정은 이 브라우저 (localStorage) 에 남는다.

import * as S from './site_core.js';
import * as IL from './interior_layout.js';
import { reportHtml } from './site_report.js';

export const abiVersion = 1;
export const name = 'SitePlugin';

const LS_CANDS = 'lotcad.site.candidates', LS_SETTINGS = 'lotcad.site.settings';
let api = null, panel = null;
const ui = {};
// 시험 · 콘솔이 본다
export const state = { settings: null, around: null, parcels: [], places: [], anchor: null, floorInfo: null, busy: '', log: [], tables: null, pop: null };

// ── 저장 ───────────────────────────────────────────────────────────────────
export function loadCandidates() {
    try {
        const v = JSON.parse(localStorage.getItem(LS_CANDS) || 'null');
        return S.sortCandidates(v && Array.isArray(v.candidates) ? v.candidates : []);
    } catch (e) { return []; }
}
export function saveCandidates(cands) { localStorage.setItem(LS_CANDS, JSON.stringify({ version: 1, candidates: cands }, null, 1)); }
function loadSettings() {
    try { return S.settingsFromJson(JSON.parse(localStorage.getItem(LS_SETTINGS) || 'null')); } catch (e) { return S.defaultSettings(); }
}
function saveSettings() { localStorage.setItem(LS_SETTINGS, JSON.stringify(S.settingsToJson(state.settings), null, 1)); }

function say(text) {
    state.log.push(text);
    if (state.log.length > 200) state.log.shift();
    if (api) api.log(text);
    if (ui.status) ui.status.textContent = text.split('\n')[0];
}
function tables() {
    if (!state.tables) { state.tables = new S.Tables(api.geo); state.pop = new S.Population(state.tables); }
    return state.tables;
}
async function busy(what, fn) {
    if (state.busy) { say(`[상권] ${state.busy} 중입니다 - 끝나면 다시`); return null; }
    state.busy = what;
    refresh();
    try { return await fn(); }
    catch (e) { say(`[상권] ${what} 실패: ${e && e.message ? e.message : e}`); return null; }
    finally { state.busy = ''; refresh(); }
}

// ── 주소 → 필지 ────────────────────────────────────────────────────────────
export function search(text) {
    return busy('주소 찾기', async () => {
        const [area, rest] = S.takeArea(text);   // "85㎡" · "30평" - 건물 자료에 없을 때 가상 상자 크기
        const q = S.parseAddressQuery(rest);
        state.parcels = [];
        state.places = [];
        state.floorInfo = q.floor > 0 && !q.basement ? { floor: q.floor, total: q.totalFloors, concept: q.concept } : null;
        if (q.concept) { state.settings.concept = q.concept; saveSettings(); }
        const r = await S.searchAddress(tables(), q);
        // 건물 자료에 없는 지번(새로 지은 건물) - 상가정보의 그 주소 가게 자리로 (데스크탑 startShopPlaceSearch)
        if (!r.parcels.length && q.jibun && r.dongs && r.dongs.length && await shopPlaceSearch(q, r, area)) return r;
        if (r.error) { say('[주소] ' + r.error); return r; }
        state.parcels = r.parcels;
        say(`[주소] 필지 ${r.parcels.length}${r.truncated ? '개 이상' : '개'}` + (r.truncated ? ' - 시·구·동을 더 적으면 좁혀집니다' : ''));
        if (r.parcels.length === 1) await pickParcelNow(0);
        return r;
    });
}
async function pickParcelNow(i) {
    const p = state.parcels[i];
    if (!p) return null;
    state.anchor = S.anchorOfParcel(p);
    state.around = null;
    if (state.floorInfo) state.floorInfo.floors = state.anchor.floors;
    say('[주소] ' + state.anchor.label);
    if (ui.map && ui.map.checked) {
        await raiseMap(state.anchor.lat, state.anchor.lon, Math.max(500, state.settingsRadius || 500) + 100);
        focus(state.anchor.a1s, state.anchor.lat, state.anchor.lon);
    }
    return state.anchor;
}
export function pickParcel(i) { return busy('필지 고르기', () => pickParcelNow(i)); }

// ── 건물 자료에 없는 주소 → 상가정보 가게 자리 → 가상 상자 (site_plugin.cpp startShopPlaceSearch · adoptPlace · showVirtualSite) ──
async function shopPlaceSearch(q, r, area) {
    say(`[주소] 건물 자료에 없습니다 (${(q.san ? '산' : '') + q.jibun}) — 상가정보에서 그 주소의 가게를 찾는 중…`);
    let places = await S.findShopPlaces(api.geo, tables(), r.dongs, r.rest, q.jibun, q.san);
    let note = '';
    if (!places.length) {   // 그 지번이 상가정보에도 없으면 본번이 같은 이웃 지번(406-6 → 406-5 …) 중 부번이 가장 가까운 자리
        const subOf = j => { const d = j.lastIndexOf('-'); return d < 0 ? 0 : parseInt(j.slice(d + 1), 10) || 0; };
        const want = subOf(q.jibun);
        let best = -1, near = null;
        for (const p of await S.findShopPlaces(api.geo, tables(), r.dongs, r.rest, q.jibun, q.san, true)) {
            const gap = Math.abs(subOf(p.address.slice(p.address.lastIndexOf(' ') + 1)) - want);
            if (best < 0 || gap < best || (gap === best && p.shops > near.shops)) { best = gap; near = p; }
        }
        if (near) {
            const nearAddr = near.address, asked = (q.san ? '산' : '') + q.jibun, nearJibun = nearAddr.slice(nearAddr.lastIndexOf(' ') + 1);
            near = { ...near, address: nearAddr.slice(0, nearAddr.lastIndexOf(' ') + 1) + asked, building: '' };
            note = `${asked} 은 상가정보에도 없어 본번이 같은 옆 지번 ${nearJibun} 가게 자리(가게 ${near.shops}곳, 상가정보 ${near.month})로 대신합니다 — 실제 자리와 수십 m 다를 수 있습니다: ${near.address}`;
            places = [near];
        }
    }
    if (!places.length) return false;
    if (places.length === 1) { await adoptPlace(places[0], note, area, q); return true; }
    state.places = places.slice(0, 20).map(p => ({ place: p, area, q }));   // 여럿이면 패널에서 고른다
    say(`[주소] 건물 자료에는 없고 상가정보에 같은 주소가 ${state.places.length}곳:` +
        state.places.map((e, i) => `\n  ${i + 1}) ${e.place.address}${e.place.building ? ' · ' + e.place.building : ''} (가게 ${e.place.shops}곳)`).join(''));
    return true;
}
export function pickPlace(i) {
    const e = state.places[i];
    if (!e) return Promise.resolve(null);
    state.places = [];
    return busy('가게 자리 고르기', () => adoptPlace(e.place, '', e.area, e.q));
}
async function adoptPlace(p, note, area, q) {
    const vs = S.vsiteOf(p, area, Math.max(1, p.maxFloor, q.floor || 0, q.totalFloors || 0));
    const m2 = area > 0 ? area : S.DEFAULT_UNIT_M2;
    say('[주소] 건물 자료(건물통합정보)에 없는 건물입니다 — 새로 지어 아직 자료에 없을 수 있습니다.\n  ' +
        (note || `상가정보 ${p.month} 에 그 주소 가게가 ${p.shops}곳 있어 그 자리로 대신합니다: ${vs.label}`) +
        p.samples.map(s => '\n    ' + s).join('') +
        `\n  가상 상자 ${S.withCommas(m2)} m²` + (area > 0 ? '(적은 전용면적)' : '(전용면적을 몰라 100 m² 가정 — 주소 뒤에 85㎡·30평처럼 적으면 그 크기)') +
        ` · ${vs.floors}층 — 실제 건물 모양이 아닙니다`);
    const [lon, lat] = S.to4326(vs.x, vs.y);
    state.anchor = { a1s: [vs.key], a1: vs.key, label: vs.label + ' (가상 상자)', floors: vs.floors, lat, lon, pnu: '', virtual: vs };
    state.around = null;
    if (state.floorInfo) state.floorInfo.floors = vs.floors;
    if (ui.map && ui.map.checked) {
        await raiseMap(lat, lon, Math.max(500, state.settingsRadius || 500) + 100);
        drawVirtual(vs);
        focus([vs.key], lat, lon);
    }
    return state.anchor;
}

// 장면에서 고른 건물 (geo · SHP 로 세운 건물의 확장 데이터 SHP A1 …) 로
function shpAttrs(o) {
    const xs = o && o.xdata && o.xdata.SHP;
    if (!Array.isArray(xs)) return null;
    const a = {};
    for (let i = 0; i + 1 < xs.length; i += 2) a[String(xs[i].s)] = xs[i + 1].s === undefined ? String(xs[i + 1].r ?? '') : String(xs[i + 1].s);
    return a.A1 ? a : null;
}
export function fromSelection() {
    return busy('고른 건물', async () => {
        const ids = api.selection() || [];
        const rows = [];
        for (const id of ids) {
            const o = api.object(id), a = shpAttrs(o);
            if (!a) continue;
            const c = o.bounds ? o.bounds.center : o.transform.position;
            const ll = api.geo.fromDrawing(c[0], c[1]);
            rows.push({ a1: a.A1, pnu: a.A2 || '', dong: a.A4 || '', jibun: (a.A6 === '2' ? '산' : '') + (a.A5 || ''), name: a.A24 || '', block: a.A25 || '',
                        floors: Math.trunc(parseFloat(a.A26) || 0), lat: ll ? ll[0] : 0, lon: ll ? ll[1] : 0 });
        }
        if (!rows.length) { say('[주변] 중심 건물을 먼저 고르세요 - 주소로 찾거나 지도 건물을 클릭'); return null; }
        state.parcels = [{ pnu: rows[0].pnu, dong: rows[0].dong, jibun: rows[0].jibun, rows, label: '' }];
        state.floorInfo = null;
        return pickParcelNow(0);
    });
}

// ── 주변 고객 ──────────────────────────────────────────────────────────────
// 중심 = 중심 건물들 레코드 상자의 합 (locateBuildings)
async function centreOf(anchor) {
    if (anchor.virtual) return [anchor.virtual.x, anchor.virtual.y];   // 가상 상자 가운데 (데스크탑 g_around vx · vy)
    const geo = api.geo;
    const want = new Set(anchor.a1s);
    const res = await geo.query({ layer: 'buildings', lat: anchor.lat, lon: anchor.lon, radius: 300, rule: 'any', fields: S.BUILDING_FIELDS });
    let box = null;
    for (const f of res.features) {
        if (!want.has(String(f.attrs.A1 ?? ''))) continue;
        const b = S.featureRings5186(f).box;
        box = box ? [Math.min(box[0], b[0]), Math.min(box[1], b[1]), Math.max(box[2], b[2]), Math.max(box[3], b[3])] : b;
    }
    if (!box) { const [x, y] = S.lonLatTo5186(anchor.lon, anchor.lat); box = [x, y, x, y]; }
    return [0.5 * (box[0] + box[2]), 0.5 * (box[1] + box[3])];
}
export function around(radius) {
    return busy('주변 고객', async () => {
        if (!state.anchor) { say('[주변] 중심 건물을 먼저 고르세요 - 주소로 찾거나 장면 건물을 고르고 [고른 건물로]'); return null; }
        const r = radius > 0 ? radius : 500;
        const t0 = performance.now();
        const centre = await centreOf(state.anchor);
        const within = await S.buildingsWithin(api.geo, centre[0], centre[1], r);
        const sc = S.scanCustomers(within.buildings, state.anchor.a1s, 20);
        state.around = { label: state.anchor.label, a1s: state.anchor.a1s, radius: r, centre, floors: state.anchor.floors, lat: state.anchor.lat, lon: state.anchor.lon, virtual: state.anchor.virtual || null,
                         list: sc.list, picked: sc.list.map(() => true), officeArea: sc.officeArea, buildings: sc.buildings, uses: sc.uses, bigCorps: sc.bigCorps, kinds: sc.kinds };
        const corp = sc.bigCorps.map(([g, n]) => g + (n > 1 ? ' ' + n : '')).join(' · ');
        let s = `[주변] ${state.anchor.label} · 반경 ${Math.trunc(r)} m · 건물 ${S.withCommas(sc.buildings)}동 · ${S.fmt1((performance.now() - t0) / 1000)}초`;
        s += '\n  용도(연면적 순):' + sc.uses.slice(0, 6).map(([u, [n, a]]) => `\n    ${u} ${n}동 · ${S.withCommas(a)} m²`).join('');
        s += `\n  업무시설 연면적 ${S.withCommas(sc.officeArea)} m² → 추정 근무 인원 약 ${S.withCommas(sc.officeArea / 15)}명 (가정: 15 m²에 1명)`;
        s += corp ? `\n  주변 대기업 ${sc.bigCorps.reduce((n, g) => n + g[1], 0)}곳 (건물 이름 기준): ${corp}` : '\n  주변 대기업: 건물 이름으로는 못 찾았습니다(세 든 회사는 자료에 없음)';
        say(s);
        drawRing('_', state.around.centre, r, [0.95, 0.75, 0.2]);
        return state.around;
    });
}
export function saveCandidate(pick) {
    const ar = state.around;
    if (!ar) { say('[주변] 주변 고객을 먼저 찾으세요'); return null; }
    const idx = pick || ar.picked.map((on, i) => (on ? i : -1)).filter(i => i >= 0);
    if (!idx.length) { say('[주변] 고객을 고르지 않았습니다(저장 안 함)'); return null; }
    const cands = loadCandidates();
    let letter = '';
    for (const c of cands) if (ar.a1s[0] && c.a1 === ar.a1s[0]) letter = c.letter;
    if (!letter) letter = S.nextSiteLetter(cands);
    const v = S.candidateJson(ar, idx, letter, state.floorInfo && state.floorInfo.floor > 0
        ? { floor: state.floorInfo.floor, floors: state.floorInfo.floors || ar.floors, concept: '', summary: '' } : null);
    if (ar.virtual) { v.address = ar.virtual.label; v.virtual = S.vsiteJson(ar.virtual); }   // 데스크탑: 상자 정보는 후보지 "virtual" 에
    v.lat = ar.lat;   // 웹: 지도 칸을 받을 자리 (데스크탑은 centre 를 경위도로 바꿔 쓴다 - 없어도 된다)
    v.lon = ar.lon;
    const at = cands.findIndex(c => c.letter === letter);
    if (at >= 0) cands[at] = v; else cands.push(v);
    saveCandidates(S.sortCandidates(cands));
    say(`[주변] 후보지 ${letter} — ${S.addressWithFloor(v)} · 고객 ${idx.length}곳 · 추정 ${S.withCommas(v.people)}명 — 후보지 목록에 ${at >= 0 ? '고침' : '더함'}`);
    removeMarks('_');
    drawRing(letter, ar.centre, ar.radius, colorOf(letter));
    ui.tab = 'sites';
    return v;
}

// ── 분석 (startAnalysis · finishAnalysis) ─────────────────────────────────────
// 후보지 하나의 그 층 배치 - 가게 글 설정표 + 후보지 custom + 고정 가구(pins). 분석과 '보기'(장면에 가구가 없을 때)가 같이 쓴다
async function layoutCandidate(c, prog) {
    const it = IL.cloneProgram(prog);
    S.withCustom(it, c.custom);
    const floor = Math.max(1, Math.trunc(typeof c.floor === 'number' ? c.floor : 1));
    const cx = Array.isArray(c.centre) ? +c.centre[0] : 0, cy = Array.isArray(c.centre) ? +c.centre[1] : 0;
    const b = c.virtual ? S.virtualBuilding(S.vsiteFrom(c.virtual)) : cx ? await S.buildingByA1(api.geo, c.a1, cx, cy) : null;
    let fp = null, raw = null;
    if (b) {
        fp = IL.layoutFloor(S.shapeRings(b.rings), it);
        if (fp.ok) raw = IL.clonePlan(fp);
        const pf = c.custom && c.custom.pins ? c.custom.pins[String(floor)] : null;
        if (fp.ok && pf) IL.applyPins(fp, IL.pinsFromJson(pf), it.hasHall ? it.hallUnit.name : '');
    }
    return { it, floor, b, fp, raw };
}
export function analyze(only) {
    return busy('분석', async () => {
        tables();
        const cands = loadCandidates();
        if (!cands.length) { say('[가게] 후보지가 없습니다 — 주소로 찾고 주변 고객을 골라 저장하면 생깁니다'); return null; }
        const st = state.settings;
        const prog = IL.parseConcept(st.concept);
        const classes = S.competitorClassesFor(prog, st);
        const lines = [];
        let hadShops = true;
        for (const c of cands) {
            if (only && c.letter !== only) continue;
            if (!c.a1) continue;
            const radius = typeof c.radius === 'number' ? c.radius : 500;
            const cx = Array.isArray(c.centre) ? +c.centre[0] : 0, cy = Array.isArray(c.centre) ? +c.centre[1] : 0;
            // 배치
            const { it, floor, b, fp, raw } = await layoutCandidate(c, prog);
            let line = `  ${c.letter} ${floor}층: `;
            if (fp && fp.ok) { c.store = S.storeJson(it, floor, fp, raw, IL.planToJson); line += fp.summary; }
            else { delete c.store; line += '배치 못 함 — ' + (b ? fp.error : '건물 윤곽을 못 찾음'); }
            // 경쟁 가게
            let comp = null;
            if (classes.length && cx) {
                try { comp = await S.countCompetitors(api.geo, classes, cx, cy, radius, 10); }
                catch (e) { hadShops = false; comp = null; }
            }
            if (comp && comp.ok) {
                c.competition = S.competitionJson(comp, classes, radius);
                line += ' · 경쟁 ' + classes.map(cc => cc.label + ' ' + (comp.counts.get(cc.cls) || 0)).join(' · ');
            } else delete c.competition;
            // 주민 몫 - 없거나 반경이 바뀌었으면
            if (cx && (!c.residents || Math.abs((+c.residents.radius || 0) - radius) > 0.5)) {
                try {
                    const within = await S.buildingsWithin(api.geo, cx, cy, radius);
                    c.residents = S.residentsJson(await S.scanResidents(tables(), within.buildings), radius);
                } catch (e) { line += ' · 주민 못 셈(' + e.message + ')'; }
            }
            lines.push(line);
            if (b && fp && fp.ok) await placeInterior(c, b, fp, floor).catch(e => say('[가게] 가구를 못 놓음: ' + e.message));
        }
        saveCandidates(cands);
        await state.pop.ensure(S.populationCodesOf(cands));
        say(`[가게] ${prog.concept} — 후보지 ${lines.length}곳에 배치·경쟁 가게를 셌습니다\n` + lines.join('\n'));
        if (!classes.length) say('  (경쟁으로 셀 업종을 모릅니다 — 업종 칸에 적으세요, 예: 치킨 · 편의점 · 국밥 · 입시학원)');
        else if (!hadShops) say('  경쟁 가게 자료(상가정보 칸)를 못 받았습니다');
        state.compLabels = classes.map(cc => cc.label).join(' · ');
        ui.tab = 'sites';
        return cands;
    });
}
export async function ranked() {
    const cands = loadCandidates();
    tables();
    await state.pop.ensure(S.populationCodesOf(cands));
    return { cands, ranks: S.rankCandidates(cands, state.settings, S.makeScorer(state.pop)) };
}
export async function reportText() {
    const { cands } = await ranked();
    return reportHtml(cands, state.settings, state.pop);
}
export async function openReport() {
    const html = await reportText();
    if (!html) { say('[보고서] 후보지가 없습니다 — 주변 고객을 골라 저장하세요'); return null; }
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
    const w = window.open(url, '_blank');
    if (!w) {   // 팝업이 막히면 내려받기
        const a = document.createElement('a');
        a.href = url;
        a.download = '상권_비교_보고서.html';
        a.click();
    }
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    say('[보고서] 열었습니다 (인쇄하면 PDF)');
    return html;
}
export function removeCandidate(letter) {
    const cands = loadCandidates().filter(c => c.letter !== letter);
    saveCandidates(cands);
    removeMarks(letter);
    if (view.letter === letter) { cutOff(); view.letter = ''; }
    say(`[후보지] ${letter} 를 뺐습니다`);
}

// ── 장면 ───────────────────────────────────────────────────────────────────
const PALETTE = [[0.16, 0.38, 0.75], [0.85, 0.33, 0.20], [0.20, 0.62, 0.35], [0.62, 0.30, 0.70], [0.90, 0.60, 0.10], [0.10, 0.60, 0.65]];
function colorOf(letter) { return PALETTE[(letter.charCodeAt(0) - 65 + PALETTE.length * 10) % PALETTE.length]; }
async function raiseMap(lat, lon, radius) {
    try {
        const s = await api.geo.build(lat, lon, radius);
        say(`[지도] 건물 ${s.made}동 세움${s.existing ? ` (이미 있음 ${s.existing})` : ''}`);
    } catch (e) { say('[지도] ' + e.message); }
    try {
        const n = await drawRoads(lat, lon, radius);
        if (n.km > 0) say(`[지도] 도로 ${n.km.toFixed(1)} km (${n.meshes}덩이)`);
    } catch (e) { say('[지도] 도로 - ' + e.message); }
}
// ── 도로 (데스크탑 site_plugin.cpp 도로 띠 · roads.cpp 종류) ──────────────────────
// 오픈스트리트맵 도로 타일(roads)을 종류마다 폭·색 다른 띠로 땅에 깐다 - 큰길일수록 조금 위·밝게.
// 종류마다 메시 하나(점 6만 개 넘으면 나눔), 딱지 sitemark {letter:'', kind:'road', cls}. 터널은 뺀다.
// 같은 자리를 여러 번 세워도(후보지마다 raiseMap) 이미 깐 선분은 다시 깔지 않는다 - 장면에 도로가 하나도 없으면 기억을 비운다.
const ROAD_W = [22, 16, 13, 10, 6, 4, 1.8];
// 데스크탑 색(0.78,0.64,0.36 … 0.30,0.36,0.33)은 웹의 어두운 배경 · 위에서 비추는 빛에서 골목이 바닥에 묻혀 안 보인다 - 같은 차례로 밝게
const ROAD_COL = [[1.00, 0.82, 0.45], [0.95, 0.92, 0.82], [0.88, 0.88, 0.86], [0.80, 0.80, 0.80], [0.70, 0.71, 0.73], [0.60, 0.61, 0.64], [0.55, 0.66, 0.58]];
function roadClass(fclass) {
    const f = String(fclass || '').replace(/_link$/, '');
    if (f === 'motorway' || f === 'trunk') return 0;
    if (f === 'primary') return 1;
    if (f === 'secondary') return 2;
    if (f === 'tertiary') return 3;
    if (f === 'residential' || f === 'unclassified' || f === 'living_street' || f === 'road') return 4;
    if (f === 'service') return 5;
    if (f === 'pedestrian' || f === 'footway' || f === 'path' || f === 'steps' || f === 'cycleway' || f === 'bridleway' || f.startsWith('track')) return 6;
    return -1;
}
function roadMaxClass(r) { return r <= 3500 ? 6 : r <= 7000 ? 4 : r <= 15000 ? 3 : r <= 40000 ? 2 : 1; }
function roadWidthScale(r) { return Math.max(1, r / 2500); }
const roadSeen = new Set();
async function drawRoads(lat, lon, radius) {
    ensureOrigin(lat, lon);
    const c = api.geo.toDrawing(lat, lon);
    if (!c) return { km: 0, meshes: 0 };
    if (!marks('').some(t => t.data.kind === 'road')) roadSeen.clear();
    const q = await api.geo.query({ layer: 'roads', lat, lon, radius, rule: 'any', fields: ['fclass', 'tunnel', 'osm_id'], drawing: true });
    const maxCls = roadMaxClass(radius), cut = radius * radius;
    const byCls = [[], [], [], [], [], [], []];
    for (const f of q.features || []) {
        const cls = roadClass(f.attrs.fclass);
        if (cls < 0 || cls > maxCls || f.attrs.tunnel === 'T') continue;
        byCls[cls].push(f);
    }
    let km = 0, meshes = 0;
    const made = [];
    api.transaction('상권 도로', () => {
        for (let cls = 6; cls >= 0; --cls) {
            const hw = ROAD_W[cls] * roadWidthScale(radius) / 2, z = 0.05 + (6 - cls) * 0.04;   // 겹치는 곳에서 큰길이 위
            let pos = [], idx = [];
            const flush = () => {
                if (!idx.length) return;
                const id = api.createMesh({ positions: pos, indices: idx, color: ROAD_COL[cls] });
                if (id >= 0) { api.setTag(id, 'sitemark', { letter: '', kind: 'road', cls }); made.push(id); ++meshes; }
                pos = []; idx = [];
            };
            // 이어진 선분들(run)은 꺾인 곳을 맞댄 띠 하나로 - 선분마다 따로 깐 사각형이면 엔진 모서리 선(모서리 보기)이
            // 선분 끝마다 길을 가로질러 그어진다. 띠면 길 양쪽 가장자리와 띠 끝만 선이 된다.
            const strip = run => {
                const n = run.length / 2;
                if (n < 2) return;
                const d = [];
                for (let k = 0; k + 1 < n; ++k) {
                    const dx = run[2 * k + 2] - run[2 * k], dy = run[2 * k + 3] - run[2 * k + 1], L = Math.hypot(dx, dy);
                    d.push(dx / L, dy / L);
                }
                const b0 = pos.length / 3;
                for (let i = 0; i < n; ++i) {
                    let x = run[2 * i], y = run[2 * i + 1], ox, oy;
                    if (i === 0 || i === n - 1) {   // 끝 - 반 폭 늘려 꺾인 곳 · 만나는 길 틈을 메운다 (데스크탑과 같다)
                        const k = i === 0 ? 0 : n - 2, ux = d[2 * k], uy = d[2 * k + 1], s = i === 0 ? -hw : hw;
                        x += ux * s; y += uy * s; ox = -uy * hw; oy = ux * hw;
                    } else {   // 꺾인 곳 - 두 법선의 가운데로, 길이는 폭이 같게 (날카로우면 2배로 자른다)
                        const n0x = -d[2 * i - 1], n0y = d[2 * i - 2], n1x = -d[2 * i + 1], n1y = d[2 * i];
                        let mx = n0x + n1x, my = n0y + n1y;
                        const ml = Math.hypot(mx, my);
                        if (ml < 1e-6) { mx = n1x; my = n1y; } else { mx /= ml; my /= ml; }
                        const s = hw / Math.max(0.5, mx * n1x + my * n1y);
                        ox = mx * s; oy = my * s;
                    }
                    pos.push(x + ox, y + oy, z, x - ox, y - oy, z);
                    if (i) { const a = b0 + 2 * (i - 1); idx.push(a, a + 1, a + 3, a, a + 3, a + 2); }
                }
                if (pos.length / 3 > 60000) flush();
            };
            for (const f of byCls[cls]) {
                for (const p of f.xy || []) {
                    let run = [];
                    for (let i = 2; i + 1 < p.length; i += 2) {
                        const ax = run.length ? run[run.length - 2] : p[i - 2], ay = run.length ? run[run.length - 1] : p[i - 1], bx = p[i], by = p[i + 1];
                        const L = Math.hypot(bx - ax, by - ay);
                        if (L < 0.05) continue;   // 너무 짧은 선분은 다음 점에 붙인다
                        const mx = (ax + bx) / 2 - c[0], my = (ay + by) / 2 - c[1];
                        const key = [ax, ay, bx, by].map(v => v.toFixed(1)).join(',');
                        if (mx * mx + my * my > cut || roadSeen.has(key)) { strip(run); run = []; continue; }   // 원 밖 · 이미 깐 조각은 뺀다
                        roadSeen.add(key);
                        km += L / 1000;
                        if (!run.length) run.push(ax, ay);
                        run.push(bx, by);
                    }
                    strip(run);
                }
            }
            flush();
        }
        // 도면층 "도로" (데스크탑과 같은 이름) - 레이어 창에서 끄고 켤 수 있다
        if (made.length) {
            api.command('-layer n 도로');
            api.actions([{ type: 'edit_selected', op: 'set', ids: made, key: 'layer', value: '도로' }, { type: 'edit_selected', op: 'deselect' }]);
        }
    });
    return { km, meshes };
}
// 장면에서 A1 들의 건물 (도면 점 (x, y) 둘레 r m 안만 열어 본다)
function sceneBuildings(a1s, lat, lon, r = 150) {
    const near = api.geo.toDrawing(lat, lon), want = new Set(a1s), ids = [];
    if (!near) return ids;
    const sc = api.scene(50000);
    for (const o of (sc && sc.objects) || []) {
        if (!o.center || Math.hypot(o.center[0] - near[0], o.center[1] - near[1]) > r) continue;
        const a = shpAttrs(api.object(o.id));
        if (a && want.has(a.A1)) ids.push(o.id);
    }
    return ids;
}
// 고르고 비스듬히 다가가기 (데스크탑 selectAndFocus) - 건물이 장면에 없으면 후보지 기둥으로
export function focus(a1s, lat, lon, letter) {
    cutOff();   // 건물 전체를 보러 가면 위층 잘라 보기는 푼다
    let ids = sceneBuildings(a1s, lat, lon);
    if (!ids.length) ids = vsiteIds(a1s);   // 건물 자료에 없는 주소 - 가상 상자
    if (!ids.length && letter) ids = marks(letter).filter(t => t.data.kind === 'pin').map(t => t.id);
    if (!ids.length) return 0;
    api.actions([{ type: 'view_control', op: 'iso' }]);
    api.select(ids);
    api.command('zoom o');
    return ids.length;
}
// ── 그 층 배치로 다가가기 + 위층 잘라 보기 (데스크탑 focusCandidate · applyCut) ─────────
// 층 배치는 그 위 층들(건물 한 덩어리 돌출)과 이웃 건물에 가려 안 보인다. 가구에 맞춰 등각으로 다가간 뒤
// 엔진 단면(Z 평면)을 그 층 바닥 + 2.7 m 에 걸어 위를 잘라 낸다 - 숨기지 않으니 건물 벽·이웃 건물은 같은 높이에서 잘려 둘레에 남는다.
// 단면은 엔진에 하나라 내가 건 것만 푼다(view.cutOn) - 사용자가 section 명령으로 건 단면은 이 기능을 켜지 않으면 건드리지 않는다.
const CUT_ABOVE = 2.7;   // 칸막이 벽 2.4 m 가 통째로 보이게 그 조금 위 (데스크탑 kCutAbove 2700 mm)
const view = { cut: true, cutOn: false, letter: '', lowPins: [] };
function cutOff() {
    if (!view.cutOn || !api) return;
    view.cutOn = false;
    api.command('section off');
    api.command('section arrows on');
    for (const id of view.lowPins) if (api.object(id)) api.replaceMesh(id, pinShape(PIN_H));   // 잘라 보는 동안 낮춘 후보지 기둥을 되돌린다
    view.lowPins = [];
}
function interiorIds(letter) { return marks(letter).filter(t => t.data.kind === 'interior').map(t => t.id); }
// 그 후보지 가구로 - 놓인 가구가 없으면 0. 줌은 가게 구획(가구·방·벽)에만 맞춘다 - 층 전체 바닥판(사용 가능 영역)까지 담으면
// 큰 건물(강남파이낸스센터 88 × 72 m)에서 24 × 12 m 구획이 화면 구석에 작게 남는다
export function focusInterior(letter) {
    const tags = marks(letter).filter(t => t.data.kind === 'interior');
    if (!tags.length) return 0;
    const ids = tags.map(t => t.id);
    let zoomIds = tags.filter(t => !t.data.plate).map(t => t.id);
    if (!zoomIds.length) zoomIds = ids;
    let floorZ = Infinity;
    for (const id of ids) { const o = api.object(id); if (o && o.bounds) floorZ = Math.min(floorZ, o.bounds.min[2]); }
    view.letter = letter;
    api.actions([{ type: 'view_control', op: 'iso' }]);
    api.select(zoomIds);
    api.command('zoom o');
    api.actions([{ type: 'edit_selected', op: 'deselect' }]);   // 노란 선택 테두리가 가구를 덮지 않게
    if (view.cut && Number.isFinite(floorZ)) {
        api.command('section arrows off');
        api.command(`section plane z ${(floorZ - 0.05 + CUT_ABOVE).toFixed(2)}`);   // 가구는 바닥 0.05 m 위에서 시작
        view.cutOn = true;
        // 후보지 기둥(5 × 5 m)은 건물 가운데에 서서 잘린 층의 가구를 가린다 - 잘라 보는 동안만 그 층 바닥 아래로 낮춘다.
        // (숨기기는 못 쓴다 - 엔진 액션은 숨은 객체를 대상에서 빼서 다시 보이게도 지우지도 못한다)
        for (const t of marks(letter)) {
            if (t.data.kind !== 'pin') continue;
            api.replaceMesh(t.id, pinShape(Math.max(0.1, floorZ - 0.15)));
            if (!view.lowPins.includes(t.id)) view.lowPins.push(t.id);
        }
    } else cutOff();
    return ids.length;
}
function ensureOrigin(lat, lon) { if (!api.geo.origin()) api.geo.setOrigin(lat, lon); }
// 5186 점들 → 도면 m
function toDrawing5186(pts) {
    const flat = [];
    for (const [x, y] of pts) { const [lon, lat] = S.to4326(x, y); flat.push(lon, lat); }
    return api.geo.toDrawingMany(flat);
}
function marks(letter) {
    return (api.tagged() || []).filter(t => t.type === 'sitemark' && t.data && (letter === undefined || t.data.letter === letter));
}
// 장면 표시 수 {ring, pin, interior} (시험)
export function sceneMarks(letter) {
    const n = { ring: 0, pin: 0, interior: 0 };
    for (const t of marks(letter)) if (t.data.kind in n) n[t.data.kind] += 1;
    return n;
}
// 장면 도로 [{id, cls}] (시험)
export function sceneRoads() { return marks('').filter(t => t.data.kind === 'road').map(t => { const o = api.object(t.id); return { id: t.id, cls: t.data.cls, layer: o ? o.layer : '' }; }); }
export function removeMarks(letter) {
    const ids = marks(letter).map(t => t.id);
    if (ids.length) api.actions([{ type: 'edit_selected', op: 'delete', ids }]);
}
// 후보지 기둥 - 5 × 5 m, 높이 H (객체 자리 = 후보지 가운데 바닥)
const PIN_H = 60;
function pinShape(H) {
    const s = 2.5;
    return { positions: [-s, -s, 0, s, -s, 0, s, s, 0, -s, s, 0, -s, -s, H, s, -s, H, s, s, H, -s, s, H],
             indices: [0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7, 4, 5, 6, 4, 6, 7] };
}
function drawRing(letter, centre, r, color) {
    const [lon, lat] = S.to4326(centre[0], centre[1]);
    ensureOrigin(lat, lon);
    const c = api.geo.toDrawing(lat, lon);
    if (!c) return;
    removeMarksOfKind(letter, 'ring');   // 원 · 기둥만 - 그 층 가구는 그대로 둔다
    removeMarksOfKind(letter, 'pin');
    const w = Math.max(1.5, r * 0.008) * (state.settings.ringWidth > 0 ? state.settings.ringWidth : 0.4), n = 128, z = 0.3;
    const pos = [], idx = [];
    for (let i = 0; i < n; ++i) {
        const t = (i / n) * Math.PI * 2, cs = Math.cos(t), sn = Math.sin(t);
        pos.push((r - w / 2) * cs, (r - w / 2) * sn, z, (r + w / 2) * cs, (r + w / 2) * sn, z);
        const a = 2 * i, b = 2 * ((i + 1) % n);
        idx.push(a, a + 1, b + 1, a, b + 1, b);
    }
    api.transaction('상권 반경', () => {
        const ring = api.createMesh({ positions: pos, indices: idx, color, position: [c[0], c[1], 0] });
        if (ring >= 0) api.setTag(ring, 'sitemark', { letter, kind: 'ring' });
        if (letter !== '_') {   // 기둥 - 후보지 자리
            const pin = api.createMesh({ ...pinShape(PIN_H), color, position: [c[0], c[1], 0] });
            if (pin >= 0) api.setTag(pin, 'sitemark', { letter, kind: 'pin' });
        }
    });
}
// 가상 배치 가구를 그 층 높이에 (색마다 메시 하나) - 건물은 반투명으로
async function placeInterior(c, b, fp, floor) {
    const [lon, lat] = S.to4326(b.cx, b.cy);
    ensureOrigin(lat, lon);
    const floors = Math.max(1, b.floors || c.floors || 1);
    const H = b.height > 0 && b.height <= floors * 8 + 10 ? b.height : floors * 3.3;
    const floorH = H / floors, z0 = (Math.min(floor, floors) - 1) * floorH + 0.05;
    const groups = new Map();
    for (const box of fp.boxes) {
        if (box.cat === 'text') continue;
        const key = [box.color.r, box.color.g, box.color.b].map(v => v.toFixed(3)).join(',');
        if (!groups.has(key)) groups.set(key, { color: [box.color.r, box.color.g, box.color.b], boxes: [] });
        groups.get(key).boxes.push(box);
    }
    removeMarksOfKind(c.letter, 'interior');
    api.transaction('상권 가상 배치', () => {
        for (const g of groups.values()) {
            const pos = [], idx = [];
            for (const bx of g.boxes) {
                const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([su, sv]) => IL.toFile(fp, bx.u + su * bx.w / 2, bx.v + sv * bx.d / 2));
                const d = toDrawing5186(corners);
                if (!d) return;
                const zb = z0 + (bx.z0 || 0), zt = zb + Math.max(0.02, Math.min(bx.h || 0.02, floorH - 0.1));
                const base = pos.length / 3;
                for (let k = 0; k < 4; ++k) pos.push(d[2 * k], d[2 * k + 1], zb);
                for (let k = 0; k < 4; ++k) pos.push(d[2 * k], d[2 * k + 1], zt);
                const q = [0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7, 4, 5, 6, 4, 6, 7, 0, 3, 2, 0, 2, 1];
                for (const v of q) idx.push(base + v);
            }
            if (!pos.length) continue;
            const id = api.createMesh({ positions: pos, indices: idx, color: g.color });
            // 층 전체 바닥판(사용 가능 영역)만 든 메시는 plate - '보기' 줌에서 뺀다
            const plate = g.boxes.every(bx => bx.cat === 'floor' && bx.label === '사용 가능 영역');
            if (id >= 0) api.setTag(id, 'sitemark', plate ? { letter: c.letter, kind: 'interior', floor, plate: true } : { letter: c.letter, kind: 'interior', floor });
        }
    });
    // 그 건물은 반투명 (장면에 있으면)
    const ids = S.isVirtualKey(c.a1) ? vsiteIds([c.a1]) : sceneBuildings([c.a1], lat, lon, 80);
    if (ids.length) api.actions([{ type: 'edit_selected', op: 'set', ids, key: 'opacity', value: 0.3 }, { type: 'edit_selected', op: 'deselect' }]);
}
// 가상 상자 (데스크탑 placeVirtualSite - 주황 반투명 상자, 층수 × 3.5 m). 딱지 sitemark kind 'vsite', letter '' · key
function vsiteIds(keys) {
    const want = new Set(keys);
    return (api.tagged() || []).filter(t => t.type === 'sitemark' && t.data && t.data.kind === 'vsite' && want.has(t.data.key)).map(t => t.id);
}
function drawVirtual(vs) {
    const old = vsiteIds([vs.key]);
    if (old.length) return old[0];
    const [lon, lat] = S.to4326(vs.x, vs.y);
    ensureOrigin(lat, lon);
    const x0 = vs.x - vs.w / 2, x1 = vs.x + vs.w / 2, y0 = vs.y - vs.d / 2, y1 = vs.y + vs.d / 2;
    const d = toDrawing5186([[x0, y0], [x1, y0], [x1, y1], [x0, y1]]);
    if (!d) return -1;
    const H = vs.floors * S.VIRTUAL_FLOOR_M, P = [];
    for (let k = 0; k < 4; ++k) P.push(d[2 * k], d[2 * k + 1], 0);
    for (let k = 0; k < 4; ++k) P.push(d[2 * k], d[2 * k + 1], H);
    const I = [0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7, 4, 5, 6, 4, 6, 7, 0, 3, 2, 0, 2, 1];
    let id = -1;
    api.transaction('상권 가상 상자', () => {
        id = api.createMesh({ positions: P, indices: I, color: [0.95, 0.55, 0.15] });
        if (id >= 0) api.setTag(id, 'sitemark', { letter: '', kind: 'vsite', key: vs.key, label: vs.label });
    });
    if (id >= 0) api.actions([{ type: 'edit_selected', op: 'set', ids: [id], key: 'opacity', value: 0.6 }, { type: 'edit_selected', op: 'deselect' }]);
    return id;
}
function removeMarksOfKind(letter, kind) {
    const ids = marks(letter).filter(t => t.data.kind === kind).map(t => t.id);
    if (ids.length) api.actions([{ type: 'edit_selected', op: 'delete', ids }]);
}

// ── 패널 ───────────────────────────────────────────────────────────────────
function el(tag, text, css, attrs) {
    const e = document.createElement(tag);
    if (text) e.textContent = text;
    if (css) e.style.cssText = css;
    if (attrs) for (const k of Object.keys(attrs)) e.setAttribute(k, attrs[k]);
    return e;
}
const INPUT = 'background:#1e1e1e;color:#ddd;border:1px solid #555;padding:2px 4px;min-width:0;box-sizing:border-box';
const BTN = 'background:#3a3d41;color:#ddd;border:1px solid #555;padding:2px 8px;cursor:pointer';
function button(text, key, fn, css) {
    const b = el('button', text, BTN + (css ? ';' + css : ''), { 'data-site': key });
    b.addEventListener('click', fn);
    return b;
}
function row(...kids) { const r = el('div', '', 'display:flex;align-items:center;gap:6px;margin:3px 0'); kids.forEach(k => r.appendChild(k)); return r; }

function openPanel() {
    if (panel) { panel.show(); refresh(); return; }
    // 도킹 패널: 탭을 끌어 왼쪽 / 오른쪽 도크에 붙이거나 띄운다 (폭은 도크 · 창을 따른다, 띄우면 340)
    panel = api.addPanel('상권 분석', 'right', 340);
    ui.tabs = el('div', '', 'display:flex;gap:2px;margin-bottom:6px');
    for (const [k, t] of [['find', '① 찾기'], ['store', '② 가게'], ['sites', '③ 후보지']]) {
        const b = button(t, 'tab-' + k, () => { ui.tab = k; refresh(); }, 'flex:1');
        ui.tabs.appendChild(b);
    }
    ui.body = el('div');
    ui.status = el('div', '', 'margin-top:6px;opacity:.75;font-size:11px;white-space:pre-wrap', { 'data-site': 'status' });
    panel.appendChild(ui.tabs);
    panel.appendChild(ui.body);
    panel.appendChild(ui.status);
    if (!ui.tab) ui.tab = loadCandidates().length ? 'sites' : 'find';
    refresh();
}

function refresh() {
    if (!panel || !ui.body) return;
    for (const b of ui.tabs.children) b.style.background = b.getAttribute('data-site') === 'tab-' + ui.tab ? '#0e639c' : '#3a3d41';
    ui.body.textContent = '';
    if (state.busy) ui.body.appendChild(el('div', `${state.busy} 중…`, 'color:#e0c060;margin-bottom:4px', { 'data-site': 'busy' }));
    if (ui.tab === 'find') findTab(ui.body);
    else if (ui.tab === 'store') storeTab(ui.body);
    else sitesTab(ui.body);
}

function findTab(box) {
    const addr = el('input', '', INPUT + ';flex:1', { 'data-site': 'addr', placeholder: '예: 역삼동 737 3층 필라테스' });
    addr.value = ui.addr || '';
    addr.addEventListener('input', () => { ui.addr = addr.value; });
    addr.addEventListener('keydown', e => { if (e.key === 'Enter') search(addr.value); });
    box.appendChild(row(addr, button('찾기', 'search', () => search(addr.value))));
    const map = el('input', '', '', { type: 'checkbox', 'data-site': 'map' });
    map.checked = ui.map ? ui.map.checked : true;
    ui.map = map;
    const lab = el('label', '', 'display:flex;align-items:center;gap:4px;font-size:11px');
    lab.appendChild(map);
    lab.appendChild(document.createTextNode('장면에 지도 건물 세우기'));
    box.appendChild(row(lab, button('고른 건물로', 'fromsel', () => fromSelection())));
    if (state.places.length) {   // 건물 자료에 없고 상가정보에 같은 주소가 여럿
        box.appendChild(el('div', '상가정보의 가게 자리를 고르세요 (건물 자료에 없음 - 가상 상자):', 'margin-top:4px'));
        state.places.forEach((e, i) => {
            const p = e.place;
            box.appendChild(button(`${i + 1}) ${p.address}${p.building ? ' · ' + p.building : ''} (가게 ${p.shops}곳)`, 'place-' + i, () => pickPlace(i),
                                   'display:block;width:100%;text-align:left;margin:2px 0;white-space:normal'));
        });
    }
    if (state.parcels.length > 1 || (state.parcels.length && !state.anchor)) {
        box.appendChild(el('div', '필지를 고르세요:', 'margin-top:4px'));
        state.parcels.forEach((p, i) => {
            const b = button(`${i + 1}) ${p.label}`, 'parcel-' + i, () => pickParcel(i), 'display:block;width:100%;text-align:left;margin:2px 0;white-space:normal');
            if (state.anchor && state.anchor.pnu === p.pnu) b.style.background = '#0e639c';
            box.appendChild(b);
        });
    }
    if (state.anchor) box.appendChild(el('div', '중심: ' + state.anchor.label + (state.floorInfo ? ` · ${state.floorInfo.floor}층` : ''), 'margin:6px 0;color:#9cdcfe', { 'data-site': 'anchor' }));
    const rad = el('input', '', INPUT + ';width:70px', { 'data-site': 'radius', type: 'number', step: '50', min: '50' });
    rad.value = String(state.settingsRadius || 500);
    rad.addEventListener('change', () => { state.settingsRadius = Math.max(50, +rad.value || 500); });
    box.appendChild(row(el('span', '반경 m'), rad, button('주변 고객', 'around', () => around(Math.max(50, +rad.value || 500)))));
    const ar = state.around;
    if (!ar) return;
    const sum = `건물 ${S.withCommas(ar.buildings)}동 · 업무시설 ${S.withCommas(ar.officeArea)} m² · ` + ar.kinds.map(([k, n]) => k + ' ' + n).join(' · ');
    box.appendChild(el('div', sum, 'font-size:11px;opacity:.85;margin:4px 0', { 'data-site': 'around-sum' }));
    if (!ar.list.length) { box.appendChild(el('div', '고객 후보(청사·대기업·연구소·병원·대형 사업장·이름 있는 업무시설)가 없습니다 — 반경을 넓혀 보세요', 'opacity:.8')); return; }
    const list = el('div', '', 'max-height:260px;overflow-y:auto;border:1px solid #444;padding:2px', { 'data-site': 'customers' });
    ar.list.forEach((c, i) => {
        const cb = el('input', '', '', { type: 'checkbox', 'data-site': 'cust-' + i });
        cb.checked = ar.picked[i];
        cb.addEventListener('change', () => { ar.picked[i] = cb.checked; });
        const l = el('label', '', 'display:flex;gap:4px;align-items:baseline;font-size:11px;margin:1px 0');
        l.appendChild(cb);
        l.appendChild(el('span', `${c.kind} · ${c.name} · ${S.withCommas(c.dist)} m · 약 ${S.withCommas(c.people)}명`));
        list.appendChild(l);
    });
    box.appendChild(list);
    box.appendChild(row(button('후보지로 저장', 'save', () => { saveCandidate(); refresh(); }, 'flex:1;background:#0e639c')));
}

function storeTab(box) {
    const st = state.settings;
    box.appendChild(el('div', '할 가게 (모든 후보지에 같이 · 인테리어 배치 설정표)', 'font-size:11px;opacity:.8'));
    const ta = el('textarea', '', INPUT + ';width:100%;height:54px;resize:vertical', { 'data-site': 'concept' });
    ta.value = st.concept;
    ta.addEventListener('change', () => { if (ta.value.trim()) { st.concept = ta.value.trim(); saveSettings(); refresh(); } });
    box.appendChild(ta);
    const prog = IL.parseConcept(st.concept);
    const parts = [];
    if (prog.hasHall) parts.push('홀 ' + prog.hallUnit.name + (prog.hallWant > 0 ? ' ' + prog.hallWant : ' 들어가는 만큼'));
    for (const r of prog.rooms) parts.push(r.label + ' ' + r.count);
    if (prog.lounge) parts.push('라운지');
    if (prog.kitchen > 0) parts.push('주방 ' + S.lround(prog.kitchen * 100) + ' %');
    parts.push(prog.counter.name);
    box.appendChild(el('div', '설정표(낱말 표): ' + parts.join(' · '), 'font-size:11px;color:#9cdcfe;margin:2px 0', { 'data-site': 'program' }));
    const ind = el('input', '', INPUT + ';flex:1', { 'data-site': 'industry', placeholder: '비우면 가게 글에서 알아봄' });
    ind.value = st.industry;
    const choices = el('div', '', 'display:flex;flex-wrap:wrap;gap:3px;margin:2px 0');
    const setInd = v => { st.industry = v; saveSettings(); refresh(); };
    ind.addEventListener('keydown', e => {
        if (e.key !== 'Enter') return;
        const w = ind.value.trim();
        if (!w) { setInd(''); return; }
        const m = S.matchIndustry(w);
        if (m.length && m[0].sure) { setInd(m[0].cls); return; }
        choices.textContent = '';
        if (!m.length) { choices.appendChild(el('span', '맞는 업종이 없습니다', 'opacity:.7')); return; }
        m.slice(0, 8).forEach((x, i) => choices.appendChild(button(`${x.cls} (${S.withCommas(x.n)})`, 'ind-' + i, () => setInd(x.cls), 'font-size:11px;padding:1px 4px')));
    });
    box.appendChild(row(el('span', '경쟁 업종'), ind));
    box.appendChild(choices);
    const cls = S.competitorClassesFor(prog, st);
    box.appendChild(el('div', '경쟁으로 셀 것: ' + (cls.length ? cls.map(c => c.label).join(' · ') : '(모름 — 업종을 적으세요)'), 'font-size:11px;opacity:.85', { 'data-site': 'classes' }));
    const sex = el('select', '', INPUT, { 'data-site': 'sex' });
    ['남녀', '남성', '여성'].forEach((t, i) => { const o = el('option', t); o.value = String(i); sex.appendChild(o); });
    sex.value = String(st.audience.sex);
    const a0 = el('input', '', INPUT + ';width:46px', { type: 'number', 'data-site': 'age-min' }), a1 = el('input', '', INPUT + ';width:46px', { type: 'number', 'data-site': 'age-max' });
    a0.value = String(st.audience.ageMin);
    a1.value = String(st.audience.ageMax);
    const setAud = () => {
        st.audience.sex = Math.min(2, Math.max(0, +sex.value | 0));
        st.audience.ageMin = Math.min(100, Math.max(0, +a0.value | 0));
        st.audience.ageMax = Math.min(110, Math.max(st.audience.ageMin, +a1.value | 0));
        saveSettings();
    };
    [sex, a0, a1].forEach(e => e.addEventListener('change', setAud));
    box.appendChild(row(el('span', '고객'), sex, a0, el('span', '~'), a1, el('span', '세')));
    box.appendChild(row(button('분석 (배치 · 경쟁 · 주민)', 'analyze', () => analyze(), 'flex:1;background:#0e639c')));
}

function sitesTab(box) {
    const st = state.settings;
    const cands = loadCandidates();
    if (!cands.length) { box.appendChild(el('div', '후보지가 없습니다 — ① 찾기에서 주변 고객을 골라 저장하세요', 'opacity:.8')); }
    const list = el('div', '', '', { 'data-site': 'ranked' });
    box.appendChild(list);
    if (cands.length) {
        ranked().then(({ cands: cs, ranks }) => {
            list.textContent = '';
            ranks.forEach((r, k) => {
                const c = cs[r.index];
                const card = el('div', '', `border:1px solid #444;padding:4px;margin:3px 0;${k === 0 ? 'background:#1f2a3a' : ''}`, { 'data-site': 'cand-' + c.letter });
                const head = el('div', '', 'display:flex;align-items:center;gap:6px');
                head.appendChild(el('b', `${k + 1}위 ${c.letter}`, 'min-width:44px'));
                head.appendChild(el('span', S.addressWithFloor(c), 'flex:1;font-size:11px'));
                head.appendChild(el('b', S.withCommas(r.score) + '점', '', { 'data-site': 'score-' + c.letter }));
                card.appendChild(head);
                const bar = el('div', '', 'height:4px;background:#333;margin:2px 0');
                bar.appendChild(el('div', '', `height:4px;width:${Math.max(0, Math.min(100, r.score))}%;background:#3794ff`));
                card.appendChild(bar);
                card.appendChild(el('div', r.reason, 'font-size:11px;opacity:.85'));
                const facts = `표적 ${S.withCommas(r.targetPeople)}명 · 경쟁 ${r.compCount < 0 ? '-' : r.compCount} · 걸어서 ${Math.trunc(r.walk + 0.5)}분` +
                              (c.store ? ' · ' + c.store.summary : '');
                card.appendChild(el('div', facts, 'font-size:11px;color:#9cdcfe'));
                const rm = button('빼기', 'remove-' + c.letter, () => {
                    if (ui.confirmRm !== c.letter) { ui.confirmRm = c.letter; rm.textContent = '한 번 더 누르면 뺌'; return; }
                    ui.confirmRm = '';
                    removeCandidate(c.letter);
                    refresh();
                }, 'font-size:11px;padding:0 6px');
                const go = button('보기', 'view-' + c.letter, () => viewCandidate(c), 'font-size:11px;padding:0 6px');
                card.appendChild(row(go, rm));
                list.appendChild(card);
            });
        }).catch(e => { list.textContent = '순위를 못 셈: ' + e.message; });
    }
    // 위층 잘라 보기 - '보기' 가 그 층 바닥 위 2.7 m 부터 위를 자른다 (끄면 바로 풂 · 켜면 지금 보던 후보지에 다시)
    const cut = el('input', '', '', { type: 'checkbox', 'data-site': 'cut' });
    cut.checked = view.cut;
    cut.addEventListener('change', () => {
        view.cut = cut.checked;
        if (!view.cut) cutOff();
        else if (view.letter) focusInterior(view.letter);
    });
    box.appendChild(row(cut, el('span', '위층 잘라 보기 — 보기를 누르면 그 층 위를 잘라 가구가 보이게', 'font-size:11px')));
    // 가중치
    const w = el('div', '', 'margin-top:6px;font-size:11px');
    for (const [k, t] of [['wTarget', '표적 고객'], ['wComp', '경쟁 적음'], ['wNear', '가까움'], ['wScale', '규모']]) {
        const s = el('input', '', 'flex:1', { type: 'range', min: '0', max: '50', step: '1', 'data-site': 'w-' + k });
        s.value = String(st[k]);
        const v = el('span', String(st[k]), 'width:22px;text-align:right');
        s.addEventListener('input', () => { v.textContent = s.value; });
        s.addEventListener('change', () => { st[k] = +s.value; saveSettings(); refresh(); });
        w.appendChild(row(el('span', t, 'width:60px'), s, v));
    }
    box.appendChild(w);
    box.appendChild(row(button('보고서', 'report', () => openReport(), 'flex:1;background:#0e639c'), button('다시 분석', 'reanalyze', () => analyze())));
    box.appendChild(row(button('내보내기', 'export', exportJson), button('가져오기', 'import', importJson)));
}
function viewCandidate(c) {
    const lat = c.lat, lon = c.lon;
    let ll = null;
    if (typeof lat === 'number' && typeof lon === 'number') ll = [lat, lon];
    else if (Array.isArray(c.centre)) { const [lo, la] = S.to4326(+c.centre[0], +c.centre[1]); ll = [la, lo]; }
    if (!ll) return Promise.resolve(null);
    return busy('지도', async () => {
        if (ui.map ? ui.map.checked : true) await raiseMap(ll[0], ll[1], Math.max(500, +c.radius || 500) + 100);
        if (Array.isArray(c.centre)) drawRing(c.letter, [+c.centre[0], +c.centre[1]], +c.radius || 500, colorOf(c.letter));
        if (c.virtual) drawVirtual(S.vsiteFrom(c.virtual));   // 건물 자료에 없는 후보지 - 가상 상자 (없으면 다시)
        // 분석한 후보지인데 장면에 가구가 없으면(새로 연 페이지 · 다른 도면) 그 설정으로 다시 놓는다 (데스크탑 focusCandidate → startInterior)
        if (c.store && !interiorIds(c.letter).length) {
            const L = await layoutCandidate(c, IL.parseConcept(c.store.concept || state.settings.concept));
            if (L.b && L.fp && L.fp.ok) await placeInterior(c, L.b, L.fp, L.floor).catch(e => say('[후보지] 가구를 못 놓음: ' + e.message));
        }
        if (!focusInterior(c.letter)) focus([c.a1], ll[0], ll[1], c.letter);
    });
}
export function viewLetter(letter) {
    const c = loadCandidates().find(x => x.letter === letter);
    return c ? viewCandidate(c) : Promise.resolve(null);
}
function exportJson() {
    const text = JSON.stringify({ version: 1, candidates: loadCandidates() }, null, 1);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = 'site_candidates.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    say('[후보지] site_candidates.json 으로 내보냈습니다');
}
export function importText(text) {
    let v;
    try { v = JSON.parse(text); } catch (e) { say('[후보지] 못 읽음(형식)'); return 0; }
    const list = v && Array.isArray(v.candidates) ? v.candidates : [];
    const cands = loadCandidates();
    for (const c of list) {
        if (!c || typeof c.letter !== 'string') continue;
        const at = cands.findIndex(x => x.letter === c.letter);
        if (at >= 0) cands[at] = c; else cands.push(c);
    }
    saveCandidates(S.sortCandidates(cands));
    say(`[후보지] ${list.length}곳을 가져왔습니다 (같은 글자는 바꿈)`);
    refresh();
    return list.length;
}
function importJson() {
    const inp = el('input', '', '', { type: 'file', accept: '.json,application/json' });
    inp.addEventListener('change', () => { const f = inp.files && inp.files[0]; if (f) f.text().then(importText); });
    inp.click();
}

export function open() { openPanel(); }
export function load(a) {
    api = a;
    state.settings = loadSettings();
    api.registerCommand('site', '상권 분석', openPanel);
    return true;
}
export function unload() {
    try { cutOff(); } catch (e) { /* 엔진이 먼저 내려갔으면 그만 */ }
    view.letter = '';
    panel = null; api = null; for (const k of Object.keys(ui)) delete ui[k]; state.tables = null; state.pop = null; }
