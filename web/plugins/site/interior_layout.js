// 층 윤곽 + 인테리어 컨셉 -> 가구 배치(가상) - 데스크탑 SitePlugin interior_layout.cpp 를 그대로 옮김 (웹 = 데스크탑).
//
// 1) 윤곽(5186 m) 안 가장 큰 직사각형(사용 가능 영역) - 변 방향마다 0.25 m 격자 · 막대그래프 최대 직사각형, 벽 두께 0.3 m 들임
// 2) 컨셉 글 -> 업종 설정표(낱말 표) 3) 입구 쪽 리셉션 -> 안쪽 벽 방 줄 + 복도 1.2 m -> 남은 곳에 홀 가구 격자
// 결과는 지역 좌표(u, v m) 상자들. toFile(u, v) 로 파일 좌표.
// 숫자를 글로 바꿀 때는 printf 와 같게 (fmt1) · std::map 차례는 글자 코드 차례 (sortKeys) - 요약 글까지 데스크탑과 같게.

const kPi = 3.14159265358979323846;
const kInset = 0.3;    // 윤곽에서 들여 놓기(벽 두께·마감)
const kCorr = 1.2;     // 방 앞 복도
const kWallT = 0.1, kWallH = 2.4, kDoor = 0.9;

// ── 데스크탑과 같은 글·반올림 ──────────────────────────────────────────────
// std::lround (반은 0 에서 먼 쪽)
export function lround(x) { return x < 0 ? -Math.round(-x) : Math.round(x); }
// printf("%.1f") - 정확히 반인 값(k + 0.25 · k + 0.75)은 짝수 쪽 (toFixed 는 큰 쪽)
// 정확한 반값은 a = k + 0.25 · k + 0.75 뿐 (a·4 가 홀수 정수) - 그때만 짝수 쪽, 나머지는 toFixed (둘 다 이진값의 정확한 십진으로 반올림)
export function fmt1(x) {
    if (!isFinite(x)) return String(x);
    const a = Math.abs(x), q = a * 4;
    let s;
    if (Number.isInteger(q) && q % 2 === 1) {
        const f = Math.floor(a * 10);
        s = ((f % 2 === 0 ? f : f + 1) / 10).toFixed(1);
    } else s = a.toFixed(1);
    return x < 0 ? '-' + s : s;
}
// std::round (반은 0 에서 먼 쪽)
const rnd = x => (x < 0 ? -Math.round(-x) : Math.round(x));
// std::map<std::string, …> 차례 (UTF-8 바이트 차례 = 코드 차례)
export function cmpStr(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
export function sortKeys(obj) { return Object.keys(obj).sort(cmpStr); }
const rgb = (r, g, b) => ({ r, g, b });
const furn = (name, w, d, h, color) => ({ name, w, d, h, color });

// ── 업종 낱말 표 ─────────────────────────────────────────────────────────────
const Hall = 0, Room = 1, Lounge = 2, Locker = 3;
function hall(words, unit, clear, lockers = false, bar = false) { return { words, kind: Hall, unit, clear, lockers, bar, kitchen: 0 }; }
function food(words, kitchen) { const r = hall(words, furn('4인 식탁', 1.2, 0.7, 0.75, rgb(0.72, 0.55, 0.40)), 1.2); r.kitchen = kitchen; return r; }
function room(words, spec) { return { words, kind: Room, room: spec, kitchen: 0 }; }
function plain(words, kind) { return { words, kind, kitchen: 0 }; }
const roomSpec = (label, style, w, d, count) => ({ label, style, w, d, count });

// 업종 설정표 - 가구 크기(m)·띄움은 흔한 제품·동선 기준의 어림값
export const RULES = [
    hall(['필라테스'], furn('리포머', 2.4, 0.7, 0.45, rgb(0.86, 0.74, 0.58)), 0.9, true),
    hall(['요가'], furn('요가 매트', 1.8, 0.6, 0.03, rgb(0.52, 0.76, 0.64)), 0.5, true),
    hall(['헬스', '피트니스', '트레이닝', 'PT샵', 'GYM'], furn('운동기구', 1.8, 0.9, 1.4, rgb(0.38, 0.40, 0.46)), 1.0, true),
    hall(['카페', '커피', '베이커리', '디저트'], furn('4인 테이블', 0.8, 0.8, 0.75, rgb(0.70, 0.54, 0.40)), 1.3, false, true),
    hall(['공유오피스', '사무실', '오피스', '스타트업'], furn('책상', 1.4, 0.7, 0.73, rgb(0.86, 0.86, 0.80)), 0.9),
    hall(['네일'], furn('네일 테이블', 1.2, 0.5, 0.75, rgb(0.92, 0.70, 0.76)), 1.0),
    hall(['미용실', '헤어', '살롱'], furn('미용 의자', 0.7, 0.7, 1.0, rgb(0.30, 0.30, 0.32)), 1.0),
    food(['음식점', '식당', '레스토랑', '밥집', '백반', '한식', '중식', '중국집', '일식', '양식', '분식', '김밥', '치킨', '국밥', '해장국',
          '감자탕', '고깃집', '삼겹살', '갈비', '한우', '곱창', '족발', '보쌈', '찜닭', '닭갈비', '냉면', '국수', '칼국수', '라멘', '우동',
          '돈까스', '돈가스', '초밥', '횟집', '파스타', '피자', '버거', '햄버거', '마라탕', '쌀국수', '샤브샤브', '뷔페', '도시락', '떡볶이'], 0.30),
    food(['술집', '주점', '이자카야', '포차', '호프', '맥주', '와인바', '펍'], 0.20),
    room(['피부관리', '피부', '에스테틱', '마사지', '관리실', '기기실', '스파'], roomSpec('관리실', 'bed', 3.0, 3.6, 3)),
    room(['상담'], roomSpec('상담실', 'table', 3.0, 3.0, 1)),
    room(['회의실', '미팅룸'], roomSpec('회의실', 'table', 4.0, 3.6, 1)),
    plain(['휴식', '라운지', '대기', '쉬는', '쉼', '휴게'], Lounge),
    plain(['탈의실', '샤워', '락커', '라커'], Locker),
];

function isSep(s, i) {
    const c = s[i];
    if (c === '+' || c === ',' || c === '/' || c === ';' || c === '\n' || c === '&' || c === '·') return 1;
    for (const w of ['및', '그리고']) if (s.startsWith(w, i)) return w.length;
    return 0;
}
const isDigit = c => c >= '0' && c <= '9';

export function knownConceptWords() { return RULES.map(r => r.words[0]).join(' · '); }

function defaultCounter() { return furn('카운터', 1.8, 0.6, 1.05, rgb(0.96, 0.96, 0.96)); }
function cloneFurn(f) { return { name: f.name, w: f.w, d: f.d, h: f.h, color: { ...f.color } }; }

export function emptyProgram() {
    return { concept: '', recognized: [], hasHall: false, hallUnit: furn('', 1, 1, 0.75, rgb(0.8, 0.8, 0.8)), hallClear: 1.0, hallWant: 0,
             rooms: [], lounge: false, counter: defaultCounter(), kitchen: 0, front: '리셉션', entrySide: -1, roomsFlip: false, hallDir: 0,
             theme: '', notes: [], source: 'keywords' };
}
export function cloneProgram(p) {
    return { ...p, recognized: p.recognized.slice(), hallUnit: cloneFurn(p.hallUnit), rooms: p.rooms.map(r => ({ ...r })), counter: cloneFurn(p.counter),
             notes: p.notes.slice() };
}

// 컨셉 글 -> 업종 설정표
export function parseConcept(text) {
    const p = emptyProgram();
    p.concept = text;
    // 토막(구분자로 나눔) 번호
    const seg = new Array(text.length + 1).fill(0);
    {
        let k = 0;
        for (let i = 0; i < text.length;) {
            const len = isSep(text, i);
            if (len) { ++k; for (let j = 0; j < len; ++j) seg[i + j] = k; i += len; continue; }
            seg[i++] = k;
        }
        seg[text.length] = k;
    }
    // 낱말 자리
    const hits = [];
    RULES.forEach((r, ri) => {
        for (const w of r.words)
            for (let pos = text.indexOf(w); pos !== -1; pos = text.indexOf(w, pos + 1)) {
                let covered = false;   // 같은 규칙 낱말이 겹치면 하나로
                for (const h of hits) if (h.rule === ri && pos < h.pos + h.word.length && h.pos < pos + w.length) covered = true;
                if (!covered) hits.push({ pos, rule: ri, word: w });
            }
    });
    hits.sort((a, b) => a.pos - b.pos);
    // 숫자 -> 같은 토막에서 바로 앞 낱말(없으면 뒤 낱말)
    const count = new Array(RULES.length).fill(0);
    let orphanRooms = false, orphanCount = 0;
    for (let i = 0; i < text.length;) {
        if (!isDigit(text[i])) { ++i; continue; }
        let j = i;
        while (j < text.length && isDigit(text[j])) ++j;
        const n = parseInt(text.substring(i, j), 10);
        {   // "3층" · "24시" · "30평" · "2년" · "10분" 은 개수가 아니다
            let k = j;
            if (k < text.length && text[k] === ' ') ++k;
            let unit = false;
            for (const u of ['층', '시', '평', '년', '분', 'm', '㎡']) if (text.startsWith(u, k)) unit = true;
            if (unit) { i = j; continue; }
        }
        const before = w => { let e = i; if (e > 0 && text[e - 1] === ' ') --e; return e >= w.length && text.substring(e - w.length, e) === w; };
        const after = w => {
            let k = j;
            while (k < text.length && text[k] === ' ') ++k;
            if (text.startsWith('개', k)) k += 1;
            if (text.startsWith('의', k)) k += 1;
            while (k < text.length && text[k] === ' ') ++k;
            return text.startsWith(w, k);
        };
        const roomNumber = before('방') || before('룸') || after('방') || after('룸') || after('실');
        let best = null;
        if (roomNumber) {
            for (const h of hits) if (RULES[h.rule].kind === Room && seg[h.pos] === seg[i] && (!best || h.pos > i)) { best = h; if (h.pos > i) break; }
            if (!best) for (const h of hits) if (RULES[h.rule].kind === Room) { best = h; break; }
        } else {
            for (const h of hits) if (h.pos < i && seg[h.pos] === seg[i]) best = h;
            if (!best) for (const h of hits) if (h.pos > i && seg[h.pos] === seg[i]) { best = h; break; }
        }
        if (best) count[best.rule] = n;
        else { orphanCount = n; orphanRooms = true; }
        i = j;
    }
    let lockers = false, roomsSeen = false, lockerCount = 2;
    const used = new Array(RULES.length).fill(false);
    for (const h of hits) {
        if (used[h.rule]) continue;
        used[h.rule] = true;
        const r = RULES[h.rule];
        p.recognized.push(h.word);
        if (r.kind === Hall) {
            if (!p.hasHall) {
                p.hasHall = true;
                p.hallUnit = cloneFurn(r.unit);
                p.hallClear = r.clear;
                p.hallWant = count[h.rule];
                if (r.kitchen > 0) {
                    p.kitchen = r.kitchen;
                    p.front = '계산대';
                    p.counter = furn('계산대', 1.2, 0.6, 1.0, rgb(0.96, 0.96, 0.96));
                }
            } else if (r.kitchen > 0) {
                p.kitchen = Math.max(p.kitchen, r.kitchen);
            } else {
                p.notes.push('홀 가구는 한 가지만 — 첫 업종(' + p.hallUnit.name + ')만 깔고 \'' + h.word + '\'는 뺐습니다');
            }
            if (r.lockers) lockers = true;
            if (r.bar && p.front !== '계산대') p.counter = furn('바', 3.0, 0.7, 1.05, rgb(0.55, 0.42, 0.32));
        } else if (r.kind === Room) {
            const rs = { ...r.room };
            if (count[h.rule] > 0) rs.count = Math.min(count[h.rule], 12);
            // '기기실'이라고 쓴 때만 기기실
            if (rs.style === 'bed' && text.indexOf('기기실') !== -1) rs.label = '기기실';
            p.rooms.push(rs);
            roomsSeen = true;
        } else if (r.kind === Lounge) p.lounge = true;
        else {
            lockers = true;
            if (count[h.rule] > 0) lockerCount = Math.min(count[h.rule], 4);
        }
    }
    if (orphanRooms && orphanCount > 0) {
        const roomWord = text.indexOf('방') !== -1 || text.indexOf('룸') !== -1 || text.indexOf('실') !== -1;
        if (roomWord) {
            if (roomsSeen) p.rooms[0].count = Math.min(orphanCount, 12);
            else p.rooms.push(roomSpec('룸', 'table', 3.0, 3.0, Math.min(orphanCount, 12)));
        }
    }
    if (lockers) p.rooms.push(roomSpec('탈의실', 'locker', 2.2, 3.6, lockerCount));
    if (!p.recognized.length && !p.rooms.length)
        p.notes.push('알아들은 업종이 없어 리셉션만 놓았습니다 — 아는 낱말: ' + knownConceptWords());
    return p;
}

export function programToJson(p) {
    const f = x => ({ name: x.name, w: x.w, d: x.d, h: x.h });
    const v = { concept: p.concept, recognized: p.recognized.slice() };
    if (p.hasHall) v.hall = { ...f(p.hallUnit), clear: p.hallClear, want: p.hallWant };
    v.rooms = p.rooms.map(r => ({ label: r.label, style: r.style, w: r.w, d: r.d, count: r.count }));
    v.lounge = p.lounge;
    v.counter = f(p.counter);
    v.kitchen = p.kitchen;
    v.front = p.front;
    v.source = p.source;
    if (p.notes.length) v.notes = p.notes.slice();
    return v;
}

export function conceptIndustryWords() { return RULES.map(r => r.words[0]).concat(['마사지']); }

const num = (v, def) => (typeof v === 'number' && isFinite(v) ? v : def);
const str = (v, def = '') => (typeof v === 'string' ? v : def);
const clampN = (x, lo, hi, def) => (typeof x === 'number' && isFinite(x) && x > 0 ? Math.min(hi, Math.max(lo, x)) : def);
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

// JSON(programToJson 꼴, 또는 Claude 가 돌려준 꼴) -> 설정표
export function programFromJson(v, concept) {
    const p = emptyProgram();
    p.concept = concept || str(v.concept);
    p.source = str(v.source, 'claude');
    for (const w of Array.isArray(v.recognized) ? v.recognized : [])
        if (typeof w === 'string' && w && p.recognized.indexOf(w) < 0) p.recognized.push(w);
    const h = v.hall;
    const hasHall = v.hasHall;
    p.hasHall = !!(h && typeof h === 'object' && !Array.isArray(h) && (hasHall === undefined || hasHall === true) && str(h.name));
    if (p.hasHall) {
        const f = furn(str(h.name), clampN(h.w, 0.3, 6.0, 1.0), clampN(h.d, 0.3, 6.0, 1.0), clampN(h.h, 0.02, 3.0, 0.75), rgb(0.75, 0.72, 0.66));
        if (f.d > f.w) { const t = f.w; f.w = f.d; f.d = t; }
        for (const r of RULES) if (r.kind === Hall && (r.unit.name === f.name || f.name.indexOf(r.unit.name) !== -1)) { f.color = { ...r.unit.color }; break; }
        p.hallUnit = f;
        p.hallClear = clampN(h.clear, 0.3, 3.0, 1.0);
        const want = h.want;
        p.hallWant = typeof want === 'number' && isFinite(want) ? clamp(lround(want), 0, 200) : 0;
    }
    for (const r of Array.isArray(v.rooms) ? v.rooms : []) {
        if (!r || typeof r !== 'object' || !str(r.label)) continue;
        const rs = roomSpec(str(r.label), str(r.style, 'empty'), clampN(r.w, 1.5, 10.0, 3.0), clampN(r.d, 1.5, 10.0, 3.6), 1);
        if (rs.style !== 'bed' && rs.style !== 'table' && rs.style !== 'locker') rs.style = 'empty';
        const n = num(r.count, 1);
        rs.count = isFinite(n) ? clamp(lround(n), 0, 12) : 1;
        if (rs.count === 0) continue;
        const same = p.rooms.find(e => e.label === rs.label);
        if (same) { same.count = Math.min(12, same.count + rs.count); continue; }
        if (p.rooms.length < 8) p.rooms.push(rs);
    }
    if (v.lounge !== undefined) p.lounge = v.lounge === true;
    const c = v.counter;
    if (c && typeof c === 'object' && str(c.name)) {
        p.counter.name = str(c.name);
        p.counter.w = clampN(c.w, 0.6, 6.0, 1.8);
        p.counter.d = clampN(c.d, 0.3, 1.5, 0.6);
        p.counter.h = clampN(c.h, 0.4, 1.4, 1.05);
        if (p.counter.name.indexOf('바') !== -1) p.counter.color = rgb(0.55, 0.42, 0.32);
    }
    for (const n of Array.isArray(v.notes) ? v.notes : []) if (typeof n === 'string' && n && p.notes.length < 8) p.notes.push(n);
    if (typeof v.kitchen === 'number' && isFinite(v.kitchen)) p.kitchen = clamp(v.kitchen, 0.0, 0.5);
    else p.kitchen = parseConcept(p.concept).kitchen;
    if (p.kitchen > 0 && p.kitchen < 0.1) p.kitchen = 0.1;
    p.front = str(v.front, p.kitchen > 0 ? '계산대' : '리셉션');
    if (!p.front || new TextEncoder().encode(p.front).length > 24) p.front = '리셉션';
    return p;
}

// ── 사용 가능 영역 ───────────────────────────────────────────────────────────
// 지역 고리들(짝홀) 안 가장 큰 축 정렬 직사각형 - 격자 칸 가운데가 안이면 칠함
function largestRect(rings) {
    let minU = 1e300, minV = 1e300, maxU = -1e300, maxV = -1e300;
    for (const r of rings) for (const p of r) { minU = Math.min(minU, p[0]); maxU = Math.max(maxU, p[0]); minV = Math.min(minV, p[1]); maxV = Math.max(maxV, p[1]); }
    const best = { area: 0, u0: 0, v0: 0, u1: 0, v1: 0 };
    if (maxU <= minU || maxV <= minV) return best;
    const cs = Math.max(0.25, Math.sqrt((maxU - minU) * (maxV - minV) / 250000.0));
    const nx = Math.ceil((maxU - minU) / cs), ny = Math.ceil((maxV - minV) / cs);
    const height = new Int32Array(nx), row = new Uint8Array(nx);
    const xs = [], stack = [];
    for (let j = 0; j < ny; ++j) {
        const y = minV + (j + 0.5) * cs;
        xs.length = 0;
        for (const r of rings)
            for (let k = 0; k < r.length; ++k) {
                const a = r[k], b = r[(k + 1) % r.length];
                if ((a[1] <= y) === (b[1] <= y)) continue;
                xs.push(a[0] + (y - a[1]) * (b[0] - a[0]) / (b[1] - a[1]));
            }
        xs.sort((p, q) => p - q);
        row.fill(0);
        for (let k = 0; k + 1 < xs.length; k += 2) {
            const c0 = Math.max(0, Math.ceil((xs[k] - minU) / cs - 0.5));
            const c1 = Math.min(nx - 1, Math.floor((xs[k + 1] - minU) / cs - 0.5));
            for (let c = c0; c <= c1; ++c) row[c] = 1;
        }
        for (let c = 0; c < nx; ++c) height[c] = row[c] ? height[c] + 1 : 0;
        stack.length = 0;
        for (let c = 0; c <= nx; ++c) {
            const h = c < nx ? height[c] : 0;
            while (stack.length && height[stack[stack.length - 1]] >= h) {
                const top = stack.pop();
                const hh = height[top];
                const left = stack.length ? stack[stack.length - 1] + 1 : 0;
                const area = hh * (c - left) * cs * cs;
                if (hh > 0 && area > best.area) {
                    best.area = area;
                    best.u0 = minU + left * cs;
                    best.u1 = minU + c * cs;
                    best.v0 = minV + (j - hh + 1) * cs;
                    best.v1 = minV + (j + 1) * cs;
                }
            }
            stack.push(c);
        }
    }
    return best;
}

function toLocalRings(rings, ox, oy, ax, ay) {
    return rings.map(r => r.map(p => { const dx = p[0] - ox, dy = p[1] - oy; return [dx * ax + dy * ay, -dx * ay + dy * ax]; }));
}

function addBox(fp, cat, label, u0, v0, u1, v1, h, z0, c) {
    if (u1 - u0 <= 1e-3 || v1 - v0 <= 1e-3) return;
    fp.boxes.push({ cat, label, u: 0.5 * (u0 + u1), v: 0.5 * (v0 + v1), w: u1 - u0, d: v1 - v0, h, z0, color: { ...c }, key: '', pinned: false });
}
function addFurn(fp, f, cu, cv, rotated) {
    const w = rotated ? f.d : f.w, d = rotated ? f.w : f.d;
    addBox(fp, 'furn', f.name, cu - w / 2, cv - d / 2, cu + w / 2, cv + d / 2, f.h, 0, f.color);
}
const R = (u0, v0, u1, v1, area = 0) => ({ area, u0, v0, u1, v1 });

// 구역들에서 막힌 직사각형을 빼고 남은 조각 - 1 m 보다 좁은 조각은 버린다
function cutAround(areas, blk, clear) {
    const out = [];
    const keep = r => { if (r.u1 - r.u0 > 1.0 && r.v1 - r.v0 > 1.0) out.push(r); };
    for (const a of areas) {
        if (a.u1 <= blk.u0 || a.u0 >= blk.u1 || a.v1 <= blk.v0 || a.v0 >= blk.v1) { out.push(a); continue; }
        const L = R(a.u0, a.v0, blk.u0, a.v1), Rt = R(blk.u1, a.v0, a.u1, a.v1);
        const hasL = L.u1 - L.u0 > 1.0, hasR = Rt.u1 - Rt.u0 > 1.0;
        keep(L);
        keep(Rt);
        const mu0 = Math.max(a.u0, blk.u0) + (hasL ? clear : 0), mu1 = Math.min(a.u1, blk.u1) - (hasR ? clear : 0);
        keep(R(mu0, a.v0, mu1, blk.v0));
        keep(R(mu0, blk.v1, mu1, a.v1));
    }
    return out;
}

// 직사각형에 가구를 격자로 - 놓은 수
function packGrid(fp, r, f, clear, want, dir = 0) {
    const W = r.u1 - r.u0, D = r.v1 - r.v0;
    if (W <= 0 || D <= 0) return 0;
    let bestN = 0, bestNu = 0, bestRot = false;
    for (let o = 0; o < 2; ++o) {
        if (dir !== 0) { const longU = (o === 0) === (f.w >= f.d); if (longU !== (dir === 1)) continue; }
        const w = o ? f.d : f.w, d = o ? f.w : f.d;
        const nu = Math.floor((W + clear) / (w + clear) + 1e-9);
        const nv = Math.floor((D + clear) / (d + clear) + 1e-9);
        if (nu > 0 && nv > 0 && nu * nv > bestN) { bestN = nu * nv; bestNu = nu; bestRot = o === 1; }
    }
    if (bestN === 0) return 0;
    const n = want > 0 ? Math.min(want, bestN) : bestN;
    const rows = Math.floor((n + bestNu - 1) / bestNu);
    const cols = Math.min(bestNu, n);
    const w = bestRot ? f.d : f.w, d = bestRot ? f.w : f.d;
    const gw = cols * w + (cols - 1) * clear, gd = rows * d + (rows - 1) * clear;
    const su = r.u0 + (W - gw) / 2 + w / 2, sv = r.v0 + (D - gd) / 2 + d / 2;
    let placed = 0;
    for (let j = 0; j < rows && placed < n; ++j)
        for (let i = 0; i < cols && placed < n; ++i, ++placed) addFurn(fp, f, su + i * (w + clear), sv + j * (d + clear), bestRot);
    return placed;
}

export function emptyPlan() {
    return { ok: false, error: '', ox: 0, oy: 0, ax: 1, ay: 0, u0: 0, v0: 0, u1: 0, v1: 0, ringsLocal: [], boxes: [], texts: [], notes: [], summary: '',
             hallPlaced: 0, roomsPlaced: [], usableArea: 0, kitchenArea: 0, zoned: false };
}
// 지역 -> 파일: x = ox + u·ax − v·ay, y = oy + u·ay + v·ax
export function toFile(fp, u, v) { return [fp.ox + u * fp.ax - v * fp.ay, fp.oy + u * fp.ay + v * fp.ax]; }
export function clonePlan(fp) {
    return { ...fp, ringsLocal: fp.ringsLocal.map(r => r.map(p => p.slice())), boxes: fp.boxes.map(b => ({ ...b, color: { ...b.color } })),
             texts: fp.texts.map(t => ({ ...t })), notes: fp.notes.slice(), roomsPlaced: fp.roomsPlaced.map(e => e.slice()) };
}

// rings = 파일 좌표(m) 고리들(짝홀). 윤곽이 없거나 너무 작으면 ok = false
export function layoutFloor(rings, prog) {
    const fp = emptyPlan();
    let minX = 1e300, minY = 1e300, maxX = -1e300, maxY = -1e300;
    for (const r of rings) for (const p of r) { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]); }
    if (!rings.length || maxX <= minX) { fp.error = '윤곽이 없습니다'; return fp; }
    fp.ox = 0.5 * (minX + maxX);
    fp.oy = 0.5 * (minY + maxY);

    // 방향 후보 - 변 방향(90° 접기)마다 길이 합, 긴 차례 8개 + 0°
    let dirs = [];
    for (const r of rings)
        for (let k = 0; k < r.length; ++k) {
            const a = r[k], b = r[(k + 1) % r.length];
            const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
            if (len < 1.0) continue;
            let ang = Math.atan2(b[1] - a[1], b[0] - a[0]) % (kPi / 2);
            if (ang < 0) ang += kPi / 2;
            let merged = false;
            for (const d of dirs) {
                let diff = Math.abs(d[0] - ang);
                diff = Math.min(diff, kPi / 2 - diff);
                if (diff < kPi / 360) { d[1] += len; merged = true; break; }
            }
            if (!merged) dirs.push([ang, len]);
        }
    dirs.sort((a, b) => b[1] - a[1]);
    if (dirs.length > 8) dirs = dirs.slice(0, 8);
    dirs.push([0.0, 0.0]);
    let best = R(0, 0, 0, 0), bestAng = 0;
    for (const d of dirs) {
        const r = largestRect(toLocalRings(rings, fp.ox, fp.oy, Math.cos(d[0]), Math.sin(d[0])));
        if (r.area > best.area * 1.001) { best = r; bestAng = d[0]; }
    }
    fp.ax = Math.cos(bestAng);
    fp.ay = Math.sin(bestAng);
    let u0 = best.u0 + kInset, v0 = best.v0 + kInset, u1 = best.u1 - kInset, v1 = best.v1 - kInset;
    if (u1 - u0 < 2.0 || v1 - v0 < 2.0) {
        fp.error = '윤곽 안에 쓸 만한 직사각형이 없습니다(' + fmt1(Math.max(0.0, u1 - u0)) + ' × ' + fmt1(Math.max(0.0, v1 - v0)) + ' m)';
        return fp;
    }
    // 긴 변을 u 로: 지역 축을 90° 돌린다(새 u = 옛 v, 새 v = −옛 u)
    if (v1 - v0 > u1 - u0) {
        const nax = -fp.ay, nay = fp.ax;
        fp.ax = nax;
        fp.ay = nay;
        const a = u0, b = u1;
        u0 = v0; u1 = v1; v0 = -b; v1 = -a;
    }
    fp.u0 = u0; fp.v0 = v0; fp.u1 = u1; fp.v1 = v1;
    fp.ringsLocal = toLocalRings(rings, fp.ox, fp.oy, fp.ax, fp.ay);
    // 배치 방향 - 기준 모양(입구 = u 작은 끝, 방 줄 = v 큰 쪽)으로 배치한 뒤 사용 영역의 대칭으로 옮긴다
    const entry = prog.entrySide >= 0 && prog.entrySide <= 3 ? prog.entrySide : 0;
    const flip = prog.roomsFlip, quarter = entry >= 2;
    const cu = 0.5 * (u0 + u1), cv = 0.5 * (v0 + v1), hu = 0.5 * (u1 - u0), hv = 0.5 * (v1 - v0);
    if (quarter) { u0 = cu - hv; u1 = cu + hv; v0 = cv - hu; v1 = cv + hu; }
    let W = u1 - u0, D = v1 - v0;

    addBox(fp, 'floor', '사용 가능 영역', u0, v0, u1, v1, 0.02, 0, rgb(0.80, 0.82, 0.85));

    // 층이 프로그램보다 훨씬 넓으면 필요한 만큼만 임대 구획으로 - 안쪽 벽(v1)·입구 끝(u0) 모서리에
    let hallWant = prog.hallWant;
    {
        const Lr0 = 3.0 + (prog.lounge ? 2.8 : 0.0);
        let roomsW = 0, roomsD = 0;
        for (const r of prog.rooms) { roomsW += r.w * r.count; roomsD = Math.max(roomsD, r.d); }
        const cellA = prog.hasHall ? (prog.hallUnit.w + prog.hallClear) * (prog.hallUnit.d + prog.hallClear) : 0;
        let wantForZone = hallWant;
        if (prog.hasHall && wantForZone === 0) wantForZone = Math.max(4, lround(120.0 / cellA));
        const Dz = Math.min(D, 12.0);
        let need = Lr0 * Dz + roomsW * (roomsD + kCorr) + wantForZone * cellA * 1.2;
        if (prog.kitchen > 0) need /= 1.0 - Math.min(prog.kitchen, 0.5);
        if (W * D > need * 1.6 && W * D > 250) {
            const Lz = Math.min(W, Math.max(need / Dz * 1.1, Lr0 + roomsW + 3.0));
            if (Lz < W - 1.0 || Dz < D - 1.0) {
                if (prog.hasHall && hallWant === 0) hallWant = wantForZone;
                const wc = rgb(0.93, 0.93, 0.90);
                const zu1 = u0 + Lz, zv0 = v1 - Dz;
                if (Dz < D - 0.5) {
                    addBox(fp, 'wall', '구획 벽', u0, zv0 - kWallT, u0 + 1.0, zv0, kWallH, 0, wc);
                    addBox(fp, 'wall', '구획 벽', u0 + 2.2, zv0 - kWallT, zu1, zv0, kWallH, 0, wc);
                }
                if (Lz < W - 0.5) addBox(fp, 'wall', '구획 벽', zu1, zv0 - kWallT, zu1 + kWallT, v1, kWallH, 0, wc);
                fp.texts.push({ text: '임대 구획(가상) ' + fmt1(Lz) + ' × ' + fmt1(Dz) + ' m', u: u0, v: zv0 - 0.9, size: 0.45 });
                fp.notes.push('층 ' + lround(W * D) + ' m² 가 넓어 ' + lround(Lz * Dz) + ' m² 구획만 잡았습니다');
                fp.zoned = true;
                u1 = zu1;
                v0 = zv0;
                W = u1 - u0;
                D = v1 - v0;
            }
        }
    }

    // 주방(음식점) - 입구 반대쪽 끝(u1)
    let kitchenText = '';
    let hallEnd = u1 - 0.3;
    let kBlock = R(0, 0, 0, 0);
    const Wfull = W;
    if (prog.kitchen > 0) {
        const frontNeed = 3.0 + 3.0;
        const A = Math.min(prog.kitchen, 0.5) * W * D, Lmax = Math.max(2.6, W * 0.45);
        let Lk = clamp(Math.sqrt(A / 1.5), 2.6, Lmax);
        let Dk = clamp(A / Lk, Math.min(D, 4.0), D);
        let roomD = 0;
        for (const r of prog.rooms) roomD = Math.max(roomD, r.d);
        const sideNeed = roomD > 0 ? roomD + kCorr + 1.0 : 3.0;
        if (D - Dk < sideNeed) { Dk = D; Lk = clamp(A / D, 2.6, Lmax); }
        const corner = Dk < D;
        if (W - Lk < (corner ? 2.8 : frontNeed)) Lk = Math.max(0.0, W - (corner ? 2.8 : frontNeed));
        if (Lk < 2.4 || D < 2.6) {
            fp.notes.push('폭 ' + fmt1(W) + ' × ' + fmt1(D) + ' m 로는 주방을 둘 수 없습니다(주방 깊이 2.6 m 와 그 앞 계산대·식탁 자리가 모자람) — 주방을 뺐습니다');
        } else {
            const ku0 = u1 - Lk, ku1 = u1, kv1 = v0 + Dk;
            const wc = rgb(0.93, 0.93, 0.90), steel = rgb(0.78, 0.80, 0.83);
            addBox(fp, 'floor', '주방', ku0, v0, ku1, kv1, 0.03, 0, rgb(0.82, 0.86, 0.84));
            const vc = v0 + Dk / 2, d0 = v0 + 0.25, d1 = d0 + kDoor;
            const pass = vc - 0.6 > d1 + 0.3 && vc + 0.6 < kv1 - 0.3;
            addBox(fp, 'wall', '주방 칸막이', ku0, v0, ku0 + kWallT, d0, kWallH, 0, wc);
            if (pass) {
                addBox(fp, 'wall', '주방 칸막이', ku0, d1, ku0 + kWallT, vc - 0.6, kWallH, 0, wc);
                addBox(fp, 'wall', '배식구', ku0, vc - 0.6, ku0 + kWallT, vc + 0.6, 0.95, 0, wc);
                addBox(fp, 'furn', '배식대', ku0 - 0.15, vc - 0.6, ku0 + 0.35, vc + 0.6, 1.0, 0, steel);
                addBox(fp, 'wall', '주방 칸막이', ku0, vc + 0.6, ku0 + kWallT, kv1, kWallH, 0, wc);
            } else {
                addBox(fp, 'wall', '주방 칸막이', ku0, d1, ku0 + kWallT, kv1, kWallH, 0, wc);
            }
            const bd = 0.75, bu = ku1 - bd / 2;
            let y = kv1 - 0.05;
            const back = (name, len, h, c) => {
                if (y - len < v0 + 0.05) return false;
                addFurn(fp, furn(name, bd, len, h, c), bu, y - len / 2, false);
                y -= len;
                return true;
            };
            const L = Dk - 0.1;
            const hasFire = L >= 1.2, hasSink = L >= 2.4, hasFridge = L >= 3.6;
            const fixedLen = (hasFire ? 1.2 : 0) + (hasSink ? 1.2 : 0) + (hasFridge ? 1.2 : 0);
            if (hasFridge) back('냉장고', 1.2, 1.9, rgb(0.88, 0.90, 0.92));
            if (hasSink) back('싱크', 1.2, 0.85, rgb(0.70, 0.76, 0.82));
            if (hasSink && L - fixedLen >= 0.9) back('조리대', Math.min(1.5, L - fixedLen), 0.85, steel);
            if (hasFire) back('화구', 1.2, 0.85, rgb(0.26, 0.26, 0.28));
            while (y - (v0 + 0.05) >= 0.9) back('조리대', Math.min(1.5, y - (v0 + 0.05)), 0.85, steel);
            const fd = 0.6, fu = ku0 + kWallT + fd / 2;
            if (Lk - bd - (fu + fd / 2 - ku0) >= 1.0) {
                const front = (a, b) => { if (b - a >= 0.9) addFurn(fp, furn('작업대', fd, b - a, 0.85, steel), fu, (a + b) / 2, false); };
                const s0 = d1 + 0.3;
                if (pass) { front(s0, vc - 0.7); front(vc + 0.7, kv1 - 0.05); }
                else front(s0, kv1 - 0.05);
            }
            const midU0 = fu + fd / 2 + 1.0, midU1 = ku1 - bd - 1.0;
            if (midU1 - midU0 >= 0.9 && Dk >= 4.0) {
                const len = Math.min(2.4, Dk - 2.4);
                addFurn(fp, furn('작업대', 0.9, len, 0.85, steel), (midU0 + midU1) / 2, vc, false);
            }
            if (Lk >= 4.0 && Dk >= 5.6) {
                const s0 = ku0 + 1.3, s1 = ku1 - bd - 0.1, sd = 0.6;
                if (s1 - s0 >= 1.0) {
                    let a = s0;
                    if (s1 - a >= 1.2 + 0.9) {
                        addFurn(fp, furn('냉동고', 1.2, sd, 1.9, rgb(0.84, 0.88, 0.94)), a + 0.6, v0 + 0.05 + sd / 2, false);
                        a += 1.2;
                    }
                    for (let b = a; s1 - b >= 0.9; b += 1.8)
                        addFurn(fp, furn('선반', Math.min(1.8, s1 - b), sd, 1.8, steel), b + Math.min(1.8, s1 - b) / 2, v0 + 0.05 + sd / 2, false);
                    for (let b = s0; s1 - b >= 0.9; b += 1.8)
                        addFurn(fp, furn('선반', Math.min(1.8, s1 - b), sd, 1.8, steel), b + Math.min(1.8, s1 - b) / 2, kv1 - 0.05 - sd / 2, false);
                }
            }
            if (corner) {
                addBox(fp, 'wall', '주방 칸막이', ku0, kv1, ku1, kv1 + kWallT, kWallH, 0, wc);
                kBlock = R(ku0 - 1.0, v0, u1, kv1 + 1.0, 1);
            }
            fp.texts.push({ text: '주방 ' + fmt1(Lk) + ' × ' + fmt1(Dk) + ' m', u: ku0 + 0.3, v: v0 + 0.45 + kDoor + 0.3, size: 0.35 });
            fp.kitchenArea = Lk * Dk;
            kitchenText = '주방 ' + lround(Lk * Dk) + ' m²';
            if (!corner) {
                u1 = ku0;
                hallEnd = ku0 - 1.0;
                W = u1 - u0;
            }
        }
    }

    // 리셉션(+ 라운지) - 입구 쪽 끝
    let Lr = 3.0 + (prog.lounge ? 2.8 : 0.0);
    Lr = Math.min(Lr, W * (prog.lounge ? 0.45 : 0.3));
    {
        const c = prog.counter;
        const along = D >= c.w + 1.2;
        const ccu = u0 + Math.min(1.9, Lr * 0.6);
        addFurn(fp, c, ccu, v0 + D / 2, along);
        fp.texts.push({ text: prog.front, u: u0 + Math.min(1.9, Lr * 0.6) - 1.0, v: v0 + D / 2, size: 0.35 });
        if (prog.lounge && Lr > 4.5) {
            const sofa = furn('소파', 2.0, 0.85, 0.8, rgb(0.42, 0.55, 0.70)), table = furn('티 테이블', 1.0, 0.5, 0.45, rgb(0.80, 0.70, 0.55));
            const lu = u0 + 3.0 + (Lr - 3.0) / 2;
            addFurn(fp, sofa, lu, v0 + 0.5, false);
            addFurn(fp, table, lu, v0 + 1.6, false);
            if (D >= 5.0) {
                addFurn(fp, sofa, lu, v1 - 0.5, false);
                addFurn(fp, table, lu, v1 - 1.6, false);
            }
            fp.texts.push({ text: '라운지', u: lu - 0.6, v: v0 + D / 2 + 1.0, size: 0.35 });
        } else if (prog.lounge) {
            fp.notes.push('폭이 모자라 라운지를 뺐습니다');
        }
    }
    // 입구(가정)
    {
        const mag = rgb(0.84, 0.07, 0.49);
        if (fp.zoned) {
            addBox(fp, 'furn', '입구(가정)', u0 + 1.0, v0 - 0.15, u0 + 2.2, v0 - 0.05, 0.05, 0, mag);
            fp.texts.push({ text: '입구(가정)', u: u0 + 1.0, v: v0 - 0.55, size: 0.3 });
        } else {
            const vc = v0 + D / 2;
            addBox(fp, 'furn', '입구(가정)', u0 - 0.15, vc - 0.9, u0 - 0.05, vc + 0.9, 0.05, 0, mag);
            fp.texts.push({ text: '입구(가정)', u: u0 + 0.1, v: vc - 1.3, size: 0.3 });
        }
    }
    const zoneU0 = u0 + Lr;

    // 방 줄 - 안쪽 벽(v1)을 따라 u1 끝에서부터
    let list = [];
    for (const r of prog.rooms) for (let k = 0; k < r.count; ++k) list.push(r);
    let rowD = 0;
    for (const r of list) rowD = Math.max(rowD, r.d);
    if (list.length && D - kCorr < 2.4) {
        fp.notes.push('깊이 ' + fmt1(D) + ' m 로는 방을 둘 수 없습니다(방 2.4 m + 복도 1.2 m 필요) — 방을 뺐습니다');
        list = [];
    }
    if (list.length && D - kCorr - rowD < 2.0) {
        const shrunk = D - kCorr - 2.0;
        rowD = shrunk >= 2.4 ? shrunk : Math.min(rowD, D - kCorr);
    }
    let x = u1;
    const roomNo = {}, roomPlaced = {}, roomWanted = {};
    for (const r of list) roomWanted[r.label] = (roomWanted[r.label] || 0) + 1;
    for (const r of list) {
        if (x - r.w < zoneU0 + 0.5) break;
        const a = x - r.w, b = x, rv0 = v1 - rowD;
        const no = roomNo[r.label] = (roomNo[r.label] || 0) + 1;
        roomPlaced[r.label] = (roomPlaced[r.label] || 0) + 1;
        const locker = r.style === 'locker';
        addBox(fp, 'floor', r.label, a, rv0, b, v1, 0.03, 0, locker ? rgb(0.86, 0.90, 0.92) : rgb(0.90, 0.86, 0.95));
        const wc = rgb(0.93, 0.93, 0.90);
        const door1 = b - 0.25, door0 = door1 - kDoor;
        addBox(fp, 'wall', '칸막이', a, rv0, door0, rv0 + kWallT, kWallH, 0, wc);
        addBox(fp, 'wall', '칸막이', door1, rv0, b, rv0 + kWallT, kWallH, 0, wc);
        addBox(fp, 'wall', '칸막이', a, rv0, a + kWallT, v1, kWallH, 0, wc);
        const rcu = (a + b) / 2;
        if (r.style === 'bed') {
            const bed = furn('베드', 0.7, 1.9, 0.75, rgb(0.97, 0.95, 0.92)), dev = furn('관리 기기', 0.5, 0.5, 1.2, rgb(0.55, 0.60, 0.68)),
                  stool = furn('스툴', 0.4, 0.4, 0.5, rgb(0.5, 0.5, 0.5));
            const bv = Math.max(rv0 + 0.2 + 0.95, v1 - 0.15 - 0.95);
            addFurn(fp, bed, rcu, bv, false);
            addFurn(fp, dev, a + 0.4, v1 - 0.4, false);
            addFurn(fp, stool, rcu + 0.75, bv - 0.3, false);
        } else if (r.style === 'table') {
            const big = r.w >= 3.6;
            const t = furn(big ? '회의 테이블' : '테이블', big ? 2.4 : 1.2, big ? 1.0 : 0.8, 0.73, rgb(0.80, 0.70, 0.55));
            const ch = furn('의자', 0.45, 0.45, 0.85, rgb(0.35, 0.35, 0.38));
            const tv = (rv0 + v1) / 2 + 0.1;
            addFurn(fp, t, rcu, tv, false);
            const per = big ? 3 : 1;
            for (let s = 0; s < per; ++s) {
                const off = per === 1 ? 0.0 : (s - 1) * 0.8;
                addFurn(fp, ch, rcu + off, tv - t.d / 2 - 0.35, false);
                addFurn(fp, ch, rcu + off, tv + t.d / 2 + 0.35, false);
            }
        } else if (locker) {
            const lk = furn('락커', r.w - 0.3, 0.45, 1.8, rgb(0.62, 0.68, 0.74)), bench = furn('벤치', 1.2, 0.35, 0.45, rgb(0.75, 0.62, 0.45));
            addFurn(fp, lk, rcu + 0.05, v1 - 0.3, false);
            addFurn(fp, bench, rcu, (rv0 + v1) / 2 - 0.2, false);
        }
        fp.texts.push({ text: r.label + (roomWanted[r.label] > 1 ? ' ' + no : ''), u: a + 0.25, v: rv0 + 0.45, size: 0.3 });
        x = a;
    }
    for (const label of sortKeys(roomWanted))
        if ((roomPlaced[label] || 0) < roomWanted[label])
            fp.notes.push(label + ' ' + roomWanted[label] + '개 중 ' + (roomPlaced[label] || 0) + '개만 들어갑니다(폭 ' + fmt1(W) + ' m)');
    const anyRoom = x < u1;

    // 홀 - 복도 앞 줄 + 방 줄이 안 닿은 곳
    let hallText = '';
    if (prog.hasHall) {
        let areas = [];
        const openFront = prog.kitchen > 0 && !prog.lounge && !fp.zoned;
        const hu0 = openFront ? u0 + 0.3 : zoneU0 + 0.4;
        if (anyRoom) {
            areas.push(R(hu0, v0 + 0.3, hallEnd, v1 - rowD - kCorr));
            if (x - hu0 > 1.0) areas.push(R(hu0, v1 - rowD - kCorr, x - 0.4, v1 - 0.3));
        } else {
            areas.push(R(hu0, v0 + 0.3, hallEnd, v1 - 0.3));
        }
        if (kBlock.area > 0) areas = cutAround(areas, kBlock, prog.hallClear);
        if (openFront) {
            const vcF = v0 + D / 2;
            areas = cutAround(areas, R(u0, vcF - 2.2, zoneU0 + 0.4, vcF + 2.2, 1), prog.hallClear);
        }
        if (!areas.length) areas.push(R(hu0, v0, hu0, v0));
        let left = hallWant;
        for (const a of areas) {
            const n = packGrid(fp, a, prog.hallUnit, prog.hallClear, hallWant > 0 ? left : 0, prog.hallDir);
            fp.hallPlaced += n;
            if (hallWant > 0) { left -= n; if (left <= 0) break; }
        }
        if (hallWant > 0 && fp.hallPlaced < hallWant)
            fp.notes.push(prog.hallUnit.name + ' ' + hallWant + '개 중 ' + fp.hallPlaced + '개만 들어갑니다');
        const a0 = areas[0];
        hallText = prog.hallUnit.name + ' ' + fp.hallPlaced + (prog.hallUnit.name === '리포머' || prog.hallUnit.name === '운동기구' ? '대' : '개');
        if (a0.v1 > a0.v0) fp.texts.push({ text: '홀 · ' + hallText, u: a0.u0, v: a0.v0 + 0.15, size: 0.35 });
    }

    // 요약
    let s = (fp.zoned ? '구획 ' : '사용 가능 ') + fmt1(Wfull) + ' × ' + fmt1(D) + ' m (' + lround(Wfull * D) + ' m²) · ' + prog.front;
    if (prog.lounge && Lr > 4.5) s += ' · 라운지';
    if (hallText) s += ' · ' + hallText;
    for (const label of sortKeys(roomPlaced)) if (roomPlaced[label] > 0) s += ' · ' + label + ' ' + roomPlaced[label];
    if (kitchenText) s += ' · ' + kitchenText;
    fp.summary = s;
    fp.usableArea = Wfull * D;
    for (const r of prog.rooms)
        if (!fp.roomsPlaced.some(e => e[0] === r.label)) fp.roomsPlaced.push([r.label, roomPlaced[r.label] || 0]);
    for (const n of prog.notes) fp.notes.push(n);
    if (prog.theme) applyTheme(fp, prog.theme);
    {   // 기준 모양 -> 고른 방향
        const place = o => {
            const pu = o.u - cu, pv = o.v - cv;
            let au = pu, av = pv;
            switch (entry) {
                case 0: au = pu; av = flip ? -pv : pv; break;
                case 1: au = -pu; av = flip ? pv : -pv; break;
                case 2: av = pu; au = flip ? pv : -pv; break;
                default: av = -pu; au = flip ? -pv : pv; break;
            }
            o.u = cu + au;
            o.v = cv + av;
        };
        if (entry !== 0 || flip) {
            for (const b of fp.boxes) { place(b); if (quarter) { const t = b.w; b.w = b.d; b.d = t; } }
            for (const t of fp.texts) place(t);
        }
    }
    {   // 가구 열쇠 - 이름마다 놓은 차례
        const no = {};
        for (const b of fp.boxes)
            if (b.cat === 'furn' && b.label !== '입구(가정)') b.key = b.label + '#' + (no[b.label] = (no[b.label] || 0) + 1);
    }
    fp.ok = true;
    return fp;
}

