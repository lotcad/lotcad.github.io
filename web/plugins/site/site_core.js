// 상권 분석 (SitePlugin 웹판) - 엔진과 무관한 셈. 데스크탑 SitePlugin 의 칸 자료 방식과 같은 규칙으로 옮겼다:
//   shops.cpp (lonLatTo5186 · 업종 · 경쟁 가게) · customers.cpp + bigcorp.h + bigsites.h (고객) · population.cpp (표적 몫)
//   regions.cpp (시도 낱말) · shp_search.cpp (주소 묻는 말 · 반경 안 건물) · site_report.cpp (설정 · 점수 · 이유) · site_plugin.cpp (후보지 글)
// 데스크탑은 칸의 경위도를 EPSG:5186 으로 바꿔 같은 코드로 센다 - 여기도 칸 자료(api.geo)를 받아 5186 으로 바꿔 센다.
// 정렬은 같은 값끼리의 차례가 C++ std::sort (안정 아님) 와 다를 수 있어 안정 정렬을 쓴다 - 점수 · 합계는 같고 같은 값의 줄 차례만 다를 수 있다.

import { SHOP_CLASSES } from './site_classes.js';
import { lround, fmt1, cmpStr } from './interior_layout.js';

export { lround, fmt1, cmpStr };

const enc = new TextEncoder();
export const byteLen = s => enc.encode(s).length;

// ── 좌표 ───────────────────────────────────────────────────────────────────
const kPi = 3.14159265358979323846;
export function lonLatTo5186(lon, lat) {
    // 횡메르카토르(Snyder 8-9 ~ 8-10) - GRS80 (shops.cpp 와 같은 식)
    const a = 6378137.0, f = 1.0 / 298.257222101, e2 = f * (2 - f), ep2 = e2 / (1 - e2);
    const k0 = 1.0, lat0 = 38.0 * kPi / 180.0, lon0 = 127.0 * kPi / 180.0, FE = 200000.0, FN = 600000.0;
    const M = p => a * ((1 - e2 / 4 - 3 * e2 * e2 / 64 - 5 * e2 * e2 * e2 / 256) * p - (3 * e2 / 8 + 3 * e2 * e2 / 32 + 45 * e2 * e2 * e2 / 1024) * Math.sin(2 * p) +
                        (15 * e2 * e2 / 256 + 45 * e2 * e2 * e2 / 1024) * Math.sin(4 * p) - (35 * e2 * e2 * e2 / 3072) * Math.sin(6 * p));
    const p = lat * kPi / 180.0, l = lon * kPi / 180.0;
    const N = a / Math.sqrt(1 - e2 * Math.sin(p) * Math.sin(p));
    const T = Math.tan(p) * Math.tan(p), C = ep2 * Math.cos(p) * Math.cos(p), A = (l - lon0) * Math.cos(p);
    const x = FE + k0 * N * (A + (1 - T + C) * A * A * A / 6 + (5 - 18 * T + T * T + 72 * C - 58 * ep2) * Math.pow(A, 5) / 120);
    const y = FN + k0 * (M(p) - M(lat0) + N * Math.tan(p) * (A * A / 2 + (5 - T + 9 * C + 4 * C * C) * Math.pow(A, 4) / 24 +
                                                            (61 - 58 * T + T * T + 600 * C - 330 * ep2) * Math.pow(A, 6) / 720));
    return [x, y];
}
// 5186 → [경도, 위도] (geo_tiles.cpp to4326 - 뉴턴)
export function to4326(x, y) {
    let lon = 127.0 + (x - 200000.0) / 88000.0, lat = 38.0 + (y - 600000.0) / 111000.0;
    for (let it = 0; it < 8; ++it) {
        const [px, py] = lonLatTo5186(lon, lat), [x2, y2] = lonLatTo5186(lon + 1e-4, lat), [x3, y3] = lonLatTo5186(lon, lat + 1e-4);
        const a = (x2 - px) / 1e-4, b = (x3 - px) / 1e-4, c = (y2 - py) / 1e-4, d = (y3 - py) / 1e-4, det = a * d - b * c;
        if (Math.abs(det) < 1e-9) break;
        const dx = x - px, dy = y - py;
        lon += (d * dx - b * dy) / det;
        lat += (a * dy - c * dx) / det;
        if (Math.abs(dx) + Math.abs(dy) < 1e-4) break;
    }
    return [lon, lat];
}

// ── 시도 (regions.cpp) ─────────────────────────────────────────────────────
export const SIDOS = [
    ['11', '서울특별시', '서울'], ['26', '부산광역시', '부산'], ['27', '대구광역시', '대구'], ['28', '인천광역시', '인천'],
    ['29', '광주광역시', '광주'], ['30', '대전광역시', '대전'], ['31', '울산광역시', '울산'], ['36', '세종특별자치시', '세종'],
    ['41', '경기도', '경기'], ['43', '충청북도', '충북'], ['44', '충청남도', '충남'], ['46', '전라남도', '전남'],
    ['47', '경상북도', '경북'], ['48', '경상남도', '경남'], ['50', '제주특별자치도', '제주'], ['51', '강원특별자치도', '강원'],
    ['52', '전북특별자치도', '전북'],
];
export function normalizeSidoCode(c) { return c === '42' ? '51' : c === '45' ? '52' : c; }
export function sidoShort(code) {
    const c = normalizeSidoCode(code);
    for (const s of SIDOS) if (s[0] === c) return s[2];
    return code ? code : '시도 모름';
}
const SIDO_ALIASES = (() => {
    const a = new Map();
    for (const s of SIDOS) { a.set(s[1], s[0]); a.set(s[2], s[0]); }
    for (const [k, v] of [['서울시', '11'], ['부산시', '26'], ['대구시', '27'], ['인천시', '28'], ['광주광역시', '29'], ['대전시', '30'],
                          ['울산시', '31'], ['세종시', '36'], ['경기', '41'], ['충북도', '43'], ['충남도', '44'], ['전남도', '46'],
                          ['경북도', '47'], ['경남도', '48'], ['제주도', '50'], ['강원도', '51'], ['전라북도', '52'], ['전북도', '52']]) a.set(k, v);
    return a;
})();
export function sidoOfWord(w) { return SIDO_ALIASES.get(w) || ''; }
const SIGUNGU = (() => {
    const t = [
        ['11', '종로구 용산구 성동구 광진구 동대문구 중랑구 성북구 강북구 도봉구 노원구 은평구 서대문구 마포구 양천구 구로구 금천구 영등포구 동작구 관악구 서초구 강남구 송파구 강동구'],
        ['26', '영도구 부산진구 동래구 해운대구 사하구 금정구 연제구 수영구 사상구 기장군'],
        ['27', '수성구 달서구 달성군 군위군'],
        ['28', '미추홀구 연수구 남동구 부평구 계양구 강화군 옹진군 제물포구 영종구 검단구'],
        ['29', '광산구'],
        ['30', '유성구 대덕구'],
        ['31', '울주군'],
        ['41', '수원시 성남시 의정부시 안양시 부천시 광명시 평택시 동두천시 안산시 고양시 과천시 구리시 남양주시 오산시 시흥시 군포시 의왕시 하남시 용인시 파주시 이천시 안성시 김포시 화성시 광주시 양주시 포천시 여주시 연천군 가평군 양평군 장안구 권선구 팔달구 영통구 수정구 중원구 분당구 만안구 동안구 원미구 소사구 오정구 상록구 단원구 덕양구 일산동구 일산서구 처인구 기흥구 수지구 만세구 효행구 병점구 동탄구'],
        ['43', '청주시 충주시 제천시 보은군 옥천군 영동군 증평군 진천군 괴산군 음성군 단양군 상당구 서원구 흥덕구 청원구'],
        ['44', '천안시 공주시 보령시 아산시 서산시 논산시 계룡시 당진시 금산군 부여군 서천군 청양군 홍성군 예산군 태안군 동남구 서북구'],
        ['46', '목포시 여수시 순천시 나주시 광양시 담양군 곡성군 구례군 고흥군 보성군 화순군 장흥군 강진군 해남군 영암군 무안군 함평군 영광군 장성군 완도군 진도군 신안군'],
        ['47', '포항시 경주시 김천시 안동시 구미시 영주시 영천시 상주시 문경시 경산시 의성군 청송군 영양군 영덕군 청도군 고령군 성주군 칠곡군 예천군 봉화군 울진군 울릉군'],
        ['48', '창원시 진주시 통영시 사천시 김해시 밀양시 거제시 양산시 의령군 함안군 창녕군 고성군 남해군 하동군 산청군 함양군 거창군 합천군 의창구 성산구 마산합포구 마산회원구 진해구'],
        ['50', '제주시 서귀포시'],
        ['51', '춘천시 원주시 강릉시 동해시 태백시 속초시 삼척시 홍천군 횡성군 영월군 평창군 정선군 철원군 화천군 양구군 인제군 고성군 양양군'],
        ['52', '전주시 군산시 익산시 정읍시 남원시 김제시 완주군 진안군 무주군 장수군 임실군 순창군 고창군 부안군 완산구 덕진구'],
    ];
    const m = new Map();
    for (const [code, words] of t) for (const w of words.split(' ')) { if (!m.has(w)) m.set(w, []); m.get(w).push(code); }
    return m;
})();
export function regionsOfWords(words) {
    const out = new Set();
    const add = w => { const r = SIGUNGU.get(w); if (!r) return false; r.forEach(c => out.add(c)); return true; };
    for (const w of words) {
        if (w === '광주') { out.add('29'); out.add('41'); continue; }
        const s = sidoOfWord(w);
        if (s) { out.add(s); continue; }
        if (add(w)) continue;
        if (['동', '리', '읍', '면', '로', '길', '가'].some(e => w.endsWith(e)) || byteLen(w) < 6) continue;
        for (const e of ['시', '군', '구']) if (add(w + e)) break;
    }
    const named = new Set();
    for (const w of words) { const s = w === '광주' ? '' : sidoOfWord(w); if (s) named.add(s); }
    return [...(named.size ? named : out)].sort(cmpStr);
}

