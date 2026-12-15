// 상권 비교 보고서 (웹) - 데스크탑 site_report.cpp writeReport 와 같은 내용 · 차례 · 글을 HTML 로 (인쇄하면 PDF).
// 평면도는 SVG (drawPlan 과 같은 차례: 사용 영역 → 방 바닥 → 벽 → 가구, 통로 검사에 걸린 가구는 빨간 테두리, 5 m · 2 m 축척 막대).

import { planFromJson, pinsFromJson, applyPins, checkAisles } from './interior_layout.js';
import * as S from './site_core.js';

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const rgb = c => `rgb(${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)})`;

export function planOf(plan, custom, floor, hallName) {
    const fp = planFromJson(plan);
    if (!fp.ok) return { ok: false };
    if (custom && typeof custom === 'object' && custom.pins && typeof custom.pins === 'object') {
        const f = custom.pins[String(floor)];
        if (f) applyPins(fp, pinsFromJson(f), hallName);
    }
    return { ok: true, fp, hallName, aisle: checkAisles(fp, hallName) };
}
export function aisleText(a) {
    if (!a.checked) return a.entryOk ? '통로: 구획이 넓어 검사 안 함' : '통로: 입구 둘레에 설 자리 없음';
    if (!a.blocked.length && !a.narrow.length && !a.tight.length) return '통로: 모든 가구에 걸어서 닿고 기구 사이 60 cm 이상';
    let t = '통로:';
    if (a.blocked.length) t += ' 막힘 ' + a.blocked.length + '개';
    if (a.narrow.length) t += ' 좁음(80 cm 미만) ' + a.narrow.length + '개';
    if (a.tight.length) t += ' 틈 60 cm 미만 ' + a.tight.length + '곳';
    return t + ' (빨간 테두리)';
}
// w × h (pt) 칸에 맞춘 SVG
export function planSvg(pv, w, h, labels) {
    const fp = pv.fp;
    let mnU = fp.u0, mxU = fp.u1, mnV = fp.v0, mxV = fp.v1;
    for (const r of fp.ringsLocal) for (const p of r) { mnU = Math.min(mnU, p[0]); mxU = Math.max(mxU, p[0]); mnV = Math.min(mnV, p[1]); mxV = Math.max(mxV, p[1]); }
    if (mxU - mnU < 0.5 || mxV - mnV < 0.5) return '';
    const barH = 14;
    const s = Math.min(w / (mxU - mnU), (h - barH) / (mxV - mnV));
    const ox = (w - (mxU - mnU) * s) / 2, oy = (h - barH - (mxV - mnV) * s) / 2;
    const X = u => ox + (u - mnU) * s, Y = v => oy + (mxV - v) * s;
    const bad = new Set([...pv.aisle.blocked, ...pv.aisle.narrow]);
    for (const t of pv.aisle.tight) { bad.add(t[0]); bad.add(t[1]); }
    const out = [`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="sans-serif">`];
    for (let pass = 0; pass < 4; ++pass)
        for (const b of fp.boxes) {
            const plate = b.cat === 'floor' && b.label === '사용 가능 영역';
            const want = plate ? 0 : b.cat === 'floor' ? 1 : b.cat === 'wall' ? 2 : b.cat === 'furn' ? 3 : -1;
            if (want !== pass) continue;
            const bx = X(b.u - b.w / 2), by = Y(b.v + b.d / 2), bw = b.w * s, bh = b.d * s;
            if (b.cat === 'wall') { out.push(`<rect x="${bx.toFixed(2)}" y="${by.toFixed(2)}" width="${Math.max(bw, 0.6).toFixed(2)}" height="${Math.max(bh, 0.6).toFixed(2)}" fill="rgb(77,79,87)"/>`); continue; }
            let stroke = '';
            if (b.cat === 'furn') {
                const isBad = bad.has(b.key || b.label);
                stroke = ` stroke="${isBad ? 'rgb(217,31,31)' : 'rgb(89,84,77)'}" stroke-width="${isBad ? 1.1 : 0.3}"`;
            }
            out.push(`<rect x="${bx.toFixed(2)}" y="${by.toFixed(2)}" width="${bw.toFixed(2)}" height="${bh.toFixed(2)}" fill="${rgb(b.color)}"${stroke}><title>${esc(b.label)}</title></rect>`);
        }
    for (const r of fp.ringsLocal) {
        const pts = r.map(p => X(p[0]).toFixed(2) + ',' + Y(p[1]).toFixed(2)).join(' ');
        out.push(`<polygon points="${pts}" fill="none" stroke="rgb(38,43,56)" stroke-width="0.9"/>`);
    }
    if (labels)
        for (const t of fp.texts) {
            if (t.size > 0.5) continue;
            const sz = Math.min(8, Math.max(5, t.size * s * 0.85));
            const tx = X(t.u), ty = Y(t.v);
            if (tx < 0 || tx > w + 20) continue;
            out.push(`<text x="${tx.toFixed(2)}" y="${ty.toFixed(2)}" font-size="${sz.toFixed(2)}" fill="rgb(51,64,115)">${esc(t.text)}</text>`);
        }
    const m = (mxU - mnU) * s > 140 ? 5 : 2;
    const by = h - 4;
    out.push(`<line x1="0" y1="${by}" x2="${m * s}" y2="${by}" stroke="#1c1f24" stroke-width="1.2"/>`,
             `<line x1="0" y1="${by - 3}" x2="0" y2="${by + 1}" stroke="#1c1f24" stroke-width="0.8"/>`,
             `<line x1="${m * s}" y1="${by - 3}" x2="${m * s}" y2="${by + 1}" stroke="#1c1f24" stroke-width="0.8"/>`,
             `<text x="${m * s + 4}" y="${by + 2}" font-size="7" fill="#6b7079">${m} m</text>`);
    out.push('</svg>');
    return out.join('');
}

