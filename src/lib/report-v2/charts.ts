/**
 * グラフの描画 (SVG)。**設計 (種類・項目・並び・強調・題・説明) は LLM、値は事実** (`visuals.ts` が検証済み)。
 * ここは決定論で、文章を書かない (日本語の文字列リテラルを置かない)。題・説明が空なら出さない。
 * 項目名は和文で長くなるので HTML の列に置き、棒・点・線だけを SVG で描く。
 */
import type { ChartItem, ChartSpec } from './visuals';

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
const fmt = (n: number | null | undefined) => (n == null ? '' : Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100));
const TEAL = '#2a7c80', BRONZE = '#a8835a', TRACK = '#e4ecea', BAND = '#d6ebe8', INK = '#1d2b33', MUTE = '#7d8585';

export interface ChartUnits { ai: string; genetic: string; secondaryLabel?: string;
  /** 棒の下の補足 1 行 (事実の値から組む・文章は書かない)。 */
  sub?: (spec: ChartSpec, it: ChartItem) => string;
  /** グラフの下の出どころ行 (検査種別と日付。事実から組む)。 */
  source?: (spec: ChartSpec) => string;
  /** 基準範囲の表記 (片側なら上限・下限)。 */
  ref?: (it: ChartItem) => string }

let SRC: ChartUnits['source'];
function frame(spec: ChartSpec, inner: string) {
  const src = SRC?.(spec) ?? '';
  return `<div class="chart card" data-chart="${esc(spec.slot)}">${spec.title ? `<h3>${esc(spec.title)}</h3>` : ''}${inner}${spec.caption ? `<p class="chart-cap">${esc(spec.caption)}</p>` : ''}${src ? `<p class="chart-src">${esc(src)}</p>` : ''}</div>`;
}

function barRow(it: ChartItem, inner: string, value: string, hl: boolean, sub = '') {
  return `<div class="cr${hl ? ' hl' : ''}"><span class="cl">${esc(it.label)}</span><svg class="cs" viewBox="0 0 400 26" preserveAspectRatio="none">${inner}</svg><span class="cv">${esc(value)}</span>${sub ? `<span class="csub">${esc(sub)}</span>` : ''}</div>`;
}

function barsChart(spec: ChartSpec, suffix: string, secondaryLabel = '', sub?: ChartUnits['sub']) {
  const max = Math.max(...spec.items.map((i) => Math.max(i.value, i.secondary ?? 0)), 0) || 1;
  const w = (v: number) => Math.max(3, (v / max) * 392);
  const rows = spec.items.map((it) => {
    const hl = spec.highlight.includes(it.factId);
    const c = hl ? BRONZE : TEAL;
    let g = `<rect x="0" y="5" width="400" height="16" rx="8" fill="${TRACK}"/>`;
    if (spec.type === 'lollipop') {
      g += `<line x1="0" y1="13" x2="${w(it.value)}" y2="13" stroke="${c}" stroke-width="3"/><circle cx="${Math.min(w(it.value), 392)}" cy="13" r="7" fill="${c}"/>`;
    } else if (spec.type === 'paired_hbar' && it.secondary != null) {
      g = `<rect x="0" y="2" width="400" height="22" rx="6" fill="${TRACK}"/><rect x="0" y="2" width="${w(it.value)}" height="13" rx="6" fill="${c}"/>`
        + `<rect x="0" y="17" width="${w(it.secondary)}" height="6" rx="3" fill="${c}" opacity=".45"/>`;
    } else {
      g += `<rect x="0" y="5" width="${w(it.value)}" height="16" rx="8" fill="${c}"/>`;
    }
    const sec = spec.type === 'paired_hbar' && it.secondary != null && secondaryLabel ? ` / ${secondaryLabel} ${fmt(it.secondary)}${suffix}` : '';
    return barRow(it, g, `${fmt(it.value)}${suffix}${sec}`, hl, sub?.(spec, it));
  }).join('');
  return frame(spec, `<div class="crs">${rows}</div>`);
}