// ── 주소 묻는 말 (shp_search.cpp parseAddressQuery) ───────────────────────────
const allDigits = t => t.length > 0 && /^[0-9]+$/.test(t);
export function isJibun(t) { return /^[0-9]+(-[0-9]+)?$/.test(t); }
function parseFloorToken(tok, q) {
    let t = tok;
    const hasFloor = t.includes('층');
    t = t.split('층').join('');
    let upperF = false;
    if (!hasFloor && t.length >= 2 && (t.endsWith('F') || t.endsWith('f')) && allDigits(t.slice(0, -1))) { t = t.slice(0, -1); upperF = true; }
    let basement = false;
    if (t.startsWith('지하')) { t = t.slice(2); basement = true; }
    else if (t.length > 0 && (t[0] === 'B' || t[0] === 'b') && allDigits(t.slice(1))) { t = t.slice(1); basement = true; }
    let a = t, b = '';
    const slash = t.indexOf('/');
    if (slash >= 0) { a = t.slice(0, slash); b = t.slice(slash + 1); }
    if (b && !allDigits(b)) return false;
    let level = '';
    for (const l of ['저', '중', '고']) if (a === l) level = l;
    if (!level && !allDigits(a)) return false;
    if (!hasFloor && !upperF && !basement && slash < 0) return false;
    if (!hasFloor && !level && slash >= 0 && !b) return false;
    q.floorWord = level;
    q.floor = level ? 0 : parseInt(a, 10) || 0;
    q.basement = basement;
    q.totalFloors = b ? parseInt(b, 10) || 0 : 0;
    return q.floor > 0 || !!level;
}
export function parseAddressQuery(text) {
    const q = { names: [], jibun: '', san: false, floor: 0, basement: false, totalFloors: 0, floorWord: '', concept: '' };
    let s = String(text || '').replace(/[,\t]/g, ' ');
    s = s.split(' 층').join('층').split('지하 ').join('지하').split(' / ').join('/');
    const tok = s.split(' ').filter(t => t);
    let afterFloor = false;
    for (let t of tok) {
        if (afterFloor) { q.concept += (q.concept ? ' ' : '') + t; continue; }
        if (q.floor === 0 && !q.floorWord && parseFloorToken(t, q)) { afterFloor = q.names.length > 0 || !!q.jibun; continue; }
        if (t === '산') { q.san = true; continue; }
        if (t.endsWith('번지')) t = t.slice(0, -2);
        let num = t, san = false;
        if (num.startsWith('산')) { num = num.slice(1); san = true; }
        if (!q.jibun && isJibun(num)) { q.jibun = num; if (san) q.san = true; continue; }
        if (t) q.names.push(t);
    }
    return q;
}

// ── 건물 (칸 → 데스크탑 Building 과 같은 모양) ───────────────────────────────
export const BUILDING_FIELDS = ['A1', 'A2', 'A4', 'A5', 'A6', 'A9', 'A12', 'A14', 'A16', 'A24', 'A25', 'A26'];
const txt = v => (v === null || v === undefined ? '' : String(v));
// 칸 값 → SHP 에 %.Nf 로 쓰고 atof 로 읽은 값 (geo_tiles.cpp buildBuildings)
const numF = (v, dec) => { const n = v === null || v === undefined ? 0 : (typeof v === 'number' ? v : parseFloat(v) || 0); return parseFloat(n.toFixed(dec)); };

// 칸 객체 하나 → 고리들(5186, 닫는 점 그대로) · 레코드 상자
export function featureRings5186(f) {
    const rings = [];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const part of f.parts) {
        const ring = [];
        for (let i = 0; i + 1 < part.length; i += 2) {
            const [x, y] = lonLatTo5186(part[i], part[i + 1]);
            ring.push([x, y]);
            if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y;
        }
        rings.push(ring);
    }
    return { rings, box: [x0, y0, x1, y1] };
}
// readBuildingShape 와 같은 고리 (4점 이상이면 닫는 점 뺌)
export function shapeRings(rings) {
    return rings.map(r => {
        const out = r.slice();
        if (out.length > 3 && out[0][0] === out[out.length - 1][0] && out[0][1] === out[out.length - 1][1]) out.pop();
        return out;
    });
}
export function buildingOf(f) {
    const a = f.attrs, g = featureRings5186(f);
    return {
        a1: txt(a.A1), pnu: txt(a.A2), dong: txt(a.A4), jibun: (txt(a.A6) === '2' ? '산' : '') + txt(a.A5),
        usage: txt(a.A9), name: txt(a.A24), block: txt(a.A25),
        area: numF(a.A14, 2), footprint: numF(a.A12, 2), floors: Math.trunc(numF(a.A26, 0)), height: numF(a.A16, 2),
        cx: 0.5 * (g.box[0] + g.box[2]), cy: 0.5 * (g.box[1] + g.box[3]), box: g.box, rings: g.rings, dist: 0,
        lat: f.center ? f.center[1] : 0, lon: f.center ? f.center[0] : 0,
    };
}
// 5186 (cx, cy) 반경 r 안 건물 - 상자 가운데 기준 (shp_search.cpp buildingsWithin). 조회는 넉넉히 받고 5186 으로 다시 거른다
export async function buildingsWithin(geo, cx, cy, r) {
    const [lon, lat] = to4326(cx, cy);
    const res = await geo.query({ layer: 'buildings', lat, lon, radius: Math.min(50000, r + 150), rule: 'center', fields: BUILDING_FIELDS });
    const out = [];
    for (const f of res.features) {
        const b = buildingOf(f);
        const d2 = (b.cx - cx) * (b.cx - cx) + (b.cy - cy) * (b.cy - cy);
        if (d2 > r * r) continue;
        b.dist = Math.hypot(b.cx - cx, b.cy - cy);
        out.push(b);
    }
    return { buildings: out, version: res.version, cells: res.cells };
}
// A1 의 건물 (가운데 둘레에서) - 없으면 null
export async function buildingByA1(geo, a1, cx, cy) {
    for (const r of [300, 2000]) {
        const [lon, lat] = to4326(cx, cy);
        const res = await geo.query({ layer: 'buildings', lat, lon, radius: r, rule: 'any', fields: BUILDING_FIELDS });
        const f = res.features.find(x => txt(x.attrs.A1) === a1);
        if (f) return buildingOf(f);
    }
    return null;
}