// ── 손으로 고친 가구(고정) · 맞추기 ─────────────────────────────────────────
const roundAway = (x, m) => (x < 0 ? -Math.round(-x * m) : Math.round(x * m)) / m;

export function pinsToJson(pins) {
    const o = {};
    for (const key of sortKeys(pins)) {
        const p = pins[key];
        const e = {};
        if (p.removed) e.removed = true;
        else e.at = [roundAway(p.u, 1000), roundAway(p.v, 1000), roundAway(p.w, 1000), roundAway(p.d, 1000)];
        if (p.extra) {
            e.extra = true;
            e.label = p.label;
            e.h = roundAway(p.h, 1000);
            e.c = [roundAway(p.color.r, 1000), roundAway(p.color.g, 1000), roundAway(p.color.b, 1000)];
        }
        o[key] = e;
    }
    return o;
}

export function pinsFromJson(v) {
    const out = {};
    if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
    for (const key of Object.keys(v)) {
        const e = v[key];
        if (!e || typeof e !== 'object' || Array.isArray(e) || !key) continue;
        const p = { u: 0, v: 0, w: 0, d: 0, removed: e.removed === true, extra: false, label: '', h: 0.75, color: rgb(0.8, 0.8, 0.8) };
        const at = Array.isArray(e.at) ? e.at : [];
        if (!p.removed) {
            if (at.length < 4) continue;
            p.u = +at[0]; p.v = +at[1]; p.w = +at[2]; p.d = +at[3];
            if (!(p.w > 0.01 && p.d > 0.01) || !isFinite(p.u + p.v)) continue;
        }
        p.extra = e.extra === true;
        if (p.extra) {
            p.label = str(e.label, '가구');
            p.h = clamp(num(e.h, 0.75), 0.05, 3.0);
            const c = Array.isArray(e.c) ? e.c : [];
            if (c.length >= 3) p.color = rgb(+c[0], +c[1], +c[2]);
        }
        out[key] = p;
    }
    return out;
}