const CSS = `
body{font-family:"Noto Sans KR","Malgun Gothic","Apple SD Gothic Neo",sans-serif;color:#1c1f24;margin:0;background:#f3f4f6}
.page{background:#fff;width:595pt;margin:16px auto;padding:40pt 48pt;box-sizing:border-box;box-shadow:0 1px 4px rgba(0,0,0,.15)}
h1{font-size:22pt;margin:0 0 8pt;font-weight:600}h2{font-size:13pt;font-weight:600;border-bottom:.6pt solid #ccd1d9;padding-bottom:5pt;margin:20pt 0 8pt}
.sub{color:#6b7079;font-size:9.5pt}.p{font-size:9.5pt;line-height:1.45;margin:3pt 0}.small{font-size:8.5pt;color:#6b7079;line-height:1.5}
.rank{display:grid;grid-template-columns:36pt 22pt 1fr 84pt 44pt;align-items:baseline;gap:0 4pt;padding:6pt;margin:0 -6pt 6pt}
.rank.top{background:#eff2f7}.rank .n,.rank .l{font-size:15pt}.rank.top .n,.rank.top .l{color:#2961bf}.rank .addr{font-size:10.5pt}
.rank .why{grid-column:3/6;font-size:8.5pt;color:#6b7079;line-height:1.5}.bar{height:10pt;background:#ccd1d9;position:relative}.bar i{position:absolute;left:0;top:0;bottom:0;background:#ccdbf2}
.rank.top .bar i{background:#2961bf}.score{text-align:right;font-size:12pt}
table{border-collapse:collapse;width:100%;font-size:9.5pt}th{font-weight:400;color:#6b7079;font-size:8.5pt;text-align:right;border-bottom:.4pt solid #ccd1d9;padding:3pt 4pt}
td{text-align:right;padding:3pt 4pt}th.l,td.l{text-align:left}
.cand{page-break-before:always}.cand h3{font-size:17pt;color:#2961bf;margin:0;display:flex;justify-content:space-between;font-weight:600}.cand h3 span{color:#1c1f24;font-size:13pt}
.uses div{display:grid;grid-template-columns:110pt 250pt 1fr;font-size:9pt;align-items:center;margin:4pt 0}.uses b{display:block;height:9pt;background:#ccdbf2}.uses span{text-align:right;color:#6b7079}
.vars{display:grid;grid-template-columns:1fr 1fr;gap:16pt}.vars .t{color:#2961bf;font-size:10pt}.vars .s{font-size:7.5pt;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.foot{color:#6b7079;font-size:7.5pt;border-top:.4pt solid #ccd1d9;margin-top:24pt;padding-top:6pt}
.tools{position:fixed;right:12px;top:12px}
@media print{body{background:#fff}.page{box-shadow:none;margin:0;width:auto}.tools{display:none}}`;