// ── 건물 자료에 없는 주소 - 상가정보의 그 주소 가게 자리 (shops.cpp findShopPlaces · site_plugin.cpp adoptPlace · VSite) ──
// 새로 지은 건물은 건물통합정보에 늦게 들어간다. 그 주소 가게들의 좌표 가운데에 가상 상자(전용면적 크기)를 세워 후보지로 쓴다.
export const DEFAULT_UNIT_M2 = 100;       // 전용면적을 모를 때 가상 상자 (가정)
export const VIRTUAL_FLOOR_M = 3.5;       // 가상 상자 한 층 높이 (데스크탑 kDefaultFloorMm)
// 글 안의 넓이 "85㎡" · "85 m²" · "85m2" · "30평" → [m², 그 말을 뺀 글] (site_plugin.cpp takeArea)
export function takeArea(text) {
    let s = String(text || '');
    for (const [u, k] of [['㎡', 1], ['m²', 1], ['m2', 1], ['M2', 1], ['평', 3.305785]]) {
        const at = s.indexOf(u);
        if (at < 0) continue;
        let e = at;
        while (e > 0 && s[e - 1] === ' ') --e;
        let b = e;
        while (b > 0 && /[0-9.]/.test(s[b - 1])) --b;
        if (b === e) continue;
        const v = parseFloat(s.slice(b, e)) * k;
        s = s.slice(0, b) + s.slice(at + u.length);
        if (v > 3 && v < 100000) return [v, s];
    }
    return [0, s];
}
// 법정동들(코드 10자리)의 범위 - 주소 표의 건물 자리로 (상가정보 칸을 그 동 둘레만 받으려고)
async function dongAreas(tables, dongCodes) {
    const want = new Set(dongCodes), boxes = new Map();
    for (const sgg of [...new Set(dongCodes.map(c => c.slice(0, 5)))].sort(cmpStr)) {
        const p = await tables.part('address', sgg).catch(() => null);
        if (!p || !p.rows) continue;
        for (const row of p.rows) {
            const code = String(row[0] || '').slice(0, 10), lat = +row[7], lon = +row[8];
            if (!want.has(code) || !lat || !lon) continue;
            const b = boxes.get(code) || [lat, lon, lat, lon];
            boxes.set(code, [Math.min(b[0], lat), Math.min(b[1], lon), Math.max(b[2], lat), Math.max(b[3], lon)]);
        }
    }
    return [...boxes.values()].map(([la0, lo0, la1, lo1]) => {
        const lat = 0.5 * (la0 + la1), lon = 0.5 * (lo0 + lo1);
        const half = 0.5 * Math.hypot((la1 - la0) * 111320, (lo1 - lo0) * 111320 * Math.cos(lat * Math.PI / 180));
        return { lat, lon, radius: Math.min(6000, half + 300) };
    });
}
// 지번주소가 names 를 모두 담고 " [산]지번" 으로 끝나는 가게들을 주소마다 묶는다. 좌표 = 그 가게들 가운데 (5186)
// sameMain: 본번이 같은 이웃 지번 모두 (" 406" · " 406-5" …) - 그 지번 자체가 자료에 없을 때 가까운 자리로 쓴다
export async function findShopPlaces(geo, tables, dongCodes, names, jibun, san, sameMain = false) {
    if (!jibun || !dongCodes.length) return [];
    const tail = ' ' + (san ? '산' : '') + (sameMain ? jibun.split('-')[0] : jibun);
    const by = new Map(), seen = new Set();
    for (const area of await dongAreas(tables, dongCodes)) {
        const q = await geo.query({ layer: 'shops', lat: area.lat, lon: area.lon, radius: area.radius, rule: 'center', fields: SHOP_FIELDS.concat(['상가업소번호']) });
        for (const f of q.features) {
            const a = f.attrs, addr = txt(a['지번주소']);
            let hit = addr.endsWith(tail);
            if (!hit && sameMain) { const at = addr.lastIndexOf(tail + '-'); hit = at >= 0 && addr.indexOf(' ', at + 1) < 0; }
            if (!hit || !names.every(w => addr.includes(w)) || !f.parts.length || f.parts[0].length < 2) continue;
            const id = txt(a['상가업소번호']) || addr + '|' + txt(a['상호명']) + '|' + f.parts[0][0];
            if (seen.has(id)) continue;   // 동 범위가 겹치면 같은 가게가 두 번 온다
            seen.add(id);
            const [x, y] = lonLatTo5186(parseFloat(f.parts[0][0].toFixed(7)), parseFloat(f.parts[0][1].toFixed(7)));
            if (!by.has(addr)) by.set(addr, { p: { address: addr, building: '', month: String(q.version || ''), x: 0, y: 0, shops: 0, maxFloor: 0, samples: [] }, sx: 0, sy: 0, names: new Map() });
            const acc = by.get(addr);
            acc.sx += x;
            acc.sy += y;
            ++acc.p.shops;
            const bn = txt(a['건물명']), fl = txt(a['층정보']), n = parseInt(fl, 10) || 0;   // "B1" → 0
            if (bn) acc.names.set(bn, (acc.names.get(bn) || 0) + 1);
            acc.p.maxFloor = Math.max(acc.p.maxFloor, n);
            if (acc.p.samples.length < 4) acc.p.samples.push(txt(a['상권업종소분류명']) + (fl ? ' ' + fl + (n > 0 ? '층' : '') : '') + ' ' + txt(a['상호명']));
        }
    }
    const out = [];
    for (const acc of by.values()) {
        acc.p.x = acc.sx / acc.p.shops;
        acc.p.y = acc.sy / acc.p.shops;
        let best = 0;
        for (const [nm, c] of acc.names) if (c > best) { best = c; acc.p.building = nm; }
        out.push(acc.p);
    }
    out.sort((a, b) => b.shops - a.shops);
    return out;
}
// 가상 상자 (VSite) - key 는 'v' + 5186 가운데 (데스크탑 adoptPlace)
export function vsiteOf(place, area, floors) {
    const w = Math.sqrt(area > 0 ? area : DEFAULT_UNIT_M2);
    return { key: 'v' + Math.round(place.x) + '_' + Math.round(place.y), label: place.address + (place.building ? ' · ' + place.building : ''),
             building: place.building, sido: sidoOfWord(place.address.split(' ')[0]), month: place.month,
             x: place.x, y: place.y, w, d: w, floors: Math.max(1, floors | 0), shops: place.shops };
}
export function vsiteJson(v) {
    const r2 = x => Math.round(x * 100) / 100;
    const j = { key: v.key, label: v.label };
    if (v.building) j.building = v.building;
    j.sido = v.sido;
    if (v.month) j.month = v.month;
    Object.assign(j, { x: r2(v.x), y: r2(v.y), w: r2(v.w), d: r2(v.d), floors: v.floors, shops: v.shops });
    return j;
}
export function vsiteFrom(j) {
    return { key: txt(j.key), label: txt(j.label), building: txt(j.building), sido: txt(j.sido), month: txt(j.month), x: +j.x || 0, y: +j.y || 0,
             w: Math.max(2, +j.w || 10), d: Math.max(2, +j.d || 10), floors: Math.max(1, Math.trunc(+j.floors || 1)), shops: Math.trunc(+j.shops || 0) };
}
export const isVirtualKey = a1 => typeof a1 === 'string' && a1.length > 1 && a1[0] === 'v';
// 가상 상자를 건물처럼 (배치 · 장면이 쓰는 모양 - buildingOf 와 같은 칸)
export function virtualBuilding(v) {
    const x0 = v.x - v.w / 2, x1 = v.x + v.w / 2, y0 = v.y - v.d / 2, y1 = v.y + v.d / 2;
    const [lon, lat] = to4326(v.x, v.y);
    return { a1: v.key, pnu: '', dong: '', jibun: '', usage: '', name: v.building, block: '', area: 0, footprint: v.w * v.d, floors: v.floors,
             height: v.floors * VIRTUAL_FLOOR_M, cx: v.x, cy: v.y, box: [x0, y0, x1, y1], rings: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]], dist: 0, lat, lon, virtual: true };
}

// ── 고객 (customers.cpp · bigcorp.h · bigsites.h) ─────────────────────────────
const containsAny = (s, words) => words.some(w => s.includes(w));
const residential = u => u === '공동주택' || u === '단독주택';
export const isResidentialUsage = residential;
function publicName(n) {
    if (containsAny(n, ['신축', '증축', '개축', '조성', '리모델링', '현장'])) return false;
    return containsAny(n, ['시청', '구청', '군청', '도청', '교육청', '교육지원청', '청사', '지청', '공단', '진흥원', '법원', '검찰', '경찰서',
                           '지구대', '파출소', '소방서', '안전센터', '세무서', '우체국', '행정복지센터', '주민센터', '보건소', '출장소',
                           '정부', '공사', '주민자치센터', '운전면허', '국토관리', '고용센터', '고용노동', '등기소', '병무', '선거관리',
                           '통계청', '국세청', '관세', '출입국', '기상청', '도로공사']);
}
const homeyName = n => containsAny(n, ['오피스텔', '캐슬', '자이', '래미안', '힐스테이트', '푸르지오', '더샵', '아이파크', 'e편한세상', '위브', '레지던스',
                                      '하우스', '쉐르빌', '하늘채', '에버빌']);
const schoolName = n => containsAny(n, ['학교', '유치원', '어린이집', '학원', '대학']);
const researchName = n => !schoolName(n) && containsAny(n, ['연구', 'R&D', '기술원', '테크놀로지', '기술센터', '이노베이션', '캠퍼스']);
const workUsage = u => u === '업무시설' || u === '교육연구시설' || u === '공장' || u === '창고시설' || u === '방송통신시설';
const roundPeople = x => lround(x / 10.0) * 10;
const lastWord = s => { const p = s.lastIndexOf(' '); return p < 0 ? s : s.slice(p + 1); };
const jibunOf = b => ((b.pnu.length > 10 && b.pnu[10] === '2' && !b.jibun.startsWith('산')) ? '산' : '') + b.jibun;
export function m2PerPerson(u) {
    if (u === '업무시설') return 15;
    if (u === '교육연구시설') return 20;
    if (u === '의료시설') return 25;
    if (u === '공장') return 40;
    if (u === '창고시설') return 100;
    return 20;
}
export const walkMinutes = m => Math.trunc(m / 80.0 + 0.5);

const CORP_RULES = [
    ['삼성', '삼성'], ['SAMSUNG', '삼성'], ['Samsung', '삼성'],
    ['SK', 'SK'], ['에스케이', 'SK'],
    ['현대자동차', '현대자동차'], ['현대차', '현대자동차'], ['기아', '현대자동차'], ['현대모비스', '현대자동차'], ['현대제철', '현대자동차'],
    ['현대건설', '현대자동차'], ['현대캐피탈', '현대자동차'], ['현대카드', '현대자동차'], ['현대오토에버', '현대자동차'],
    ['LG', 'LG'], ['엘지', 'LG'],
    ['롯데', '롯데'], ['LOTTE', '롯데'],
    ['포스코', '포스코'], ['POSCO', '포스코'],
    ['한화', '한화'], ['HANWHA', '한화'],
    ['HD현대', 'HD현대'], ['현대중공업', 'HD현대'], ['현대오일뱅크', 'HD현대'],
    ['GS', 'GS'], ['지에스', 'GS'],
    ['농협', '농협'], ['NH', '농협'],
    ['신세계', '신세계'], ['이마트', '신세계'],
    ['KT', 'KT'], ['케이티', 'KT'],
    ['CJ', 'CJ'], ['씨제이', 'CJ'],
    ['한진', '한진'], ['대한항공', '한진'],
    ['카카오', '카카오'], ['KAKAO', '카카오'], ['Kakao', '카카오'],
    ['네이버', '네이버'], ['NAVER', '네이버'], ['Naver', '네이버'],
    ['쿠팡', '쿠팡'], ['셀트리온', '셀트리온'], ['두산', '두산'], ['DOOSAN', '두산'],
    ['LS', 'LS'], ['엘에스', 'LS'],
    ['에쓰오일', 'S-OIL'], ['S-OIL', 'S-OIL'],
    ['미래에셋', '미래에셋'], ['하나금융', '하나금융'], ['하나은행', '하나금융'],
    ['KB', 'KB금융'], ['국민은행', 'KB금융'], ['신한', '신한금융'], ['우리은행', '우리금융'], ['우리금융', '우리금융'],
    ['현대백화점', '현대백화점'], ['효성', '효성'], ['HDC', 'HDC'], ['현대산업개발', 'HDC'],
    ['코오롱', '코오롱'], ['KOLON', '코오롱'], ['DL이앤씨', 'DL'], ['아모레', '아모레퍼시픽'],
    ['넥슨', '넥슨'], ['NEXON', '넥슨'], ['엔씨소프트', '엔씨소프트'], ['크래프톤', '크래프톤'],
    ['삼천리', '삼천리'], ['영풍', '영풍'], ['한국전력', '한국전력(공기업)'], ['한전', '한국전력(공기업)'],
];
export function bigCorpOf(name) {
    const latin = c => c !== undefined && /[A-Za-z0-9]/.test(c);
    for (const [w, group] of CORP_RULES) {
        const ascii = w.charCodeAt(0) < 0x80;
        for (let p = name.indexOf(w); p >= 0; p = name.indexOf(w, p + 1)) {
            if (ascii && (latin(name[p - 1]) || latin(name[p + w.length]))) continue;
            return group;
        }
    }
    return '';
}
export const BIG_SITES = [
    { name: '삼성전자 화성캠퍼스', group: '삼성', status: '운영', x: 206170, y: 513300, r: 900, approx: false, pnus: ['4159510500109480000', '4159510500200160000'] },
    { name: '삼성전자 기흥캠퍼스', group: '삼성', status: '운영', x: 207290, y: 514431, r: 650, approx: false, pnus: ['4146310900200240000'] },
    { name: '삼성전자 수원사업장', group: '삼성', status: '운영', x: 204700, y: 517300, r: 800, approx: false, pnus: ['4111710100104160000', '4111710100105600000'] },
    { name: '삼성전자 평택캠퍼스', group: '삼성', status: '운영', x: 204730, y: 492967, r: 1000, approx: false, pnus: [] },
    { name: '삼성전자 용인 국가산단', group: '삼성', status: '조성 중', x: 217568, y: 506405, r: 1500, approx: true, pnus: [] },
    { name: 'SK하이닉스 이천캠퍼스', group: 'SK', status: '운영', x: 242945, y: 516943, r: 550, approx: false, pnus: ['4150025330107120007'] },
    { name: 'SK하이닉스 용인 클러스터', group: 'SK', status: '건설 중', x: 227730, y: 506260, r: 1200, approx: true, pnus: [] },
    { name: '현대자동차 남양연구소', group: '현대자동차', status: '운영', x: 184525, y: 506189, r: 1300, approx: false, pnus: ['4159125623107720001'] },
    { name: '기아 화성공장', group: '현대자동차', status: '운영', x: 180366, y: 492725, r: 1000, approx: false, pnus: ['4159125029110390000'] },
    { name: 'LG디스플레이 파주', group: 'LG', status: '운영', x: 179800, y: 578900, r: 500, approx: false, pnus: ['4148031023112710000', '4148031023112390000'] },
    { name: 'LG전자 평택', group: 'LG', status: '운영', x: 207877, y: 502923, r: 500, approx: false, pnus: ['4122031026100010000'] },
];
export function bigSiteOfPnu(pnu) { return pnu ? BIG_SITES.find(s => s.pnus.includes(pnu)) || null : null; }
export function bigSitesNear(x, y, maxM) {
    const out = [];
    for (const s of BIG_SITES) { const d = Math.hypot(s.x - x, s.y - y); if (d <= maxM) out.push([s, d]); }
    return out.sort((a, b) => a[1] - b[1]);
}
const preferred = c => c.kind !== '기업' && c.kind !== '오피스텔';