const kGrid = 0.1, kStick = 0.3, kSearch = 4.0, kEps = 1e-4;
const rectOf = b => ({ u0: b.u - b.w / 2, v0: b.v - b.d / 2, u1: b.u + b.w / 2, v1: b.v + b.d / 2 });
function hits(a, b, gap) { return a.u0 < b.u1 + gap - kEps && b.u0 < a.u1 + gap - kEps && a.v0 < b.v1 + gap - kEps && b.v0 < a.v1 + gap - kEps; }
function isObstacle(o) { return o.cat === 'wall' || (o.cat === 'furn' && o.h >= 0.1 && o.label !== '입구(가정)'); }
function insideArea(fp, r) { return r.u0 >= fp.u0 - kEps && r.u1 <= fp.u1 + kEps && r.v0 >= fp.v0 - kEps && r.v1 <= fp.v1 + kEps; }
function regionOf(fp, u, v) {
    for (let i = 0; i < fp.boxes.length; ++i) {
        const f = fp.boxes[i];
        if (f.cat !== 'floor' || f.label === '사용 가능 영역') continue;
        const r = rectOf(f);
        if (u > r.u0 && u < r.u1 && v > r.v0 && v < r.v1) return i;
    }
    return -1;
}
function freeAt(fp, b, u, v, gap, skip) {
    const r = rectOf({ u, v, w: b.w, d: b.d });
    if (!insideArea(fp, r)) return false;
    for (const o of fp.boxes) {
        if (o === b || !isObstacle(o) || skip(o)) continue;
        if (hits(r, rectOf(o), o.cat === 'wall' ? 0.0 : gap)) return false;
    }
    return true;
}
function nearestFree(fp, b, gap, sameRegion, skip) {
    const n = lround(kSearch / kGrid);
    const region = sameRegion ? regionOf(fp, b.u, b.v) : -2;
    let best = 1e300, bu = b.u, bv = b.v;
    for (let j = -n; j <= n; ++j)
        for (let i = -n; i <= n; ++i) {
            const d2 = i * i + j * j;
            if (d2 >= best || d2 > n * n) continue;
            const u = b.u + i * kGrid, v = b.v + j * kGrid;
            if (region !== -2 && regionOf(fp, u, v) !== region) continue;
            if (!freeAt(fp, b, u, v, gap, skip)) continue;
            best = d2; bu = u; bv = v;
        }
    if (best >= 1e300) return false;
    b.u = bu; b.v = bv;
    return true;
}
function wallGaps(fp, b) {
    const r = rectOf(b);
    const g = [r.u0 - fp.u0, fp.u1 - r.u1, r.v0 - fp.v0, fp.v1 - r.v1], f = [fp.u0, fp.u1, fp.v0, fp.v1];
    for (const o of fp.boxes) {
        if (o.cat !== 'wall') continue;
        const w = rectOf(o);
        const spanV = w.v0 < r.v1 - kEps && r.v0 < w.v1 - kEps, spanU = w.u0 < r.u1 - kEps && r.u0 < w.u1 - kEps;
        if (spanV && w.u1 <= r.u0 + kEps && r.u0 - w.u1 < g[0]) { g[0] = r.u0 - w.u1; f[0] = w.u1; }
        if (spanV && w.u0 >= r.u1 - kEps && w.u0 - r.u1 < g[1]) { g[1] = w.u0 - r.u1; f[1] = w.u0; }
        if (spanU && w.v1 <= r.v0 + kEps && r.v0 - w.v1 < g[2]) { g[2] = r.v0 - w.v1; f[2] = w.v1; }
        if (spanU && w.v0 >= r.v1 - kEps && w.v0 - r.v1 < g[3]) { g[3] = w.v0 - r.v1; f[3] = w.v0; }
    }
    return { g, f };
}
function stickTo(b, side, face) {
    if (side === 0) b.u = face + b.w / 2;
    else if (side === 1) b.u = face - b.w / 2;
    else if (side === 2) b.v = face + b.d / 2;
    else b.v = face - b.d / 2;
}