function ratioChart(spec: ChartSpec, suffix: string, sub?: ChartUnits['sub']) {
  const vs = spec.items.map((i) => i.value);
  const lo = Math.min(0.5, ...vs), hi = Math.max(1.5, ...vs);
  const x = (v: number) => ((v - lo) / (hi - lo)) * 392 + 4;
  const one = x(1);
  const rows = spec.items.map((it) => {
    const hl = spec.highlight.includes(it.factId);
    const c = it.value >= 1 ? (hl ? BRONZE : '#c19a6b') : TEAL;
    const a = Math.min(one, x(it.value)), b = Math.max(one, x(it.value));
    const g = `<rect x="0" y="5" width="400" height="16" rx="8" fill="${TRACK}"/><rect x="${a}" y="5" width="${Math.max(3, b - a)}" height="16" rx="4" fill="${c}"/>`
      + `<line x1="${one}" y1="0" x2="${one}" y2="26" stroke="${INK}" stroke-width="1.5" stroke-dasharray="3 2"/>`;
    return barRow(it, g, `${fmt(it.value)}${suffix}`, hl, sub?.(spec, it));
  }).join('');
  const axis = `<div class="cr axis"><span class="cl"></span><svg class="cs" viewBox="0 0 400 14" preserveAspectRatio="none"><text x="${one}" y="11" font-size="10" text-anchor="middle" fill="${MUTE}">1.0</text></svg><span class="cv"></span></div>`;
  return frame(spec, `<div class="crs">${rows}${axis}</div>`);
}

function rangeChart(spec: ChartSpec, refText?: ChartUnits['ref']) {
  const rows = spec.items.map((it) => {
    // 片側の基準 (上限だけ・下限だけ) でも、基準値と今回値の両方が目盛りに入るようにする
    const ends = [it.value, it.refLow, it.refHigh].filter((v): v is number => v != null);
    const lo0 = Math.min(...ends), hi0 = Math.max(...ends);
    const pad = (hi0 - lo0 || Math.abs(it.value) || 1) * 0.35;
    const lo = lo0 - pad, hi = hi0 + pad;
    const x = (v: number) => ((v - lo) / (hi - lo)) * 380 + 10;
    const out = (it.refHigh != null && it.value > it.refHigh) || (it.refLow != null && it.value < it.refLow);
    const b1 = x(it.refLow ?? lo), b2 = x(it.refHigh ?? hi);
    const ticks = [it.refLow, it.refHigh].filter((v): v is number => v != null)
      .map((v) => `<line x1="${x(v)}" y1="4" x2="${x(v)}" y2="22" stroke="${TEAL}" stroke-width="1.5"/>`).join('');
    const g = `<rect x="0" y="9" width="400" height="8" rx="4" fill="${TRACK}"/><rect x="${b1}" y="9" width="${Math.max(2, b2 - b1)}" height="8" rx="4" fill="${BAND}"/>${ticks}`
      + `<circle cx="${x(it.value)}" cy="13" r="7" fill="${out ? BRONZE : TEAL}" stroke="#fff" stroke-width="2"/>`;
    const ref = refText?.(it) ?? '';
    return barRow(it, g, `${fmt(it.value)} ${it.unit}`, out || spec.highlight.includes(it.factId), ref);
  }).join('');
  return frame(spec, `<div class="crs range">${rows}</div>`);
}