// 반경 안 건물 → 고객 후보 (customers.cpp scanCustomers)
export function scanCustomers(all, excludeA1s, maxN = 20) {
    const out = { list: [], bigCorps: [], kinds: [], officeArea: 0, buildings: 0, uses: [] };
    const bs = [];
    {
        const at = new Map();
        for (const b0 of all) {
            const b = { ...b0 };
            if (b.area <= 0 && b.footprint > 0) b.area = b.footprint * Math.max(1, b.floors);
            if (!b.name || b.area <= 0) { bs.push(b); continue; }
            const key = b.name + '|' + lround(b.area);
            if (!at.has(key)) { at.set(key, bs.length); bs.push(b); }
            else if (!bs[at.get(key)].usage && b.usage) bs[at.get(key)] = b;
        }
    }
    out.buildings = bs.length;
    const byUse = new Map();
    for (const b of bs) {
        const k = b.usage || '(용도 없음)';
        if (!byUse.has(k)) byUse.set(k, [0, 0]);
        const u = byUse.get(k);
        u[0] += 1;
        u[1] += b.area;
        if (b.usage === '업무시설') out.officeArea += b.area;
    }
    out.uses = [...byUse.entries()].sort((a, b) => cmpStr(a[0], b[0])).sort((a, b) => b[1][1] - a[1][1]);

    const exclude = new Set(excludeA1s);
    let cs = [];
    const corps = new Map(), corpNames = new Set(), taken = new Set();
    for (const b of bs) {
        if (!b.name || residential(b.usage) || exclude.has(b.a1)) continue;
        const pub = publicName(b.name);
        const homey = !pub && homeyName(b.name);
        const group = pub || homey || schoolName(b.name) || !workUsage(b.usage) ? '' : bigCorpOf(b.name);
        let kind = '';
        if (pub) kind = '공공';
        else if (group) kind = '대기업';
        else if (homey) kind = b.usage === '업무시설' ? '오피스텔' : '';
        else if (b.usage === '교육연구시설' && researchName(b.name)) kind = '연구소';
        else if ((b.usage === '의료시설' || b.name.includes('병원')) && b.area >= 5000) kind = '병원';
        else if (b.usage === '업무시설') kind = '기업';
        if (!kind) continue;
        if (group && !corpNames.has(b.name)) { corpNames.add(b.name); corps.set(group, (corps.get(group) || 0) + 1); }
        cs.push({ kind, group, name: b.name, usage: b.usage, a1: b.a1, a1s: [b.a1], where: b.dong + ' ' + jibunOf(b),
                  area: b.area, dist: b.dist, floors: b.floors, buildings: 1, people: roundPeople(b.area / m2PerPerson(b.usage)) });
        taken.add(b.a1);
    }
    {   // 대형 사업장 - 필지(PNU)로 묶어 공장 · 창고 · 연구 연면적 2만 m² 이상
        const sites = new Map();
        for (const b of bs) {
            if (taken.has(b.a1) || exclude.has(b.a1) || !b.pnu) continue;
            if (b.usage !== '공장' && b.usage !== '창고시설' && !(b.usage === '교육연구시설' && !schoolName(b.name))) continue;
            if (!sites.has(b.pnu)) sites.set(b.pnu, { bs: [], area: 0, people: 0 });
            const s = sites.get(b.pnu);
            s.bs.push(b);
            s.area += b.area;
            s.people += b.area / m2PerPerson(b.usage);
        }
        for (const pnu of [...sites.keys()].sort(cmpStr)) {
            const s = sites.get(pnu);
            if (s.area < 20000) continue;
            const useArea = new Map();
            let nearest = s.bs[0], floors = 0;
            for (const b of s.bs) {
                useArea.set(b.usage, (useArea.get(b.usage) || 0) + b.area);
                if (b.dist < nearest.dist) nearest = b;
                floors = Math.max(floors, b.floors);
            }
            let use = '', best = -Infinity;
            for (const k of [...useArea.keys()].sort(cmpStr)) if (useArea.get(k) > best) { best = useArea.get(k); use = k; }   // max_element - 같으면 앞
            const useWord = use === '공장' ? '공장' : use === '창고시설' ? '물류·창고' : '연구';
            const c = { kind: '대형 사업장', group: '', usage: use, where: nearest.dong + ' ' + jibunOf(nearest), a1: nearest.a1,
                        a1s: s.bs.map(b => b.a1), area: s.area, dist: nearest.dist, floors, buildings: s.bs.length, people: roundPeople(s.people),
                        name: lastWord(nearest.dong) + ' ' + jibunOf(nearest) + ' ' + useWord + ' 단지' + (s.bs.length > 1 ? ' ' + s.bs.length + '동' : '') };
            const big = bigSiteOfPnu(pnu);
            if (big) {
                c.kind = '대기업';
                c.group = big.group;
                c.name = big.name;
                if (!corpNames.has(c.name)) { corpNames.add(c.name); corps.set(c.group, (corps.get(c.group) || 0) + 1); }
            }
            cs.push(c);
        }
    }
    {   // 같은 구분 · 이름은 한 곳으로
        const merged = [], at = new Map();
        for (const c of cs) {
            const key = c.kind + '|' + c.name;
            if (!at.has(key)) { at.set(key, merged.length); merged.push(c); continue; }
            const m = merged[at.get(key)];
            if (c.area > m.area) { m.a1 = c.a1; m.usage = c.usage; m.where = c.where; }
            m.area += c.area;
            m.people += c.people;
            m.dist = Math.min(m.dist, c.dist);
            m.floors = Math.max(m.floors, c.floors);
            m.buildings += c.buildings;
            m.a1s = m.a1s.concat(c.a1s);
        }
        cs = merged;
    }
    const kinds = new Map();
    for (const c of cs) kinds.set(c.kind, (kinds.get(c.kind) || 0) + 1);
    out.kinds = [...kinds.entries()].sort((a, b) => cmpStr(a[0], b[0])).sort((a, b) => b[1] - a[1]);
    cs.sort((a, b) => (preferred(a) !== preferred(b) ? (preferred(a) ? -1 : 1) : b.people - a.people));
    if (cs.length > maxN) cs.length = maxN;
    cs.sort((a, b) => b.people - a.people);
    out.list = cs;
    out.bigCorps = [...corps.entries()].sort((a, b) => cmpStr(a[0], b[0])).sort((a, b) => b[1] - a[1]);
    return out;
}

// 주민 몫 (site_plugin.cpp scanResidents) - 반경 안 주거 연면적 ÷ 그 동 전체 주거 연면적
export async function scanResidents(tables, buildings) {
    const inArea = new Map();
    let wd = 0, area = 0;
    for (const b of buildings) {
        if (!residential(b.usage) || b.pnu.length < 10 || b.area <= 0) continue;
        const code = b.pnu.slice(0, 10);
        inArea.set(code, (inArea.get(code) || 0) + b.area);
        wd += b.area * b.dist;
        area += b.area;
    }
    const dongs = [];
    for (const code of [...inArea.keys()].sort(cmpStr)) {
        const a = inArea.get(code);
        const all = await tables.residentialArea(code);
        dongs.push({ code, inArea: a, allArea: Math.max(a, all === null ? a : all) });
    }
    return { dongs, dist: area > 0 ? wd / area : 0, area };
}
export function residentsJson(rs, radius) {
    return { radius, dist: lround(rs.dist), area: lround(rs.area), dongs: rs.dongs.map(d => ({ code: d.code, in: lround(d.inArea), all: lround(d.allArea) })) };
}