// cands = 후보지 글들, st = 설정, pop = 인구 (미리 받아 둔 것)
export function reportHtml(cands, st, pop, title = '상권 비교 보고서') {
    if (!cands.length) return '';
    const scorer = S.makeScorer(pop);
    const rs = S.rankCandidates(cands, st, scorer);
    const ri = S.rankInfo(cands);
    const W = S.withCommas, aud = S.audienceText(st.audience);
    const footer = title + ' · ' + S.nowText('%Y-%m-%d %H:%M') + ' · LotCAD SitePlugin (웹)';
    const h = [];
    h.push(`<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${CSS}</style></head><body>`);
    h.push('<div class="tools"><button onclick="print()">인쇄 · PDF</button></div><div class="page">');
    h.push(`<h1>${esc(title)}</h1><div class="sub">${esc(S.nowText('%Y년 %m월 %d일'))} · 후보지 ${cands.length}곳 · 건물 자료: 국토교통부 건물통합정보(AL_D010)</div>`);
    let month = '';
    for (const c of cands) if (c.competition && String(c.competition.month || '') > month) month = String(c.competition.month);
    h.push(`<div class="p" style="font-size:11pt;margin-top:10pt">할 가게: ${esc(st.concept)}</div>`);
    {
        let ind = '';
        for (const c of cands) if (c.competition && c.competition.labels) for (const k of Object.keys(c.competition.labels)) if (!ind.includes(k)) ind += (ind ? ' · ' : '') + k;
        if (ind) h.push(`<div class="p">경쟁으로 센 업종: ${esc(ind)} (상가정보 소분류)</div>`);
    }
    h.push(`<div class="p">고객: ${esc(aud)}${pop.ready() ? ' (주민등록 인구 ' + esc(pop.month()) + ' — 후보지 시·군·구의 20~64세 중 이 몫)' : ' (인구 자료 없음 — 구분별 가정값)'}</div>`);
    if (month) h.push(`<div class="small">경쟁 가게 자료: 소상공인시장진흥공단 상가(상권)정보 ${esc(month.slice(0, 4))}년 ${esc(month.slice(4))}월</div>`);

    h.push('<h2>순위</h2>');
    rs.forEach((r, k) => {
        const c = cands[r.index];
        h.push(`<div class="rank${k === 0 ? ' top' : ''}"><span class="n">${k + 1}위</span><span class="l">${esc(c.letter)}</span><span class="addr">${esc(S.addressWithFloor(c))}</span>` +
               `<span class="bar"><i style="width:${Math.max(0, Math.min(100, r.score)).toFixed(1)}%"></i></span><span class="score">${W(r.score)}점</span>` +
               `<span class="why">${esc(r.reason)}</span></div>`);
    });

    h.push('<h2>요인별 값</h2><table><tr><th class="l">후보지</th><th>근무 인원(명)</th><th>표적(명)</th><th>경쟁(곳)</th><th>걸어서(분)</th>' +
           `<th>${ri.capacity ? '홀 가구(대)' : '업무시설 m²/km²'}</th><th>점수</th></tr>`);
    for (const r of rs) {
        const c = cands[r.index];
        const vals = [W(S.peopleOf(c)), W(r.targetPeople), r.compCount < 0 ? '-' : W(r.compCount),
                      S.activeCustomers(c).length ? String(Math.trunc(r.walk + 0.5)) : '-', ri.capacity ? W(r.hall) : W(r.density), W(r.score)];
        h.push(`<tr><td class="l">${esc(c.letter)}</td>${vals.map(v => `<td>${esc(v)}</td>`).join('')}</tr>`);
    }
    h.push('</table>');

    h.push('<h2>점수 계산과 가정</h2>');
    const pct = x => W(x * 100) + ' %';
    const notes = [
        '점수 = (표적 고객 ' + W(st.wTarget) + (ri.comp ? ' + 경쟁 적음 ' + W(st.wComp) : '') + ' + 가까움 ' + W(st.wNear) + ' + 규모 ' + W(st.wScale) + ') 가중 평균 × 100.' +
            (ri.comp ? '' : ' 경쟁 적음은 상가(상권)정보가 없는 후보지가 있어 뺐습니다.') +
            ' 지금 영업(가동 예정 사업장)은 건물 자료에 지을 건물이 없어 뺐습니다. 가중치는 상권 패널에서 바꿉니다.',
        '근무 인원 = 고른 고객 사업장 연면적 ÷ 1인 면적(가정: 업무 15 · 연구 20 · 병원 25 · 공장 40 · 창고 100 m²) — 실제 인원이 아닙니다.',
        pop.ready()
            ? '표적 = 근무 인원 × 표적 비율. 표적 비율 = 후보지 시·군·구 주민 20~64세 중 ' + aud + '의 몫(행정안전부 주민등록 인구 ' + pop.month() +
              ') — 근무자의 성·연령 구성이 그 시·군·구 주민과 같다고 가정(사업장별 근무자 성·연령은 공개 자료가 없음). 예상 회원 = 표적 × ' + pct(st.joinRate) +
              '(가정). 표적 고객 점수 = 표적 ÷ 후보 중 최대.' +
              ' 주민 표적 = 반경 안에 든 법정동마다 그 동 ' + aud + ' 주민 × (반경 안 주거 건물 연면적 ÷ 그 동 주거 연면적) × ' + pct(st.residentRate) +
              ' — 동 안에서 주거 연면적에 고르게 산다고 가정. 동네에 살면서 근처에서 일하는 사람은 두 번 셀 수 있습니다.'
            : '표적 = 근무 인원 × 표적 비율(가정: 공공 ' + pct(st.ratePublic) + ' · 대기업 ' + pct(st.rateCorp) + ' · 그 밖 ' + pct(st.targetRate) +
              ' — 주민등록 인구 자료(공공데이터포털 15099158)를 두면 고른 성별·연령대로 바뀝니다), 예상 회원 = 표적 × ' + pct(st.joinRate) + '(가정).',
        "경쟁 적음 = 후보 중 가장 적은 '표적 1천 명당 경쟁 가게' ÷ 이 후보의 값. 경쟁 가게 = 반경 안 상가정보의 같은 업종 소분류(필라테스 → 요가/필라테스 학원, 피부관리 → 피부 관리실 …) — " +
            '상가정보 업종 분류가 틀린 가게도 섞여 있어 1천 명당 값은 후보끼리 견주는 데만 씁니다(표적 = 직장 + 주민).',
        '가까움 = 100 − (고객 사업장·반경 안 주거 건물까지 표적 가중 평균 걸어서 분 − 3) × 7. 거리는 건물 가운데끼리 직선, 걸어서 = 직선 ÷ 분당 80 m(실제 길은 더 멂).',
        ri.capacity ? '규모 = 그 층에 들어가는 홀 가구(리포머 …) 대수 ÷ 후보 중 최대 — 가상 배치(윤곽 안 가장 큰 직사각형, 넓은 층은 임대 구획을 가정)로 센 것입니다.'
                    : '규모 = 반경 안 업무시설 연면적 밀도(m²/km²) ÷ 후보 중 최대 — 모든 후보지에 가게를 배치하면 들어가는 가구 대수로 바뀝니다.',
        '고객 구분은 건물 이름·용도로 나눈 것이라 틀릴 수 있습니다: 공공(청사·우체국·경찰·소방 …) · 대기업 · 연구소 · 병원(5천 m² 이상) · ' +
            '대형 사업장(이름이 없어도 한 필지의 공장·창고·연구 연면적 2만 m² 이상) · 기업·오피스텔(그 밖의 이름 있는 업무시설).',
        '대기업은 건물 이름에 그룹 이름(삼성·SK·LG·현대자동차 …)이 든 사옥·연구소만 잡힙니다. 남의 건물에 세 든 대기업 사무실은 건물 자료에 없어 빠집니다.',
        '직장인 고객이 많은 자리라면 점심(12~13시)과 퇴근 뒤(18~20시) 수업 위주로 시간표를 짜는 것을 권합니다.',
    ];
    for (const n of notes) h.push(`<div class="small" style="margin:3pt 0">· ${esc(n)}</div>`);
    h.push(`<div class="foot">${esc(footer)}</div></div>`);

    for (const r of rs) {
        const c = cands[r.index];
        h.push('<div class="page cand">');
        h.push(`<h3>후보지 ${esc(c.letter)}<span>${W(r.score)}점</span></h3><div class="p" style="font-size:11pt">${esc(S.addressWithFloor(c))}</div>`);
        const store = c.store;
        if (store) {
            h.push(`<div class="p" style="font-size:9pt">가게 배치(가상, ${Math.trunc(+store.floor || 0)}층${store.reader === 'claude' ? ', 설정표: Claude 가 읽음' : ''}): ${esc(store.summary || '')}</div>`);
            const hallName = store.hall ? String(store.hall.name || '') : '';
            const fl = Math.trunc(typeof store.floor === 'number' ? store.floor : 1);
            if (store.plan) {
                const pv = planOf(store.plan, c.custom, fl, hallName);
                if (pv.ok) {
                    h.push(`<div style="margin:6pt 0" data-site-plan="${esc(c.letter)}">${planSvg(pv, 499, 222, true)}</div>`);
                    h.push(`<div class="small">${esc(aisleText(pv.aisle))} · 가상 배치(실제 도면·기둥·입구 위치 모름) · 건물 긴 변을 가로로</div>`);
                }
            }
            const vs = c.custom && typeof c.custom === 'object' ? c.custom.variants : null;
            if (vs && typeof vs === 'object' && Object.keys(vs).length) {
                h.push(`<h2>배치안 비교 (${Object.keys(vs).length}안)</h2><div class="vars">`);
                for (const name of Object.keys(vs)) {
                    const vv = vs[name];
                    if (!vv || !vv.plan) continue;
                    const pv = planOf(vv.plan, vv.custom, fl, typeof vv.hallName === 'string' ? vv.hallName : hallName);
                    if (!pv.ok) continue;
                    h.push(`<div><div class="t">${esc(name)}</div>${planSvg(pv, 241, 150, false)}<div class="s" style="color:#2961bf">${esc(S.customText(vv.custom, fl))}</div>` +
                           `<div class="s">${esc(pv.fp.summary)}</div><div class="s" style="color:#6b7079">${esc(aisleText(pv.aisle))}</div></div>`);
                }
                h.push('</div>');
            }
        } else if (c.concept || c.interior) {
            h.push(`<div class="small">층 배치(가상): ${esc(c.concept || '')}${c.interior ? ' → ' + esc(c.interior) : ''}</div>`);
        }
        if (r.compCount >= 0) h.push(`<div class="p" style="font-size:9pt">경쟁: 반경 ${W(+c.radius || 0)} m 안 ${esc(S.compText(c))} (표적 1천 명당 ${S.fmt1(r.compPer)}곳)</div>`);
        h.push(`<div class="small">반경 ${W(+c.radius || 0)} m · 건물 ${W(+c.buildings || 0)}동 · 업무시설 연면적 ${W(+c.officeArea || 0)} m² · 고객 ${S.activeCustomers(c).length}곳 · 추정 ` +
               `${W(S.peopleOf(c))}명 → 표적 ${W(r.targetPeople)}명 · 예상 회원 ${W(r.targetPeople * st.joinRate)}명(가정)${c.savedAt ? ' · ' + esc(c.savedAt) : ''}</div>`);
        if (r.residentPeople > 0)
            h.push(`<div class="small">표적 ${W(r.targetPeople)}명 = 직장 ${W(r.workerPeople)} + 주민 ${W(r.residentPeople)}명(${esc(scorer.residentDongsText(c, st, 3))})</div>`);
        if (c.bigCorps) {
            let n = 0;
            const corps = c.bigCorps.map(g => { n += Math.trunc(+g.count || 0); return g.group + (+g.count > 1 ? ' ' + W(+g.count) : ''); }).join(' · ');
            h.push(`<div class="p" style="font-size:9pt;color:${n ? '#2961bf' : '#6b7079'}">${esc(n ? '주변 대기업 ' + n + '곳 (건물 이름 기준): ' + corps : '주변 대기업: 건물 이름으로는 없음')}</div>`);
        }
        if (Array.isArray(c.centre) && c.centre.length >= 2) {
            const near = S.bigSitesNear(+c.centre[0], +c.centre[1], 30000).slice(0, 3)
                .map(([bs, d]) => bs.name + (bs.status === '운영' ? '' : '(' + bs.status + ')') + ' ' + S.fmt1(d / 1000) + ' km').join(' · ');
            if (near) h.push(`<div class="small">가까운 대기업 사업장(가운데까지 직선): ${esc(near)}</div>`);
        }
        if (Array.isArray(c.uses) && c.uses.length) {
            h.push('<h2>반경 안 용도(연면적 순)</h2><div class="uses">');
            let maxA = 1;
            for (const u of c.uses) maxA = Math.max(maxA, +u.area || 0);
            for (const u of c.uses)
                h.push(`<div><span style="text-align:left;color:#1c1f24">${esc(u.name)}</span><b style="width:${(250 * (+u.area || 0) / maxA).toFixed(1)}pt"></b><span>${Math.trunc(+u.count || 0)}동 · ${W(+u.area || 0)} m²</span></div>`);
            h.push('</div>');
        }
        h.push('<h2>고른 고객</h2>');
        const cs = S.activeCustomers(c);
        if (!cs.length) h.push('<div class="small">고른 고객이 없습니다.</div>');
        else {
            h.push('<table><tr><th class="l"></th><th class="l">구분</th><th class="l">이름</th><th>연면적(m²)</th><th>거리(m)</th><th>걸어서</th><th>추정(명)</th></tr>');
            cs.forEach((cu, k) => h.push(`<tr><td class="l" style="color:#6b7079">${k + 1}</td><td class="l">${esc(cu.kind)}</td><td class="l">${esc(cu.name)}</td>` +
                `<td>${W(+cu.area || 0)}</td><td>${W(+cu.dist || 0)}</td><td>${Math.trunc((+cu.dist || 0) / 80 + 0.5)}분</td><td>${W(+cu.people || 0)}</td></tr>`));
            h.push('</table>');
            const comp = c.competition;
            if (comp && Array.isArray(comp.nearest) && comp.nearest.length) {
                h.push('<h2>가까운 경쟁 가게 (상가정보)</h2><table><tr><th class="l"></th><th class="l">업종</th><th class="l">상호</th><th class="l">건물·주소</th><th>거리(m) · 층</th></tr>');
                comp.nearest.forEach((cp, m) => {
                    const fl = String(cp.floor || '');
                    h.push(`<tr><td class="l" style="color:#6b7079">${m + 1}</td><td class="l">${esc(cp.cls)}</td><td class="l">${esc(cp.name)}</td><td class="l" style="color:#6b7079">${esc(cp.where)}</td>` +
                           `<td>${W(+cp.dist || 0)}${fl ? ' · ' + esc(fl) + (fl.endsWith('층') ? '' : '층') : ''}</td></tr>`);
                });
                h.push('</table>');
            }
        }
        h.push(`<div class="foot">${esc(footer)}</div></div>`);
    }
    h.push('</body></html>');
    return h.join('\n');
}