function lineChart(spec: ChartSpec) {
  const its = spec.items;
  const W = 320, H = 132, L = 34, R = 26, T = 18, B = 26;
  const vs = its.map((i) => i.value);
  const ref = [its[0]?.refLow, its[0]?.refHigh].filter((v): v is number => v != null);
  let lo = Math.min(...vs, ...ref), hi = Math.max(...vs, ...ref);
  const pad = (hi - lo || Math.abs(hi) || 1) * 0.18; lo -= pad; hi += pad;
  const x = (k: number) => L + (its.length === 1 ? (W - L - R) / 2 : (k / (its.length - 1)) * (W - L - R));
  const y = (v: number) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const band = its[0] && (its[0].refLow != null || its[0].refHigh != null)
    ? `<rect x="${L}" y="${y(its[0].refHigh ?? hi)}" width="${W - L - R}" height="${Math.max(1, y(its[0].refLow ?? lo) - y(its[0].refHigh ?? hi))}" fill="${BAND}" opacity=".7"/>` : '';
  const path = its.map((it, k) => `${k ? 'L' : 'M'}${x(k).toFixed(1)},${y(it.value).toFixed(1)}`).join(' ');
  const pts = its.map((it, k) => {
    const last = k === its.length - 1; const hl = last || spec.highlight.includes(it.factId);
    return `<circle cx="${x(k)}" cy="${y(it.value)}" r="${hl ? 5 : 4}" fill="${hl ? BRONZE : TEAL}" stroke="#fff" stroke-width="1.5"/>`
      + `<text x="${x(k)}" y="${y(it.value) - 8}" font-size="11" font-weight="700" text-anchor="middle" fill="${INK}">${esc(fmt(it.value))}</text>`
      + `<text x="${x(k)}" y="${H - 8}" font-size="9.5" text-anchor="middle" fill="${MUTE}">${esc((it.date ?? '').slice(0, 7).replace('-', '/'))}</text>`;
  }).join('');
  const svg = `<svg class="cline" viewBox="0 0 ${W} ${H}"><line x1="${L}" y1="${H - B}" x2="${W - R}" y2="${H - B}" stroke="#d6d2c8"/>${band}<path d="${path}" fill="none" stroke="${TEAL}" stroke-width="2.5"/>${pts}`
    + `<text x="4" y="12" font-size="9.5" fill="${MUTE}">${esc(its[0]?.unit ?? '')}</text></svg>`;
  return frame(spec, svg);
}

export function renderChart(spec: ChartSpec, units: ChartUnits): string {
  if (!spec.items.length) return '';
  SRC = units.source;
  if (spec.slot === 'trend') return lineChart(spec);
  if (spec.slot === 'health_index') return rangeChart(spec, units.ref);
  if (spec.type === 'ratio_hbar') return ratioChart(spec, units.genetic, units.sub);
  return barsChart(spec, spec.slot === 'ai' ? units.ai : units.genetic, units.secondaryLabel, units.sub);
}

export const CHART_CSS = `
.chart h3 { margin-bottom: 1.5mm; } .chart-cap { color: #5d6668; font-size: 8pt; margin: 2mm 0 0; }
.chart-src { color: #7d8585; font-size: 7pt; margin: 1.2mm 0 0; letter-spacing: .02em; }
.crs { display: grid; gap: 1.6mm; } .cr { display: grid; grid-template-columns: 34mm 1fr 30mm; align-items: center; gap: 3mm; }
.cr .cl { font-weight: 700; font-size: 8.5pt; line-height: 1.3; } .cr .cv { text-align: right; font-weight: 700; font-size: 8.5pt; }

.csub { grid-column: 2 / 4; margin-top: -1.2mm; font-size: 7.5pt; color: #7d8585; }
.cr.hl .cl, .cr.hl .cv { color: #8a6a43; } .cs { width: 100%; height: 6.5mm; display: block; } .cr.axis .cs { height: 3.5mm; }
.crs.range { grid-template-columns: 1fr 1fr; column-gap: 6mm; } .crs.range .cr { grid-template-columns: 24mm 1fr 26mm; } .crs.range .cv { font-size: 8pt; }
.cline { width: 100%; height: auto; display: block; }
.charts2 { display: grid; grid-template-columns: 1fr 1fr; gap: 3.5mm; margin-bottom: 3.5mm; }
`;