// 놓은 가구 맞추기 - 10 cm 격자 -> 사용 영역 안 -> 벽에서 0.3 m 안이면 붙임 -> 겹치면 4 m 안 가장 가까운 빈 곳
export function snapPlace(fp, b, gap) {
    const res = { ok: false, wall: false, shifted: false };
    b.u = rnd(b.u / kGrid) * kGrid;
    b.v = rnd(b.v / kGrid) * kGrid;
    b.u = clamp(b.u, fp.u0 + b.w / 2, Math.max(fp.u0 + b.w / 2, fp.u1 - b.w / 2));
    b.v = clamp(b.v, fp.v0 + b.d / 2, Math.max(fp.v0 + b.d / 2, fp.v1 - b.d / 2));
    const { g, f } = wallGaps(fp, b);
    for (let axis = 0; axis < 2; ++axis) {
        const s0 = axis * 2, s1 = s0 + 1;
        const s = g[s0] <= g[s1] ? s0 : s1;
        if (g[s] > -kEps && g[s] < kStick) { stickTo(b, s, f[s]); res.wall = true; }
    }
    const self = o => !!b.key && o.key === b.key;
    if (freeAt(fp, b, b.u, b.v, gap, self)) { res.ok = true; return res; }
    const u = b.u, v = b.v;
    res.ok = nearestFree(fp, b, gap, false, self);
    res.shifted = res.ok && (Math.abs(b.u - u) > kEps || Math.abs(b.v - v) > kEps);
    return res;
}