// ── 업종 · 경쟁 가게 (shops.cpp) ───────────────────────────────────────────
const COMPETITOR_MAP = [
    [['필라테스', '요가'], { label: '필라테스·요가', cls: '요가/필라테스 학원' }],
    [['헬스', '피트니스', '트레이닝', 'PT샵', 'GYM'], { label: '헬스장', cls: '헬스장' }],
    [['카페', '커피', '베이커리', '디저트'], { label: '카페', cls: '카페' }],
    [['네일'], { label: '네일숍', cls: '네일숍' }],
    [['미용실', '헤어', '살롱'], { label: '미용실', cls: '미용실' }],
    [['피부관리', '피부', '에스테틱', '관리실', '기기실'], { label: '피부 관리실', cls: '피부 관리실' }],
    [['마사지', '스파'], { label: '마사지', cls: '마사지/안마' }],
];
export function competitorClasses(prog) {
    const out = [];
    for (const w of prog.recognized)
        for (const [words, cc] of COMPETITOR_MAP)
            for (const x of words)
                if (w === x && !out.some(o => o.cls === cc.cls)) out.push({ ...cc });
    return out;
}
const INDUSTRY_WORDS = [
    [['국밥', '순대국', '해장국', '감자탕', '찌개', '설렁탕', '곰탕', '삼계탕'], '국/탕/찌개류'],
    [['고깃집', '삼겹살', '갈비', '목살', '돼지갈비'], '돼지고기 구이/찜'],
    [['한우', '소고기', '소갈비', '등심'], '소고기 구이/찜'],
    [['술집', '이자카야', '포차', '포장마차', '주점', '와인바', '바'], '요리 주점'],
    [['호프', '맥주', '펍'], '생맥주 전문'],
    [['분식', '김밥', '떡볶이', '만두'], '김밥/만두/분식'],
    [['빵집', '베이커리', '제과', '도넛'], '빵/도넛'],
    [['초밥', '스시', '오마카세', '회'], '일식 회/초밥'],
    [['짜장', '짬뽕', '중식', '중화요리'], '중국집'],
    [['돈가스', '돈까스', '카레', '덮밥'], '일식 카레/돈가스/덮밥'],
    [['라멘', '우동', '소바'], '일식 면 요리'],
    [['쌀국수', '베트남'], '베트남식 전문'],
    [['햄버거', '수제버거'], '버거'],
    [['샐러드', '샌드위치', '토스트', '포케'], '토스트/샌드위치/샐러드'],
    [['마라탕', '훠궈', '마라'], '마라탕/훠궈'],
    [['족발', '보쌈'], '족발/보쌈'],
    [['곱창', '막창', '대창'], '곱창 전골/구이'],
    [['닭갈비', '오리', '찜닭'], '닭/오리고기 구이/찜'],
    [['칼국수', '국수', '잔치국수'], '국수/칼국수'],
    [['냉면', '밀면'], '냉면/밀면'],
    [['파스타', '스테이크', '이탈리안'], '파스타/스테이크'],
    [['한식', '한정식', '백반', '식당', '밥집'], '백반/한정식'],
    [['커피', '디저트', '카페'], '카페'],
    [['빙수', '아이스크림', '젤라또'], '아이스크림/빙수'],
    [['떡집', '떡'], '떡/한과'],
    [['헬스', '피트니스', 'GYM', 'PT샵', '트레이닝'], '헬스장'],
    [['필라테스', '요가'], '요가/필라테스 학원'],
    [['네일'], '네일숍'],
    [['미용', '헤어', '살롱'], '미용실'],
    [['피부관리', '에스테틱', '피부'], '피부 관리실'],
    [['마사지', '스파', '안마'], '마사지/안마'],
    [['다이어트', '체형'], '체형/비만 관리'],
    [['스터디카페', '독서실', '스터디'], '독서실/스터디 카페'],
    [['피시방', 'PC방'], 'PC방'],
    [['코인노래방', '노래방', '노래연습장'], '노래방'],
    [['부동산', '공인중개사'], '부동산 중개/대리업'],
    [['빨래방', '코인빨래방', '무인빨래방'], '셀프 빨래방'],
    [['반찬', '반찬가게'], '반찬/식료품 소매업'],
    [['과일', '청과', '채소'], '채소/과일 소매업'],
    [['안경', '안경원'], '안경렌즈 소매업'],
    [['펫샵', '애견', '반려동물'], '애완동물/애완용품 소매업'],
    [['휴대폰', '핸드폰', '폰가게'], '핸드폰 소매업'],
    [['치과'], '치과의원'],
    [['소아과', '내과'], '내과/소아과 의원'],
    [['피부과'], '피부/비뇨기과 의원'],
    [['정신과', '정신건강의학과'], '신경/정신과 의원'],
    [['성형'], '성형외과 의원'],
    [['영어학원', '외국어', '어학원'], '외국어학원'],
    [['수학학원', '보습학원', '입시학원', '교과학원'], '입시·교과학원'],
    [['피아노', '음악'], '음악학원'],
    [['태권도', '무술', '주짓수', '복싱'], '태권도/무술학원'],
    [['코딩'], '컴퓨터 학원'],
    [['사진관', '스튜디오'], '사진촬영업'],
    [['세차'], '자동차 세차장'],
    [['카센터', '정비'], '자동차 정비소'],
    [['골프'], '골프 연습장'],
    [['무인아이스크림'], '아이스크림 할인점'],
    [['동물병원'], '동물병원'],
];
const classOf = cls => { for (const c of SHOP_CLASSES) if (c[2] === cls) return c; return null; };
export const isShopClass = cls => classOf(cls) !== null;
export function shopClassBig(cls) { const c = classOf(cls); return c ? c[0] : ''; }
function stem(w) {
    for (const suf of ['전문점', '가게', '집', '점'])
        if (byteLen(w) > byteLen(suf) + 3 && w.endsWith(suf)) return w.slice(0, w.length - suf.length);
    return w;
}
// C isspace (ASCII 공백) 만 다듬는다
const trimWord = s => s.replace(/^[ \t\n\v\f\r]+|[ \t\n\v\f\r]+$/g, '');
export function matchIndustry(raw) {
    const out = [];
    const w0 = trimWord(String(raw || ''));
    if (!w0) return out;
    const add = (c, sure) => {
        for (const o of out) if (o.cls === c[2]) { o.sure = o.sure || sure; return; }
        out.push({ cls: c[2], big: c[0], n: c[3], sure });
    };
    for (const w of [w0, stem(w0)]) {
        const c = classOf(w);
        if (c) add(c, true);
        for (const [words, cls] of INDUSTRY_WORDS)
            for (const x of words)
                if (w === x) { const cc = classOf(cls); if (cc) add(cc, true); }
    }
    const w = stem(w0);
    if (byteLen(w) >= 3)
        for (const c of SHOP_CLASSES) {
            const name = c[2];
            if (name.includes(w)) { add(c, false); continue; }
            for (const piece of name.split(/[ /]/)) if (byteLen(piece) >= 6 && w.includes(piece)) { add(c, false); break; }
        }
    out.sort((a, b) => (a.sure !== b.sure ? (a.sure ? -1 : 1) : b.n - a.n));
    return out;
}
export function guessIndustry(text) {
    const toks = String(text || '').split(/[ ,+/\n.]/).filter(t => t);
    for (const t of toks) {
        const cps = Array.from(t);
        for (let n = cps.length; n > 0; --n) {
            const sub = cps.slice(0, n).join('');
            if (byteLen(sub) < 3) break;
            const m = matchIndustry(sub);
            if (m.length && m[0].sure) return m[0].cls;
        }
    }
    return '';
}
export function competitorClassesFor(prog, settings) {
    const ind = settings.industry;
    if (ind && isShopClass(ind)) return [{ label: ind, cls: ind }];
    const cl = competitorClasses(prog);
    if (cl.length) return cl;
    const g = guessIndustry(settings.concept);
    return g ? [{ label: g, cls: g }] : [];
}
export const SHOP_FIELDS = ['상권업종소분류명', '상호명', '지점명', '층정보', '건물명', '지번주소'];
// 반경 안 경쟁 가게 (shops.cpp countCompetitors) - 5186 가운데 (cx, cy)
export async function countCompetitors(geo, classes, cx, cy, radius, maxList = 10) {
    const res = { ok: false, month: '', error: '', counts: new Map(), nearest: [] };
    if (!classes.length) { res.error = '컨셉에 경쟁으로 셀 업종이 없습니다'; return res; }
    for (const c of classes) res.counts.set(c.cls, 0);
    const [lon, lat] = to4326(cx, cy);
    const q = await geo.query({ layer: 'shops', lat, lon, radius: Math.min(50000, radius + 60), rule: 'center', fields: SHOP_FIELDS });
    res.month = String(q.version || '');
    const r2 = radius * radius;
    for (const f of q.features) {
        const a = f.attrs, cls = txt(a['상권업종소분류명']);
        if (!res.counts.has(cls) || !f.parts.length || f.parts[0].length < 2) continue;
        const [x, y] = lonLatTo5186(parseFloat(f.parts[0][0].toFixed(7)), parseFloat(f.parts[0][1].toFixed(7)));   // CSV 경도 · 위도 %.7f
        const d2 = (x - cx) * (x - cx) + (y - cy) * (y - cy);
        if (d2 > r2) continue;
        res.counts.set(cls, res.counts.get(cls) + 1);
        const branch = txt(a['지점명']);
        res.nearest.push({ cls, name: txt(a['상호명']) + (branch ? ' ' + branch : ''), floor: txt(a['층정보']),
                           where: txt(a['건물명']) || txt(a['지번주소']), dist: Math.sqrt(d2) });
    }
    res.nearest.sort((a, b) => {
        const da = lround(a.dist), db = lround(b.dist);
        if (da !== db) return da - db;
        if (a.name !== b.name) return cmpStr(a.name, b.name);
        return cmpStr(a.where, b.where);
    });
    if (res.nearest.length > maxList) res.nearest.length = maxList;
    res.ok = true;
    return res;
}
export function competitionJson(comp, classes, radius) {
    const counts = {}, labels = {};
    for (const cc of classes) { counts[cc.cls] = comp.counts.get(cc.cls) || 0; labels[cc.cls] = cc.label; }
    return { month: comp.month, radius, counts, labels,
             nearest: comp.nearest.map(n => ({ cls: n.cls, name: n.name, floor: n.floor, where: n.where, dist: lround(n.dist) })) };
}

