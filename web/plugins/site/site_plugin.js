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
        await drawVirtual(vs);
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
        await drawRing('_', state.around.centre, r, [0.95, 0.75, 0.2]);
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
    drawRing(letter, ar.centre, ar.radius, colorOf(letter)).catch(e => say('[주변] 원을 못 그림: ' + e.message));
    ui.tab = 'store';   // ① 저장하면 ② 가게로 - 할 가게를 적고 분석해야 ③ 순위가 나온다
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
        if (!st.concept.trim()) { say('[가게] 할 가게를 먼저 적으세요 — ② 가게 탭 맨 위 칸 (예: 국밥)'); return null; }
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
        flatGround = !!s.groundError;   // 엔진이 평지로 세웠으면(땅 자료 없음 · 칸이 너무 많음) 플러그인도 평지에
        say(`[지도] 건물 ${s.made}동 세움${s.existing ? ` (이미 있음 ${s.existing})` : ''}`);
    } catch (e) { say('[지도] ' + e.message); }
    try {
        const n = await drawRoads(lat, lon, radius);
        if (n.km > 0) say(`[지도] 도로 ${n.km.toFixed(1)} km (${n.meshes}덩이)`);
    } catch (e) { say('[지도] 도로 - ' + e.message); }
}
// ── 땅 높이 ────────────────────────────────────────────────────────────────
// 엔진 geo 명령은 ground 층이 있으면 땅 면을 깔고 건물을 땅에 앉힌다 (z = 표고 m, EGM2008 - 데스크탑과 같은 기준,
// 건물은 바깥 고리 상자 네 모서리 · 가운데 중 가장 낮은 땅에). 플러그인이 그리는 원 · 기둥 · 가상 상자 · 가구 · 도로도 같은 땅 위로.
// 땅 면은 엔진이 깐다 - 여기서는 그리지 않는다. ground 층이 없거나 못 읽거나 엔진이 평지로 세웠으면 0 (예전처럼 평지)
let flatGround = false;
// lonlat = [경도, 위도, …] -> { z: Float64Array (m), ok: 땅 높이를 읽었나 }. 자료 없는 점은 읽은 점들의 평균
async function groundZ(lonlat, far = false) {
    const n = lonlat.length >> 1, z = new Float64Array(n);
    if (!n || flatGround || !api.geo.heights) return { z, ok: false };
    let h;
    try { h = await api.geo.heights(lonlat, far ? 'far' : 'near'); } catch (e) { return { z, ok: false }; }
    let sum = 0, k = 0;
    for (let i = 0; i < n; ++i) if (Number.isFinite(h[i])) { sum += h[i]; ++k; }
    if (!k) return { z, ok: false };
    for (let i = 0; i < n; ++i) z[i] = Number.isFinite(h[i]) ? h[i] : sum / k;
    return { z, ok: true };
}
// 5186 점들의 땅 높이
function groundZ5186(pts) {
    const ll = [];
    for (const [x, y] of pts) { const [lon, lat] = S.to4326(x, y); ll.push(lon, lat); }
    return groundZ(ll);
}
// 엔진이 건물을 앉히는 높이 - 상자 [x0, y0, x1, y1] (5186) 네 모서리 · 가운데 중 가장 낮은 땅
async function seatZ5186(box) {
    const [x0, y0, x1, y1] = box;
    const g = await groundZ5186([[x0, y0], [x1, y0], [x1, y1], [x0, y1], [(x0 + x1) / 2, (y0 + y1) / 2]]);
    return g.ok ? Math.min(...g.z) : 0;
}
// ── 도로 (데스크탑 site_plugin.cpp 도로 띠 · roads.cpp 종류) ──────────────────────
// 오픈스트리트맵 도로 타일(roads)을 종류마다 폭·색 다른 띠로 땅에 깐다 - 큰길일수록 조금 위·밝게.
// 종류마다 메시 하나(점 6만 개 넘으면 나눔), 딱지 sitemark {letter:'', kind:'road', cls}. 터널은 뺀다.
// 땅 높이가 있으면 10 m 마다 끊고, 띠의 귀마다 따로 땅 높이를 읽어 1 m 띄운다 - 비탈을 가로지르는 길의 오르막 쪽이 안 묻히게.
// 넓은 길은 폭으로도 25 m 마다 나눈다 (안 나누면 가운데로 땅이 솟는다). 모두 데스크탑과 같다.
// 같은 자리를 여러 번 세워도(후보지마다 raiseMap) 이미 깐 선분은 다시 깔지 않는다 - 장면에 도로가 하나도 없으면 기억을 비운다.
const ROAD_W = [22, 16, 13, 10, 6, 4, 1.8];
// 아스팔트 회색(큰길일수록 진하게), 고속도로만 푸른 회색 - 데스크탑 kCol (옛 밝은 베이지는 건물 색과 비슷해 길로 안 보였다).
// 데스크탑은 screenColor 로 선형 빛으로 바꿔 넘기고, 웹 엔진은 색을 그대로 내므로 표의 값 그대로
const ROAD_COL = [[0.42, 0.48, 0.58], [0.25, 0.27, 0.31], [0.28, 0.30, 0.34], [0.31, 0.33, 0.37], [0.34, 0.36, 0.39], [0.37, 0.39, 0.41], [0.38, 0.43, 0.39]];
const ROAD_STEP = 10, ROAD_ACROSS = 25;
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
// opt.detail = [[x, y, r], …] (도면 m) - 넓은 지도에서 그 원 안은 골목까지 (데스크탑 RoadDetail: 후보지 원 + 100 m).
// 돌려줌 {km, meshes, ground, names}: names = 큰길(종류 0~3) 이름마다 {name, cls, len, best, mx, my, ang} (도면 m, 범위 80 % 안 선분만)
async function drawRoads(lat, lon, radius, opt = {}) { return makeRoads(await prepRoads(lat, lon, radius, opt)); }
// 읽기 · 땅 높이까지 (물체는 안 만든다) - 후보지 지도는 이것을 엔진이 건물을 세우기 전에 한다:
// 건물 수만 동이 선 장면은 한 장 그리는 데 오래 걸려 그 사이에 끼는 타일 받기 · 풀기가 수십 배 느려진다
async function prepRoads(lat, lon, radius, opt = {}) {
    ensureOrigin(lat, lon);
    const c = api.geo.toDrawing(lat, lon);
    if (!c) return { km: 0, meshes: 0, none: true };
    if (!marks('').some(t => t.data.kind === 'road')) roadSeen.clear();
    const q = await api.geo.query({ layer: 'roads', lat, lon, radius, rule: 'any', fields: ['fclass', 'tunnel', 'osm_id', 'name'], drawing: true });
    const maxCls = roadMaxClass(radius), cut = radius * radius, detail = opt.detail || [];
    const inDetail = (x, y) => detail.some(([dx, dy, dr]) => (x - dx) * (x - dx) + (y - dy) * (y - dy) <= dr * dr);
    const names = new Map();
    // 1) 이어진 선분들(run)을 모은다 - 점마다 [x, y (도면 m), 경도, 위도], 땅을 따라가게 10 m 보다 긴 선분은 나눈다
    const runs = [[], [], [], [], [], [], []];
    let km = 0, nPts = 0;
    for (const f of q.features || []) {
        const cls = roadClass(f.attrs.fclass);
        if (cls < 0 || (cls > maxCls && !detail.length) || f.attrs.tunnel === 'T') continue;
        const nm = String(f.attrs.name || '').trim();
        if (nm && cls <= 3) {   // 큰길 이름 - 같은 이름의 길이를 모아 (데스크탑과 같다: 이름 길이는 터널 · 원 밖 조각도 범위 80 % 안이면 센다)
            const n = names.get(nm) || { name: nm, cls: 9, len: 0, best: 0, mx: 0, my: 0, ang: 0 };
            n.cls = Math.min(n.cls, cls);
            for (const p of f.xy || []) for (let i = 2; i + 1 < p.length; i += 2) {
                const ax = p[i - 2], ay = p[i - 1], bx = p[i], by = p[i + 1], mx = (ax + bx) / 2, my = (ay + by) / 2;
                if ((mx - c[0]) * (mx - c[0]) + (my - c[1]) * (my - c[1]) > cut * 0.8) continue;
                const L = Math.hypot(bx - ax, by - ay);
                n.len += L;
                if (L > n.best) { n.best = L; n.mx = mx; n.my = my; n.ang = Math.atan2(by - ay, bx - ax); }
            }
            names.set(nm, n);
        }
        (f.xy || []).forEach((p, pi) => {
            const g = f.parts[pi];
            let run = [];
            const end = () => { if (run.length >= 8) { runs[cls].push(run); nPts += run.length / 4; } run = []; };
            for (let i = 2; i + 1 < p.length; i += 2) {
                const has = run.length > 0;
                const ax = has ? run[run.length - 4] : p[i - 2], ay = has ? run[run.length - 3] : p[i - 1];
                const alo = has ? run[run.length - 2] : g[i - 2], ala = has ? run[run.length - 1] : g[i - 1];
                const bx = p[i], by = p[i + 1], blo = g[i], bla = g[i + 1];
                const L = Math.hypot(bx - ax, by - ay);
                if (L < 0.05) continue;   // 너무 짧은 선분은 다음 점에 붙인다
                const mx = (ax + bx) / 2 - c[0], my = (ay + by) / 2 - c[1];
                const key = [ax, ay, bx, by].map(v => v.toFixed(1)).join(',');
                if (mx * mx + my * my > cut || roadSeen.has(key) || (cls > maxCls && !inDetail(mx + c[0], my + c[1]))) { end(); continue; }   // 원 밖 · 이미 깐 조각 · 넓은 지도의 후보지 밖 골목은 뺀다
                roadSeen.add(key);
                km += L / 1000;
                if (!run.length) run.push(ax, ay, alo, ala);
                const pieces = Math.max(1, Math.ceil(L / ROAD_STEP));
                for (let s = 1; s <= pieces; ++s) {
                    const t = s / pieces;
                    run.push(ax + (bx - ax) * t, ay + (by - ay) * t, alo + (blo - alo) * t, ala + (bla - ala) * t);
                }
            }
            end();
        });
    }
    if (!nPts) return { km, meshes: 0, names: [...names.values()], none: true };
    // 2) 띠 모양 - 점마다 반 폭(넓은 지도의 큰길은 키운다), 꺾인 곳은 두 법선 가운데로, 양 끝은 반 폭 늘린다.
    //    폭 방향 점 across + 1 개 (왼쪽 → 오른쪽). 길 굵기 배수는 후보지 원 안(+100 m)은 1, 거기서 600 m 에 걸쳐 서서히 (데스크탑 grow -
    //    12/17 사용자 화면에서 A 옆 동탄원천로가 70 m 로 그려져 건물을 덮었다)
    const wide = roadWidthScale(radius);
    const grow = (x, y) => {
        let d = 1e300;
        for (const [dx, dy, dr] of detail) d = Math.min(d, Math.hypot(x - dx, y - dy) - dr);
        return 1 + (wide - 1) * Math.min(1, Math.max(0, d / 600));
    };
    // 도면 m 어긋남 → 경위도 (지도 가운데의 자코비안 - 반 폭 수십 m 라 지도 끝에서도 cm 안)
    const cE = api.geo.toDrawing(lat, lon + 1e-3), cN = api.geo.toDrawing(lat + 1e-3, lon);
    const j00 = (cE[0] - c[0]) / 1e-3, j01 = (cN[0] - c[0]) / 1e-3, j10 = (cE[1] - c[1]) / 1e-3, j11 = (cN[1] - c[1]) / 1e-3, det = j00 * j11 - j01 * j10;
    const strips = [[], [], [], [], [], [], []];
    let nAll = 0;
    for (let cls = 0; cls <= 6; ++cls) {
        const grows = wide > 1 && cls <= maxCls;
        for (const run of runs[cls]) {
            const n = run.length / 4, d = [], hw = new Float64Array(n);
            for (let k = 0; k + 1 < n; ++k) {
                const dx = run[4 * k + 4] - run[4 * k], dy = run[4 * k + 5] - run[4 * k + 1], L = Math.hypot(dx, dy);
                d.push(dx / L, dy / L);
            }
            let maxHw = 0;
            for (let i = 0; i < n; ++i) { hw[i] = ROAD_W[cls] / 2 * (grows ? grow(run[4 * i], run[4 * i + 1]) : 1); maxHw = Math.max(maxHw, hw[i]); }
            const A = flatGround ? 1 : 1 + Math.floor(2 * maxHw / ROAD_ACROSS);
            const xy = new Float64Array(n * (A + 1) * 2), ll = new Float64Array(n * (A + 1) * 2);
            for (let i = 0; i < n; ++i) {
                let x = run[4 * i], y = run[4 * i + 1], ox, oy;
                const h = hw[i];
                if (i === 0 || i === n - 1) {   // 끝 - 반 폭 늘려 꺾인 곳 · 만나는 길 틈을 메운다 (데스크탑과 같다)
                    const k = i === 0 ? 0 : n - 2, ux = d[2 * k], uy = d[2 * k + 1], s = i === 0 ? -h : h;
                    x += ux * s; y += uy * s; ox = -uy * h; oy = ux * h;
                } else {   // 꺾인 곳 - 두 법선의 가운데로, 길이는 폭이 같게 (날카로우면 2배로 자른다)
                    const n0x = -d[2 * i - 1], n0y = d[2 * i - 2], n1x = -d[2 * i + 1], n1y = d[2 * i];
                    let mx = n0x + n1x, my = n0y + n1y;
                    const ml = Math.hypot(mx, my);
                    if (ml < 1e-6) { mx = n1x; my = n1y; } else { mx /= ml; my /= ml; }
                    const s = h / Math.max(0.5, mx * n1x + my * n1y);
                    ox = mx * s; oy = my * s;
                }
                for (let w = 0; w <= A; ++w) {
                    const f = 1 - 2 * w / A, px = x + ox * f, py = y + oy * f, q = 2 * (i * (A + 1) + w);
                    const ex = px - run[4 * i], ey = py - run[4 * i + 1];
                    xy[q] = px; xy[q + 1] = py;
                    ll[q] = run[4 * i + 2] + (j11 * ex - j01 * ey) / det; ll[q + 1] = run[4 * i + 3] + (-j10 * ex + j00 * ey) / det;
                }
            }
            strips[cls].push({ n, A, xy, ll, z0: nAll });
            nAll += n * (A + 1);
        }
    }
    // 3) 띠 모든 귀의 땅 높이를 한 번에
    const ll = new Float64Array(nAll * 2);
    for (const list of strips) for (const s of list) ll.set(s.ll, 2 * s.z0);
    const g = await groundZ(ll);
    // 넓은 지도(엔진이 멀리 단계로 세움)는 후보지 원(+100 m) 밖 땅이 멀리 격자(약 300 m 간격)라 자세히 높이의 도로가 땅 밑으로 들어갔다 -
    // 원 밖은 멀리 높이, 원 안은 자세히 높이, 원 가장자리 250 m (멀리 땅 네모가 원 안으로 걸쳐 겹치는 띠) 는 둘 중 높은 쪽
    // 멀리 높이는 엔진 땅 메시와 같은 삼각형으로 (opt.far = 멀리 격자 sampler) - 네 점 고르게 섞은 높이는 언덕에서 메시와 수 m 달라 도로가 묻혔다
    if (opt.far && opt.far.atTri && g.ok) {
        for (const list of strips) for (const s of list) for (let q = 0, k = s.z0; q < s.xy.length; q += 2, ++k) {
            let d = Infinity;   // 가장 가까운 원 가장자리까지 (안이면 음수)
            for (const [dx, dy, dr] of detail) d = Math.min(d, Math.hypot(s.xy[q] - dx, s.xy[q + 1] - dy) - dr);
            if (d <= -250) continue;
            const zf = opt.far.atTri(s.ll[q], s.ll[q + 1]);
            g.z[k] = d > 0 ? zf : Math.max(g.z[k], zf);
        }
    }
    for (const list of strips) for (const s of list) s.ll = null;
    return { km, nPts: nAll, strips, g, names: [...names.values()] };
}
function makeRoads(p) {
    if (p.none) return { km: p.km, meshes: 0, names: p.names || [] };
    const { km, strips } = p;
    // 읽은 뒤 엔진이 평지로 세웠으면(땅 자료 없음 · 칸이 너무 많음) 도로도 평지에
    const g = flatGround && p.g.ok ? { z: new Float64Array(p.g.z.length), ok: false } : p.g;
    const lift = g.ok ? 1.0 : 0.0;
    // 4) 종류마다 띠 - 이어진 run 은 꺾인 곳을 맞댄 띠 하나로 (선분마다 따로 깐 사각형이면 엔진 모서리 선(모서리 보기)이
    //    선분 끝마다 길을 가로질러 그어진다. 띠면 길 양쪽 가장자리와 띠 끝만 선이 된다). 귀마다 제 땅 높이
    let meshes = 0;
    const made = [];
    api.transaction('상권 도로', () => {
        for (let cls = 6; cls >= 0; --cls) {
            const zc = 0.05 + (6 - cls) * 0.04 + lift;   // 겹치는 곳에서 큰길이 위
            let pos = [], idx = [];
            const flush = () => {
                if (!idx.length) return;
                const id = api.createMesh({ positions: pos, indices: idx, color: ROAD_COL[cls] });
                if (id >= 0) { api.setTag(id, 'sitemark', { letter: '', kind: 'road', cls }); made.push(id); ++meshes; }
                pos = []; idx = [];
            };
            for (const s of strips[cls]) {
                const { n, A, xy, z0 } = s, b0 = pos.length / 3;
                for (let q = 0, k = z0; q < xy.length; q += 2, ++k) pos.push(xy[q], xy[q + 1], zc + g.z[k]);
                for (let i = 1; i < n; ++i)
                    for (let w = 1; w <= A; ++w) {
                        const pp = b0 + (i - 1) * (A + 1) + w - 1, qq = pp + 1, rr = b0 + i * (A + 1) + w, ss = rr - 1;
                        idx.push(pp, qq, rr, pp, rr, ss);
                    }
                if (pos.length / 3 > 60000) flush();
            }
            flush();
        }
        // 도면층 "도로" (데스크탑과 같은 이름) - 레이어 창에서 끄고 켤 수 있다
        if (made.length) {
            api.command('-layer n 도로');
            api.actions([{ type: 'edit_selected', op: 'set', ids: made, key: 'layer', value: '도로' }, { type: 'edit_selected', op: 'deselect' }]);
        }
    });
    return { km, meshes, ground: g.ok, names: p.names };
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
            const o = api.object(t.id), base = o && o.transform ? o.transform.position[2] : 0;   // 기둥은 땅 위에 서 있다
            // 그 자리 땅이 바닥보다 높으면(비탈) 땅 밑으로 - 바닥 위에 납작한 판이 남지 않게
            const top = floorZ - base - 0.15;
            api.replaceMesh(t.id, top > 0.1 ? pinShape(top) : pinShape(top, top - 0.1));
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
// 그 후보지 가구의 가장 낮은 z - 땅 높이 위 그 층 바닥 (시험)
export function interiorFloorZ(letter) {
    let z = Infinity;
    for (const id of interiorIds(letter)) { const o = api.object(id); if (o && o.bounds) z = Math.min(z, o.bounds.min[2]); }
    return Number.isFinite(z) ? z : null;
}
// 그 후보지 가구를 담는 상자 {min, max} (도면 m · 시험)
export function interiorBounds(letter) {
    let lo = null, hi = null;
    for (const id of interiorIds(letter)) {
        const o = api.object(id);
        if (!o || !o.bounds) continue;
        lo = lo ? lo.map((v, k) => Math.min(v, o.bounds.min[k])) : o.bounds.min.slice();
        hi = hi ? hi.map((v, k) => Math.max(v, o.bounds.max[k])) : o.bounds.max.slice();
    }
    return lo ? { min: lo, max: hi } : null;
}
// 지금 탭에 놓인 인테리어가 후보지 설정(custom)대로인가 (시험)
export function placedMatches(letter) { const c = loadCandidates().find(x => x.letter === letter); return !!c && placedPrint(letter) === layoutPrint(c); }
// 장면 도로 [{id, cls}] (시험)
export function sceneRoads() { return marks('').filter(t => t.data.kind === 'road').map(t => { const o = api.object(t.id); return { id: t.id, cls: t.data.cls, layer: o ? o.layer : '' }; }); }
export function removeMarks(letter) {
    const ids = marks(letter).map(t => t.id);
    if (ids.length) api.actions([{ type: 'edit_selected', op: 'delete', ids }]);
}
// 후보지 기둥 - 5 × 5 m, 높이 H (객체 자리 = 후보지 가운데 바닥)
const PIN_H = 60;
function pinShape(H, Z = 0) {   // 밑 Z ~ 위 H (객체 자리 기준) - 잘라 보는 동안은 땅 밑으로도 내린다
    const s = 2.5;
    return { positions: [-s, -s, Z, s, -s, Z, s, s, Z, -s, s, Z, -s, -s, H, s, -s, H, s, s, H, -s, s, H],
             indices: [0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7, 4, 5, 6, 4, 6, 7] };
}
// 원 · 기둥. 땅 높이가 있으면 원은 둘레에서 가장 높은 땅 + 2 m (비탈에서 묻히지 않게), 기둥은 그 자리 땅 위 (데스크탑 ringTop · PG).
// 땅 높이를 읽는 동안 같은 후보지를 또 그리면 앞의 것은 버린다 (원 · 기둥이 둘씩 생기지 않게)
const ringJob = {};
async function drawRing(letter, centre, r, color) {
    const [lon, lat] = S.to4326(centre[0], centre[1]);
    ensureOrigin(lat, lon);
    const c = api.geo.toDrawing(lat, lon);
    if (!c) return;
    const job = ringJob[letter] = (ringJob[letter] || 0) + 1;
    const around = [];
    for (let k = 0; k < 96; ++k) around.push([centre[0] + r * Math.cos(k * Math.PI / 48), centre[1] + r * Math.sin(k * Math.PI / 48)]);
    around.push([centre[0], centre[1]]);
    const g = await groundZ5186(around);
    if (ringJob[letter] !== job) return;
    const ringZ = g.ok ? Math.max(...g.z) + 2 : 0, pinZ = g.ok ? g.z[96] : 0;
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
        const ring = api.createMesh({ positions: pos, indices: idx, color, position: [c[0], c[1], ringZ] });
        if (ring >= 0) api.setTag(ring, 'sitemark', { letter, kind: 'ring' });
        if (letter !== '_') {   // 기둥 - 후보지 자리
            const pin = api.createMesh({ ...pinShape(PIN_H), color, position: [c[0], c[1], pinZ] });
            if (pin >= 0) api.setTag(pin, 'sitemark', { letter, kind: 'pin' });
        }
    });
}
// 가상 배치 가구를 그 층 높이에 (색마다 메시 하나) - 건물은 반투명으로.
// 인테리어 편집 탭(그 후보지)에서는 그 층만: 외벽 원점(건물 상자 가운데) 기준 지역 좌표 m, 바닥 0 (데스크탑 editEnv baseZ = mn.z)
async function placeInterior(c, b, fp, floor) {
    const et = editTab(), local = et && et.letter === c.letter ? et : null;
    let ids = [], floorH, z0, toXY;
    if (local) {
        floorH = local.floorH > 0 ? local.floorH : S.VIRTUAL_FLOOR_M;
        z0 = 0.05;
        toXY = pts => { const o = []; for (const [x, y] of pts) o.push(x - local.ox, y - local.oy); return o; };
    } else {
        const [lon, lat] = S.to4326(b.cx, b.cy);
        ensureOrigin(lat, lon);
        const floors = Math.max(1, b.floors || c.floors || 1);
        const H = b.height > 0 && b.height <= floors * 8 + 10 ? b.height : floors * 3.3;
        // 그 건물 (장면에 있으면) - 엔진이 땅에 앉힌 밑면 높이에서 층을 쌓는다. 없으면 엔진과 같은 규칙(상자 네 모서리 · 가운데 중 가장 낮은 땅)
        ids = S.isVirtualKey(c.a1) ? vsiteIds([c.a1]) : sceneBuildings([c.a1], lat, lon, 80);
        let base = Infinity;
        for (const id of ids) { const o = api.object(id); if (o && o.bounds) base = Math.min(base, o.bounds.min[2]); }
        if (!Number.isFinite(base)) base = b.box ? await seatZ5186(b.box) : 0;
        floorH = H / floors;
        z0 = base + (Math.min(floor, floors) - 1) * floorH + 0.05;
        // 비탈: 엔진은 건물을 가장 낮은 모서리 땅에 앉혀 오르막 쪽 땅이 낮은 층 바닥보다 높다 (역삼동 737 1층 - 바닥 42.9 m, 구획 밑 땅 46.5 m).
        // 가게 구획(층 전체 바닥판 빼고) 밑 땅이 바닥보다 높으면 바닥을 그 땅 위로 올린다 - 가구가 땅에 묻히지 않게
        const lift = await groundUnder(fp);
        if (lift !== null && lift + 0.15 > z0) z0 = lift + 0.15;
        toXY = toDrawing5186;
    }
    const cv = layoutPrint(c);   // 배치 지문 - 다른 탭에서 고쳤으면 '보기' 가 다시 놓는다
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
                const d = toXY(corners);
                if (!d) return;
                const zb = z0 + (bx.z0 || 0), zt = zb + Math.max(0.02, Math.min(bx.h || 0.02, floorH - 0.1));
                const base = pos.length / 3;
                for (let k = 0; k < 4; ++k) pos.push(d[2 * k], d[2 * k + 1], zb);
                for (let k = 0; k < 4; ++k) pos.push(d[2 * k], d[2 * k + 1], zt);
                const q = [0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7, 4, 5, 6, 4, 6, 7, 0, 3, 2, 0, 2, 1];
                for (const v of q) idx.push(base + v);
                // 식탁 의자 - 식탁과 한 메시 (데스크탑 site_plugin.cpp 와 같이, 색도 식탁 색)
                for (const ch of IL.chairsOf(fp, bx)) {
                    const cd = toXY([[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([su, sv]) => IL.toFile(fp, ch.u + su * ch.w / 2, ch.v + sv * ch.d / 2)));
                    if (!cd) continue;
                    const cb = zb + ch.z0, ct = cb + ch.h, b0 = pos.length / 3;
                    for (let k = 0; k < 4; ++k) pos.push(cd[2 * k], cd[2 * k + 1], cb);
                    for (let k = 0; k < 4; ++k) pos.push(cd[2 * k], cd[2 * k + 1], ct);
                    for (const v of q) idx.push(b0 + v);
                }
            }
            if (!pos.length) continue;
            const id = api.createMesh({ positions: pos, indices: idx, color: g.color });
            // 층 전체 바닥판(사용 가능 영역)만 든 메시는 plate - '보기' 줌에서 뺀다
            const plate = g.boxes.every(bx => bx.cat === 'floor' && bx.label === '사용 가능 영역');
            if (id >= 0) api.setTag(id, 'sitemark', plate ? { letter: c.letter, kind: 'interior', floor, cv, plate: true } : { letter: c.letter, kind: 'interior', floor, cv });
        }
        const pl = fp.boxes.find(bx => bx.cat === 'floor' && bx.label === '사용 가능 영역');
        let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity;
        for (const bx of fp.boxes) {
            if (bx.cat === 'text' || bx === pl || (bx.cat === 'floor' && bx.label === '사용 가능 영역')) continue;
            u0 = Math.min(u0, bx.u - bx.w / 2); u1 = Math.max(u1, bx.u + bx.w / 2);
            v0 = Math.min(v0, bx.v - bx.d / 2); v1 = Math.max(v1, bx.v + bx.d / 2);
        }
        if (pl && Number.isFinite(u0)) {
            const d = toXY([[u0, v0], [u1, v0], [u1, v1], [u0, v1]].map(([u, v]) => IL.toFile(fp, u, v)));
            if (d) {
                const zb = z0 + (pl.z0 || 0) - 0.01, zt = zb + 0.015, P = [];
                for (const z of [zb, zt]) for (let k = 0; k < 4; ++k) P.push(d[2 * k], d[2 * k + 1], z);
                const id = api.createMesh({ positions: P, indices: [0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7, 4, 5, 6, 4, 6, 7, 0, 3, 2, 0, 2, 1],
                                           color: [pl.color.r, pl.color.g, pl.color.b] });
                if (id >= 0) api.setTag(id, 'sitemark', { letter: c.letter, kind: 'interior', floor, cv, zone: true });
            }
        }
    });
    // 그 건물은 반투명 (장면에 있으면)
    if (ids.length) api.actions([{ type: 'edit_selected', op: 'set', ids, key: 'opacity', value: 0.3 }, { type: 'edit_selected', op: 'deselect' }]);
}
// 가게 구획(가구 · 방 · 벽, 층 전체 바닥판은 빼고) 밑 땅의 가장 높은 곳 - 땅 자료가 없으면 null.
// 엔진 땅 면은 1초 격자 삼각형이라 구획 안의 가장 높은 곳은 가장자리 · 모서리에 온다 - 5 × 5 점이면 된다
async function groundUnder(fp) {
    let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity;
    for (const bx of fp.boxes) {
        if (bx.cat === 'text' || (bx.cat === 'floor' && bx.label === '사용 가능 영역')) continue;
        u0 = Math.min(u0, bx.u - bx.w / 2); u1 = Math.max(u1, bx.u + bx.w / 2);
        v0 = Math.min(v0, bx.v - bx.d / 2); v1 = Math.max(v1, bx.v + bx.d / 2);
    }
    if (!Number.isFinite(u0)) return null;
    const pts = [];
    for (let i = 0; i <= 4; ++i) for (let j = 0; j <= 4; ++j) pts.push(IL.toFile(fp, u0 + (u1 - u0) * i / 4, v0 + (v1 - v0) * j / 4));
    const g = await groundZ5186(pts);
    return g.ok ? Math.max(...g.z) : null;
}
// 가상 상자 (데스크탑 placeVirtualSite - 주황 반투명 상자, 층수 × 3.5 m). 딱지 sitemark kind 'vsite', letter '' · key
function vsiteIds(keys) {
    const want = new Set(keys);
    return (api.tagged() || []).filter(t => t.type === 'sitemark' && t.data && t.data.kind === 'vsite' && want.has(t.data.key)).map(t => t.id);
}
async function drawVirtual(vs) {
    const old = vsiteIds([vs.key]);
    if (old.length) return old[0];
    const [lon, lat] = S.to4326(vs.x, vs.y);
    ensureOrigin(lat, lon);
    const x0 = vs.x - vs.w / 2, x1 = vs.x + vs.w / 2, y0 = vs.y - vs.d / 2, y1 = vs.y + vs.d / 2;
    const d = toDrawing5186([[x0, y0], [x1, y0], [x1, y1], [x0, y1]]);
    if (!d) return -1;
    const z0 = await seatZ5186([x0, y0, x1, y1]);   // 엔진 건물처럼 가장 낮은 모서리 땅에 앉힌다
    if (vsiteIds([vs.key]).length) return vsiteIds([vs.key])[0];   // 땅 높이를 읽는 동안 이미 그렸다
    const H = vs.floors * S.VIRTUAL_FLOOR_M, P = [];
    for (let k = 0; k < 4; ++k) P.push(d[2 * k], d[2 * k + 1], z0);
    for (let k = 0; k < 4; ++k) P.push(d[2 * k], d[2 * k + 1], z0 + H);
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

// ── 인테리어 (데스크탑 ⑤ 고른 후보지 · 인테리어 편집 탭) ───────────────────────────
// 상권 화면(둘레 건물 · 위층)에서 떼어 그 층만 따로 - 새 탭 "A 1층 인테리어" 에 그 층 외벽(반투명, 층 높이 하나)을 세우고
// 딱지 editenv {a1, letter, floor, floors, floorH, from, ox, oy} 로 알아본다. 고친 값은 후보지 custom (데스크탑과 같은 모양)에 남아
// 상권 탭으로 돌아가 '보기' 하면 배치 지문(cv)이 달라진 그 후보지를 다시 놓는다.
// 웹에 아직 없는 것: 가구 끌어 옮기기 · 우클릭 메뉴 · 입구 벽 클릭 · 가구 넣기 (엔진 이벤트가 생기면), 그 공간만 보기
const EDIT_WALL = [0.72, 0.76, 0.82];
const SIDE_NAME = ['짧은 변 ①', '짧은 변 ②', '긴 변 ①', '긴 변 ②'];
function editTitle(L, floor) { return `${L} ${floor}층 인테리어`; }
// 지금 탭이 인테리어 편집 탭이면 그 딱지 내용 + id
function editTab() {
    if (!api) return null;
    const t = (api.tagged() || []).find(x => x.type === 'editenv' && x.data && x.data.letter);
    return t ? { ...t.data, id: t.id } : null;
}
function customCore(cu) {
    if (!cu || typeof cu !== 'object' || Array.isArray(cu)) return {};
    const v = { ...cu };
    delete v.variants;   // 배치안 목록은 배치를 바꾸지 않는다
    return v;
}
function layoutPrint(c) { return JSON.stringify(customCore(c.custom)); }
// 장면에 놓인 그 후보지 배치의 지문 (없으면 null · 지문 없이 놓인 옛 배치는 '{}')
function placedPrint(letter) {
    const t = marks(letter).find(x => x.data.kind === 'interior');
    return t ? (typeof t.data.cv === 'string' ? t.data.cv : '{}') : null;
}
function conceptOf(c) { return (c.store && c.store.concept) || state.settings.concept; }
// 후보지 custom 고치기 - fn(cu) 가 고친 cu (또는 새 값) - 비면 custom 을 지운다
function editCustom(letter, fn) {
    const cands = loadCandidates();
    const c = cands.find(x => x.letter === letter);
    if (!c) { say(`[인테리어] ${letter} 가 목록에 없습니다`); return null; }
    let cu = c.custom && typeof c.custom === 'object' && !Array.isArray(c.custom) ? JSON.parse(JSON.stringify(c.custom)) : {};
    const out = fn(cu);
    if (out !== undefined) cu = out;
    if (!cu || typeof cu !== 'object' || !Object.keys(cu).length) delete c.custom; else c.custom = cu;
    saveCandidates(cands);
    return c;
}
// 그 후보지만 지금 탭에 다시 배치 (데스크탑 startAnalysis(quiet, only, layoutOnly)) - 경쟁 가게 · 주민은 그대로
export function relayout(letter) {
    return busy('다시 배치', async () => {
        const cands = loadCandidates();
        const c = cands.find(x => x.letter === letter);
        if (!c) return null;
        const { it, floor, b, fp, raw } = await layoutCandidate(c, IL.parseConcept(conceptOf(c)));
        if (!b || !fp || !fp.ok) { say(`[인테리어] ${letter} 배치 못 함 — ` + (b ? fp.error : '건물 윤곽을 못 찾음')); return null; }
        c.store = S.storeJson(it, floor, fp, raw, IL.planToJson);
        saveCandidates(cands);
        await placeInterior(c, b, fp, floor);
        say(`[인테리어] ${letter} ${floor}층 — 고친 대로 다시 배치했습니다: ${fp.summary}`);
        return fp.summary;
    });
}
function setCustom(letter, fn) { if (editCustom(letter, fn)) return relayout(letter); return Promise.resolve(null); }
function setOrient(letter, fn) {
    return setCustom(letter, cu => {
        const o = cu.orient && typeof cu.orient === 'object' ? cu.orient : {};
        fn(o);
        if (Object.keys(o).length) cu.orient = o; else delete cu.orient;
    });
}
// 인테리어 편집 탭 열기 (데스크탑 openInteriorTab · makeEditTab) - 이미 열려 있으면 그 탭으로
export function openInteriorTab(letter) {
    return busy('인테리어 편집', async () => {
        const c = loadCandidates().find(x => x.letter === letter);
        if (!c) { say(`[인테리어] ${letter} 가 목록에 없습니다`); return null; }
        const floor = Math.max(1, Math.trunc(+c.floor || 1));
        const title = editTitle(letter, floor);
        ui.sel = letter;
        const at = api.findDocument(title);
        if (at >= 0) { cutOff(); api.activateDocument(at); say(`[인테리어] ${title} 탭으로`); return title; }
        const cx = Array.isArray(c.centre) ? +c.centre[0] : 0, cy = Array.isArray(c.centre) ? +c.centre[1] : 0;
        say(`[인테리어] ${title} — 건물 윤곽을 읽는 중…`);
        const b = c.virtual ? S.virtualBuilding(S.vsiteFrom(c.virtual)) : cx ? await S.buildingByA1(api.geo, c.a1, cx, cy) : null;
        if (!b) { say(`[인테리어] ${letter} 건물 윤곽을 못 찾았습니다`); return null; }
        const floors = Math.max(1, b.floors || c.floors || 1, floor);
        const fh = b.height > 0 && b.height <= floors * 8 + 10 ? b.height / floors : S.VIRTUAL_FLOOR_M;   // 모르면 3.5 m
        const on = (api.documents() || []).find(d => d.active);
        const from = on ? on.name : '';
        cutOff();
        api.newDocument(title);
        // 외벽 - 그 층 하나 높이. 원점 = 건물 상자 가운데(1 m 반올림). 데스크탑은 안팎 두 겹 면이지만 웹 엔진은 겹친 두 면의
        // 대각선을 모서리로 그려서, 변마다 바깥으로 0.15 m 두께 판(상자)으로 세운다 - 어느 쪽에서 봐도 보이고 모서리는 판 윤곽뿐
        const ox = Math.round(0.5 * (b.box[0] + b.box[2])), oy = Math.round(0.5 * (b.box[1] + b.box[3]));
        const P = [], I = [], T = 0.15;
        for (const ring of S.shapeRings(b.rings)) {
            let area = 0;   // 고리 방향 - 바깥쪽 법선을 고른다
            for (let k = 0; k < ring.length; ++k) { const a = ring[k], q = ring[(k + 1) % ring.length]; area += a[0] * q[1] - q[0] * a[1]; }
            const sgn = area >= 0 ? 1 : -1;
            for (let k = 0; k < ring.length; ++k) {
                const a = ring[k], q = ring[(k + 1) % ring.length];
                const L = Math.hypot(q[0] - a[0], q[1] - a[1]);
                if (L < 0.01) continue;
                const nx = sgn * (q[1] - a[1]) / L * T, ny = -sgn * (q[0] - a[0]) / L * T;   // 반시계 고리의 바깥 = 오른쪽
                const i0 = P.length / 3;
                for (const z of [0, fh])
                    P.push(a[0] - ox, a[1] - oy, z, q[0] - ox, q[1] - oy, z, q[0] - ox + nx, q[1] - oy + ny, z, a[0] - ox + nx, a[1] - oy + ny, z);
                for (const v of [0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7, 4, 5, 6, 4, 6, 7, 0, 3, 2, 0, 2, 1]) I.push(i0 + v);
            }
        }
        let env = -1;
        api.transaction('인테리어 편집 외벽', () => {
            env = P.length >= 24 ? api.createMesh({ positions: P, indices: I, color: EDIT_WALL }) : -1;
            if (env >= 0) api.setTag(env, 'editenv', { a1: c.a1, letter, floor, floors, floorH: fh, from, ox, oy });
        });
        if (env < 0) { say('[인테리어] 외벽을 못 세웠습니다'); return null; }
        api.actions([{ type: 'edit_selected', op: 'set', ids: [env], key: 'opacity', value: 0.35 }, { type: 'edit_selected', op: 'deselect' }]);
        say(`[인테리어] ${title} — 그 층만 따로 열었습니다. 배치하는 중…`);
        const L = await layoutCandidate(c, IL.parseConcept(conceptOf(c)));
        if (L.fp && L.fp.ok) await placeInterior(c, L.b, L.fp, L.floor);
        else say(`[인테리어] ${letter} 배치 못 함 — ` + (L.fp ? L.fp.error : '건물 윤곽을 못 찾음'));
        // 새 탭에 막 놓은 메시는 몇 프레임 뒤에야 범위가 잡힌다 - 범위가 멈춘 뒤에 맞춰야 줌이 구획을 잡는다
        await boundsSettled(viewIds(letter));
        editView('iso');
        return title;
    });
}
// 편집 탭 시점 - 그 층 바닥판에 맞춰 위에서 · 비스듬히
// 시점에 맞출 인테리어 - 가게 구획 (층 전체 바닥판은 빼고, 그것뿐이면 그것)
function viewIds(L) {
    const tags = marks(L).filter(t => t.data.kind === 'interior');
    const ids = tags.filter(t => !t.data.plate).map(t => t.id);
    return ids.length ? ids : tags.map(t => t.id);
}
// 그 물체들의 범위가 두 번 연달아 같을 때까지 (최대 3초) 기다린다
async function boundsSettled(ids) {
    const key = () => ids.map(id => { const o = api.object(id); return o && o.bounds ? o.bounds.min.concat(o.bounds.max).map(v => v.toFixed(3)).join(',') : '?'; }).join(';');
    let last = null;
    for (let i = 0; i < 30; ++i) {
        await new Promise(r => setTimeout(r, 100));
        const k = key();
        if (k === last && !k.includes('?')) return true;
        last = k;
    }
    return false;
}
export function editView(kind) {
    const et = editTab();
    const L = et ? et.letter : ui.sel;
    if (!L) return 0;
    const ids = viewIds(L);
    api.actions([{ type: 'view_control', op: kind === 'top' ? 'top' : 'iso' }]);
    if (!ids.length) return 0;
    api.select(ids);
    api.command('zoom o');
    api.actions([{ type: 'edit_selected', op: 'deselect' }]);
    return ids.length;
}
// "← 상권 화면으로" - 연 탭(없으면 인테리어 · 지도가 아닌 첫 탭)으로 가서 그 후보지를 본다 (고친 배치면 다시 놓음)
export function backFromEdit() {
    const et = editTab();
    let d = et && et.from ? api.findDocument(et.from) : -1;
    if (d < 0) d = (api.documents() || []).findIndex(x => !/인테리어$/.test(x.name) && x.name !== MAP_TITLE);
    if (d < 0) { say('[인테리어] 돌아갈 상권 탭이 없습니다'); return Promise.resolve(null); }
    api.activateDocument(d);
    refresh();
    const c = et ? loadCandidates().find(x => x.letter === et.letter) : null;
    return c ? viewCandidate(c) : Promise.resolve(null);
}
// 배치안 - 지금 설정(custom)과 그 평면을 이름 붙여 남기고, 불러오면 그 설정으로 다시 배치 (custom.variants {이름: {custom, plan, summary, hallName, savedAt}})
function nowText() {
    const d = new Date(), p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
export function variantSave(letter) {
    const c = loadCandidates().find(x => x.letter === letter);
    if (!c || !c.store || !c.store.plan) { say('[배치안] 배치가 끝난 뒤에 남길 수 있습니다'); return ''; }
    const vs = c.custom && c.custom.variants ? c.custom.variants : {};
    let n = 1;
    while (vs['안 ' + n]) ++n;
    const name = '안 ' + n;
    const e = { custom: customCore(c.custom), plan: c.store.plan, summary: c.store.summary || '', savedAt: nowText() };
    if (c.store.hall) e.hallName = c.store.hall.name;
    editCustom(letter, cu => { cu.variants = { ...(cu.variants || {}), [name]: e }; });
    say(`[배치안] ${letter} 지금 배치를 ${name} 로 남겼습니다 — 값을 바꿔 보고 불러오기로 돌아오세요`);
    refresh();
    return name;
}
export function variantLoad(letter, name) {
    const c = loadCandidates().find(x => x.letter === letter);
    const e = c && c.custom && c.custom.variants ? c.custom.variants[name] : null;
    if (!e) return Promise.resolve(null);
    say(`[배치안] ${letter} ${name} 을 불러와 다시 배치합니다`);
    return setCustom(letter, cu => ({ ...(e.custom || {}), variants: cu.variants }));
}
export function variantDelete(letter, name) {
    editCustom(letter, cu => {
        if (cu.variants) { delete cu.variants[name]; if (!Object.keys(cu.variants).length) delete cu.variants; }
    });
    say(`[배치안] ${letter} ${name} 을 지웠습니다`);
    refresh();
}

// ── 후보지 지도 (데스크탑 startMap · placeMap) ─────────────────────────────────
// 모든 후보지를 한 탭("후보지 지도")에 실제 자리대로. 범위 = 모든 후보지 원을 담는 원 + 1 km (50 m 단위로 올림).
// 그 범위가 5 km 안이면 엔진 geo 로 실제 건물(땅 높이 · 용도 색)을 세우고 - 데스크탑의 엔진 열기와 같다 -, 더 넓으면
// 엔진 멀리 단계로 세운다 (데스크탑은 넓으면 플러그인이 윤곽대로 그리지만 웹에서는 무거워 엔진에 맡긴다).
// 그 위에: 고객 건물(후보지 색을 옅게) · 후보지 건물(순위 색) · 도로(넓으면 큰길만, 후보지 원 안은 골목까지) + 큰길 이름 ·
// 반경 원 + 순위 색 띠 · 핀(땅에서 오르는 바늘 + 뜬 머리) · "1위 A 99점" 이름표 · 큰 고객 이름 · 아파트 단지 이름 ·
// 1위에서 거리 · 대기업 사업장 · 축척 막대 · 제목. 꾸밈 글 · 선과 도로 이름은 잠긴 도면층 (누름은 아래 건물 · 핀이 받는다).
// 바뀐 후보지가 없으면 다시 만들지 않고 만든 지도 탭으로. 딱지는 데스크탑과 같은 'map' {letter, …}
const MAP_TITLE = '후보지 지도', MAP_LAYER = '후보지 지도', MAP_DECO = '후보지 지도 · 글', MAP_ROADNAME = '도로 이름', GROUND_LAYER = '땅 높이';
const MAP_RANK = '후보지 순위';   // 순위 · 점수 이름표와 바탕판, 핀 옆 글자 - 따로 껐다 켜게
const MAP_OPEN_MAX = 5000, MAP_MARGIN = 1000;
const RANK_COL = [[0.95, 0.68, 0.10], [0.20, 0.55, 0.95], [0.30, 0.72, 0.38], [0.90, 0.35, 0.35], [0.62, 0.45, 0.88], [0.15, 0.70, 0.72]];
function rankColor(rank) { return RANK_COL[(Math.max(rank, 1) - 1) % 6]; }
function kmText(m) { return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`; }
// 앞의 시도 · 시 · 구 · 군 낱말을 뺀 주소 (데스크탑 shortAddress)
function shortAddress(c) {
    const full = S.addressWithFloor(c), cut = full.indexOf(' · ');
    const head = cut < 0 ? full : full.slice(0, cut), tail = cut < 0 ? '' : full.slice(cut);
    const w = head.split(' ');
    let i = 0;
    while (i < w.length - 1 && /.(도|시|구|군)$/.test(w[i])) ++i;
    return w.slice(i).join(' ') + tail;
}
// 글 폭 (넉넉히 - 한글 한 자 ≈ 1.1 h, 그 밖 ≈ 0.65 h)
function textW(s, h) {
    let w = 0;
    for (const ch of s) { const c = ch.codePointAt(0); if (c < 0x80) w += 0.65 * h; else if (c >= 0x800) w += 1.1 * h; }
    return w;
}
// 둘레 땅 높이를 한 장으로 받아 5186 점마다 표고 (데스크탑 G - 자료 없는 점은 범위에서 가장 낮은 땅). 못 읽으면 null
async function groundSampler(cx, cy, r) {
    if (flatGround || !api.geo.ground) return null;
    const [lon, lat] = S.to4326(cx, cy);
    let g = null;
    for (const level of ['near', 'far']) {
        try { g = await api.geo.ground({ lat, lon, radius: Math.min(50000, r), level }); break; } catch (e) { g = null; }
    }
    if (!g) return null;
    const H = g.heights, R = g.rows, C = g.cols;
    let lowest = Infinity;
    for (let i = 0; i < H.length; ++i) if (H[i] < lowest) lowest = H[i];
    if (!Number.isFinite(lowest)) return null;
    const atLL = (lo, la) => {
        const fr = (g.north - la) / g.stepLat, fc = (lo - g.west) / g.stepLon;
        const r0 = Math.floor(fr), c0 = Math.floor(fc);
        if (r0 < 0 || c0 < 0 || r0 >= R - 1 || c0 >= C - 1) return lowest;
        const tr = fr - r0, tc = fc - c0;
        let sum = 0, w = 0;
        for (const [dr, dc, ww] of [[0, 0, (1 - tr) * (1 - tc)], [0, 1, (1 - tr) * tc], [1, 0, tr * (1 - tc)], [1, 1, tr * tc]]) {
            const v = H[(r0 + dr) * C + c0 + dc];
            if (Number.isFinite(v)) { sum += v * ww; w += ww; }
        }
        return w > 1e-9 ? sum / w : lowest;
    };
    // 엔진 땅 메시와 같은 높이 - 네모마다 남서-북동 대각선으로 나눈 두 삼각형 (makeTerrain: a 남서 · b 남동 · c 북동 · d 북서, abc · acd)
    const atTri = (lo, la) => {
        const fr = (g.north - la) / g.stepLat, fc = (lo - g.west) / g.stepLon;
        const r0 = Math.floor(fr), c0 = Math.floor(fc);
        if (r0 < 0 || c0 < 0 || r0 >= R - 1 || c0 >= C - 1) return atLL(lo, la);
        const u = fc - c0, v = 1 - (fr - r0);
        const a = H[(r0 + 1) * C + c0], b = H[(r0 + 1) * C + c0 + 1], c = H[r0 * C + c0 + 1], d = H[r0 * C + c0];
        if (![a, b, c, d].every(Number.isFinite)) return atLL(lo, la);
        return u >= v ? a + u * (b - a) + v * (c - b) : a + v * (d - a) + u * (c - d);
    };
    return { at: (x, y) => { const [lo, la] = S.to4326(x, y); return atLL(lo, la); }, atLL, atTri, lowest, grid: g };
}
// 넓은 격자 gs 에 후보지 원마다 자세히 격자 - locals [{cx, cy, r (5186 m), g}] 안이면 그 높이 (엔진이 원 안은 자세히 땅에 건물을 앉힌다)
function mixGround(gs, locals) {
    for (const L of locals) [L.lon, L.lat] = S.to4326(L.cx, L.cy);
    const pick = (x, y) => { for (const L of locals) if ((x - L.cx) ** 2 + (y - L.cy) ** 2 <= L.r * L.r) return L.g; return gs; };
    const pickLL = (lo, la) => {
        for (const L of locals) {
            const dx = (lo - L.lon) * 111320 * Math.cos(la * Math.PI / 180), dy = (la - L.lat) * 111132;
            if (dx * dx + dy * dy <= L.r * L.r) return L.g;
        }
        return gs;
    };
    return { at: (x, y) => pick(x, y).at(x, y), atLL: (lo, la) => pickLL(lo, la).atLL(lo, la),
             lowest: Math.min(gs.lowest, ...locals.map(L => L.g.lowest)), grid: gs.grid, locals };
}
// 구 메시 (중심 c, 반지름 r) - 데스크탑 CAD_CreateSphere
function sphereMesh(r, seg = 16, ring = 10) {
    const P = [], I = [];
    for (let j = 0; j <= ring; ++j) {
        const v = j / ring * Math.PI, z = Math.cos(v), s = Math.sin(v);
        for (let i = 0; i < seg; ++i) { const u = i / seg * Math.PI * 2; P.push(r * s * Math.cos(u), r * s * Math.sin(u), r * z); }
    }
    for (let j = 0; j < ring; ++j)
        for (let i = 0; i < seg; ++i) {
            const a = j * seg + i, b = j * seg + (i + 1) % seg, c2 = a + seg, d = b + seg;
            I.push(a, c2, d, a, d, b);
        }
    return { positions: P, indices: I, smooth: 60 };
}
let mapSig = '';
// 땅 보기 (데스크탑 지형 색 · 등고선) - 한 가지 색 = 엔진 땅(도면층 '땅 높이'), 높이별 색 · 경사 = 같은 땅 높이 격자로 만든 색 메시(색마다 하나),
// 등고선 = 마칭 스퀘어 선 + 다섯 번째마다 높이 숫자. 모두 만들어 두고 도면층을 켜고 꺼서 고른다
const GROUND_BAND = '땅 높이 — 높이별 색', GROUND_SLOPE = '땅 높이 — 경사', GROUND_CONTOUR = '등고선';
const niceStep = raw => { for (const c of [5, 10, 20, 25, 50, 100, 200]) if (raw <= c) return c; return 500; };
function buildGroundViews(gs, area, D, txt) {
    if (!api.geo.toDrawingMany) return null;
    // 넓은 지도면 후보지 원 안은 엔진이 자세히 땅을 깔았다 (placeMap) - 원 안 색 · 등고선은 그 자세히 격자로, 넓은 격자에서는 원을 뺀다
    const locals = gs.locals || [];
    const holes = locals.map(L => { const [x, y] = D(L.cx, L.cy); return [x, y, L.r]; });
    const parts = [groundPart(gs.grid, gs.lowest, area.cx, area.cy, area.r, D, holes)];
    for (const L of locals) parts.push(groundPart(L.g.grid, L.g.lowest, L.cx, L.cy, L.r, D, []));
    const ps = parts.filter(Boolean);
    if (!ps.length) return null;
    const lo = Math.min(...ps.map(p => p.lo)), hi = Math.max(...ps.map(p => p.hi));
    const made = { band: [], slope: [], contour: [] };
    // 높이별 색 - 보기 좋은 간격(5 · 10 · 20 · 25 · 50 · 100 m)으로 6 ~ 9 띠, 낮은 초록 → 노랑 → 갈색 → 밝은 회갈색
    const band = niceStep(Math.max(1, (hi - lo) / 7));
    const b0 = Math.floor(lo / band), b1 = Math.floor(hi / band);
    const cstep = niceStep(Math.max(1, (hi - lo) / 12));
    const labels = [];
    let lines = 0;
    for (const p of ps) lines += groundPartViews(p, made, band, b0, b1, cstep, labels, 2 * area.r, txt);
    for (const [name, ids] of [[GROUND_BAND, made.band], [GROUND_SLOPE, made.slope], [GROUND_CONTOUR, made.contour]]) {
        if (!ids.length) continue;
        api.command(`-layer n "${name}"`);
        api.actions([{ type: 'edit_selected', op: 'set', ids, key: 'layer', value: name }, { type: 'edit_selected', op: 'deselect' }]);
        api.command(`-layer lock "${name}"`);
    }
    return { band, cstep, lines, bands: b1 - b0 + 1 };
}
// 격자 g 의 (ccx, ccy, cr) 원 안 칸 - holes [[x, y, r] 도면 m] 안 칸은 뺀다
function groundPart(g, lowest, ccx, ccy, cr, D, holes) {
    if (!g) return null;
    const R = g.rows, C = g.cols;
    const [clon, clat] = S.to4326(ccx, ccy);
    const dLat = cr / 111320, dLon = cr / (111320 * Math.cos(clat * Math.PI / 180));
    const r0 = Math.max(0, Math.floor((g.north - (clat + dLat)) / g.stepLat) - 1), r1 = Math.min(R - 1, Math.ceil((g.north - (clat - dLat)) / g.stepLat) + 1);
    const c0 = Math.max(0, Math.floor((clon - dLon - g.west) / g.stepLon) - 1), c1 = Math.min(C - 1, Math.ceil((clon + dLon - g.west) / g.stepLon) + 1);
    const nx = c1 - c0 + 1, ny = r1 - r0 + 1;
    if (nx < 3 || ny < 3) return null;
    // (i, j): i = 동쪽으로, j = 북쪽으로 (위에서 보면 반시계 삼각형)
    const flat = new Array(2 * nx * ny), h = new Float64Array(nx * ny);
    for (let j = 0; j < ny; ++j) {
        const row = r1 - j, lat = g.north - row * g.stepLat;
        for (let i = 0; i < nx; ++i) {
            const col = c0 + i, k = j * nx + i, v = g.heights[row * C + col];
            flat[2 * k] = g.west + col * g.stepLon; flat[2 * k + 1] = lat;
            h[k] = Number.isFinite(v) ? v : lowest;
        }
    }
    const xy = api.geo.toDrawingMany(flat);
    if (!xy || xy.length < 2 * nx * ny) return null;
    const X = (i, j) => xy[2 * (j * nx + i)], Y = (i, j) => xy[2 * (j * nx + i) + 1];
    const Hc = (i, j) => h[Math.min(ny - 1, Math.max(0, j)) * nx + Math.min(nx - 1, Math.max(0, i))];
    const [ox, oy] = D(ccx, ccy);
    const inside = new Uint8Array(nx * ny);   // 칸 (i, j) 가운데가 원 안 (구멍 밖)
    let lo = Infinity, hi = -Infinity;
    for (let j = 0; j + 1 < ny; ++j)
        for (let i = 0; i + 1 < nx; ++i) {
            const cx = (X(i, j) + X(i + 1, j + 1)) / 2, cy = (Y(i, j) + Y(i + 1, j + 1)) / 2;
            if ((cx - ox) ** 2 + (cy - oy) ** 2 > cr * cr) continue;
            if (holes.some(([hx, hy, hr]) => (cx - hx) ** 2 + (cy - hy) ** 2 <= hr * hr)) continue;
            inside[j * nx + i] = 1;
            const m = (Hc(i, j) + Hc(i + 1, j) + Hc(i, j + 1) + Hc(i + 1, j + 1)) / 4;
            lo = Math.min(lo, m); hi = Math.max(hi, m);
        }
    if (!Number.isFinite(lo)) return null;
    const midJ = ny >> 1, midI = nx >> 1;
    const stepX = Math.hypot(X(1, midJ) - X(0, midJ), Y(1, midJ) - Y(0, midJ)) || 30, stepY = Math.hypot(X(midI, 1) - X(midI, 0), Y(midI, 1) - Y(midI, 0)) || 30;
    return { nx, ny, xy, h, X, Y, Hc, inside, lo, hi, stepX, stepY };
}
// 한 격자 조각의 높이별 색 · 경사 메시와 등고선 (band · cstep 은 지도 전체에서 같게) - 만든 등고선 수
function groundPartViews(p, made, band, b0, b1, cstep, labels, span, txt) {
    const { nx, ny, xy, h, X, Y, Hc, inside, stepX, stepY } = p;
    // 고른 칸만 메시 하나로 (쓰는 점만 새로 번호)
    const cellsMesh = (keep, col, kind) => {
        const remap = new Int32Array(nx * ny).fill(-1), P = [], I = [];
        const use = k => { if (remap[k] < 0) { remap[k] = P.length / 3; P.push(xy[2 * k], xy[2 * k + 1], h[k]); } return remap[k]; };
        for (let j = 0; j + 1 < ny; ++j)
            for (let i = 0; i + 1 < nx; ++i) {
                if (!inside[j * nx + i] || !keep(i, j)) continue;
                const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
                I.push(use(a), use(b), use(d), use(a), use(d), use(c));
            }
        if (!I.length) return;
        const id = api.createMesh({ positions: P, indices: I, color: col, smooth: 60 });
        if (id < 0) return;
        api.setTag(id, 'map', { letter: '', ground: kind });
        made[kind].push(id);
    };
    const PAL = [[0.16, 0.33, 0.20], [0.36, 0.45, 0.22], [0.55, 0.50, 0.26], [0.52, 0.38, 0.24], [0.62, 0.58, 0.54]];
    const cellBand = (i, j) => Math.floor((Hc(i, j) + Hc(i + 1, j) + Hc(i, j + 1) + Hc(i + 1, j + 1)) / 4 / band);
    for (let b = b0; b <= b1; ++b) {
        const t = b1 > b0 ? (b - b0) / (b1 - b0) : 0, f = t * 4, k = Math.min(3, Math.floor(f)), u = f - k;
        cellsMesh((i, j) => cellBand(i, j) === b, PAL[k].map((v, q) => v + (PAL[k + 1][q] - v) * u), 'band');
    }
    // 경사 - 앞뒤 sk 칸(약 80 ~ 100 m)에 걸쳐 잰 실제 기울기: 5 % 아래 어둡게 · 5 ~ 10 % 노랑 · 10 ~ 15 % 주황 · 15 % 넘음 빨강 (걸어오기 힘든 비탈)
    const sk = Math.max(1, Math.round((80 / Math.min(stepX, stepY) - 1) / 2));
    const slope = new Float32Array(nx * ny);
    for (let j = 0; j + 1 < ny; ++j)
        for (let i = 0; i + 1 < nx; ++i) {
            if (!inside[j * nx + i]) continue;
            const dx = ((Hc(i + 1 + sk, j) + Hc(i + 1 + sk, j + 1)) - (Hc(i - sk, j) + Hc(i - sk, j + 1))) / (2 * (2 * sk + 1) * stepX);
            const dy = ((Hc(i, j + 1 + sk) + Hc(i + 1, j + 1 + sk)) - (Hc(i, j - sk) + Hc(i + 1, j - sk))) / (2 * (2 * sk + 1) * stepY);
            slope[j * nx + i] = Math.hypot(dx, dy) * 100;
        }
    const CUT = [-1, 5, 10, 15, 1e9], SCOL = [[0.17, 0.19, 0.17], [0.62, 0.56, 0.20], [0.78, 0.45, 0.16], [0.78, 0.20, 0.16]];
    for (let c = 0; c < 4; ++c) cellsMesh((i, j) => { const v = slope[j * nx + i]; return v > CUT[c] && v <= CUT[c + 1]; }, SCOL[c], 'slope');
    // 등고선 - 다섯 번째마다 밝게 + 높이 숫자 (땅 위 0.6 m)
    let lines = 0;
    for (let lv = Math.ceil(p.lo / cstep) * cstep; lv <= p.hi; lv += cstep) {
        const adj = new Map();
        const link = (p, q) => { (adj.get(p) || adj.set(p, []).get(p)).push(q); (adj.get(q) || adj.set(q, []).get(q)).push(p); };
        const ek = (i, j, dir) => (j * nx + i) * 2 + dir;   // dir 0 = 동쪽 변, 1 = 북쪽 변
        const cr = (a, b) => (a < lv) !== (b < lv);
        for (let j = 0; j + 1 < ny; ++j)
            for (let i = 0; i + 1 < nx; ++i) {
                if (!inside[j * nx + i]) continue;
                const ks = [];
                if (cr(Hc(i, j), Hc(i + 1, j))) ks.push(ek(i, j, 0));
                if (cr(Hc(i + 1, j), Hc(i + 1, j + 1))) ks.push(ek(i + 1, j, 1));
                if (cr(Hc(i, j + 1), Hc(i + 1, j + 1))) ks.push(ek(i, j + 1, 0));
                if (cr(Hc(i, j), Hc(i, j + 1))) ks.push(ek(i, j, 1));
                if (ks.length === 2) link(ks[0], ks[1]);
                else if (ks.length === 4) {   // 안장 - 가운데 값으로 짝
                    const hiC = (Hc(i, j) + Hc(i + 1, j) + Hc(i, j + 1) + Hc(i + 1, j + 1)) / 4 >= lv, hiA = Hc(i, j) >= lv;
                    if (hiC === hiA) { link(ks[0], ks[1]); link(ks[2], ks[3]); } else { link(ks[0], ks[3]); link(ks[1], ks[2]); }
                }
            }
        const pt = key => {
            const k = key >> 1, dir = key & 1, i = k % nx, j = (k - i) / nx, i2 = dir === 0 ? i + 1 : i, j2 = dir === 0 ? j : j + 1;
            const a = Hc(i, j), b = Hc(i2, j2), t = Math.abs(b - a) < 1e-9 ? 0.5 : (lv - a) / (b - a);
            return [X(i, j) + (X(i2, j2) - X(i, j)) * t, Y(i, j) + (Y(i2, j2) - Y(i, j)) * t];
        };
        const major = Math.abs(lv) % (cstep * 5) < 1e-6;
        const col = major ? [0.86, 0.78, 0.58] : [0.55, 0.50, 0.40];
        const done = new Set();
        for (const k0 of adj.keys()) {
            if (done.has(k0)) continue;
            let start = k0;
            {   // 사슬 끝(이웃 1개)부터 - 고리면 아무 데서나
                const seen = new Set([k0]);
                let prev = k0, cur = k0;
                for (;;) {
                    const n = adj.get(cur);
                    if (n.length < 2) { start = cur; break; }
                    const nxt = n[0] === prev ? n[1] : n[0];
                    if (seen.has(nxt)) break;
                    seen.add(nxt); prev = cur; cur = nxt;
                }
            }
            const chain = [];
            let prev = -1, cur = start;
            while (!done.has(cur)) {
                done.add(cur);
                chain.push(pt(cur));
                const n = adj.get(cur);
                let nxt = -1;
                for (const q of n) if (q !== prev && !done.has(q)) { nxt = q; break; }
                if (nxt < 0) { if (n.includes(start) && chain.length > 2) chain.push(chain[0]); break; }
                prev = cur; cur = nxt;
            }
            // 짧은 가는 선(약 200 m 아래 - 작은 둔덕)은 건너뛴다. 객체 하나 만드는 데 3만 객체 장면에서 10 ms 넘게 들어
            // 딱지도 붙이지 않는다 (도면층 '등고선' 으로 고른다)
            if (chain.length < (major ? 3 : 8)) continue;
            const P = [];
            for (const q of chain) P.push(q[0], q[1], lv + 0.6);
            const id = api.createPolyline({ points: P, closed: false, color: col });
            if (id < 0) continue;
            made.contour.push(id);
            ++lines;
            // 굵은 선에 높이 숫자 - 사슬 가운데, 다른 숫자와 지도 폭/15 넘게 떨어진 곳만 (최대 40개)
            if (major && chain.length > 12 && labels.length < 40) {
                const mid = chain[chain.length >> 1];
                if (!labels.some(q => Math.hypot(q[0] - mid[0], q[1] - mid[1]) < span / 15)) {
                    const tid = api.createText({ text: `${Math.round(lv)} m`, position: [mid[0], mid[1], lv + 1.5], height: Math.max(6, txt * 0.22), color: [0.90, 0.84, 0.66] });
                    if (tid >= 0) { made.contour.push(tid); labels.push(mid); }
                }
            }
        }
    }
    return lines;
}
const GROUND_VIEW_NAMES = ['한 가지 색', '높이별 색', '경사(걷기 힘든 곳)'];
// 지금 지도 탭의 땅 보기 - 고른 도면층만 켜고, 등고선은 체크대로. 없는 도면층은 건너뜀
export function applyGroundLayers() {
    if (!activeIsMap()) return false;
    const sc = api.scene(0), have = new Set(((sc && sc.layers) || []).map(l => l.name));
    const v = Math.min(2, Math.max(0, state.settings.groundView | 0));
    if (v > 0 && !have.has(v === 1 ? GROUND_BAND : GROUND_SLOPE)) { say('[지도] 이 지도에는 땅 색이 없습니다 — 후보지 지도를 다시 만들면 생깁니다'); return false; }
    for (const [name, on] of [[GROUND_LAYER, v === 0], [GROUND_BAND, v === 1], [GROUND_SLOPE, v === 2], [GROUND_CONTOUR, !!state.settings.contours]])
        if (have.has(name)) api.command(`-layer ${on ? 'on' : 'off'} "${name}"`);
    return true;
}
// 지도 투명도 (데스크탑 g_mapAlpha · applyMapTone) - 1 = 지도 그대로, 낮추면 둘레 건물 · 도로가 비쳐 후보지 · 고객 건물 · 원 · 핀 · 글이 도드라짐.
// 불투명도만으론 겹친 메시가 진하게 남아 같은 비율로 색도 회색(0.36) 쪽으로. 바꾸기 전 색은 남겨 두고 1 로 돌리면 되돌린다 (지도를 새로 만들면 버린다)
const mapTone = { alpha: 1, sig: '', orig: null };
function activeIsMap() { const on = (api.documents() || []).find(d => d.active); return !!on && on.name === MAP_TITLE; }
function mapFadeable(info) {
    const t = info.plugin;
    if (!t) return /^건물:/.test(info.layer || '');               // 엔진이 세운 둘레 건물 (딱지 없음)
    if (t.type === 'sitemark') return !!t.data && t.data.kind === 'road';   // 도로
    return false;                                                    // 후보지 · 고객 건물 · 원 · 핀 · 글
}
export function applyMapTone() {
    if (!activeIsMap()) return -1;
    if (mapTone.sig !== mapSig) { mapTone.orig = null; mapTone.sig = mapSig; }
    const a = Math.min(1, Math.max(0, mapTone.alpha)), full = a >= 0.999;
    if (full && !mapTone.orig) return 0;
    if (!mapTone.orig) {
        mapTone.orig = new Map();   // 색 키 → {color, byLayer, ids}
        const sc = api.scene(1000000);
        for (const o of (sc && sc.objects) || []) {
            const info = api.object(o.id);
            if (!info || !mapFadeable(info) || !info.color) continue;
            const key = info.color.map(v => v.toFixed(4)).join(',') + (info.colorByLayer ? '|L' : '');
            if (!mapTone.orig.has(key)) mapTone.orig.set(key, { color: info.color.slice(), byLayer: !!info.colorByLayer, ids: [] });
            mapTone.orig.get(key).ids.push(o.id);
        }
    }
    const groups = [...mapTone.orig.values()];
    const all = groups.flatMap(g => g.ids);
    if (!all.length) return 0;
    const acts = [{ type: 'edit_selected', op: 'set', ids: all, key: 'opacity', value: full ? 1 : a }];
    for (const g of groups) {
        acts.push({ type: 'edit_selected', op: 'set', ids: g.ids, key: 'color', value: full ? g.color : g.color.map(v => v * a + 0.36 * (1 - a)) });
        if (full && g.byLayer) acts.push({ type: 'edit_selected', op: 'set', ids: g.ids, key: 'colorByLayer', value: true });
    }
    acts.push({ type: 'edit_selected', op: 'deselect' });
    api.transaction('지도 투명도', () => api.actions(acts));
    if (full) mapTone.orig = null;
    say(`[지도] 지도 투명도 ${Math.round(a * 100)}% — 둘레 건물·도로 ${S.withCommas(all.length)}개`);
    return all.length;
}
// 원 굵기 (데스크탑 applyRingWidth) - 지금 지도 탭의 반경 원 띠를 설정 굵기로 다시 (0 = 가는 선만)
export function applyRingWidth() {
    if (!activeIsMap()) return -1;
    const f = state.settings.ringWidth;
    const rings = [], bands = [];
    for (const t of api.tagged() || []) {
        if (t.type !== 'map' || !t.data) continue;
        if (t.data.kind === 'ring') rings.push(t);
        else if (t.data.kind === 'band') bands.push(t.id);
    }
    if (!rings.length) return 0;
    let made = 0;
    api.command(`-layer unlock "${MAP_DECO}"`);
    api.transaction('원 굵기', () => {
        if (bands.length) api.actions([{ type: 'edit_selected', op: 'delete', ids: bands }]);
        if (f <= 0) return;
        const ids = [];
        for (const rg of rings) {
            const o = api.object(rg.id);
            if (!o || !o.bounds) continue;
            const mn = o.bounds.min, mx = o.bounds.max, r = (mx[0] - mn[0]) / 2, cx = (mn[0] + mx[0]) / 2, cy = (mn[1] + mx[1]) / 2;
            const bw = rg.data.bw > 0 ? rg.data.bw : r * 0.05;
            const w = Math.min(bw * f, r * 0.5), rIn = r - w / 2, rOut = r + w / 2, z = mn[2] - 0.2, P = [], I = [];
            for (let k = 0; k < 96; ++k) {
                const t = k * Math.PI / 48;
                P.push(cx + rIn * Math.cos(t), cy + rIn * Math.sin(t), z, cx + rOut * Math.cos(t), cy + rOut * Math.sin(t), z);
                const a = 2 * k, b = a + 1, c2 = 2 * ((k + 1) % 96), d = c2 + 1;
                I.push(a, b, d, a, d, c2);
            }
            const id = api.createMesh({ positions: P, indices: I, color: o.color || [0.9, 0.7, 0.2] });
            if (id < 0) continue;
            api.setTag(id, 'map', { letter: rg.data.letter, kind: 'band', f });
            ids.push(id);
            ++made;
        }
        if (ids.length) api.actions([{ type: 'edit_selected', op: 'set', ids, key: 'layer', value: MAP_DECO }, { type: 'edit_selected', op: 'deselect' }]);
    });
    api.command(`-layer lock "${MAP_DECO}"`);
    say(f > 0 ? `[지도] 원 굵기 ×${S.fmt1(f)} — 띠 ${made}개` : '[지도] 원 굵기 0 — 가는 선만');
    return made;
}
// 탭 이름들 - 지금 탭에 * (시험)
export function mapTabs() { return (api.documents() || []).map(d => d.name + (d.active ? '*' : '')).join('|'); }
// ③ 후보지 지도 단추
export function startMap() {
    return busy('후보지 지도', async () => {
        const { cands, ranks } = await ranked();
        if (!cands.length) { say('[지도] 후보지가 없습니다 — ① 에서 주소로 찾고 고객을 골라 저장하세요'); return null; }
        const sites = [];
        let k = 0;
        for (const r of ranks) {
            const c = cands[r.index];
            ++k;
            if (!Array.isArray(c.centre) || c.centre.length < 2) continue;
            sites.push({ letter: String(c.letter || ''), label: shortAddress(c), a1: String(c.a1 || ''), rank: k, score: r.score, target: r.targetPeople,
                         cx: +c.centre[0], cy: +c.centre[1], radius: +c.radius || 500,
                         custs: S.activeCustomers(c).map(cu => ({ a1: String(cu.a1 || ''), name: String(cu.name || ''), people: +cu.people || 0 })) });
        }
        if (!sites.length) { say('[지도] 자리를 아는 후보지가 없습니다(예전 목록)'); return null; }
        // 바뀐 것이 없으면 만든 지도 탭으로 (후보지 자리 · 반경 · 순위 · 점수 · 고객 · 자료 주소가 같으면 같은 지도)
        const sig = JSON.stringify([api.geo.base ? api.geo.base() : '', sites]);
        const old = api.findDocument(MAP_TITLE);
        if (old >= 0 && sig === mapSig) {
            const on = (api.documents() || []).find(d => d.active);
            if (on && on.index === old) say('[지도] 바뀐 후보지가 없어 지금 지도 그대로입니다');
            else if (api.activateDocument(old)) say('[지도] 바뀐 후보지가 없어 만들어 둔 지도 탭으로 갑니다');
            return { sites: sites.length, reused: true };
        }
        // 범위 - 모든 후보지 원을 담는 원 + 1 km
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const m of sites) { x0 = Math.min(x0, m.cx - m.radius); y0 = Math.min(y0, m.cy - m.radius); x1 = Math.max(x1, m.cx + m.radius); y1 = Math.max(y1, m.cy + m.radius); }
        const area = { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, r: 0 };
        for (const m of sites) area.r = Math.max(area.r, Math.hypot(m.cx - area.cx, m.cy - area.cy) + m.radius);
        area.r = Math.ceil((area.r + MAP_MARGIN) / 50) * 50;
        area.real = area.r <= MAP_OPEN_MAX;
        say(`[지도] 후보지 ${sites.length}곳 둘레 건물을 읽는 중…` + (area.real ? ` (실제 건물 반경 ${kmText(area.r)})` : ` (범위가 넓어 ${kmText(area.r)} 전체 건물을 ${area.r > 9000 ? '멀리 단계로' : '엔진으로'})`));
        cutOff();
        if (old >= 0) api.closeDocument(old);   // 앞 지도 탭은 닫고 새로
        api.newDocument(MAP_TITLE);
        mapSig = sig;
        return placeMap(sites, area);
    });
}
async function placeMap(sites, area) {
    const t0 = performance.now();
    const [alon, alat] = S.to4326(area.cx, area.cy);
    api.geo.setOrigin(alat, alon);
    // 자료 읽기는 모두 엔진이 건물을 세우기 전에 - 건물 수만 동이 선 장면은 한 장 그리는 데 오래 걸려
    // 그 사이에 끼는 타일 받기 · 풀기가 수십 배 느려진다 (빈 장면 0.2초 → 12~18초)
    flatGround = false;
    const nearOf = m => { const d = toDrawing5186([[m.cx, m.cy]]); return d ? [d[0], d[1]] : [0, 0]; };
    // 땅 높이 - 지도 범위 + 둘레(제목 · 축척 · 이름표 자리)
    let gs = await groundSampler(area.cx, area.cy, area.r + Math.max(1500, area.r * 0.3));
    const gsFar = gs && gs.grid.level === 'far' ? gs : null;   // 도로가 원 밖에서 엔진 멀리 땅과 같은 높이를 쓰게 (prepRoads)
    // 넓은 지도는 후보지 원을 엔진이 자세히 세운다 (아래 1) - 원 안의 도로 · 원 · 글 · 땅 색도 같은 자세히 높이로 (넓은 격자는 수 m 어긋나 도로가 가게 바닥을 덮었다)
    if (gs && !area.real && gs.grid.level !== 'near') {
        const locals = [];
        for (const m of sites) {
            const g = await groundSampler(m.cx, m.cy, m.radius + 400);
            if (g && g.grid.level === 'near') locals.push({ cx: m.cx, cy: m.cy, r: m.radius + 100, g });
        }
        if (locals.length) gs = mixGround(gs, locals);
    }
    // 도로 - 범위 전체(넓을수록 큰길만), 후보지 원 + 100 m 안은 골목까지 (읽기만, 만들기는 아래 4)
    let roadPrep = null;
    try { roadPrep = await prepRoads(alat, alon, area.r, { far: area.r > 9000 && gsFar, detail: sites.map(m => { const d = nearOf(m); return [d[0], d[1], m.radius + 100]; }) }); }
    catch (e) { say('[지도] 도로를 못 읽음 — ' + e.message); }
    // 후보지마다 둘레 건물 (큰 고객 이름표 자리 · 층수)
    const nearB = [];
    for (const m of sites) {
        try { nearB.push((await S.buildingsWithin(api.geo, m.cx, m.cy, m.radius)).buildings); }
        catch (e) { nearB.push([]); say(`  ${m.letter}: 둘레 건물을 못 읽음 — ${e.message}`); }
    }
    // 아파트 단지 - 범위 안 공동주택을 (법정동, 이름 띄어쓰기 뺀 것)으로 묶어 연면적 8,000 m² 넘는 것
    let apts = [];
    try { apts = await apartmentsWithin(area); } catch (e) { say('[지도] 아파트 단지를 못 읽음 — ' + e.message); }
    // 1) 실제 건물 - 엔진 geo (땅 면 · 땅에 앉힌 건물 · 용도 색)
    // 범위가 넓으면 후보지 원부터 자세히 - 엔진은 한 번에 6만 동까지만 세우고 칸 순서로 채워, 넓은 범위 한 번이면
    // 후보지 둘레가 통째로 빠질 수 있다 (10 km 지도에서 B 원 안이 비었음). 뒤의 넓은 build 는 이미 선 건물 · 자세히 받은 칸을 건너뛴다
    let preMade = 0;
    if (!area.real) for (const m of sites) {
        const [mlon, mlat] = S.to4326(m.cx, m.cy);
        try { const p = await api.geo.build(mlat, mlon, m.radius + 100, false); preMade += p.made || 0; }
        catch (e) { say(`  ${m.letter}: 원 안 건물을 못 세움 — ${e.message}`); }
    }
    let built = null;
    try { built = await api.geo.build(alat, alon, area.r, area.r > 9000); flatGround = !!built.groundError; }
    catch (e) { say('[지도] 건물 - ' + e.message); }
    // 2) 엔진이 평지로 세웠으면(땅 자료 없음 · 칸이 너무 많음) 플러그인도 평지에
    if (flatGround) gs = null;
    const grd = !!gs;
    const G = (x, y) => (gs ? gs.at(x, y) : 0);
    const ringTop = (cx, cy, r) => {
        if (!grd) return 0;
        let t = -Infinity;
        for (let k = 0; k < 96; ++k) t = Math.max(t, G(cx + r * Math.cos(k * Math.PI / 48), cy + r * Math.sin(k * Math.PI / 48)));
        return Math.max(t, G(cx, cy));
    };
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const m of sites) { x0 = Math.min(x0, m.cx - m.radius); y0 = Math.min(y0, m.cy - m.radius); x1 = Math.max(x1, m.cx + m.radius); y1 = Math.max(y1, m.cy + m.radius); }
    const span = Math.max(x1 - x0, y1 - y0);
    const txt = Math.max(40, span / 32);   // 이름표 높이(m) - 멀리 떨어져도 보이게
    const pinR = Math.max(14, span / 220), pinH = Math.max(120, span / 25);
    const D = (x, y) => { const d = toDrawing5186([[x, y]]); return d ? [d[0], d[1]] : [0, 0]; };
    // 3) 고객 건물 · 후보지 건물 - 엔진이 세운 건물에 색 · 딱지만 (도면층 = 용도 그대로)
    const want = new Map();   // A1 → {col, letter, cust}
    for (const m of sites) {
        const c = rankColor(m.rank), cc = c.map(v => 0.55 + v * 0.45);
        for (const cu of m.custs) if (cu.a1) want.set(cu.a1, { col: cc, letter: m.letter, cust: true });
        if (m.a1) want.set(m.a1, { col: c, letter: m.letter, cust: false });
    }
    const near = sites.map(m => { const d = D(m.cx, m.cy); return [d[0], d[1], m.radius + 80]; });
    const roof = new Map();   // A1 → 지붕 z (엔진 건물, 땅 높이 포함)
    const tintGroups = new Map();
    let tinted = 0;
    const sc = api.scene(400000);
    for (const o of (sc && sc.objects) || []) {
        if (!o.center || !near.some(([nx, ny, nr]) => (o.center[0] - nx) ** 2 + (o.center[1] - ny) ** 2 <= nr * nr)) continue;
        const info = api.object(o.id), a = shpAttrs(info), w = a && want.get(a.A1);
        if (!w) continue;
        const key = w.col.join(',') + '|' + w.letter;
        if (!tintGroups.has(key)) tintGroups.set(key, { col: w.col, letter: w.letter, ids: [] });
        tintGroups.get(key).ids.push(o.id);
        if (w.cust && info.bounds) roof.set(a.A1, Math.max(roof.get(a.A1) || -Infinity, info.bounds.max[2]));
        ++tinted;
    }
    for (const g of tintGroups.values()) {
        api.actions([{ type: 'edit_selected', op: 'set', ids: g.ids, key: 'color', value: g.col }, { type: 'edit_selected', op: 'deselect' }]);
        for (const id of g.ids) api.setTag(id, 'map', { letter: g.letter, building: true });
    }
    // 4) 도로 - 위에서 읽은 것으로 띠 메시 (종류마다 하나)
    let roads = { km: 0, meshes: 0, names: [] };
    if (roadPrep) try { roads = makeRoads(roadPrep); } catch (e) { say('[지도] 도로 - ' + e.message); }
    // 7) 그리기 - 한 번에 되돌리기
    const layerIds = new Map([[MAP_LAYER, []], [MAP_DECO, []], [MAP_ROADNAME, []], [MAP_RANK, []]]);
    const frame = [], spheres = [], plates = [];
    let count = 0;
    const finish = (id, letter, deco, extra) => {
        if (id < 0) return -1;
        layerIds.get(deco === 'rank' ? MAP_RANK : deco ? MAP_DECO : MAP_LAYER).push(id);   // deco: false · true(잠긴 꾸밈) · 'rank'
        api.setTag(id, 'map', Object.assign({ letter }, extra || {}));
        ++count;
        return id;
    };
    // 글 상자(5186 m) 안 가장 높은 땅 - 글 시작점 땅에만 맞추면 언덕을 넘는 부분이 땅에 묻힌다 (7 × 3 점)
    const maxG = (x0, y0, x1, y1) => {
        if (!gs) return 0;
        let h = -Infinity;
        for (let i = 0; i <= 6; ++i) for (let j = 0; j <= 2; ++j) h = Math.max(h, G(x0 + (x1 - x0) * i / 6, y0 + (y1 - y0) * j / 2));
        return h;
    };
    const lift = Math.min(60, Math.max(3, txt * 0.15));   // 둘레 낮은 건물(공장 · 상가) 위로 - 평면에서 건물이 글을 덮지 않게
    // 글 - 글이 덮는 땅 가운데 가장 높은 곳 + lift 위 (zAbs 를 주면 그 높이 그대로)
    const text = (x, y, z, s, h, col, letter, deco, zAbs) => {
        const d = D(x, y);
        const zz = zAbs !== undefined ? zAbs : z + maxG(x, y - h * 0.3, x + textW(s, h), y + h) + lift + (grd ? 3 : 0);
        return finish(api.createText({ text: s, position: [d[0], d[1], zz], height: h, color: col }), letter, deco);
    };
    // 글 바탕판 - 글 상자(5186 m: 왼쪽 아래 x, y · 폭 w · 높이 h)보다 조금 크게, z 높이에 어두운 판 (누르면 그 후보지)
    const plate = (x, y, w, h, z, letter) => {
        const pad = h * 0.18;
        const d = toDrawing5186([[x - pad, y - pad], [x + w + pad, y - pad], [x + w + pad, y + h + pad], [x - pad, y + h + pad]]);
        if (!d) return -1;
        const id = finish(api.createMesh({ positions: [d[0], d[1], z, d[2], d[3], z, d[4], d[5], z, d[6], d[7], z], indices: [0, 1, 2, 0, 2, 3], color: [0.07, 0.07, 0.09] }), letter, 'rank');
        if (id >= 0) { api.setTag(id, 'map', { letter, kind: 'plate' }); plates.push(id); }
        return id;
    };
    const poly = (pts5186, zs, col, letter, deco, closed) => {
        const d = toDrawing5186(pts5186);
        if (!d) return -1;
        const P = [];
        for (let i = 0; i < pts5186.length; ++i) P.push(d[2 * i], d[2 * i + 1], zs[i]);
        return finish(api.createPolyline({ points: P, closed: !!closed, color: col }), letter, deco);
    };
    let aptLabels = 0;
    api.transaction('후보지 지도', () => {
        // 큰길 이름 - 같은 이름의 길이를 모아 긴 차례로 10개, 그 이름의 가장 긴 선분 가운데에 길 방향으로
        const order = roads.names.filter(n => n.best > 0).map(n => [n.len * (n.cls <= 1 ? 2 : 1), n]).sort((a, b) => b[0] - a[0]);
        const rh = Math.max(10, txt * 0.28);
        for (let k = 0; k < order.length && k < 10; ++k) {
            const n = order[k][1];
            let ang = n.ang;
            if (ang > 1.5708) ang -= Math.PI;   // 글이 거꾸로 서지 않게
            if (ang < -1.5708) ang += Math.PI;
            const w = rh * 0.9 * S.byteLen(n.name) / 3;   // 대충 한 글자 = 3바이트 ≈ 높이 0.9
            const sx = n.mx - Math.cos(ang) * w / 2 + Math.sin(ang) * rh / 2, sy = n.my - Math.sin(ang) * w / 2 - Math.cos(ang) * rh / 2;
            // 길 방향으로 글 길이를 따라 가장 높은 땅 위 (시작점 땅만 보면 언덕에서 글이 묻힌다)
            let gmax = -Infinity;
            for (let i = 0; i <= 6 && gs; ++i) {
                const p = api.geo.fromDrawing(sx + Math.cos(ang) * w * i / 6, sy + Math.sin(ang) * w * i / 6);
                if (p) gmax = Math.max(gmax, gs.atLL(p[1], p[0]));
            }
            const nz = 3 + (grd ? 1.5 : 0) + (Number.isFinite(gmax) ? gmax : 0);
            const id = api.createText({ text: n.name, position: [sx, sy, nz], height: rh, color: [0.92, 0.90, 0.80], rotation: ang * 180 / Math.PI });
            if (id < 0) continue;
            layerIds.get(MAP_ROADNAME).push(id);
            api.setTag(id, 'map', { letter: '', roadName: true });
            ++count;
        }
        // 글 상자(5186 m: x0, y0, x1, y1) - 아파트 이름표가 고객 · 후보지 이름표와 겹치지 않게
        const taken = [];
        sites.forEach((m, i) => {
            const col = rankColor(m.rank);
            const custOf = new Map(m.custs.map(cu => [cu.a1, cu]));
            const named = [];
            for (const b of nearB[i]) { const cu = custOf.get(b.a1); if (cu) named.push([cu.people, cu, b]); }
            named.sort((a, b) => b[0] - a[0]);
            for (let n = 0; n < named.length && n < 4; ++n) {
                const [, cu, b] = named[n];
                const lab = `${cu.name} · ${S.withCommas(cu.people)}명`;
                // 붙은 건물들의 이름표가 한데 포개지지 않게 - 겹치면 한 줄씩 위로(최대 5줄)
                const ch = txt * 0.4, cw = textW(lab, ch);
                let ly = b.cy;
                for (let tries = 0; tries < 5; ++tries) {
                    if (!taken.some(t => b.cx < t[2] && t[0] < b.cx + cw && ly - ch * 0.4 < t[3] && t[1] < ly + ch * 1.4)) break;
                    ly += ch * 1.9;
                }
                const top = roof.get(b.a1);
                if (top !== undefined) text(b.cx, ly, 0, lab, ch, [0.95, 0.88, 0.62], m.letter, false, top + 5 + (grd ? 3 : 0));
                else text(b.cx, ly, Math.min(Math.max(Math.max(b.floors, 1) * 3.5, 3), 200) + 5, lab, ch, [0.95, 0.88, 0.62], m.letter);
                taken.push([b.cx, ly - ch * 0.4, b.cx + cw, ly + ch * 1.4]);
            }
            // 반경 원 + 경계 띠 (기본 폭 = 반경 5 % · 지도 폭/250 · 5 m 중 큰 것, 반경 15 % 넘지 않게 × 설정 '원 굵기')
            const bw = Math.min(Math.max(m.radius * 0.05, span / 250, 5), m.radius * 0.15);
            const rz = ringTop(m.cx, m.cy, m.radius) + (grd ? 2 : 0);
            const circ = [];
            for (let k = 0; k < 128; ++k) circ.push([m.cx + m.radius * Math.cos(k * Math.PI / 64), m.cy + m.radius * Math.sin(k * Math.PI / 64)]);
            const ring = poly(circ, circ.map(() => rz + 1), col, m.letter, false, true);
            if (ring >= 0) { api.setTag(ring, 'map', { letter: m.letter, kind: 'ring', bw }); frame.push(ring); }
            const f = state.settings.ringWidth;
            if (f > 0) {
                const w = Math.min(bw * f, m.radius * 0.5), rIn = m.radius - w / 2, rOut = m.radius + w / 2, pts = [];
                for (let k = 0; k < 96; ++k) {
                    const t = k * Math.PI / 48;
                    pts.push([m.cx + rIn * Math.cos(t), m.cy + rIn * Math.sin(t)], [m.cx + rOut * Math.cos(t), m.cy + rOut * Math.sin(t)]);
                }
                const d = toDrawing5186(pts), P = [], I = [];
                for (let k = 0; k < pts.length; ++k) P.push(d[2 * k], d[2 * k + 1], rz + 0.8);
                for (let k = 0; k < 96; ++k) { const a = 2 * k, b = a + 1, c2 = 2 * ((k + 1) % 96), dd = c2 + 1; I.push(a, b, dd, a, dd, c2); }
                const band = finish(api.createMesh({ positions: P, indices: I, color: col }), m.letter, true);
                if (band >= 0) api.setTag(band, 'map', { letter: m.letter, kind: 'band', f });
            }
            // 핀 = 땅에서 올라가는 가는 바늘(선, 누름 대상 아님) + 높이 뜬 머리(구, 누르면 그 후보지)
            const gz = G(m.cx, m.cy);
            const needle = poly([[m.cx, m.cy], [m.cx, m.cy]], [gz, gz + pinH], col, m.letter, true);
            if (needle >= 0) frame.push(needle);
            const c = D(m.cx, m.cy);
            const head = finish(api.createMesh({ ...sphereMesh(pinR * 1.6), color: col, position: [c[0], c[1], gz + pinH] }), m.letter, false);
            if (head >= 0) { api.setTag(head, 'map', { letter: m.letter, kind: 'pin' }); frame.push(head); spheres.push(head); }
            // 이름표는 원 오른쪽 바깥(건물과 안 겹치게) + 핀 머리 옆에 글자 하나.
            // 땅 위에 두면 빽빽한 건물에 가려 안 보인다 - 핀 머리 높이(건물보다 위)에 띄우고 어두운 바탕판을 깐다
            const zTop = gz + pinH, zPlate = zTop - Math.max(5, txt * 0.08);   // 판은 글보다 넉넉히 아래 (1 m 면 멀리서 깊이가 겹쳐 판이 글을 덮는다)
            // 이름표는 원 오른쪽 바깥 - 반경이 작으면 핀 옆 글자와 겹치니 그 글자 오른쪽 끝보다 더 밖에서 시작
            const pinTextEnd = m.cx + pinR * 2.2 + textW(m.letter, txt * 1.6) + txt * 0.6;
            const lx = Math.max(m.cx + m.radius + txt * 0.4, pinTextEnd);
            const head1 = `${m.rank}위 ${m.letter} · ${S.withCommas(m.score)}점`, head2 = `${m.label} · 표적 ${S.withCommas(m.target)}명 · 반경 ${kmText(m.radius)}`;
            plate(lx, m.cy - txt * 0.9, Math.max(textW(head1, txt * 1.6), textW(head2, txt * 0.6)), txt * 2.7, zPlate, m.letter);
            text(lx, m.cy + txt * 0.1, 0, head1, txt * 1.6, col, m.letter, 'rank', zTop);
            text(lx, m.cy - txt * 0.9, 0, head2, txt * 0.6, [0.92, 0.92, 0.96], m.letter, 'rank', zTop);
            plate(m.cx + pinR * 2.2, m.cy + pinR, textW(m.letter, txt * 1.6), txt * 1.6, zPlate, m.letter);
            text(m.cx + pinR * 2.2, m.cy + pinR, 0, m.letter, txt * 1.6, col, m.letter, 'rank', zTop);
            taken.push([lx, m.cy - txt * 0.9, lx + txt * 14, m.cy + txt * 1.7]);
        });
        // 아파트 단지 이름 - 후보지 원 안 단지 먼저, 그다음 큰 단지부터 · 겹치면 건너뜀 · 최대 40곳
        {
            const ah = txt * 0.32, pad = ah * 0.6;
            const order2 = apts.map(a => [sites.some(m => Math.hypot(a.cx - m.cx, a.cy - m.cy) <= m.radius) ? 0 : 1, a]);
            order2.sort((x, y) => x[0] - y[0]);   // 안정 정렬 - apts 는 이미 큰 차례
            for (const [, a] of order2) {
                if (aptLabels >= 40) break;
                let nm = a.name;   // "주공아파트"처럼 짧은 이름은 어디인지 - 법정동 붙임
                if (S.byteLen(nm) <= 15) { const d = a.dong.slice(a.dong.lastIndexOf(' ') + 1); if (d) nm += ` (${d})`; }
                const lab = `${nm} · ${a.n}개 동`, w = textW(lab, ah);
                const bx = [a.cx - w / 2, a.cy - ah * 0.6, a.cx + w / 2, a.cy + ah * 0.8];
                if (taken.some(t => bx[0] < t[2] + pad && t[0] < bx[2] + pad && bx[1] < t[3] + pad && t[1] < bx[3] + pad)) continue;
                const id = text(bx[0], a.cy - ah / 2, a.top + 4, lab, ah, [0.62, 0.92, 0.78], '', true);
                if (id >= 0) { api.setTag(id, 'map', { letter: '', apt: true }); taken.push(bx); ++aptLabels; }
            }
        }
        // 1위에서 다른 곳까지 - 땅 높이가 있으면 50 m 마다 땅을 따라
        for (let i = 1; i < sites.length; ++i) {
            const a = sites[0], b = sites[i], d = Math.hypot(b.cx - a.cx, b.cy - a.cy);
            const nseg = grd ? Math.min(Math.max(Math.trunc(d / 50), 1), 400) : 1, pts = [], zs = [];
            for (let k = 0; k <= nseg; ++k) {
                const t = k / nseg, x = a.cx + (b.cx - a.cx) * t, y = a.cy + (b.cy - a.cy) * t;
                pts.push([x, y]);
                zs.push(G(x, y) + (grd ? 4 : 2));
            }
            poly(pts, zs, [0.45, 0.45, 0.50], b.letter, true);
            text((a.cx + b.cx) / 2, (a.cy + b.cy) / 2, 3, `${a.letter}–${b.letter} ${kmText(d)}`, txt * 0.55, [0.80, 0.80, 0.86], b.letter, true);
        }
        // 대기업 사업장 - 지도 안이면 그 자리에 원 + 이름, 밖이면(40 km 안) 지도 가장자리에 방향 화살표 + 이름 · 후보지마다 거리
        {
            const corpCol = [0.82, 0.52, 1.00], edge = Math.max(area.r, 1);
            for (const [bs, dc] of S.bigSitesNear(area.cx, area.cy, edge + 40000)) {
                const dist = sites.map(m => `${m.letter} ${kmText(Math.hypot(bs.x - m.cx, bs.y - m.cy))}`).join(' · ');
                const note = bs.status === '운영' ? '' : ` (${bs.status})`;
                const tail = dist + (bs.approx ? ' · 자리 대략' : '');
                if (dc + bs.r * 0.3 <= edge) {
                    const z = 1.5 + ringTop(bs.x, bs.y, bs.r), circ = [];
                    for (let k = 0; k < 96; ++k) circ.push([bs.x + bs.r * Math.cos(k * Math.PI / 48), bs.y + bs.r * Math.sin(k * Math.PI / 48)]);
                    poly(circ, circ.map(() => z), corpCol, '', true, true);
                    text(bs.x - bs.r * 0.7, bs.y + bs.r + txt * 1.3, 0, bs.name + note, txt * 1.0, corpCol, '', true);
                    text(bs.x - bs.r * 0.7, bs.y + bs.r + txt * 0.3, 0, tail, txt * 0.65, corpCol, '', true);
                    continue;
                }
                const ux = (bs.x - area.cx) / dc, uy = (bs.y - area.cy) / dc;
                const ex = area.cx + ux * edge, ey = area.cy + uy * edge, a = txt * 1.6;
                const az = 1.5 + G(ex, ey) + (grd ? 3 : 0);
                poly([[ex - ux * a * 2, ey - uy * a * 2], [ex, ey]], [az, az], corpCol, '', true);
                poly([[ex - ux * a - uy * a * 0.5, ey - uy * a + ux * a * 0.5], [ex, ey], [ex - ux * a + uy * a * 0.5, ey - uy * a - ux * a * 0.5]], [az, az, az], corpCol, '', true);
                // 글은 화살 끝 바깥 - 왼쪽으로 가는 화살이면 글 폭만큼 왼쪽에서 시작(글은 왼쪽 맞춤)
                const line1 = `${bs.name}${note} · ${kmText(dc - edge)} 밖`;
                const widthOf = (t, h) => { let w = 0; for (const ch of t) w += ch.codePointAt(0) >= 0x800 ? h * 0.95 : h * 0.55; return w; };
                const h1 = txt * 0.85, h2 = txt * 0.6, gap = txt * 0.6;
                const w = Math.max(widthOf(line1, h1), widthOf(tail, h2));
                const tx = ux >= 0 ? ex + ux * gap : ex + ux * gap - w, ty = ey + uy * gap;
                text(tx, ty + h2 * 0.4, 0, line1, h1, corpCol, '', true);
                text(tx, ty - h1 * 1.1, 0, tail, h2, corpCol, '', true);
            }
        }
        // 축척 막대 + 제목(왼쪽 아래 · 위)
        {
            const bar = span > 8000 ? 5000 : span > 3000 ? 1000 : 500;
            const bx = x0, by = y0 - txt * 2.5;
            const bz = grd ? Math.max(G(bx, by), G(bx + bar, by)) + 3 : 0;
            const sb = poly([[bx, by + txt * 0.4], [bx, by], [bx + bar, by], [bx + bar, by + txt * 0.4]], [bz, bz, bz, bz], [0.80, 0.80, 0.86], '', true);
            if (sb >= 0) frame.push(sb);
            text(bx + bar + txt * 0.4, by, 0, kmText(bar), txt * 0.5, [0.80, 0.80, 0.86], '', true);
            text(x0, y1 + txt * 1.5, 0, "후보지 지도 — 점수 차례 (핀·건물을 누르면 ③ 이 그 후보지)", txt * 0.6, [0.85, 0.88, 0.95], '', true);
        }
    });
    // 도면층 - 꾸밈 글 · 선과 도로 이름은 잠긴 층 (딱지 · 색을 다 붙인 뒤에 잠근다), 땅도 누름 대상 아님
    for (const [name, ids] of layerIds) {
        if (!ids.length) continue;
        api.command(`-layer n "${name}"`);
        api.actions([{ type: 'edit_selected', op: 'set', ids, key: 'layer', value: name }, { type: 'edit_selected', op: 'deselect' }]);
    }
    if (spheres.length) api.actions([{ type: 'edit_selected', op: 'set', ids: spheres, key: 'opacity', value: 0.8 }, { type: 'edit_selected', op: 'deselect' }]);
    // 이름표 바탕판은 반투명 - 지도를 까맣게 덮지 않고 글만 또렷하게
    if (plates.length) api.actions([{ type: 'edit_selected', op: 'set', ids: plates, key: 'opacity', value: 0.65 }, { type: 'edit_selected', op: 'deselect' }]);
    let gv = null;
    if (gs) try { gv = api.transaction('땅 색 · 등고선', () => buildGroundViews(gs, area, D, txt)); } catch (e) { say('[지도] 땅 색 - ' + e.message); }
    if (gv) applyGroundLayers();
    for (const name of [MAP_DECO, MAP_ROADNAME, GROUND_LAYER]) api.command(`-layer lock "${name}"`);
    // 시점 - 실제 건물이면 등각으로 원들에 맞춘다, 아니면 평면
    api.actions([{ type: 'view_control', op: area.real ? 'iso' : 'top' }]);
    if (frame.length >= 3) { api.select(frame); api.command('zoom o'); }
    else api.command('zoom e');
    api.actions([{ type: 'edit_selected', op: 'deselect' }]);
    const made = preMade + (built ? (built.made || 0) + (preMade ? 0 : (built.existing || 0)) : 0);   // 새 탭이라 existing = 먼저 세운 후보지 원 것
    let s = `[지도] 후보지 ${sites.length}곳 — 객체 ${count}개 · 실제 건물 ${S.withCommas(made)}동(반경 ${kmText(area.r)}) · 고객·후보지 건물 ${tinted}동 색칠`;
    if (roads.km > 0) s += ` · 도로 ${kmText(roads.km * 1000)}`;
    if (grd) s += ` · 땅 높이 ${Math.round(gs.lowest)} m 부터`;
    if (gv) s += ` · 땅 색(높이 ${gv.band} m 띠 ${gv.bands}개 · 경사) · 등고선 ${gv.lines}줄(${gv.cstep} m 간격)`;
    if (aptLabels) s += ` · 아파트 단지 이름 ${aptLabels}곳(범위 안 단지 ${apts.length}곳)`;
    say(s + ` · ${S.fmt1((performance.now() - t0) / 1000)}초`);
    if (mapTone.alpha < 0.999) applyMapTone();
    return { sites: sites.length, count, tinted, roads: roads.meshes, apts: aptLabels, real: area.real };
}
// 동 번호가 아닌 딸린 건물(상가 · 관리동 등) - 단지의 "N개 동"에서 뺀다
const APT_SIDE = ['상가', '관리', '경비', '주민', '유치원', '어린이', '노인', '경로', '커뮤니티', '근린', '주차', '기계', '전기', '펌프', '부속'];
// 범위 안 아파트 단지 (데스크탑 addApartments · finishApartments) - 큰 차례
async function apartmentsWithin(area) {
    const [lon, lat] = S.to4326(area.cx, area.cy);
    const res = await api.geo.query({ layer: 'buildings', lat, lon, radius: Math.min(50000, area.r), rule: 'center', level: area.r > 9000 ? 'far' : 'near',
                                      fields: ['A1', 'A4', 'A9', 'A12', 'A14', 'A16', 'A24', 'A25', 'A26'] });
    const acc = new Map(), seen = new Set();
    for (const f of res.features || []) {
        const a = f.attrs, name = String(a.A24 || '').trim(), a1 = String(a.A1 || '');
        if (String(a.A9 || '') !== '공동주택' || !name || seen.has(a1)) continue;
        seen.add(a1);
        const key = String(a.A4 || '') + '\t' + name.replace(/ /g, '');   // 띄어쓰기만 다른 이름은 한 단지
        let g = acc.get(key);
        if (!g) acc.set(key, g = { name, dong: String(a.A4 || ''), n: 0, area: 0, cx: 0, cy: 0, w: 0, top: 0 });
        const block = String(a.A25 || '');
        if (!APT_SIDE.some(k => block.includes(k))) ++g.n;
        g.area += +a.A14 || 0;
        const [x, y] = S.lonLatTo5186(f.center[0], f.center[1]), w = Math.max(+a.A12 || 0, 1);
        g.cx += x * w; g.cy += y * w; g.w += w;
        const h = +a.A16 || 0, fl = Math.trunc(+a.A26 || 0);
        g.top = Math.max(g.top, h > 0 ? h : Math.max(fl, 1) * 3.0);
    }
    const out = [];
    for (const g of acc.values()) {
        if (g.n < 1 || g.area < 8000) continue;
        g.cx /= g.w; g.cy /= g.w;
        out.push(g);
    }
    return out.sort((x, y) => y.area - x.area);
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
    // 탭(문서)이 바뀌면 패널을 다시 그린다 - 인테리어 편집 탭과 상권 탭의 패널이 다르다
    ui.docTimer = setInterval(() => {
        if (!api || !panel) return;
        const on = (api.documents() || []).find(d => d.active);
        const key = on ? on.index + '|' + on.name : '';
        if (key !== ui.docKey) { const first = ui.docKey === undefined; ui.docKey = key; if (!first && !state.busy) refresh(); }
    }, 700);
    refresh();
}

function refresh() {
    if (!panel || !ui.body) return;
    for (const b of ui.tabs.children) b.style.background = b.getAttribute('data-site') === 'tab-' + ui.tab ? '#0e639c' : '#3a3d41';
    ui.body.textContent = '';
    if (state.busy) ui.body.appendChild(el('div', `${state.busy} 중…`, 'color:#e0c060;margin-bottom:4px', { 'data-site': 'busy' }));
    const et = editTab();   // 인테리어 편집 탭이면 그 탭 패널만 (데스크탑 addEditPanel)
    ui.tabs.style.display = et ? 'none' : 'flex';
    if (et) editPanel(ui.body, et);
    else if (ui.tab === 'find') findTab(ui.body);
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
    const ta = el('textarea', '', INPUT + ';width:100%;height:54px;resize:vertical', { 'data-site': 'concept', placeholder: '할 가게를 적으세요 (예: 국밥)' });
    ta.value = st.concept;
    ta.addEventListener('change', () => { st.concept = ta.value.trim(); saveSettings(); refresh(); });
    box.appendChild(ta);
    const prog = IL.parseConcept(st.concept);
    const parts = [];
    if (prog.hasHall) parts.push('홀 ' + prog.hallUnit.name + (prog.hallWant > 0 ? ' ' + prog.hallWant : ' 들어가는 만큼'));
    for (const r of prog.rooms) parts.push(r.label + ' ' + r.count);
    if (prog.lounge) parts.push('라운지');
    if (prog.kitchen > 0) parts.push('주방 ' + S.lround(prog.kitchen * 100) + ' %');
    parts.push(prog.counter.name);
    box.appendChild(el('div', st.concept ? '설정표(낱말 표): ' + parts.join(' · ') : '설정표(낱말 표): (할 가게를 적으면 나옵니다)', 'font-size:11px;color:#9cdcfe;margin:2px 0', { 'data-site': 'program' }));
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
    const selBox = el('div', '', '', { 'data-site': 'selected' });
    box.appendChild(selBox);
    if (cands.length) {
        ranked().then(({ cands: cs, ranks }) => {
            list.textContent = '';
            const k = ranks.findIndex(r => cs[r.index].letter === ui.sel);
            if (k >= 0) selectedSection(selBox, cs[ranks[k].index], k + 1, ranks[k]);
            ranks.forEach((r, k) => {
                const c = cs[r.index];
                const card = el('div', '', `border:1px solid #444;padding:4px;margin:3px 0;${k === 0 ? 'background:#1f2a3a' : ''}`, { 'data-site': 'cand-' + c.letter });
                const head = el('div', '', 'display:flex;align-items:center;gap:6px');
                const nm = el('b', `${k + 1}위 ${c.letter}`, 'min-width:44px;cursor:pointer' + (c.letter === ui.sel ? ';color:#e0c060' : ''), { 'data-site': 'sel-' + c.letter });
                nm.title = '고르기 — 아래에 미리보기 · 인테리어';
                nm.addEventListener('click', () => { ui.sel = ui.sel === c.letter ? '' : c.letter; refresh(); });
                head.appendChild(nm);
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
    const mapBtn = button(state.busy === '후보지 지도' ? '후보지 지도 만드는 중…' : '후보지 지도', 'map-all', () => startMap(), 'flex:1');
    mapBtn.title = '모든 후보지 · 도로를 한 탭에 — 바뀐 후보지가 없으면 다시 안 만들고 지도 탭으로';
    box.appendChild(row(mapBtn));
    // 지도 투명도 · 원 굵기 (데스크탑 같은 자리) - 놓으면 바뀜, 후보지 지도 탭에서
    const mapSlider = (label, key, min, max, step, val, fmt, apply) => {
        const sl = el('input', '', 'flex:1', { type: 'range', min: String(min), max: String(max), step: String(step), 'data-site': key });
        sl.value = String(val);
        const v = el('span', fmt(val), 'width:34px;text-align:right');
        sl.addEventListener('input', () => { v.textContent = fmt(+sl.value); });
        sl.addEventListener('change', () => { apply(+sl.value); if (!activeIsMap()) say(`[지도] ${label} ${fmt(+sl.value)} — 후보지 지도 탭에서 바뀝니다`); });
        const r = row(el('span', label, 'width:60px'), sl, v);
        r.style.fontSize = '11px';
        r.title = key === 'mapAlpha' ? '후보지 지도 탭의 둘레 건물·도로 — 100% = 그대로, 낮추면 비쳐서 후보지·고객 건물만 도드라짐 (놓으면 바뀜)'
                                     : '후보지 지도 반경 원의 경계 띠 — 1 = 기본, 0 = 가는 선만, 3 = 세 배 (놓으면 바뀜)';
        box.appendChild(r);
    };
    mapSlider('지도 투명도', 'mapAlpha', 0, 1, 0.05, mapTone.alpha, x => Math.round(x * 100) + '%', x => { mapTone.alpha = x; applyMapTone(); });
    mapSlider('원 굵기', 'ringWidth', 0, 3, 0.1, st.ringWidth, x => '×' + x.toFixed(1), x => { st.ringWidth = Math.round(x * 10) / 10; saveSettings(); applyRingWidth(); });
    {   // 지형 색 · 등고선 (데스크탑 groundView · contours) - 후보지 지도 탭의 땅
        const gv = el('select', '', INPUT + ';flex:1', { 'data-site': 'groundView' });
        GROUND_VIEW_NAMES.forEach((t, i) => { const o = el('option', t); o.value = String(i); gv.appendChild(o); });
        gv.value = String(st.groundView | 0);
        gv.title = "후보지 지도의 땅 — 한 가지 색(도면층 '땅 높이' 색) · 높이별 색 · 경사(5 % 노랑 · 10 % 주황 · 15 % 넘음 빨강 — 걸어오기 힘든 비탈)";
        const ck = el('input', '', '', { type: 'checkbox', 'data-site': 'contours' });
        ck.checked = st.contours !== false;
        const lab = el('label', '', 'display:flex;align-items:center;gap:3px');
        lab.appendChild(ck); lab.appendChild(document.createTextNode('등고선'));
        lab.title = '후보지 지도에 등고선 — 밝은 선(다섯 번째마다)에 높이 숫자';
        const onChange = () => {
            st.groundView = +gv.value | 0; st.contours = ck.checked; saveSettings();
            if (!applyGroundLayers() && !activeIsMap()) say(`[지도] 지형 색 ${GROUND_VIEW_NAMES[st.groundView]}${st.contours ? ' · 등고선' : ''} — 후보지 지도 탭에서 바뀝니다`);
        };
        gv.addEventListener('change', onChange);
        ck.addEventListener('change', onChange);
        const r = row(el('span', '지형 색', 'width:60px'), gv, lab);
        r.style.fontSize = '11px';
        box.appendChild(r);
    }
    box.appendChild(row(button('내보내기', 'export', exportJson), button('가져오기', 'import', importJson)));
}
// 패널 글줄 (데스크탑 textRow 의 accent · muted · warn · ok)
function line(box, text, kind, key) {
    const css = { accent: 'color:#9cdcfe;margin-top:6px', muted: 'font-size:11px;opacity:.75', warn: 'font-size:11px;color:#e0a060', ok: 'font-size:11px;color:#8fd18f' }[kind] || 'font-size:11px';
    const d = el('div', text, css + ';white-space:pre-wrap', key ? { 'data-site': key } : undefined);
    box.appendChild(d);
    return d;
}
function sep(box) { box.appendChild(el('div', '', 'border-top:1px solid #444;margin:6px 0')); }
// 인테리어 요약 한 줄 (데스크탑 addInteriorControls 상권 탭 쪽)
function interiorSummary(c) {
    const base = IL.parseConcept(conceptOf(c)), eff = S.withCustom(IL.cloneProgram(base), c.custom);
    const fl = Math.max(1, Math.trunc(+c.floor || 1));
    let t = '인테리어 — ';
    if (base.hasHall) t += `홀 ${base.hallUnit.name} ${eff.hallWant > 0 ? eff.hallWant + '대' : '들어가는 만큼'} · 띄움 ${eff.hallClear.toFixed(1)} m`;
    for (const r of eff.rooms) t += ` · ${r.label} ${r.count}`;
    const cu = c.custom;
    if (cu && cu.orient && typeof cu.orient === 'object' && Object.keys(cu.orient).length) t += ' · 방향 고침';
    const pins = cu && cu.pins && cu.pins[String(fl)] ? Object.keys(cu.pins[String(fl)]).length : 0;
    if (pins) t += ` · ${fl}층 손질 ${pins}개`;
    return t;
}
// ③ 고른 후보지 - 미리보기(미니뷰) · [인테리어 편집] (데스크탑 상권 탭 고른 후보지 칸)
function selectedSection(box, c, k, r) {
    const L = c.letter, fl = Math.max(1, Math.trunc(+c.floor || 1));
    sep(box);
    line(box, `후보지 ${L} — ${k}위 · ${S.withCommas(r.score)}점`, 'accent', 'sel-title');
    if (ui.mini) { try { ui.mini.destroy(); } catch (e) { /* 이미 닫힘 */ } ui.mini = null; }
    // 층 전체 바닥판(사용 가능 영역)은 빼고 가게 구획만 - 큰 건물(88 × 72 m)에서 구획이 구석에 작게 남지 않게 ('보기' 줌과 같다)
    const all = marks(L).filter(t => t.data.kind === 'interior');
    let ids = all.filter(t => !t.data.plate).map(t => t.id);
    if (!ids.length) ids = all.map(t => t.id);
    if (ids.length && typeof api.miniView === 'function') {
        const host = el('div', '', 'margin:3px 0', { 'data-site': 'mini' });
        box.appendChild(host);
        ui.mini = api.miniView(host, { ids, dir: 'iso', height: 240, fixed: true });
        line(box, '미리보기 — ⤢ 크게 보면 자세히 · 배치를 고치려면 아래 [인테리어 편집]', 'muted');
    } else if (ids.length) line(box, '미리보기는 새 엔진에서 보입니다', 'muted');
    else line(box, `미니뷰 — 이 탭에 ${L} ${fl}층 배치가 없습니다(보기를 누르면 놓고 여기에 보임)`, 'muted');
    const ie = button('인테리어 편집', 'ie-open', () => openInteriorTab(L), 'flex:1');
    ie.title = '그 층만 새 탭에서 — 배치 방향 · 개수 · 분위기';
    if (state.busy) ie.disabled = true;
    box.appendChild(row(ie));
    if (c.virtual) line(box, `건물 자료에 없는 건물 — 상가정보 자리에 세운 가상 상자(${S.withCommas((+c.virtual.w || 0) * (+c.virtual.d || 0))} m²)`, 'warn');
    if (c.store) line(box, `가게(가상, ${Math.trunc(+c.store.floor || fl)}층): ${c.store.summary || ''}`);
    else line(box, '가게 배치 없음 — ② 가게에서 분석', 'muted');
    line(box, interiorSummary(c), 'muted', 'interior-summary');
}
// 개수 · 띄움 · 방 크기 · 라운지 · 분위기 (데스크탑 addInteriorControls 편집 탭 쪽) - 놓으면 그 후보지만 다시 배치
function interiorControls(box, c) {
    const L = c.letter, base = IL.parseConcept(conceptOf(c)), eff = S.withCustom(IL.cloneProgram(base), c.custom);
    const slider = (key, label, v, lo, hi, dec, tip, set) => {
        const s = el('input', '', 'flex:1', { type: 'range', min: String(lo), max: String(hi), step: dec ? '0.1' : '1', 'data-site': 'ci-' + key });
        s.value = String(v);
        const f = x => (dec ? (+x).toFixed(1) : String(Math.round(+x)));
        const val = el('span', f(v), 'width:30px;text-align:right;font-size:11px');
        s.addEventListener('input', () => { val.textContent = f(s.value); });
        s.addEventListener('change', () => setCustom(L, cu => set(cu, dec ? Math.round(+s.value * 10) / 10 : Math.round(+s.value))));
        const r = row(el('span', label, 'width:104px;font-size:11px'), s, val);
        if (tip) r.title = tip;
        if (state.busy) s.disabled = true;
        box.appendChild(r);
    };
    line(box, '개수 · 띄움 — 이 후보지만 내 취향대로 (놓으면 다시 배치 · 경쟁 가게는 그대로)', 'accent');
    if (!base.hasHall && !base.rooms.length) line(box, '가게 글에서 알아들은 홀 · 방이 없습니다 — ② 가게에서 가게 글을 고치세요', 'muted');
    if (base.hasHall) {
        slider('hallWant', `홀 ${base.hallUnit.name} 수`, eff.hallWant, 0, 40, 0, '0 = 들어가는 만큼 · 놓으면 다시 배치', (cu, x) => { cu.hallWant = x; });
        slider('hallClear', '가구 사이 띄움 m', eff.hallClear, 0.4, 2.0, 1, '', (cu, x) => { cu.hallClear = x; });
    }
    base.rooms.forEach((r, i) => {
        if (i < eff.rooms.length) slider('room-' + r.label, r.label + ' 수', eff.rooms[i].count, 0, 6, 0, '', (cu, x) => { cu.rooms = { ...(cu.rooms || {}), [r.label]: x }; });
    });
    if (eff.rooms.length) {
        const rowD = Math.max(...eff.rooms.map(r => r.d));
        slider('roomD', '방 깊이 m', rowD, 1.8, 6.0, 1, '', (cu, x) => { cu.roomD = x; });
        for (const r of eff.rooms) slider('roomW-' + r.label, r.label + ' 폭 m', r.w, 1.2, 8.0, 1, '', (cu, x) => { cu.roomW = { ...(cu.roomW || {}), [r.label]: x }; });
    }
    const lounge = el('input', '', '', { type: 'checkbox', 'data-site': 'ci-lounge' });
    lounge.checked = !!eff.lounge;
    lounge.addEventListener('change', () => setCustom(L, cu => { cu.lounge = lounge.checked; }));
    box.appendChild(row(lounge, el('span', '라운지(대기 소파)', 'font-size:11px')));
    line(box, '분위기 — 바닥 · 벽 색');
    const theme = el('select', '', INPUT, { 'data-site': 'ci-theme' });
    for (const [v, name] of IL.themeOptions()) { const o = el('option', name); o.value = v; theme.appendChild(o); }
    theme.value = eff.theme || '';
    theme.addEventListener('change', () => setCustom(L, cu => { if (theme.value) cu.theme = theme.value; else delete cu.theme; }));
    box.appendChild(row(theme));
    // 데스크탑에서 손으로 고친 가구(가져온 목록) - 웹은 끌어 옮기기가 아직 없어 풀기만
    const fl = String(Math.max(1, Math.trunc(+c.floor || 1)));
    const pins = c.custom && c.custom.pins && c.custom.pins[fl] ? Object.keys(c.custom.pins[fl]).length : 0;
    if (pins) {
        line(box, `${fl}층 손으로 고친 가구 ${pins}개(데스크탑) — 값을 바꿔 다시 배치해도 남습니다`);
        box.appendChild(row(button('고정 모두 풀기', 'ci-unpin', () => setCustom(L, cu => { if (cu.pins) { delete cu.pins[fl]; if (!Object.keys(cu.pins).length) delete cu.pins; } }))));
    }
    const reset = button('가게 글대로 되돌리기', 'ci-reset', () => setCustom(L, cu => (cu.variants ? { variants: cu.variants } : {})));
    if (!c.custom || state.busy) reset.disabled = true;
    box.appendChild(row(reset));
}
// 통로 검사 - 저장한 배치 평면으로 (데스크탑 addAisleRows)
function aisleRows(box, c) {
    line(box, '통로 — 입구에서 걸어 닿기 (60 cm 길도 없음 = 막힘 · 80 cm 미만으로만 = 좁음) · 기구 사이 틈', 'accent');
    if (!c.store || !c.store.plan) { line(box, '배치가 놓인 뒤에 봅니다', 'muted'); return; }
    const fp = IL.planFromJson(c.store.plan);
    const base = S.withCustom(IL.cloneProgram(IL.parseConcept(conceptOf(c))), c.custom);
    const pf = c.custom && c.custom.pins ? c.custom.pins[String(Math.max(1, Math.trunc(+c.floor || 1)))] : null;
    if (fp.ok && pf) IL.applyPins(fp, IL.pinsFromJson(pf), base.hasHall ? base.hallUnit.name : '');
    const r = IL.checkAisles(fp, base.hasHall ? base.hallUnit.name : '');
    const list = v => v.slice(0, 6).join(', ') + (v.length > 6 ? ` 외 ${v.length - 6}개` : '');
    if (!r.checked) line(box, r.entryOk ? '구획이 너무 넓어 건너뜁니다' : '입구 둘레에 설 자리가 없습니다 — 입구 쪽 가구를 비우세요', r.entryOk ? 'muted' : 'warn', 'aisle');
    else if (!r.blocked.length && !r.narrow.length && !r.tight.length) line(box, IL.hasChairs(fp) ? '모든 가구에 걸어서 닿고, 식탁 사이도 60 cm 이상입니다(의자는 빼고 잼)' : '모든 가구에 걸어서 닿고, 기구 사이도 60 cm 이상입니다', 'ok', 'aisle');
    else {
        if (r.blocked.length) line(box, `막힘 ${r.blocked.length}개: ${list(r.blocked)}`, 'warn', 'aisle');
        if (r.narrow.length) line(box, `좁음 ${r.narrow.length}개: ${list(r.narrow)}`, 'muted');
        if (r.tight.length) line(box, `틈 60 cm 미만 ${r.tight.length}곳: ${list(r.tight.map((p, i) => `${p[0]}–${p[1]} ${Math.round(r.tightGap[i] * 100)} cm`))}`, 'warn');
        if (!r.blocked.length && !r.narrow.length) line(box, '걸어서는 모든 가구에 닿습니다', 'muted');
    }
}
// 배치안 칸 (데스크탑 addVariantRows)
function variantRows(box, c) {
    line(box, '배치안 — 지금 배치를 안으로 남겨 두고 바꿔 가며 견주기', 'accent');
    const vs = c.custom && c.custom.variants && typeof c.custom.variants === 'object' ? c.custom.variants : {};
    const now = JSON.stringify(customCore(c.custom)), fl = Math.max(1, Math.trunc(+c.floor || 1));
    const names = Object.keys(vs);
    names.forEach((name, k) => {
        const v = vs[name], cur = JSON.stringify(v.custom || {}) === now;
        line(box, `${name}${cur ? ' (지금)' : ''} — ${S.customText(v.custom, fl)} → ${v.summary || ''}`, cur ? 'ok' : 'muted');
        const ld = button('불러오기', 'var-load-' + k, () => variantLoad(c.letter, name), 'font-size:11px;padding:0 6px');
        if (cur || state.busy) ld.disabled = true;
        box.appendChild(row(ld, button('지우기', 'var-del-' + k, () => variantDelete(c.letter, name), 'font-size:11px;padding:0 6px')));
    });
    if (!names.length) line(box, '남긴 안이 없습니다', 'muted');
    if (names.length < 6) {
        const sv = button('새 안으로 남기기', 'var-save', () => variantSave(c.letter));
        sv.title = `지금 배치를 안 ${names.length + 1} 로 남김 — 값을 바꿔 본 뒤 불러오기로 돌아옴`;
        if (!c.store || !c.store.plan || state.busy) sv.disabled = true;
        box.appendChild(row(sv));
    }
}
// 인테리어 편집 탭 패널 (데스크탑 addEditPanel)
function editPanel(box, et) {
    const c = loadCandidates().find(x => x.letter === et.letter);
    if (!c) { line(box, `이 탭의 후보지 ${et.letter} 가 목록에 없습니다`, 'warn'); return; }
    ui.sel = et.letter;
    line(box, `인테리어 편집 — ${et.letter} ${et.floor}층 · ${S.addressWithFloor(c)}`, 'accent', 'edit-title');
    const back = button('← 상권 화면으로', 'ie-back', () => backFromEdit(), 'flex:1');
    back.title = (et.from ? et.from + ' 탭으로 — ' : '') + '고친 배치가 상권 화면 건물 안에도 그대로';
    box.appendChild(row(back));
    if (c.store) line(box, c.store.summary || '', 'muted', 'edit-summary');
    sep(box);
    const o = c.custom && c.custom.orient && typeof c.custom.orient === 'object' ? c.custom.orient : null;
    const entry = o && typeof o.entry === 'number' ? o.entry : -1, flip = !!(o && o.flip === true), hall = o && typeof o.hall === 'number' ? o.hall : 0;
    line(box, '배치 방향', 'accent');
    line(box, `입구: ${entry >= 0 && entry <= 3 ? SIDE_NAME[entry] : '자동(짧은 변 ①)'} · 방 줄: ${flip ? '반대쪽' : '기본'} · 홀 기구: ${hall === 1 ? '안쪽으로 길게' : hall === 2 ? '입구와 나란히' : '자동'}`, 'muted', 'orient');
    const rot = button('입구 다음 변으로', 'ie-rot', () => {
        const nx = [3, 2, 0, 1][Math.max(0, entry) & 3];   // 짧은①→긴②→짧은②→긴①→짧은① (시계 방향으로 한 변씩)
        say(`[인테리어] 입구 = ${SIDE_NAME[nx]}`);
        setOrient(et.letter, oo => { if (nx === 0) delete oo.entry; else oo.entry = nx; });
    });
    if (state.busy) rot.disabled = true;
    box.appendChild(row(rot));
    const fc = el('input', '', '', { type: 'checkbox', 'data-site': 'ie-flip' });
    fc.checked = flip;
    fc.addEventListener('change', () => setOrient(et.letter, oo => { if (fc.checked) oo.flip = true; else delete oo.flip; }));
    box.appendChild(row(fc, el('span', '방 줄을 반대쪽 벽으로', 'font-size:11px')));
    const hs = el('select', '', INPUT, { 'data-site': 'ie-hall' });
    ['자동', '안쪽으로 길게', '입구와 나란히'].forEach((t, i) => { const op = el('option', t); op.value = String(i); hs.appendChild(op); });
    hs.value = String(hall);
    hs.addEventListener('change', () => setOrient(et.letter, oo => { const h = +hs.value | 0; if (h === 0) delete oo.hall; else oo.hall = h; }));
    box.appendChild(row(el('span', '홀 기구 방향', 'font-size:11px'), hs));
    if (o) box.appendChild(row(button('방향 자동으로', 'ie-orient-reset', () => setOrient(et.letter, oo => { for (const k of Object.keys(oo)) delete oo[k]; }))));
    sep(box);
    interiorControls(box, c);
    sep(box);
    aisleRows(box, c);
    sep(box);
    variantRows(box, c);
    sep(box);
    box.appendChild(row(button('위에서 보기', 'ie-top', () => editView('top'), 'flex:1'), button('비스듬히 보기', 'ie-iso', () => editView('iso'), 'flex:1')));
    line(box, '가구 끌어 옮기기 · 우클릭(돌리기 · 빼기 · 복제) · 입구 벽 누르기 · 가구 넣기는 웹에 아직 없습니다', 'muted');
}
function viewCandidate(c) {
    ui.sel = c.letter;
    const lat = c.lat, lon = c.lon;
    let ll = null;
    if (typeof lat === 'number' && typeof lon === 'number') ll = [lat, lon];
    else if (Array.isArray(c.centre)) { const [lo, la] = S.to4326(+c.centre[0], +c.centre[1]); ll = [la, lo]; }
    if (!ll) return Promise.resolve(null);
    return busy('지도', async () => {
        if (ui.map ? ui.map.checked : true) await raiseMap(ll[0], ll[1], Math.max(500, +c.radius || 500) + 100);
        if (Array.isArray(c.centre)) await drawRing(c.letter, [+c.centre[0], +c.centre[1]], +c.radius || 500, colorOf(c.letter));
        if (c.virtual) await drawVirtual(S.vsiteFrom(c.virtual));   // 건물 자료에 없는 후보지 - 가상 상자 (없으면 다시)
        // 분석한 후보지인데 장면에 가구가 없거나(새로 연 페이지 · 다른 도면) 편집 탭에서 고쳤으면 그 설정으로 다시 놓는다 (데스크탑 focusCandidate → startInterior · syncLayoutOnTabChange)
        if (c.store && placedPrint(c.letter) !== layoutPrint(c)) {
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
    if (ui.docTimer) clearInterval(ui.docTimer);
    try { cutOff(); } catch (e) { /* 엔진이 먼저 내려갔으면 그만 */ }
    view.letter = '';
    panel = null; api = null; for (const k of Object.keys(ui)) delete ui[k]; state.tables = null; state.pop = null; }