// 벽에 붙이기 - 사방에서 가장 가까운 벽 쪽으로
export function pushToWall(fp, b) {
    const { g, f } = wallGaps(fp, b);
    let best = -1;
    for (let s = 0; s < 4; ++s) if (g[s] > -kEps && (best < 0 || g[s] < g[best])) best = s;
    if (best < 0) return false;
    stickTo(b, best, f[best]);
    return true;
}

// 고정 반영(layoutFloor 다음에)
export function applyPins(fp, pins, hallName) {
    const keys = sortKeys(pins);
    if (!keys.length) return;
    const countHall = () => fp.boxes.filter(b => b.cat === 'furn' && b.label === hallName).length;
    const hallBefore = countHall();
    let pinnedN = 0, removedN = 0, movedN = 0, droppedN = 0, stuckN = 0;
    for (const b of fp.boxes) {
        if (!b.key) continue;
        const p = pins[b.key];
        if (!p) continue;
        if (p.removed) { b.cat = 'gone'; ++removedN; continue; }
        b.u = p.u; b.v = p.v;
        const same = Math.abs(b.w - p.w) < 1e-3 && Math.abs(b.d - p.d) < 1e-3;
        const swapped = Math.abs(b.w - p.d) < 1e-3 && Math.abs(b.d - p.w) < 1e-3;
        if (!same && (swapped || ((p.w > p.d) !== (b.w > b.d)))) { const t = b.w; b.w = b.d; b.d = t; }
        b.pinned = true;
        ++pinnedN;
    }
    for (const key of keys) {
        const p = pins[key];
        if (!p.extra || p.removed) continue;
        fp.boxes.push({ cat: 'furn', label: p.label, key, u: p.u, v: p.v, w: p.w, d: p.d, h: p.h, z0: 0, color: { ...p.color }, pinned: true });
        ++pinnedN;
    }
    fp.boxes = fp.boxes.filter(b => b.cat !== 'gone');
    const at = new Map(fp.boxes.map((b, i) => [b, i]));
    for (let i = 0; i < fp.boxes.length; ++i) {
        const b = fp.boxes[i];
        if (!b.pinned) continue;
        const skip = o => !o.pinned || at.get(o) >= i;
        if (freeAt(fp, b, b.u, b.v, 0.0, skip)) continue;
        if (nearestFree(fp, b, 0.0, false, skip)) ++stuckN;
    }
    const kAside = 0.3;
    for (const b of fp.boxes) {
        if (b.pinned || b.cat !== 'furn' || !b.key) continue;
        let clash = false;
        for (const o of fp.boxes) if (o.pinned && hits(rectOf(b), rectOf(o), kAside)) { clash = true; break; }
        if (!clash) continue;
        const skip = o => o.cat === 'gone';
        if (nearestFree(fp, b, kAside, true, skip)) ++movedN;
        else { b.cat = 'gone'; ++droppedN; }
    }
    fp.boxes = fp.boxes.filter(b => b.cat !== 'gone');
    const hallAfter = countHall();
    if (hallName && hallAfter !== hallBefore) {
        fp.hallPlaced = hallAfter;
        const from = hallName + ' ' + hallBefore, to = hallName + ' ' + hallAfter;
        const fix = t => { const at = t.indexOf(from); return at === -1 ? t : t.substring(0, at) + to + t.substring(at + from.length); };
        fp.summary = fix(fp.summary);
        for (const t of fp.texts) t.text = fix(t.text);
    }
    let n = '손으로 고정한 가구 ' + pinnedN + '개';
    if (removedN) n += ' · 뺀 가구 ' + removedN + '개';
    if (movedN) n += ' · 고정 가구에 비켜 옮긴 가구 ' + movedN + '개';
    if (droppedN) n += ' · 자리가 없어 뺀 가구 ' + droppedN + '개';
    if (stuckN) n += ' · 바뀐 벽에 걸려 옮긴 고정 가구 ' + stuckN + '개';
    fp.notes.push(n + ' (고정 풀기: 가구 우클릭 → 원래 자리로 · 패널 → 고정 모두 풀기)');
}