// ── 위치 없는 표 (주소 · 동 이름 · 인구 · 주거 연면적) ─────────────────────────
export class Tables {
    constructor(geo) { this.geo = geo; this.parts = new Map(); this.info = new Map(); }
    async table(id) {
        if (!this.info.has(id)) this.info.set(id, this.geo.table(id).catch(() => null));
        return this.info.get(id);
    }
    async part(id, key) {
        const k = id + '/' + key;
        if (!this.parts.has(k)) this.parts.set(k, this.geo.tablePart(id, key).catch(e => { this.parts.delete(k); throw e; }));
        return this.parts.get(k);
    }
    async partKeys(id) { const t = await this.table(id); return t && t.parts ? Object.keys(t.parts).sort(cmpStr) : []; }
    async residentialArea(code) {
        const p = await this.part('residential_area', code.slice(0, 2));
        const v = p && p.dong ? p.dong[code] : undefined;
        return v === undefined ? null : +v;
    }
}

// 주민등록 인구 (population.cpp) - 시도 부분을 미리 받아 두고 셈은 바로 한다
export class Population {
    constructor(tables) { this.tables = tables; this.loaded = new Set(); this.byRegion = new Map(); this.byDong = new Map(); this.monthText = ''; this.has = false; }
    async ensure(codes) {
        const keys = await this.tables.partKeys('population');
        this.has = keys.length > 0;
        for (const c0 of codes) {
            const c = String(c0 || '').slice(0, 2);
            if (!c || this.loaded.has(c) || !keys.includes(c)) continue;
            this.loaded.add(c);
            const p = await this.tables.part('population', c);
            if (!p || !p.dong) continue;
            if (!this.monthText && p.month) this.monthText = p.month;
            for (const code of Object.keys(p.dong)) {
                const d = p.dong[code], pp = d.p || [];
                const key = pp[1] ? pp[0] + ' ' + pp[1] : pp[0];
                if (!this.byRegion.has(key)) this.byRegion.set(key, { m: new Float64Array(111), f: new Float64Array(111) });
                const r = this.byRegion.get(key);
                const own = { name: d.name, m: new Float64Array(111), f: new Float64Array(111) };
                for (let a = 0; a <= 110; ++a) { r.m[a] += +(d.m[a] || 0); r.f[a] += +(d.f[a] || 0); own.m[a] = +(d.m[a] || 0); own.f[a] = +(d.f[a] || 0); }
                this.byDong.set(code, own);
            }
        }
        if (!this.monthText && this.has) { const t = await this.tables.table('population'); if (t && t.version) this.monthText = t.version.slice(0, 4) + '-' + t.version.slice(4, 6); }
    }
    ready() { return this.byRegion.size > 0; }
    month() { return this.monthText; }
    audienceShare(address, a) {
        let best = null, bestLen = 0;
        for (const [key, pop] of this.byRegion) {
            if (key.length <= bestLen || !address.startsWith(key)) continue;
            if (address.length > key.length && address[key.length] !== ' ') continue;
            best = pop;
            bestLen = key.length;
        }
        if (!best) return -1;
        let all = 0, want = 0;
        for (let age = 20; age <= 64; ++age) {
            all += best.m[age] + best.f[age];
            if (age < a.ageMin || age > a.ageMax) continue;
            if (a.sex !== 2) want += best.m[age];
            if (a.sex !== 1) want += best.f[age];
        }
        return all > 0 ? want / all : -1;
    }
    residentsOf(code, a, out) {
        const d = this.byDong.get(code);
        if (!d) return -1;
        if (out) out.name = d.name;
        let n = 0;
        for (let age = Math.max(0, a.ageMin); age <= Math.min(110, a.ageMax); ++age) {
            if (a.sex !== 2) n += d.m[age];
            if (a.sex !== 1) n += d.f[age];
        }
        return n;
    }
}
// 후보지들의 인구 부분 (주소 시도 · 주민 동 코드)
export function populationCodesOf(cands) {
    const out = new Set();
    for (const c of cands) {
        const first = String(c.address || '').split(' ')[0];
        const s = sidoOfWord(first);
        if (s) out.add(s);
        for (const d of (c.residents && c.residents.dongs) || []) out.add(String(d.code).slice(0, 2));
    }
    return [...out].sort(cmpStr);
}

// ── 주소로 건물 찾기 (geo_tiles.cpp sigunguOfAddress + shp_search.cpp matches · groupByParcel) ──
export const MAX_HITS = 2000, MAX_LIST = 20;
// 반환 {parcels: [{pnu, label, dong, jibun, rows: [{a1, pnu, dong, jibun, name, block, floors, lat, lon}]}], truncated, error}
export async function searchAddress(tables, q) {
    const rest = q.names.filter(n => !sidoOfWord(n));
    if (!rest.length) return { parcels: [], error: '시도 말고 동 이름이나 건물 이름도 적으세요 (예: 역삼동 737)' };
    const sidos = regionsOfWords(q.names);
    const dongParts = (await tables.partKeys('dong_names')).filter(k => !sidos.length || sidos.includes(normalizeSidoCode(k)));
    const dongNames = new Map();
    for (const k of dongParts) {
        const p = await tables.part('dong_names', k);
        if (p && p.dong) for (const code of Object.keys(p.dong)) dongNames.set(code, p.dong[code]);
    }
    if (!dongNames.size) return { parcels: [], error: '칸 자료에 법정동 이름 표가 없습니다' };
    const regionWords = rest.filter(w => { for (const n of dongNames.values()) if (n.includes(w)) return true; return false; });
    if (q.jibun && regionWords.length !== rest.length) return { parcels: [], error: '그런 법정동이 없습니다' };
    const dongs = new Set(), sggs = new Set();
    for (const [c, n] of dongNames) if (regionWords.every(w => n.includes(w))) { dongs.add(c); sggs.add(c.slice(0, 5)); }
    if (!sggs.size) return { parcels: [], error: '그런 법정동이 없습니다' };
    const have = new Set(await tables.partKeys('address'));
    const hits = [];
    let truncated = false;
    for (const sgg of [...sggs].sort(cmpStr)) {
        if (!have.has(sgg)) continue;
        const p = await tables.part('address', sgg);
        if (!p || !p.rows) continue;
        const dn = p.dong || {};
        for (const row of p.rows) {
            const pnu = String(row[0] || '');
            if (pnu.length < 10 || !dongs.has(pnu.slice(0, 10))) continue;
            const dong = dn[pnu.slice(0, 10)] || dongNames.get(pnu.slice(0, 10)) || '';
            const a5 = txt(row[1]), a6 = txt(row[2]), name = txt(row[3]), block = txt(row[4]);
            if (q.jibun) {
                if (a5 !== q.jibun || (a6 === '2') !== q.san) continue;
                if (!rest.every(n => dong.includes(n))) continue;
            } else if (!rest.every(n => dong.includes(n) || name.includes(n) || block.includes(n))) continue;
            hits.push({ pnu, dong, jibun: (a6 === '2' ? '산' : '') + a5, name, block, a1: txt(row[5]), floors: +row[6] || 0, lat: +row[7], lon: +row[8] });
            if (hits.length >= MAX_HITS) { truncated = true; break; }
        }
        if (truncated) break;
    }
    const parcels = [], at = new Map();
    for (const h of hits) {
        if (!at.has(h.pnu)) { at.set(h.pnu, parcels.length); parcels.push({ pnu: h.pnu, dong: h.dong, jibun: h.jibun, rows: [] }); }
        parcels[at.get(h.pnu)].rows.push(h);
    }
    for (const p of parcels) {
        let name = '';
        for (const r of p.rows) if (!name) name = r.name;
        p.label = p.dong + ' ' + p.jibun + (name ? ' · ' + name : '') + (p.rows.length > 1 ? ' (건물 ' + p.rows.length + '동)' : '');
    }
    let more = truncated;
    if (parcels.length > MAX_LIST) { parcels.length = MAX_LIST; more = true; }
    // dongs · rest: 못 찾았을 때 상가정보에서 그 주소 가게 자리를 찾는 데 쓴다 (findShopPlaces)
    return { parcels, truncated: more, dongs: [...dongs].sort(cmpStr), rest, error: parcels.length ? '' : '못 찾았습니다 - 법정동 이름과 지번을 확인하세요 (도로명 주소는 아직 못 씁니다)' };
}
// 필지 → 중심 건물 (selectedBuildings 와 같은 규칙: 이름 있는 동이 딱지 건물, 그 A1 이 맨 앞)
export function anchorOfParcel(p) {
    let anchor = null;
    for (const r of p.rows) if (!anchor || (!anchor.name && r.name)) anchor = r;
    const a1s = [anchor.a1].concat(p.rows.filter(r => r !== anchor).map(r => r.a1));
    return { a1s, a1: anchor.a1, label: anchor.dong + ' ' + anchor.jibun + (anchor.name ? ' · ' + anchor.name : ''), floors: anchor.floors,
             lat: anchor.lat, lon: anchor.lon, pnu: p.pnu };
}

