// 예제 플러그인 - 반경 통계 (플러그인 지도 API api.geo 쓰는 법, docs/geo_tiles.md "플러그인 지도 API").
//
//   pload plugins/geo_radius.js     붙이기
//   georadius                       패널 열기 - 위도 · 경도 · 반경을 넣고 [조회] / [건물 세우기]
//
// 조회는 엔진이 세우지 않고 칸 자료를 바로 읽는다: 반경 안 건물 (바깥 고리 상자 가운데가 반경 안 - 분석 셈 기준) 을
// 용도 (A9) 별로, 가게를 업종 대분류별로 센다. [건물 세우기] 는 엔진의 geo 명령과 같다 (한 번의 실행 취소).

export const abiVersion = 1;
export const name = 'GeoRadius';

let api = null;
let panel = null;
export const last = { buildings: null, shops: null };   // 시험이 본다

function el(tag, text, css) {
    const e = document.createElement(tag);
    if (text) e.textContent = text;
    if (css) e.style.cssText = css;
    return e;
}

function input(label, value, key) {
    const row = el('div', '', 'display:flex;align-items:center;gap:6px;margin:2px 0');
    row.appendChild(el('span', label, 'width:44px'));
    const i = el('input', '', 'flex:1;min-width:0;background:#1e1e1e;color:#ddd;border:1px solid #555;padding:2px 4px');
    i.value = value;
    i.setAttribute('data-geo-radius', key);
    row.appendChild(i);
    panel.appendChild(row);
    return i;
}

function tally(features, key) {
    const m = new Map();
    for (const f of features) { const k = f.attrs[key] || '(없음)'; m.set(k, (m.get(k) || 0) + 1); }
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
}

function show(out, title, rows, total) {
    out.appendChild(el('div', `${title} ${total}`, 'margin-top:6px;font-weight:600'));
    for (const [k, n] of rows.slice(0, 8)) out.appendChild(el('div', `${k}  ${n}`, 'padding-left:8px'));
    if (rows.length > 8) out.appendChild(el('div', `… 외 ${rows.length - 8}`, 'padding-left:8px;opacity:.7'));
}

function openPanel() {
    if (panel) { panel.show(); return; }
    panel = api.addPanel('반경 통계', 'right');
    const lat = input('위도', '37.497952', 'lat');
    const lon = input('경도', '127.027619', 'lon');
    const rad = input('반경 m', '300', 'radius');
    const buttons = el('div', '', 'display:flex;gap:6px;margin:6px 0');
    const ask = el('button', '조회');
    const build = el('button', '건물 세우기');
    ask.setAttribute('data-geo-radius', 'query');
    build.setAttribute('data-geo-radius', 'build');
    buttons.appendChild(ask);
    buttons.appendChild(build);
    panel.appendChild(buttons);
    const out = el('div', '', 'line-height:1.5');
    out.setAttribute('data-geo-radius', 'out');
    panel.appendChild(out);
    const where = () => ({ lat: +lat.value, lon: +lon.value, radius: +rad.value });

    ask.addEventListener('click', async () => {
        out.textContent = '받는 중…';
        const w = where();
        try {
            const b = await api.geo.query({ layer: 'buildings', ...w, fields: ['A1', 'A9', 'A14', 'A24'] });
            last.buildings = b;
            out.textContent = '';
            const area = b.features.reduce((s, f) => s + (f.attrs.A14 || 0), 0);
            show(out, '건물', tally(b.features, 'A9'), b.features.length);
            out.appendChild(el('div', `연면적 합 ${Math.round(area).toLocaleString()} m²`, 'padding-left:8px'));
            try {
                const s = await api.geo.query({ layer: 'shops', ...w, fields: ['상호명', '상권업종대분류명'] });
                last.shops = s;
                show(out, '가게', tally(s.features, '상권업종대분류명'), s.features.length);
            } catch (e) {
                last.shops = null;
                out.appendChild(el('div', `가게: ${e.message}`, 'opacity:.7'));
            }
            out.appendChild(el('div', `${b.source} (${b.version}) · 칸 ${b.cells} · ${b.ms} ms`, 'margin-top:6px;opacity:.6;font-size:11px'));
            api.log(`${b.features.length} building(s) within ${w.radius} m (${b.cells} cell(s))`);
        } catch (e) {
            out.textContent = `조회 실패: ${e.message}`;
            api.log(`query failed - ${e.message}`);
        }
    });

    build.addEventListener('click', async () => {
        const w = where();
        try {
            const s = await api.geo.build(w.lat, w.lon, w.radius);
            api.log(`built ${s.made} building(s)`);
        } catch (e) {
            api.log(`build failed - ${e.message}`);
        }
    });
}

export function load(a) {
    api = a;
    api.registerCommand('georadius', '반경 통계', openPanel);
    api.addRibbonButton('플러그인/예제', '반경 통계', 'georadius', '◌');
    return true;
}

export function unload() { panel = null; api = null; }