export function themeOptions() { return [['', '기본'], ['light', '밝은 원목'], ['dark', '짙은 원목'], ['white', '화이트'], ['concrete', '콘크리트']]; }

export function applyTheme(fp, theme) {
    let floor, wall;
    if (theme === 'light') { floor = rgb(0.86, 0.74, 0.56); wall = rgb(0.95, 0.93, 0.88); }
    else if (theme === 'dark') { floor = rgb(0.50, 0.35, 0.22); wall = rgb(0.90, 0.87, 0.82); }
    else if (theme === 'white') { floor = rgb(0.94, 0.94, 0.93); wall = rgb(0.99, 0.99, 0.99); }
    else if (theme === 'concrete') { floor = rgb(0.60, 0.61, 0.62); wall = rgb(0.78, 0.78, 0.77); }
    else return;
    for (const b of fp.boxes) {
        if (b.cat === 'wall') b.color = { ...wall };
        else if (b.cat === 'floor') {
            if (b.label === '사용 가능 영역') b.color = { ...floor };
            else b.color = rgb((floor.r + b.color.r) / 2, (floor.g + b.color.g) / 2, (floor.b + b.color.b) / 2);
        }
    }
}

// 식탁 의자 (interior_layout.cpp chairsOf) - "N인 식탁 · 테이블" 둘레에 앉는 판 + 등받이 상자(cat 'chair', 지역 m, z0 는 식탁 바닥 기준).
// fp.boxes 에는 넣지 않는다 - 개수 · 고정 · 통로 검사는 식탁 기준 그대로이고, 장면에서는 식탁과 한 메시(옮기면 같이)
export function chairsOf(fp, t) {
    const out = [];
    if (t.cat !== 'furn') return out;
    const m = /^([0-9]{1,2})인 /.exec(t.label || '');
    if (!m || (!t.label.includes('식탁') && !t.label.includes('테이블'))) return out;
    const n = parseInt(m[1], 10);
    if (n < 1 || n > 12) return out;
    const cw = 0.42, seatH = 0.45, backH = 0.85, backT = 0.05, reachOut = 0.36, minOut = 0.15;
    const r = rectOf(t);
    // 변 side(0 u-, 1 u+, 2 v-, 3 v+) 에서 바깥으로 쓸 수 있는 거리 - a0..a1 = 의자 폭 범위
    const room = (side, a0, a1) => {
        const alongV = side < 2;
        let best = side === 0 ? r.u0 - fp.u0 : side === 1 ? fp.u1 - r.u1 : side === 2 ? r.v0 - fp.v0 : fp.v1 - r.v1;
        for (const o of fp.boxes) {
            if (o === t || !isObstacle(o) || (t.key && o.key === t.key)) continue;
            const q = rectOf(o);
            if ((alongV ? q.v1 : q.u1) <= a0 || (alongV ? q.v0 : q.u0) >= a1) continue;
            const gap = side === 0 ? r.u0 - q.u1 : side === 1 ? q.u0 - r.u1 : side === 2 ? r.v0 - q.v1 : q.v0 - r.v1;
            if (gap < -0.01) continue;   // 반대쪽이거나 겹친 것
            best = Math.min(best, o.label === t.label ? gap / 2 : gap);   // 옆 식탁도 의자가 있으니 반씩
        }
        return best;
    };
    const chair = (side, at) => {
        const ext = Math.min(reachOut, room(side, at - cw / 2, at + cw / 2) - 0.02);
        if (ext < minOut) return;
        // 바깥 끝에서 안으로 cw - 나머지는 식탁 밑
        const edge = side === 0 ? r.u0 : side === 1 ? r.u1 : side === 2 ? r.v0 : r.v1, s = side % 2 ? 1 : -1;
        const tip = edge + s * ext, root = tip - s * cw, back = tip - s * backT;
        const add = (x0, x1, z0, h) => {
            const mid = 0.5 * (x0 + x1), len = Math.abs(x1 - x0);
            out.push({ cat: 'chair', label: '의자', u: side < 2 ? mid : at, v: side < 2 ? at : mid, w: side < 2 ? len : cw, d: side < 2 ? cw : len, z0, h, color: t.color });
        };
        add(root, tip, 0, seatH);
        add(back, tip, seatH, backH - seatH);
    };
    const square = Math.abs(t.w - t.d) < 0.15 * Math.max(t.w, t.d);
    if (square && n === 4) {
        for (let s = 0; s < 4; ++s) chair(s, s < 2 ? t.v : t.u);
        return out;
    }
    const longU = t.w >= t.d;
    const L = longU ? t.w : t.d, c = longU ? t.u : t.v;
    for (let k = 0; k < 2; ++k) {
        const per = Math.min(k ? Math.floor(n / 2) : n - Math.floor(n / 2), Math.max(1, Math.floor(L / (cw + 0.05))));
        for (let i = 0; i < per; ++i) chair((longU ? 2 : 0) + k, c - L / 2 + L * (i + 0.5) / per);
    }
    return out;
}
export function hasChairs(fp) { return fp.boxes.some(b => chairsOf(fp, b).length > 0); }