// ── 설정 (site_report.cpp loadSettings · saveSettings) ───────────────────────
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const OLD_DEFAULT_CONCEPT = '필라테스인데 방 2개를 만들어 피부관리 기기를 두고, 쉬는 공간도 같이';
export function defaultSettings() {
    return { wTarget: 35, wComp: 20, wNear: 20, wScale: 15, ratePublic: 0.38, rateCorp: 0.30, targetRate: 0.30, joinRate: 0.02, residentRate: 1.0,
             concept: '', industry: '', useClaude: true, moveOnPick: true, ringWidth: 1.0, groundView: 0, contours: true,
             audience: { sex: 2, ageMin: 25, ageMax: 49 } };
}
export function settingsFromJson(v) {
    const s = defaultSettings();
    if (!v || typeof v !== 'object') return s;
    const num = (k, d) => (typeof v[k] === 'number' ? v[k] : d);
    s.wTarget = clamp(num('wTarget', s.wTarget), 0, 50);
    s.wComp = clamp(num('wComp', s.wComp), 0, 50);
    s.wNear = clamp(num('wNear', s.wNear), 0, 50);
    s.wScale = clamp(num('wScale', s.wScale), 0, 50);
    s.ratePublic = clamp(num('ratePublic', s.ratePublic), 0, 1);
    s.rateCorp = clamp(num('rateCorp', s.rateCorp), 0, 1);
    s.targetRate = clamp(num('targetRate', s.targetRate), 0, 1);
    s.joinRate = clamp(num('joinRate', s.joinRate), 0, 1);
    s.residentRate = clamp(num('residentRate', s.residentRate), 0, 1);
    // 예전 기본 글(필라테스 예시)은 사용자가 적은 게 아니라 저장만 된 것 - 비운다
    if (typeof v.concept === 'string' && v.concept && v.concept !== OLD_DEFAULT_CONCEPT) s.concept = v.concept;
    s.industry = typeof v.industry === 'string' ? v.industry : '';
    if (typeof v.useClaude === 'boolean') s.useClaude = v.useClaude;
    if (typeof v.moveOnPick === 'boolean') s.moveOnPick = v.moveOnPick;
    s.ringWidth = clamp(num('ringWidth', s.ringWidth), 0, 3);
    s.groundView = clamp(Math.trunc(num('groundView', s.groundView)), 0, 2);
    if (typeof v.contours === 'boolean') s.contours = v.contours;
    s.audience.sex = clamp(Math.trunc(num('audienceSex', s.audience.sex)), 0, 2);
    s.audience.ageMin = clamp(Math.trunc(num('audienceAgeMin', s.audience.ageMin)), 0, 100);
    s.audience.ageMax = clamp(Math.trunc(num('audienceAgeMax', s.audience.ageMax)), s.audience.ageMin, 110);
    return s;
}
export function settingsToJson(s) {
    return { wTarget: s.wTarget, wComp: s.wComp, wNear: s.wNear, wScale: s.wScale, ratePublic: s.ratePublic, rateCorp: s.rateCorp, targetRate: s.targetRate,
             joinRate: s.joinRate, residentRate: s.residentRate, concept: s.concept, industry: s.industry, useClaude: s.useClaude, moveOnPick: s.moveOnPick,
             ringWidth: s.ringWidth, groundView: s.groundView, contours: s.contours, audienceSex: s.audience.sex, audienceAgeMin: s.audience.ageMin, audienceAgeMax: s.audience.ageMax };
}
export function audienceText(a) { return (a.sex === 1 ? '남성' : a.sex === 2 ? '여성' : '남녀') + ' ' + a.ageMin + '~' + a.ageMax + '세'; }
const rateFor = (s, kind) => (kind === '공공' ? s.ratePublic : kind === '대기업' ? s.rateCorp : s.targetRate);