// 통로 검사 - 5 cm 격자, 사람 폭 반만큼 벽·가구를 부풀려 막고 입구에서 너비 우선으로 퍼진다
export function checkAisles(fp, hallName) {
    const out = { checked: false, entryOk: true, blocked: [], narrow: [], tight: [], tightGap: [] };
    const g = 0.05;
    const W = fp.u1 - fp.u0, D = fp.v1 - fp.v0;
    if (W <= 0.5 || D <= 0.5) return out;
    const nu = Math.ceil(W / g), nv = Math.ceil(D / g);
    if (nu * nv > 4000000) return out;
    const walls = [], furnR = [], furnBox = [];
    let entry = null;
    for (const b of fp.boxes) {
        if (b.cat === 'furn' && b.label === '입구(가정)') { entry = rectOf(b); continue; }
        if (!isObstacle(b)) continue;
        if (b.cat === 'wall') walls.push(rectOf(b));
        else { furnR.push(rectOf(b)); furnBox.push(b); }
    }
    const dist = (r, u, v) => Math.hypot(Math.max(r.u0 - u, 0.0, u - r.u1), Math.max(r.v0 - v, 0.0, v - r.v1));
    const cu = i => fp.u0 + (i + 0.5) * g, cvv = j => fp.v0 + (j + 0.5) * g;
    const pass = (rWall, rFurn) => {
        const blocked = new Uint8Array(nu * nv);
        const paint = (r, rad) => {
            const i0 = Math.max(0, Math.floor((r.u0 - rad - fp.u0) / g)), i1 = Math.min(nu - 1, Math.ceil((r.u1 + rad - fp.u0) / g));
            const j0 = Math.max(0, Math.floor((r.v0 - rad - fp.v0) / g)), j1 = Math.min(nv - 1, Math.ceil((r.v1 + rad - fp.v0) / g));
            for (let j = j0; j <= j1; ++j) for (let i = i0; i <= i1; ++i) if (dist(r, cu(i), cvv(j)) < rad) blocked[j * nu + i] = 1;
        };
        for (let j = 0; j < nv; ++j)
            for (let i = 0; i < nu; ++i) {
                const u = cu(i), v = cvv(j);
                if (u - fp.u0 < rWall || fp.u1 - u < rWall || v - fp.v0 < rWall || fp.v1 - v < rWall) blocked[j * nu + i] = 1;
            }
        for (const r of walls) paint(r, rWall);
        for (const r of furnR) paint(r, rFurn);
        const su = entry ? 0.5 * (entry.u0 + entry.u1) : fp.u0, sv = entry ? 0.5 * (entry.v0 + entry.v1) : 0.5 * (fp.v0 + fp.v1);
        let start = -1, bestD = 2.0;
        for (let j = 0; j < nv; ++j)
            for (let i = 0; i < nu; ++i) {
                if (blocked[j * nu + i]) continue;
                const d = Math.hypot(cu(i) - su, cvv(j) - sv);
                if (d < bestD) { bestD = d; start = j * nu + i; }
            }
        const reach = new Uint8Array(nu * nv);
        if (start < 0) return null;
        const q = new Int32Array(nu * nv);
        let qn = 0;
        q[qn++] = start;
        reach[start] = 1;
        for (let h = 0; h < qn; ++h) {
            const c = q[h], i = c % nu, j = (c - i) / nu;
            const nb = [[i - 1, j], [i + 1, j], [i, j - 1], [i, j + 1]];
            for (const n of nb) {
                if (n[0] < 0 || n[0] >= nu || n[1] < 0 || n[1] >= nv) continue;
                const k = n[1] * nu + n[0];
                if (blocked[k] || reach[k]) continue;
                reach[k] = 1;
                q[qn++] = k;
            }
        }
        return reach;
    };
    const reachable = (reach, r, rad) => {
        const band = rad + 0.15;
        const i0 = Math.max(0, Math.floor((r.u0 - band - fp.u0) / g)), i1 = Math.min(nu - 1, Math.ceil((r.u1 + band - fp.u0) / g));
        const j0 = Math.max(0, Math.floor((r.v0 - band - fp.v0) / g)), j1 = Math.min(nv - 1, Math.ceil((r.v1 + band - fp.v0) / g));
        for (let j = j0; j <= j1; ++j)
            for (let i = i0; i <= i1; ++i)
                if (reach[j * nu + i] && dist(r, fp.u0 + (i + 0.5) * g, fp.v0 + (j + 0.5) * g) <= band) return true;
        return false;
    };
    const a = pass(0.28, 0.28);
    out.entryOk = !!a;
    if (!a) return out;
    const b = pass(0.28, 0.38) || new Uint8Array(nu * nv);
    for (let k = 0; k < furnR.length; ++k) {
        const name = furnBox[k].key || furnBox[k].label;
        if (!reachable(a, furnR[k], 0.28)) out.blocked.push(name);
        else if (!reachable(b, furnR[k], 0.38)) out.narrow.push(name);
    }
    for (let a2 = 0; a2 < furnR.length; ++a2)
        for (let b2 = a2 + 1; b2 < furnR.length; ++b2) {
            const A = furnBox[a2], B = furnBox[b2];
            const handA = A.pinned || A.key.indexOf('+') !== -1, handB = B.pinned || B.key.indexOf('+') !== -1;
            const hallPair = !!hallName && A.label === hallName && B.label === hallName;
            if (!hallPair && !handA && !handB) continue;
            const ra = furnR[a2], rb = furnR[b2];
            const gu = Math.max(ra.u0, rb.u0) - Math.min(ra.u1, rb.u1);
            const gv = Math.max(ra.v0, rb.v0) - Math.min(ra.v1, rb.v1);
            let gap = -1;
            if (gu > 0.005 && gv < -0.2) gap = gu;
            else if (gv > 0.005 && gu < -0.2) gap = gv;
            if (gap > 0 && gap < 0.6 - 1e-6) {
                out.tight.push([A.key || A.label, B.key || B.label]);
                out.tightGap.push(gap);
            }
        }
    out.checked = true;
    return out;
}