// ── 글 ─────────────────────────────────────────────────────────────────────
export function withCommas(v) {
    const s = String(lround(v));
    const neg = s[0] === '-', d = neg ? s.slice(1) : s;
    return (neg ? '-' : '') + d.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
const pad2 = n => (n < 10 ? '0' : '') + n;
export function nowText(fmt, t = new Date()) {
    return fmt.replace('%Y', String(t.getFullYear())).replace('%m', pad2(t.getMonth() + 1)).replace('%d', pad2(t.getDate()))
              .replace('%H', pad2(t.getHours())).replace('%M', pad2(t.getMinutes()));
}
export function floorTextOf(c) {
    const f = Math.trunc(+c.floor || 0);
    if (f <= 0) return '';
    const n = Math.trunc(+c.floors || 0);
    return f + (n > 0 ? '/' + n : '') + '층';
}
export function addressWithFloor(c) { const f = floorTextOf(c); return f ? (c.address || '') + ' · ' + f : (c.address || ''); }
export function customText(cu, floor) {
    if (!cu || typeof cu !== 'object' || Array.isArray(cu)) return '가게 글대로';
    const t = [];
    const o = cu.orient;
    if (o && typeof o === 'object') {
        const sides = ['짧은 변 ①', '짧은 변 ②', '긴 변 ①', '긴 변 ②'];
        const e = Math.trunc(typeof o.entry === 'number' ? o.entry : -1);
        if (e >= 0 && e <= 3) t.push('입구 ' + sides[e]);
        if (o.flip === true) t.push('방 줄 반대쪽');
        const h = Math.trunc(typeof o.hall === 'number' ? o.hall : 0);
        if (h === 1) t.push('기구 안쪽으로 길게');
        else if (h === 2) t.push('기구 입구와 나란히');
    }
    if ('hallWant' in cu) t.push('홀 기구 ' + Math.trunc(+cu.hallWant || 0) + '대');
    if ('hallClear' in cu) t.push('띄움 ' + fmt1(+cu.hallClear || 0) + ' m');
    if ('roomD' in cu) t.push('방 깊이 ' + fmt1(+cu.roomD || 0) + ' m');
    if (cu.roomW && typeof cu.roomW === 'object') for (const k of Object.keys(cu.roomW)) t.push(k + ' 폭 ' + fmt1(+cu.roomW[k] || 0) + ' m');
    if (cu.rooms && typeof cu.rooms === 'object') for (const k of Object.keys(cu.rooms)) t.push(k + ' ' + Math.trunc(+cu.rooms[k] || 0) + '개');
    if (typeof cu.lounge === 'boolean') t.push(cu.lounge ? '라운지' : '라운지 없음');
    if (cu.theme) t.push('분위기 ' + cu.theme);
    const pf = cu.pins && typeof cu.pins === 'object' ? cu.pins[String(floor)] : null;
    if (pf && typeof pf === 'object' && Object.keys(pf).length) t.push('손질 ' + Object.keys(pf).length + '개');
    return t.length ? t.join(' · ') : '가게 글대로';
}

// ── 점수 (site_report.cpp) ───────────────────────────────────────────────────
export const customerOn = cu => cu.off !== true;
export const activeCustomers = c => (c.customers || []).filter(customerOn);
export const peopleOf = c => activeCustomers(c).reduce((n, cu) => n + (+cu.people || 0), 0);
const num = (o, k, d = 0) => (o && typeof o[k] === 'number' ? o[k] : d);

export function makeScorer(pop) {
    const audienceShareOf = (c, s) => pop.audienceShare(String(c.address || ''), s.audience);
    const rateOf = (share, s) => cu => (share >= 0 ? share : rateFor(s, String(cu.kind || '')));
    const workerTargetOf = (c, s) => {
        const rate = rateOf(audienceShareOf(c, s), s);
        let t = 0;
        for (const cu of activeCustomers(c)) t += num(cu, 'people') * rate(cu);
        return t;
    };
    const residentTargetOf = (c, s) => {
        const rj = c.residents;
        if (!rj) return -1;
        let t = 0, any = false;
        const ds = rj.dongs || [];
        for (const d of ds) {
            const all = num(d, 'all'), inA = num(d, 'in');
            if (all <= 0 || inA <= 0) continue;
            const n = pop.residentsOf(String(d.code), s.audience);
            if (n < 0) continue;
            t += n * Math.min(1, inA / all);
            any = true;
        }
        return any || !ds.length ? t : -1;
    };
    const residentDongsText = (c, s, n) => {
        const rj = c.residents;
        if (!rj) return '';
        const ds = [];
        for (const d of rj.dongs || []) {
            const all = num(d, 'all'), inA = num(d, 'in');
            if (all <= 0 || inA <= 0) continue;
            const o = { name: '' };
            const p = pop.residentsOf(String(d.code), s.audience, o);
            if (p <= 0) continue;
            const share = Math.min(1, inA / all);
            ds.push([p * share, o.name.slice(o.name.lastIndexOf(' ') + 1), share]);
        }
        ds.sort((a, b) => b[0] - a[0]);
        let out = '';
        for (let k = 0; k < ds.length && k < n; ++k)
            out += (out ? ' · ' : '') + ds[k][1] + ' ' + withCommas(ds[k][0]) + '명(동 주거의 ' + withCommas(ds[k][2] * 100) + '%)';
        if (ds.length > n) out += ' 외 ' + (ds.length - n) + '곳';
        return out;
    };
    const targetOf = (c, s) => { const r = residentTargetOf(c, s); return workerTargetOf(c, s) + (r > 0 ? r * s.residentRate : 0); };
    return { audienceShareOf, workerTargetOf, residentTargetOf, residentDongsText, targetOf, rateOf };
}

export function rankInfo(cands) {
    if (!cands.length) return { comp: false, capacity: false };
    return { comp: cands.every(c => c.competition && c.competition.counts),
             capacity: cands.every(c => c.store && c.store.hall) };
}
const compTotal = c => {
    const counts = c.competition && c.competition.counts;
    if (!counts) return -1;
    let n = 0;
    for (const k of Object.keys(counts)) n += Math.trunc(+counts[k] || 0);
    return n;
};
export function compText(c) {
    const comp = c.competition, counts = comp && comp.counts, labels = comp && comp.labels;
    if (!counts) return '';
    return Object.keys(counts).map(k => (labels && typeof labels[k] === 'string' ? labels[k] : k) + ' ' + withCommas(+counts[k] || 0) + '곳').join(', ');
}

export function rankCandidates(cands, st, scorer) {
    const ri = rankInfo(cands);
    const wComp = ri.comp ? st.wComp : 0;
    const used = st.wTarget + wComp + st.wNear + st.wScale;
    const rs = [];
    let maxT = 0, maxDensity = 0, maxHall = 0;
    cands.forEach((c, i) => {
        const r = { index: i, score: 0, target: 0, comp: 0, near: 0, scale: 0, targetPeople: 0, workerPeople: 0, residentPeople: 0,
                    avgDist: 0, walk: 0, compCount: -1, compPer: 0, hall: -1, density: 0, reason: '' };
        r.workerPeople = scorer.workerTargetOf(c, st);
        r.residentPeople = Math.max(0, scorer.residentTargetOf(c, st)) * st.residentRate;
        r.targetPeople = r.workerPeople + r.residentPeople;
        const rate = scorer.rateOf(scorer.audienceShareOf(c, st), st);
        let w = 0, wd = 0;
        for (const cu of activeCustomers(c)) { const t = num(cu, 'people') * rate(cu); w += t; wd += t * num(cu, 'dist'); }
        if (r.residentPeople > 0 && c.residents) { w += r.residentPeople; wd += r.residentPeople * num(c.residents, 'dist'); }
        r.avgDist = w > 0 ? wd / w : 0;
        r.walk = r.avgDist / 80.0;
        r.near = w > 0 ? clamp(1.0 - (r.walk - 3.0) * 0.07, 0, 1) : 0;
        const radius = Math.max(1, num(c, 'radius', 500));
        r.density = num(c, 'officeArea') / (3.14159265358979 * radius * radius / 1e6);
        r.compCount = compTotal(c);
        if (r.compCount >= 0) r.compPer = r.targetPeople > 0 ? r.compCount / (r.targetPeople / 1000.0) : 1e9;
        if (c.store && c.store.hall) r.hall = Math.trunc(num(c.store.hall, 'count'));
        maxT = Math.max(maxT, r.targetPeople);
        maxDensity = Math.max(maxDensity, r.density);
        maxHall = Math.max(maxHall, r.hall);
        rs.push(r);
    });
    let minPer = 1e18;
    for (const r of rs) if (r.compCount >= 0 && r.targetPeople > 0) minPer = Math.min(minPer, Math.max(r.compPer, 0.01));
    for (const r of rs) {
        if (r.compCount >= 0 && r.targetPeople > 0) r.comp = clamp(minPer / Math.max(r.compPer, 0.01), 0, 1);
        r.target = maxT > 0 ? r.targetPeople / maxT : 0;
        r.scale = ri.capacity ? (maxHall > 0 ? r.hall / maxHall : 0) : (maxDensity > 0 ? r.density / maxDensity : 0);
        r.score = used > 0 ? (st.wTarget * r.target + wComp * r.comp + st.wNear * r.near + st.wScale * r.scale) / used * 100.0 : 0;
    }
    rs.sort((a, b) => b.score - a.score);

    const aud = audienceText(st.audience);
    for (const r of rs) {
        const c = cands[r.index];
        if (r.targetPeople <= 0) { r.reason = '고른 고객 사업장이 없습니다 — 반경을 넓히거나 고객을 고르세요.'; continue; }
        let fs = [{ key: 'tgt', w: st.wTarget, v: r.target }, { key: 'cmp', w: wComp, v: r.comp }, { key: 'near', w: st.wNear, v: r.near }, { key: 'cap', w: st.wScale, v: r.scale }];
        fs = fs.filter(f => f.w > 0);
        if (!fs.length) { r.reason = '가중치가 모두 0 입니다.'; continue; }
        fs.sort((a, b) => b.v - a.v);
        const rate = scorer.rateOf(scorer.audienceShareOf(c, st), st);
        const top = activeCustomers(c).map(cu => [num(cu, 'people') * rate(cu), String(cu.name || '')]).sort((a, b) => b[0] - a[0]);
        let names = '';
        for (let k = 0; k < top.length && k < 2; ++k) names += (k ? ', ' : '') + top[k][1];
        if (top.length > 2) names += ' 등';
        const store = c.store;
        const phrase = (key, good) => {
            if (key === 'tgt') {
                const split = r.residentPeople > 0 ? ' — 직장 ' + withCommas(r.workerPeople) + ' · 주민 ' + withCommas(r.residentPeople) : '';
                return good ? '반경 ' + withCommas(num(c, 'radius')) + ' m ' + aud + ' 표적 ' + withCommas(r.targetPeople) + '명(' + (names || '주민') + split + ')'
                            : aud + ' 표적 ' + withCommas(r.targetPeople) + '명' + (split ? '(' + split.slice(3) + ')' : '') + '으로 적음';
            }
            if (key === 'cmp') return compText(c) + '(표적 1천 명당 ' + fmt1(r.compPer) + '곳)' + (good ? '으로 경쟁이 덜함' : '으로 경쟁이 심함');
            if (key === 'near') return '고객 사업장까지 평균 걸어서 ' + Math.trunc(r.walk + 0.5) + '분' + (good ? '' : '으로 멂');
            if (ri.capacity && store) {
                let t = String(store.hall.name || '') + ' ' + r.hall + '대';
                let rooms = 0, roomName = '';
                for (const rm of store.rooms || []) if (rm.label !== '탈의실') { rooms += Math.trunc(num(rm, 'count')); if (!roomName) roomName = String(rm.label || ''); }
                if (rooms) t += '와 ' + roomName + ' ' + rooms + '개';
                return t + (good ? '가 들어감' : '로 좁음');
            }
            const dens = r.density >= 1e5 ? withCommas(r.density / 10000.0) + '만' : withCommas(r.density);
            return '업무시설 ' + dens + ' m²/km²' + (good ? '로 밀집' : '로 적음');
        };
        const goods = [];
        for (let k = 0; k < fs.length && k < 2; ++k) if (fs[k].v >= 0.55) goods.push(phrase(fs[k].key, true));
        let s = goods.length ? '강점: ' + goods.join(', ') + '.' : '뚜렷한 강점 없음.';
        if (fs[fs.length - 1].v < 0.45) s += ' 약점: ' + phrase(fs[fs.length - 1].key, false) + '.';
        r.reason = s;
    }
    return rs;
}

// ── 후보지 글 (site_plugin.cpp saveCustomers · finishAnalysis · withCustom) ──
export function nextSiteLetter(cands) {
    const used = cands.map(c => c.letter || '').join('');
    for (let i = 0; i < 26; ++i) { const L = String.fromCharCode(65 + i); if (!used.includes(L)) return L; }
    return 'Z';
}
// around 결과 + 고른 고객 → 후보지 글
export function candidateJson(around, pick, letter, floorInfo) {
    let people = 0;
    const customers = pick.map(k => {
        const c = around.list[k];
        people += c.people;
        const cu = { kind: c.kind };
        if (c.group) cu.group = c.group;
        Object.assign(cu, { name: c.name, a1: c.a1, area: lround(c.area), floors: c.floors, dist: lround(c.dist), walk: walkMinutes(c.dist) });
        if (c.buildings > 1) cu.buildings = c.buildings;
        cu.people = c.people;
        return cu;
    });
    const v = { letter, address: around.label, a1: around.a1s[0] || '', radius: lround(around.radius), m2PerPerson: 15, customers, people,
                officeArea: lround(around.officeArea), buildings: around.buildings,
                uses: around.uses.slice(0, 6).map(([name, [count, area]]) => ({ name, count, area: lround(area) })),
                bigCorps: around.bigCorps.map(([group, count]) => ({ group, count })),
                kinds: Object.fromEntries(around.kinds), centre: [lround(around.centre[0] * 100) / 100, lround(around.centre[1] * 100) / 100],
                epsg: 5186, savedAt: nowText('%Y-%m-%d %H:%M') };
    if (around.floors > 0) v.floors = around.floors;
    if (floorInfo && floorInfo.floor > 0) {
        v.floor = floorInfo.floor;
        v.floors = floorInfo.floors;
        if (floorInfo.concept) v.concept = floorInfo.concept;
        if (floorInfo.summary) v.interior = floorInfo.summary;
    }
    return v;
}
export function withCustom(p, cu) {
    if (!cu || typeof cu !== 'object' || Array.isArray(cu)) return p;
    if (typeof cu.hallWant === 'number') p.hallWant = clamp(lround(cu.hallWant), 0, 60);
    if (typeof cu.hallClear === 'number') p.hallClear = clamp(cu.hallClear, 0.3, 3.0);
    if (typeof cu.lounge === 'boolean') p.lounge = cu.lounge;
    if (cu.rooms && typeof cu.rooms === 'object')
        for (const r of p.rooms) if (typeof cu.rooms[r.label] === 'number') r.count = clamp(lround(cu.rooms[r.label]), 0, 12);
    if (typeof cu.theme === 'string') p.theme = cu.theme;
    if (typeof cu.roomD === 'number') for (const r of p.rooms) r.d = clamp(cu.roomD, 1.8, 8.0);
    if (cu.roomW && typeof cu.roomW === 'object')
        for (const r of p.rooms) if (typeof cu.roomW[r.label] === 'number') r.w = clamp(cu.roomW[r.label], 1.2, 10.0);
    if (cu.orient && typeof cu.orient === 'object') {
        const o = cu.orient;
        p.entrySide = clamp(lround(typeof o.entry === 'number' ? o.entry : -1), -1, 3);
        p.roomsFlip = o.flip === true;
        p.hallDir = clamp(lround(typeof o.hall === 'number' ? o.hall : 0), 0, 2);
    }
    return p;
}
export function storeJson(prog, floor, fp, raw, planToJson) {
    const st = { concept: prog.concept, reader: prog.source, floor };
    if (prog.hasHall) st.hall = { name: prog.hallUnit.name, count: fp.hallPlaced };
    st.rooms = fp.roomsPlaced.map(([label, count]) => ({ label, count }));
    st.area = lround(fp.usableArea);
    st.zoned = !!fp.zoned;
    st.summary = fp.summary;
    if (raw && raw.ok) st.plan = planToJson(raw);
    return st;
}
// 목록 정리 - 글자 차례 (loadCandidates)
export function sortCandidates(cands) { return cands.slice().sort((a, b) => cmpStr(String(a.letter || ''), String(b.letter || ''))); }