// 평면 <-> JSON(후보지 store.plan · 배치안) - 숫자는 cm 까지
const num2 = x => roundAway(x, 100);
export function planToJson(fp) {
    return {
        usable: [num2(fp.u0), num2(fp.v0), num2(fp.u1), num2(fp.v1)],
        rings: fp.ringsLocal.map(r => { const a = []; for (const p of r) a.push(num2(p[0]), num2(p[1])); return a; }),
        boxes: fp.boxes.filter(b => b.cat !== 'gone').map(b => [b.cat, b.label, b.key, num2(b.u), num2(b.v), num2(b.w), num2(b.d), num2(b.h),
                                                                 num2(b.color.r), num2(b.color.g), num2(b.color.b), b.z0]),
        texts: fp.texts.map(t => [t.text, num2(t.u), num2(t.v), num2(t.size)]),
        summary: fp.summary,
        hallPlaced: fp.hallPlaced,
        area: num2(fp.usableArea),
    };
}
export function planFromJson(v) {
    const fp = emptyPlan();
    const us = v && Array.isArray(v.usable) ? v.usable : [];
    if (us.length < 4) { fp.error = '평면이 없습니다'; return fp; }
    fp.u0 = +us[0]; fp.v0 = +us[1]; fp.u1 = +us[2]; fp.v1 = +us[3];
    for (const r of Array.isArray(v.rings) ? v.rings : []) {
        const ring = [];
        for (let k = 0; k + 1 < r.length; k += 2) ring.push([+r[k], +r[k + 1]]);
        if (ring.length >= 3) fp.ringsLocal.push(ring);
    }
    for (const e of Array.isArray(v.boxes) ? v.boxes : []) {
        if (!Array.isArray(e) || e.length < 11) continue;
        fp.boxes.push({ cat: str(e[0]), label: str(e[1]), key: str(e[2]), u: +e[3], v: +e[4], w: +e[5], d: +e[6], h: +e[7],
                        color: rgb(+e[8], +e[9], +e[10]), z0: e.length > 11 ? +e[11] : 0, pinned: false });
    }
    for (const e of Array.isArray(v.texts) ? v.texts : [])
        if (Array.isArray(e) && e.length >= 4) fp.texts.push({ text: str(e[0]), u: +e[1], v: +e[2], size: +e[3] });
    fp.summary = str(v.summary);
    fp.hallPlaced = Math.trunc(num(v.hallPlaced, 0));
    fp.usableArea = num(v.area, 0);
    fp.ok = true;
    return fp;
}
