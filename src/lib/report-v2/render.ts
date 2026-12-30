/**
 * ReportV2Document → A4 縦 HTML。**決定論。文章は書かない。**
 *
 * 紙面に出る文字は 4 種類だけ (発注者指示 2026-12-05「V2 文章生成は LLM 専任」):
 *   1. LLM 原稿 (`doc.manuscript`) の文章 … エスケープして**そのまま**差す (切らない・足さない・直さない)
 *   2. 事実 (`doc.facts`) の項目名・値・単位・基準値・日付 … プログラムが確定したもの
 *   3. 固定の画面ラベル (`labels.ts`) … 見出し・欄名だけ
 *   4. 承認待ちの注意書き (`notices.ts`) … 全顧客共通の読み方・免責。**助言の代わりに使わない**
 * このファイルには日本語の文字列リテラルを置かない (`verify:report-v2` が検査する)。
 *
 * - 状態が `generation_failed` の文書は描かない (呼び出し側が止める。ここでも例外にする)。
 * - `needs_review` とスタブ原稿は、管理者プレビュー用の帯を全ページに出す (公開不可)。
 * - 章の順は 2026-12-05 の見本 (21 ページ) に合わせる。**材料が無い章は出さない**。
 * - 顧客の紙面に S3 / JSON / Elith / UID / モデル名 / 監査情報を出さない。
 *
 * 【未了】見本 HTML ソース (CSS・写真) は未受領。色・余白は見本 PDF の目視トレース。
 */
import { bodyOf, renderElithSectionBody } from './elith-fulltext';
import { bodyHtml, groupsByBracket, lineEl, planElithLayout, sectionNames, subCard, termLine, type ElithPlan, type LineRef, type Slot, type Sub } from './elith-layout';
import { fmtNum, outOfRange, refLabel, sourceKind, valueWithUnit } from './compose';
import { APPROVED, tplAiThisTime, tplBring, tplGeneticResult, tplLifestyle, tplNextValues, tplOtherDates, tplSameSeries, tplSeparateCheckup, tplUnitDiffers, tplWellness } from './approved-fixed';
import { INFO_SLOT_RULES, pickInfoSlot, type InfoSlot } from './info-slots';
import { L, WEEKDAYS, jpDate } from './labels';
import { NOTICES, PREVIEW_BANNERS } from './notices';
import type { EvidenceText, Fact, ReportV2Document } from './types';
import { CHART_CSS, renderChart } from './charts';
import type { ChartSlot, ChartSpec } from './visuals';
import { orderedTrendSeries, programTrendChart } from './visuals';
import { prioritizeBrief } from './brief';
import { applyEmphasis, resolveEmphasis } from './emphasis';
import { coverGroups, sentenceById, usableSelection } from './elith-select';

export interface RenderAssets {
  /** 日本語書体の配信元 (既定 '' = 同じオリジンの /fonts/report-v2/)。PDF 化の道具は同じパスを手元のファイルで返す。 */
  fontBase?: string;
  wellfortLogo?: string;
  welltectLogo?: string;
  photos?: Partial<Record<'diet' | 'exercise' | 'sleep' | 'alcohol' | 'checkup' | 'food', string>>;
}

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
const attr = (s: string) => esc(s);
const slashDate = (iso: string) => iso.replace(/-/g, '/');
const dotDate = (iso: string | null) => (iso ? iso.replace(/-/g, '.') : '');

/** LLM の文章 1 つ。空なら何も出さない (代わりの文を作らない)。 */
/** LLM の文が既に「第N週」で始まるか (見出しを重ねないため。文は直さない)。 */
const weekLabelled = (text: string) => new RegExp(`^\\s*${L.weekN}\\s*[0-9\\uFF10-\\uFF19\\u4E00\\u4E8C\\u4E09\\u56DB]+\\s*${L.weekS}`).test(text);
const tx = (t: EvidenceText | null | undefined) => (t && t.text ? esc(t.text) : '');
const ul = (ts: EvidenceText[], tone: 'good' | 'warn') => {
  const xs = ts.filter((t) => t.text);
  return xs.length ? `<ul class="dots ${tone}">${xs.map((t) => `<li>${esc(t.text)}</li>`).join('')}</ul>` : '';
};
const card = (title: string, inner: string) => (inner ? `<div class="card"><h3>${esc(title)}</h3>${inner}</div>` : '');
/** 見本で常設の枠。中身が無い回も枠は残し、回答データが無いことを示す (中身は作らない)。 */
const frame = (title: string, inner: string, src = '') => `<div class="card"><h3>${esc(title)}</h3>${inner ? `${inner}${src ? `<p class="muted">${esc(src)}</p>` : ''}` : `<p class="muted nodata">${esc(L.noInput)}</p>`}</div>`;
const para = (t: EvidenceText | null | undefined) => (tx(t) ? `<p>${tx(t)}</p>` : '');
const note = (s: string, tone: '' | 'warm' = '') => `<div class="note ${tone}">${esc(s)}</div>`;

function bars(rows: { label: string; value: number; display: string; sub: string }[]) {
  const max = Math.max(...rows.map((r) => r.value), 0) || 1;
  return `<div class="card bars">${rows.map((r) => `
    <div class="bar-row"><span class="bl">${esc(r.label)}</span>
      <span class="track"><span class="fill" style="width:${Math.max(2, Math.round((r.value / max) * 100))}%"></span></span>
      <span class="bv">${esc(r.display)}</span></div>
    <div class="bar-sub">${esc(r.sub)}</div>`).join('')}</div>`;
}

function checkTable(items: EvidenceText[]) {
  return `<table class="check"><thead><tr><th>${esc(L.actionItem)}</th>${WEEKDAYS.map((d) => `<th>${d}</th>`).join('')}</tr></thead>
<tbody>${items.filter((i) => i.text).map((i) => `<tr><td>${esc(i.text)}</td>${WEEKDAYS.map(() => '<td><span class="box"></span></td>').join('')}</tr>`).join('')}</tbody></table>`;
}

/** 組版の版。上げると保存済みの紙面を、原稿・写真・グラフはそのまま、組版だけ作り直す (`rerender.ts`)。 */
export const RENDER_VERSION = 'render-2026-12-16a';

/**
 * 日本語書体 = 完成見本と同じ Noto Sans CJK JP (本文 400/700) / Noto Serif CJK JP Bold (見出し)。
 * アプリ自身が /fonts/report-v2/ から配る (外部 CDN に頼らない)。作り方は scripts/report-v2/build-fonts.py。
 */
const SANS = '"Noto Sans CJK JP",sans-serif';
const SERIF = '"Noto Serif CJK JP",serif';
function fontFaces(base: string): string {
  const u = (f: string) => `url("${base}/fonts/report-v2/${f}.woff2") format("woff2")`;
  return `@font-face{font-family:"Noto Sans CJK JP";font-style:normal;font-weight:100 500;font-display:block;src:${u('NotoSansCJKjp-Regular')};}
@font-face{font-family:"Noto Sans CJK JP";font-style:normal;font-weight:600 900;font-display:block;src:${u('NotoSansCJKjp-Bold')};}
@font-face{font-family:"Noto Serif CJK JP";font-style:normal;font-weight:100 900;font-display:block;src:${u('NotoSerifCJKjp-Bold')};}
`;
}

export function renderReportV2(doc: ReportV2Document, assets: RenderAssets = {}): string {
  if (doc.generation.status === 'generation_failed') throw new Error('generation_failed: no manuscript to render');
  const m = doc.manuscript;
  const facts = new Map(doc.facts.map((f) => [f.factId, f]));
  const F = (id: string | null | undefined) => (id ? facts.get(id) : undefined);
  const pages: string[] = [];
  const vi = doc.visuals?.images ?? {};
  const p: Record<string, string | undefined> = { ...(assets.photos ?? {}), ...vi };
  const charts = (slot: ChartSlot) => (doc.visuals?.charts ?? []).filter((c) => c.slot === slot);
  const srcName = (k: string | undefined) => (k ? ((L as Record<string, string>)[`src${k}`] ?? '') : '');
  /** 出どころ行: 検査種別と日付 (グラフの点に入っている全組み合わせ。推移は最初と最後)。 */
  const chartSource = (sp: { slot: string; items: { source?: string; date: string | null }[] }) => {
    const ds = sp.items.map((i) => i.date).filter((d): d is string => !!d).sort();
    const kinds = [...new Set(sp.items.map((i) => srcName(i.source)).filter(Boolean))].join('・');
    const when = !ds.length ? '' : ds[0] === ds[ds.length - 1] ? jpDate(ds[0]) : `${jpDate(ds[0])}–${jpDate(ds[ds.length - 1])}`;
    return kinds || when ? `${L.sourcePrefix}${[kinds, when].filter(Boolean).join(' ')}` : '';
  };
  const chartHtml = (slot: ChartSlot) => charts(slot).map((c) => chartOne(c)).join('');
  function chartOne(c: ChartSpec) { return renderChart(c, { ai: '%', genetic: L.times, secondaryLabel: L.fiveYear,
    source: chartSource, ref: (it) => refLabel({ refLow: it.refLow, refHigh: it.refHigh } as Fact), sub: (sp, it) => {
    const A = it.attrs ?? {};
    if (sp.slot === 'ai') return [A.five_year != null ? `${L.fiveYear} ${A.five_year}` : '', A.relative_risk != null ? `${L.relRisk} ${A.relative_risk}${L.times}` : ''].filter(Boolean).join(' ／ ');
    if (sp.slot === 'genetic') return [A.category ? `${L.category}${A.category}` : '', A.incidence ? `${L.incidence} ${A.incidence}` : ''].filter(Boolean).join(' ／ ');
    return '';
  } }); }
  const pd = doc.patientDisplay;
  // 宛名は表示だけで敬称を 1 つにそろえる (保存値は変えない)。「Tect」「Tect様」「Tect様様」→「Tect様」
  const nameDisp = String(pd.name ?? '').replace(new RegExp(`(?:\\s*${L.honorific})+\\s*$`), '');
  const banners = [
    (doc.generation.model ?? '').startsWith('stub') ? PREVIEW_BANNERS.stub : '',
    doc.generation.status === 'needs_review' ? PREVIEW_BANNERS.needsReview : '',
  ].filter(Boolean);
  const bannerHtml = banners.map((b) => `<div class="preview-banner">${esc(b)}</div>`).join('');

  // ロゴ (2026-12-16 Wellfort レビュー③): 左に Welltect (大)・右に Wellfort (小)。公式の画像をそのまま使い、縦横比は変えない
  const welltectImg = (cls: string) => (assets.welltectLogo ? `<img src="${attr(assets.welltectLogo)}" alt="Welltect" class="${cls}">` : '<b class="lg-text">Welltect</b>');
  const wellfortImg = (cls: string) => (assets.wellfortLogo ? `<img src="${attr(assets.wellfortLogo)}" alt="Wellfort" class="${cls}">` : '<b class="lg-text sm">Wellfort</b>');
  const header = () => `${bannerHtml}<header class="ph">
  <div class="logos">${welltectImg('lg-tect')}</div>
  <div class="ph-r"><div class="ph-t"><b>${esc(L.reportTitle)}</b>${pd.checkupDate ? `<span>${esc(L.checkupDate)}${esc(jpDate(pd.checkupDate))}</span>` : ''}</div>${wellfortImg('lg-fort')}</div>
</header>`;
  const page = (eyebrow: string, title: string, lead: EvidenceText | null, body: string, photo?: string, sub?: string) => `<section class="page">${header()}
  ${photo ? `<div class="photo" style="background-image:url('${attr(photo)}')"></div>` : ''}<p class="eyebrow">${esc(eyebrow)}</p><h1>${esc(title)}</h1>${sub ? `<p class="sub-l">${esc(sub)}</p>` : ''}${tx(lead) ? `<p class="lead">${tx(lead)}</p>` : ''}
  <div class="flow-c">${body}</div>
</section>`;

  const br = doc.brief ? prioritizeBrief(doc.brief) : undefined;
  // ── Elith 受領原稿の配置 (2026-12-09・見本 21 ページの各カードへ。対応表は elith-layout.ts) ──
  // 受領原稿があれば、見本の各ページの文章は Elith の原文だけを置く (LLM の言い換えを並べない)。
  // 対応表に無い章が来たら例外 (紙面を作らない)。受領原稿が無い古い文書だけ従来の LLM 原稿で組む。
  const E: ElithPlan | null = doc.elithText?.length ? planElithLayout(doc.elithText) : null;
  // LLM が Elith 原文から番号で選んだ文 (原稿の指紋が一致するときだけ)。無ければ選ぶ欄・強調・テーマ写真・次の行動は出さない
  const sel = E ? usableSelection(doc.elithSelection, doc.elithText) : null;
  const selCat = E && sel ? sentenceById(E) : null;
  // 受領原稿の無い文書を LLM 原稿だけで組むのは、旧版処理と明示した文書だけ (正式な V2 では止める)
  if (!E && !doc.legacyLlmLayout) throw new Error('elith_source_missing: no Elith manuscript to render');
  const subsOf = (slot: Slot) => E?.bySlot.get(slot) ?? [];
  const textLen = (h: string) => h.replace(/<[^>]+>/g, '').length;
  type Blk = { html: string; half: boolean; keepNext?: boolean; group?: string };
  /** 2 列のカードは隣どうしで 1 段にする。段ごとに 1 ブロック (改ページの単位)。 */
  const rowsOf = (blks: Blk[]): string => {
    const out: string[] = [];
    for (let i = 0; i < blks.length;) {
      const b = blks[i];
      if (b.half && blks[i + 1]?.half && b.group === blks[i + 1].group) { out.push(`<div class="g2">${b.html}${blks[i + 1].html}</div>`); i += 2; }
      else { out.push(b.half ? `<div class="g2">${b.html}</div>` : `<div class="blk${b.keepNext ? ' kn' : ''}">${b.html}</div>`); i += 1; }
    }
    return out.join('');
  };
  const epage = (slot: Slot, eyebrow: string, title: string, body: string, opt: { photo?: string; cls?: string; first?: boolean } = {}) => {
    // 見本の説明行 (固定の欄名) はそのまま。その後ろに Elith の章名 (section_name) を小さく添える。
    const names = E && opt.first !== false ? sectionNames(E, slot) : '';
    const subLabel = SUB_LABEL[slot] ?? '';
    // 2026-12-10 Welltect 指摘: 大見出しは章の最初のページにだけ出し (続きのページは FIT_JS が h1 を写さない)、
    // その下に章の内容を Elith の小見出しのまま並べる (再掲 data-elc・文は作らない・2 つ以上あるときだけ)
    const heads = E && opt.first !== false && !TOC_SKIP.has(slot) ? subsOf(slot).filter((x): x is Sub & { heading: LineRef } => !!x.heading) : [];
    const toc = heads.length >= 2 ? `<div class="toc"><span class="toc-l">${esc(L.tocLabel)}</span><ol>${heads.map((x) => copyEl(x.key, x.heading, 'li')).join('')}</ol></div>` : '';
    return `<section class="page${opt.cls ? ` ${opt.cls}` : ''}" data-slot="${slot}">${header()}
  ${opt.photo ? `<div class="photo" style="background-image:url('${attr(opt.photo)}')"></div>` : ''}<p class="eyebrow">${esc(eyebrow)}</p><h1>${esc(title)}</h1>${subLabel || names ? `<p class="sub-l">${esc(subLabel)}${subLabel && names ? '<span class="elh-sep"> \uFF5C </span>' : ''}${names}</p>` : ''}${toc}
  ${body}
</section>`;
  };
  /**
   * 1 ページ分の器に全ブロックを入れる。入りきらない分は、ブラウザが実寸を測って同じ見出し・同じデザインの
   * 続きのページへ段ごと移す (FIT_JS の split。文章は 1 文字も削らない・級数は変えない)。
   */
  /** 内容の一覧を出さない章: メニュー (前半・後半で題が分かれ、品目は本文に並ぶ) と参考資料 */
  const TOC_SKIP = new Set<Slot>(['menus', 'refs']);
  const epages = (slot: Slot, eyebrow: string, title: string, blks: Blk[], opt: { photo?: string; cls?: string; pre?: string; post?: string } = {}) => {
    if (!blks.length && !opt.pre) return;
    const pre = opt.pre ? `<div class="blk">${opt.pre}</div>` : '';
    const post = opt.post ? `<div class="blk">${opt.post}</div>` : '';
    pages.push(epage(slot, eyebrow, title, `<div class="flow">${pre}${rowsOf(blks)}${post}</div>`, { photo: opt.photo, cls: opt.cls }));
  };
  // 副題: Elith 配置では見本の承認済み固定文 (個人の情報を含む見本の副題は固定の欄名のまま)
  const AS = (k: string, fallback: string) => (E ? APPROVED.sub[k] ?? fallback : fallback);
  const SUB_LABEL: Partial<Record<Slot, string>> = { diet: AS('diet', L.subDiet), summary: AS('summary', L.subSummary), findings: AS('findings', L.subFindings), food: AS('food', L.subFood), menus: L.subMenu,
    fourweek: AS('four', L.subFour), exercise: L.subEx, exercise2: AS('ex2', L.subEx2), sleep: AS('sleep', L.subSleep), alcohol: L.subAlc, health: AS('hm', L.subHm), refs: L.subRefs };
  /** 見本の要約欄に受領原稿の文を**そのまま**再掲する (data-elc = 再掲の印。全文照合の行には数えない)。 */
  /** 問診に基づく枠の出典 (問診の実施日)。 */
  const qSrc = doc.lifestyleDate ? `${jpDate(doc.lifestyleDate)}${L.questionnaire}` : '';
  const copyEl = (key: string, r: LineRef, tag: string, cls = '', text?: string) =>
    `<${tag}${cls ? ` class="${cls}"` : ''} data-elc="${attr(`${key}:${r.n}`)}">${esc(text ?? r.line.display)}</${tag}>`;
  const firstSentence = (t: string) => (t.match(/^[^\u3002]+\u3002/) ?? [t])[0];
  // 【2026-12-09 最終仕様】Elith 配置では LLM の文を置かない。見本の枠・チェック欄・記入欄はそのまま残し、
  // 中身は Elith 原稿の再掲 (data-elc) か、利用者が書き込む空欄にする (代わりの文は作らない)。
  /** 中身の無い情報カードは見出し・枠・余白ごと出さない (2026-12-09 発注者指示)。監査用の印だけ残す (表示されない) */
  const hiddenSlot = (slot: InfoSlot, status?: string) => `<!--unfilled:${slot}:${status ?? 'unsupported'}-->`;
  /** 情報表示欄: Elith 原稿の文を再掲 (info-slots.ts の規則)。当たる文が無ければ見出しだけの枠 (未充足として data-unfilled) */
  const infoCard = (title: string, slot: InfoSlot, tone: 'good' | 'warn') => {
    // 再掲 (data-elc): 原文の主たる掲載は別の場所にある欄 (表紙・別ページの原稿)
    const pk = E ? pickInfoSlot(E, slot, sel) : null;
    if (!pk || pk.status !== 'filled') return hiddenSlot(slot, pk?.status);
    return card(title, `<ul class="dots ${tone}">${pk.items.filter((it) => it.ref.line.kind === 'p' || it.ref.line.kind === 'li').map((it) => copyEl(it.key, it.ref, 'li', '', it.text)).join('')}</ul>`);
  };
  /** 主たる掲載 (data-elk): 対応表の原文をこの欄に置き、流し込みからは外す (同じ文を 2 度出さない) */
  const placedHere = new Set<string>();
  // 2026-12-16 見出し適合ルール: 見本の内容依存の欄名 (「健康管理の記録」等) は Elith の小見出しと一致を確かめられないので出さず、
  // 見出しは Elith の小見出し (無ければ章名) をそのまま使う (title = null)。
  const slotCard = (title: string | null, slot: InfoSlot, cls = 'card') => {
    const pk = E ? pickInfoSlot(E, slot, sel) : null;
    if (!pk || pk.status !== 'filled') return hiddenSlot(slot, pk?.status);
    let head = title === null ? '' : `<h3>${esc(title)}</h3>`;
    const inner = pk.subs.map((x) => {
      const refs = x.body.filter((r) => pk.refs.includes(r));
      refs.forEach((r) => placedHere.add(`${x.key}:${r.n}`));
      const rr = INFO_SLOT_RULES[slot].ref;
      const whole = !Array.isArray(rr) && rr?.paragraph === undefined && refs.length === x.body.length;
      if (whole && x.heading) placedHere.add(`${x.key}:${x.heading.n}`);
      if (title === null && !head) {
        // 小見出し 1 つを丸ごと置く欄はその小見出しを、章をまたいで置く欄は Elith の章名を見出しにする
        if (pk.subs.length === 1 && whole && x.heading) { head = lineEl(x.key, x.heading, 'h3'); return refs.map((r) => (r.line.kind === 'p' ? lineEl(x.key, r, 'p') : bodyHtml(x.key, [r]))).join(''); }
        head = `<h3 class="elsec">${esc(x.sectionName)}</h3>`;
      }
      return `${whole && x.heading ? lineEl(x.key, x.heading, 'h4', 'bk') : ''}${refs.map((r) => (r.line.kind === 'p' ? lineEl(x.key, r, 'p') : bodyHtml(x.key, [r]))).join('')}`;
    }).join('');
    return `<div class="${cls}" data-slotcard="${slot}">${head}${inner}</div>`;
  };
  const notPlaced = (key: string) => (r: LineRef) => !placedHere.has(`${key}:${r.n}`);
  /** 見本の承認済み定型のチェック項目 (どの利用者にも同じ) */
  const fixedChecks = (items: readonly string[], extra: string[] = []) =>
    `<div class="g2 checks">${items.map((t) => `<div class="ck"><span class="box"></span>${esc(t)}</div>`).join('')}${extra.map((h) => `<div class="ck"><span class="box"></span>${h}</div>`).join('')}</div>`;
  const checkItems = (items: EvidenceText[]) => (items.some((a) => a.text) ? `<div class="g2 checks">${items.filter((a) => a.text).map((a) => `<div class="ck"><span class="box"></span>${tx(a)}</div>`).join('')}</div>` : '');
  const full = (html: string): Blk => ({ html, half: false });
  const half = (html: string, group?: string): Blk => ({ html, half: true, group });
  const h2 = (x: Sub) => (x.heading ? lineEl(x.key, x.heading, 'h2') : '');
  const paras = (x: Sub, refs: LineRef[]) => refs.map((r) => (r.line.kind === 'li' || r.line.kind === 'h' ? bodyHtml(x.key, [r]) : lineEl(x.key, r, 'p', 'ebody'))).join('');

  // ── 1 表紙 + 5 つの行動 ──
  // 表紙だけページ余白 0 (@page :first)。ブラウザ印刷の日付・題名の自動ヘッダーは、最初のページの
  // 上下余白が 0 のとき印刷全体で出ない (Chromium print preview の isHeaderFooterAvailable_)。
  // そのため表紙のフッター (他のページはページ余白の帯) は紙面の中に自前で置く。
  const acts = E ? [] : m.actions.filter((a) => a.title.text);
  const romans = ['I', 'II', 'III', 'IV', 'V'];
  // Elith のアブストラクト: 段落ごとに 1 枚 (見本の行動カードの型)。写真は段落の語で選ぶ (文は変えない)。
  const absCards: string[] = [];
  if (E) {
    // テーマ (写真・見出し) は LLM が塊ごとに選んだもの (2026-12-10・語の一致で決めない)。選択が無ければ写真も見出しも付けない
    const groups = coverGroups(subsOf('cover'));
    const themeOf = (g: { id: string }) => sel?.coverThemes[g.id] ?? '';
    // 見本の 5 つの行動 (食事・身体活動・休養・飲酒・検査結果)。アブストラクトに無い行動は、受領原稿の該当章の
    // 最初の文を**そのまま再掲**して枠を埋める (data-elc。文は作らない)。該当章が無ければその枠は出さない。
    // 見本の「記録：」行 = 原稿の行動の記録項目 (テーマで対応。記録する対象だけを書いた項目で、助言は書き足さない)
    // 「記録：」の行は LLM の文だったので Elith 配置では出さない (Elith 原稿に記録項目は無い)
    const track = (th: string) => (APPROVED.coverTrack[th] ? `<p class="track">${esc(L.tracking)}${esc(APPROVED.coverTrack[th])}</p>` : '');
    const covered = new Set(groups.map((g) => themeOf(g)));
    const extra: { th: string; key: string; ref: LineRef }[] = [];
    const firstP = (x: Sub | undefined) => x?.body.find((r) => r.line.kind === 'p' || r.line.kind === 'li');
    // 塊のテーマが分からない回 (選択なし) は、同じ行動を 2 度出しかねないので再掲の枠を足さない
    if (sel && !covered.has('alcohol')) {
      const x = E.subs.find((y) => y.key === 'lifestyle' && y.heading && /\u98f2\u9152/.test(y.heading.line.display)); const r = firstP(x);
      if (x && r) extra.push({ th: 'alcohol', key: x.key, ref: r });
    }
    if (sel && !covered.has('checkup')) {
      const x = E.subs.find((y) => y.key === 'medical_visit'); const r = firstP(x);
      if (x && r) extra.push({ th: 'checkup', key: x.key, ref: r });
    }
    const total = groups.length + extra.length;
    groups.forEach((g, i) => {
      const th = themeOf(g); const ph = th ? (p[`act_${th}`] ?? p[th]) : undefined;
      const num = `<span class="num">${romans[i] ?? i + 1}</span>`;
      absCards.push(`<div class="act${total % 2 === 1 && i === total - 1 ? ' wide' : ''}${ph ? '' : ' nophoto'}">${ph ? `<div class="act-photo" style="background-image:url('${attr(ph)}')">${num}</div>` : ''}
      <div class="act-b">${ph ? '' : num}${th ? `<h3>${esc((L as Record<string, string>)[`abs_${th}`] ?? '')}</h3>` : ''}${g.refs.map((r) => (r.line.kind === 'p' ? lineEl(g.key, r, 'p', 'abs') : bodyHtml(g.key, [r]))).join('')}${track(th)}</div></div>`);
    });
    extra.forEach((e, j) => {
      const i = groups.length + j; const ph = p[`act_${e.th}`] ?? p[e.th];
      const num = `<span class="num">${romans[i] ?? i + 1}</span>`;
      absCards.push(`<div class="act${total % 2 === 1 && i === total - 1 ? ' wide' : ''}${ph ? '' : ' nophoto'}">${ph ? `<div class="act-photo" style="background-image:url('${attr(ph)}')">${num}</div>` : ''}
      <div class="act-b">${ph ? '' : num}<h3>${esc((L as Record<string, string>)[`abs_${e.th}`] ?? '')}</h3>${copyEl(e.key, e.ref, 'p', 'abs', firstSentence(e.ref.line.display))}${track(e.th)}</div></div>`);
    });
  }
  const nActs = E ? absCards.length : acts.length;
  const elithAge = doc.elithHealthAge;
  const coverAge = E && typeof elithAge === 'number' ? elithAge : pd.wellnessAge;
  const actionCards = acts.map((ac, i) => {
    const ph = p[`act_${ac.theme}`] ?? p[ac.theme];
    const num = `<span class="num">${romans[i] ?? i + 1}</span>`;
    return `
    <div class="act ${i === 4 ? 'wide' : ''}${ph ? '' : ' nophoto'}">${ph ? `<div class="act-photo" style="background-image:url('${attr(ph)}')">${num}</div>` : ''}
      <div class="act-b">${ph ? '' : num}<h3>${tx(ac.title)}</h3>${para(ac.description)}${tx(ac.tracking) ? `<p class="track">${esc(L.tracking)}${tx(ac.tracking)}</p>` : ''}</div></div>`;
  }).join('');
  pages.push(`<section class="page cover" data-slot="cover">${bannerHtml}
  <div class="cover-top"><div class="logos">${welltectImg('lg-tect big')}</div><div class="cover-tr"><span class="brandline">${esc(L.brandline)}</span>${wellfortImg('lg-fort')}</div></div>
  <h1 class="ttl">${esc(L.reportTitle)}</h1><p class="sub">${esc(L.poweredBy)}</p>
  <div class="who"><p class="name">${esc(nameDisp)}${esc(L.honorific)}</p><p class="sub2">${esc(L.subtitle)}</p></div>
  ${coverAge != null ? `<div class="band"><span class="band-l">${esc(L.wellnessAge)}</span><b>${esc(fmtNum(coverAge))}<small>${esc(L.years)}</small></b>
    <div class="band-r">${pd.age != null ? `${esc(L.realAge)} ${esc(pd.age)}${esc(L.years)}（${esc(jpDate(pd.wellnessAgeTestDate))}${esc(L.atTest)}）<br>` : ''}${esc(L.testDate)}${esc(jpDate(pd.wellnessAgeTestDate))}${pd.age != null ? `<br><span class="band-note">※${esc(NOTICES.realAge)}</span>` : ''}</div></div>` : ''}
  ${nActs ? `<p class="eyebrow">${esc(L.actionsEyebrow)}</p><h2 class="big">${esc(L.actionsHead)} <em>${nActs}</em> ${esc(L.actionsTail)}</h2>
  ${E ? `<p class="acts-intro">${esc(APPROVED.coverIntro)}${sectionNames(E, 'cover') ? `<span class="elh-sep"> \uFF5C </span>${sectionNames(E, 'cover')}` : ''}</p>` : tx(m.actionsIntro) ? `<p class="acts-intro">${tx(m.actionsIntro)}</p>` : ''}
  <div class="acts${E ? ' abs' : ''}">${E ? absCards.join('') : actionCards}</div>` : ''}
  <p class="fine">${esc(NOTICES.cover)}</p>
  <div class="cover-foot"><span></span><span data-cover-pageno>01</span></div>
</section>`);

  // ── 2 食事アドバイス要約 ──
  if (E) {
    // 見本 p2: 導入 (= 受領 §1) ／ 見直したいこと (検査 JSON の基準範囲外) ／ 食材の選び方 3 枚・4 週間 4 枚 (= 受領 §2・§4 の再掲)
    // 導入は段落ごとの段にする (1 つの塊にすると 1 ページを超える原稿で、ほぼ白紙のページが挟まる = 2026-12-16 レビュー②)
    const leadBlks: Blk[] = subsOf('diet').flatMap((x) => [
      ...(x.heading ? [{ ...full(`<div class="elead">${lineEl(x.key, x.heading, 'h2')}</div>`), keepNext: true }] : []),
      ...x.body.map((r) => full(`<div class="elead">${paras(x, [r])}</div>`))]);
    const outs = (br?.keyFindings ?? []).filter((k) => !k.supplementary).map((k) => F(k.factId)).filter((f): f is Fact => !!f);
    const focusCard = outs.length ? card(L.dietFocus, `<ul class="dots warn">${outs.map((f) => `<li>${esc(f.name)} ${esc(valueWithUnit(f))}${refLabel(f) ? `\uFF08${esc(refLabel(f))}\uFF09` : ''}</li>`).join('')}</ul><p class="muted">${esc(srcName(sourceKind(outs[0])))} ${esc(jpDate(outs[0].testDate))}</p>`) : '';
    const foodSub = subsOf('food')[0];
    const fg = foodSub ? groupsByBracket(foodSub.body).groups.slice(0, 3) : [];
    const foodCards = fg.map((g) => `<div class="card"><h3>${copyEl(foodSub!.key, g.h, 'span')}</h3>${g.body.map((r) => copyEl(foodSub!.key, r, 'p')).join('')}</div>`).join('');
    const weekSub = subsOf('fourweek').find((x) => groupsByBracket(x.body).groups.some((g) => /\u9031/.test(g.h.line.display)));
    const wg = weekSub ? groupsByBracket(weekSub.body).groups.filter((g) => /\u9031/.test(g.h.line.display)) : [];
    const weekCards = wg.map((g, i) => { const r = g.body.find((x) => x.line.kind === 'p'); return `<div class="wk"><b>${esc(L.week)} ${i + 1}</b>${r ? copyEl(weekSub!.key, r, 'span', '', firstSentence(r.line.display)) : ''}</div>`; }).join('');
    epages('diet', L.dietEyebrow, L.dietTitle, [
      ...leadBlks,
      full(`<div class="g2">${focusCard || infoCard(L.dietFocus, 'dietFocus', 'warn')}${infoCard(L.dietGood, 'dietGood', 'good')}</div>`),
      // 見出しは見本の欄名でなく、再掲した Elith の小見出し (2026-12-16 見出し適合ルール)
      ...(foodCards ? [full(`${foodSub!.heading ? copyEl(foodSub!.key, foodSub!.heading, 'h2') : ''}<div class="g3">${foodCards}</div>`)] : []),
      ...(weekCards ? [full(`${weekSub!.heading ? copyEl(weekSub!.key, weekSub!.heading, 'h2') : ''}<div class="g2 weeks">${weekCards}</div>`)] : []),
    ], { photo: p.diet, post: note(NOTICES.diet) });
  } else pages.push(page(L.dietEyebrow, L.dietTitle, m.diet.lead,
    `<div class="g2">${card(L.dietFocus, ul(m.diet.focus, 'warn'))}${card(L.dietGood, ul(m.diet.good, 'good'))}</div>
    <h2>${esc(L.foodHead)}</h2><div class="g3">${card(L.staple, para(m.diet.staple))}${card(L.main, para(m.diet.main))}${card(L.side, para(m.diet.side))}</div>
    ${m.diet.weekly.some((w) => w.text) ? `<h2>${esc(L.monthPlan)}</h2><div class="g2 weeks">${m.diet.weekly.map((w, i) => (w.text ? `<div class="wk"><b>${esc(L.week)} ${i + 1}</b><span>${tx(w)}</span></div>` : '')).join('')}</div>` : ''}
    ${note(NOTICES.diet)}`, p.diet, L.subDiet));

  // ── 3 今回の結果のポイント ──
  // タイルはプログラムが選んだ重要値 (brief.ts: 今回の健診の基準範囲外を外れの大きい順、足りなければ範囲内)。
  // LLM の引用の偶然に任せない。別の日・別の検査の値は混ぜない。
  const tileFacts = br
    ? [...br.keyFindings.filter((i) => !i.supplementary), ...br.keyFindings.filter((i) => i.supplementary), ...br.goodItems].slice(0, 4).map((i) => F(i.factId)).filter((f): f is Fact => !!f)
    : [];
  const tiles = tileFacts.map((f) => {
    const r = outOfRange(f);
    return `<div class="tile ${r === 'in' ? 'ok' : 'chk'}"><span>${esc(f.name)}</span><b>${esc(typeof f.value === 'number' ? fmtNum(f.value) : f.value)}</b><small>${esc(f.unit ?? '')}${f.unit && refLabel(f) ? ' ／ ' : ''}${esc(refLabel(f))}</small><small class="src">${esc(srcName(sourceKind(f)))} ${esc(jpDate(f.testDate))}</small></div>`;
  }).join('');
  if (E) {
    // 見本 p3: タイル (検査 JSON) ／「できていること — 継続」「改善・確認が必要」／「今月の優先行動」。
    // 中身は総評の小見出しを対応表 (info-slots.ts) のとおりに置く。対応表に無い小見出しは後ろにカードで続ける。
    const ss = subsOf('summary');
    // 2 枠は総評の文を LLM が選んで再掲 (data-elc)。総評の小見出しの全文はその下に原稿の順 (1→2→3→…) で載せる (2026-12-10)
    const keepC = infoCard(L.strengths, 'summaryKeep', 'good');
    const checkC = infoCard(L.improvements, 'summaryCheck', 'warn');
    const pri = pickInfoSlot(E, 'summaryPriority');
    let priHtml = hiddenSlot('summaryPriority', pri.status);
    if (pri.status === 'filled') {
      const x = pri.subs[0];
      x.body.forEach((r) => placedHere.add(`${x.key}:${r.n}`));
      if (x.heading) placedHere.add(`${x.key}:${x.heading.n}`);
      // 2026-12-16 見出し適合ルール: 見本の「今月の優先行動」は出さず Elith の小見出しを見出しに。ほかの小見出しと同じ 2 列のカード (強調の枠)
      priHtml = `<div class="card pri" data-slotcard="summaryPriority">${x.heading ? lineEl(x.key, x.heading, 'h3') : ''}${bodyHtml(x.key, x.body)}</div>`;
    }
    const restS = ss.filter((x) => !(x.heading && placedHere.has(`${x.key}:${x.heading.n}`)));
    // 総評の小見出しは原稿の順のまま、優先行動の枠より前のものは前に・後のものは後に置く
    const priN = pri.status === 'filled' ? ((pri.subs[0].heading ?? pri.subs[0].body[0])?.n ?? Infinity) : Infinity;
    const firstN = (x: Sub) => (x.heading ?? x.body[0])?.n ?? 0;
    epages('summary', L.summaryEyebrow, L.summaryTitle, [full(`<div class="g2">${keepC}${checkC}</div>`), ...restS.filter((x) => firstN(x) < priN).map((x) => half(subCard(x), 'ss')), pri.status === 'filled' ? half(priHtml, 'ss') : full(priHtml), ...restS.filter((x) => firstN(x) > priN).map((x) => half(subCard(x), 'ss'))],
      { pre: tiles ? `<div class="tiles">${tiles}</div>` : '' });
  } else pages.push(page(L.summaryEyebrow, L.summaryTitle, m.summary.lead,
    `${tiles ? `<div class="tiles">${tiles}</div>` : ''}
    <div class="g2">${card(L.strengths, ul(m.summary.strengths, 'good'))}${card(L.improvements, ul(m.summary.improvements, 'warn'))}</div>
    ${tx(m.summary.priority) ? `<div class="note strong"><b>${esc(L.priority)}</b>${tx(m.summary.priority)}</div>` : ''}`, undefined, L.subSummary));

  // ── 4 AI 疾病予測 ──
  const ai = doc.aiPredictions.slice(0, 5).map((x) => F(x.tenYearFactId)).filter((f): f is Fact => !!f);
  if (ai.length) {
    pages.push(page(`${L.aiEyebrow} · ${dotDate(doc.aiPredictionDate)}`, L.aiTitle, null,
      `<div class="g2">${card(L.howToRead, `<p>${esc(NOTICES.aiPrediction)}</p>`)}${E ? card(L.aiThisTimeHead, `<p>${esc(tplAiThisTime(jpDate(doc.aiPredictionDate), ai.length))}</p>`) : m.aiPrediction ? card(L.thisTime, para(m.aiPrediction.commentary)) : ''}</div>
      <h2>${esc(L.aiTop)}${ai.length}${esc(L.items)}</h2>
      ${charts('ai').length ? chartHtml('ai') : bars(ai.map((f) => ({ label: f.name, value: Number(f.value), display: `${fmtNum(Number(f.value))}%`,
        sub: `${L.fiveYear} ${f.attrs?.five_year ?? '—'} ／ ${L.relRisk} ${f.attrs?.relative_risk ?? '—'}${L.times}` })))}
      ${E ? `<div class="kv2">${ai.map((f) => `<div><b>${esc(f.name)}</b><span>${esc(L.y5)} ${esc(String(f.attrs?.five_year ?? '\u2014'))} \uFF0F ${esc(L.y10)} ${esc(fmtNum(Number(f.value)))}%</span></div>`).join('')}</div>` : ''}
      ${E ? `<div class="note strong"><b>${esc(L.aiPositionHead)}</b>${esc(NOTICES.aiRanking)}${esc(APPROVED.aiPositionTail)}</div>` : note(NOTICES.aiRanking)}${E ? note(APPROVED.aiNote) : ''}`, undefined, AS('ai', L.subAi)));
  }

  // ── 5 遺伝子 ──
  const gn = doc.geneticRisks.slice(0, 5).map((x) => ({ x, f: F(x.ratioFactId) })).filter((y): y is { x: typeof doc.geneticRisks[number]; f: Fact } => !!y.f);
  const gHeld = doc.audit.reviewFlags.some((r) => r.code === 'genetic_duplicate_conflict');
  if (gn.length) {
    pages.push(page(`${L.geneticEyebrow} · ${dotDate(doc.geneticTestDate)}`, L.geneticTitle, null,
      `<div class="g2">${card(E ? L.genWhat : L.howToRead, `<p>${esc(NOTICES.genetic)}</p>`)}${E ? card(L.genResult, `<p>${esc(tplGeneticResult(jpDate(doc.geneticTestDate), gn.length, gn.every(({ x }) => !!x.category)))}</p>`) : m.genetic ? card(L.thisTime, para(m.genetic.commentary)) : ''}</div>
      <h2>${esc(L.geneticTop)}${gn.length}${esc(L.count)}</h2>
      ${charts('genetic').length ? chartHtml('genetic') : bars(gn.map(({ x, f }) => ({ label: f.name, value: Number(f.value), display: `${fmtNum(Number(f.value))}${L.times}`,
        sub: [x.category ? `${L.category}${x.category}` : '', x.incidence ? `${L.incidence} ${x.incidence}` : ''].filter(Boolean).join(' ／ ') })))}
      ${E ? `<div class="kv2">${gn.map(({ x, f }) => `<div><b>${esc(f.name)}</b><span>${esc(fmtNum(Number(f.value)))}${esc(L.times)}${x.incidence ? ` \uFF0F ${esc(x.incidence)}` : ''}</span></div>`).join('')}</div>` : ''}
      ${gHeld ? (E ? `<div class="note warm"><b>${esc(L.geneticImportantHead)}</b>${esc(NOTICES.geneticHeld)}</div>` : note(NOTICES.geneticHeld, 'warm')) : ''}
      ${note(E ? APPROVED.geneticRanking : NOTICES.geneticRanking)}`, undefined, AS('genetic', L.subGenetic)));
  }

  // ── 6 気になる数値と次の行動 ──
  // 並びはプログラムの優先度 (brief.prioritizeBrief)。系統に属さない所見 (視力など) は補足として後ろに小さく置く。
  // 値・文章は 1 つも削らない (配置だけ)。基準範囲のグラフは主要所見の直後 (同じページに収める)。
  const fgroups = br?.findingGroups ?? [];
  const groupOf = (c: { factIds: string[] }) => fgroups.findIndex((g) => g.outOfRange.some((x) => c.factIds.includes(x.factId)));
  const gix = (c: { factIds: string[] }) => { const i = groupOf(c); return i < 0 ? 99 : i; };
  const isSupp = (c: { factIds: string[] }) => { const g = fgroups[groupOf(c)]; return !!g && g.outOfRange.every((x) => x.supplementary); };
  const finds = m.findings.filter((c) => c.area.text).map((c, i) => ({ c, i }))
    .sort((a, b) => gix(a.c) - gix(b.c) || a.i - b.i).map((x) => x.c);
  if (E) {
    const prio = new Map((br?.keyFindings ?? []).map((k, i) => [k.factId, k.supplementary ? 100 + i : i]));
    const hiHtml = charts('health_index').map((c) => ({ ...c, items: [...c.items].sort((a, b) => (prio.get(a.factId) ?? 50) - (prio.get(b.factId) ?? 50)) })).map((c) => chartOne(c)).join('');
    const fs = subsOf('findings');
    // 見本 p6: 系統ごとのカード = 確認バッジ・検査値の行・基準 (検査 JSON) ＋ 説明 (受領原稿) ＋ 次の行動欄 (受領の「医療受診の目安」への案内)
    const norm = (t: string) => t.replace(/[\s\-\u2010-\u2015\u30FC()\uFF08\uFF09]/g, '').toLowerCase();
    const curFacts = doc.facts.filter((f) => sourceKind(f) === 'HealthCheckupData' && f.testDate === pd.checkupDate && typeof f.value === 'number');
    const cardF = (x: Sub) => {
      const t = norm([x.heading, ...x.body].filter((r): r is LineRef => !!r).map((r) => r.line.display).join(''));
      const fs2 = curFacts.filter((f) => t.includes(norm(f.name)));
      const out = fs2.some((f) => { const o = outOfRange(f); return o === 'high' || o === 'low'; });
      // 次の行動 = 受領「医療受診の目安」から LLM がこの系統について選んだ 1 文 (原文のまま再掲・作らない・2026-12-10)。
      // 基準範囲外の値がある系統だけに出す (値の判定は検査 JSON の基準範囲)
      const nid = out && x.heading ? sel?.nextActions[`${x.key}:${x.heading.n}`] : null;
      const nc = nid ? selCat?.get(nid) : undefined;
      const nextHit = nc && nc.key === 'medical_visit' ? { key: nc.key, r: nc.ref, t: nc.text } : null;
      return `<div class="card find">${out ? `<span class="badge">${esc(L.check)}</span>` : ''}${x.heading ? lineEl(x.key, x.heading, 'h3') : ''}
        ${fs2.length ? `<p class="fv">${esc(fs2.map((f) => `${f.name} ${valueWithUnit(f)}`).join('\u3001'))}</p><p class="muted">${esc([`${srcName('HealthCheckupData')} ${jpDate(pd.checkupDate)}`, ...fs2.map((f) => refLabel(f)).filter(Boolean)].join('\uFF0F'))}</p>` : ''}
        ${bodyHtml(x.key, x.body)}${nextHit ? `<p class="next">${esc(L.nextSee)}${copyEl(nextHit.key, nextHit.r, 'span', '', nextHit.t)}</p>` : ''}</div>`;
    };
    if (fs.length) epages('findings', L.findingsEyebrow, L.findingsTitle, fs.map((x) => (x.heading ? half(cardF(x)) : full(paras(x, x.body)))),
      { cls: 'findings', post: `${hiHtml ? `<div class="hi">${hiHtml}</div>` : ''}${note(NOTICES.findings)}` });
  } else if (finds.length) {
    const cardOf = (c: typeof finds[number], supp: boolean) => {
      const fs = c.factIds.map((id) => F(id)).filter((f): f is Fact => !!f);
      return `<div class="card find${supp ? ' supp' : ''}">${supp ? '' : `<span class="badge">${esc(L.check)}</span>`}<h3>${tx(c.area)}</h3>
        <p class="fv">${esc(fs.map((f) => `${f.name} ${valueWithUnit(f)}`).join('、'))}</p>
        <p class="muted">${esc(fs.map((f) => refLabel(f)).filter(Boolean).join('／'))}</p>
        ${para(c.explanation)}${tx(c.nextAction) ? `<p class="next">${tx(c.nextAction)}</p>` : ''}</div>`;
    };
    const main = finds.filter((c) => !isSupp(c)), supp = finds.filter((c) => isSupp(c));
    // グラフの項目は主要所見と同じ優先順に並べ替えるだけ (項目・値は保存済みの設計のまま)
    const prio = new Map((br?.keyFindings ?? []).map((k, i) => [k.factId, k.supplementary ? 100 + i : i]));
    const hiCharts = charts('health_index').map((c) => ({ ...c, items: [...c.items].sort((a, b) => (prio.get(a.factId) ?? 50) - (prio.get(b.factId) ?? 50)) }));
    const hiHtml = hiCharts.map((c) => chartOne(c)).join('');
    pages.push(page(L.findingsEyebrow, L.findingsTitle, null,
      // 補足は主要所見と同じ格子の後ろに小さく置く (主要が奇数のとき空いた枠を埋め、次のページへこぼさない)
      `<div class="g2 finds">${main.map((c) => cardOf(c, false)).join('')}${supp.map((c) => cardOf(c, true)).join('')}</div>${hiHtml ? `<div class="hi">${hiHtml}</div>` : ''}${note(NOTICES.findings)}`,
      undefined, L.subFindings).replace('<section class="page">', '<section class="page findings">'));
  }

  // ── 7 推移 ──
  // 系列は重要所見と同じ項目・同じ系統を優先 (visuals.orderedTrendSeries)。同じ検査種別の系列だけ。
  const series = orderedTrendSeries(doc).filter((t) => t.kind === 'BloodTestData').slice(0, 4);
  // 保存済みの LLM 設計があればそれを使い、無い系列は事実だけで組む既定のグラフ (題は欄名＋項目名)
  const trendCharts = !doc.visuals ? [] : series.map((t) => {
    const stored = charts('trend').find((c) => c.items.some((it) => t.points.some((pt) => pt.factId === it.factId)));
    if (stored) return stored;
    const pc = programTrendChart(doc, t.name, t.kind);
    return pc ? { ...pc, title: `${L.bloodTest}${t.name}` } : null;
  }).filter((c): c is ChartSpec => !!c);
  // 推移の隣に、今回の健診の範囲外の値を出どころ・日付つきで置く (見本 p7。系列は混ぜず別の箱)
  const kf = (br?.keyFindings ?? []).map((i) => F(i.factId)).filter((f): f is Fact => !!f);
  const keyVals = kf.length ? `<div class="card"><h3>${esc(L.keyCheckupValues)}</h3><p class="muted">${esc(srcName('HealthCheckupData'))} ${esc(jpDate(kf[0].testDate))}</p>
    <ul class="dots warn">${kf.map((f) => `<li>${esc(f.name)} ${esc(valueWithUnit(f))}${refLabel(f) ? `（${esc(refLabel(f))}）` : ''}</li>`).join('')}</ul></div>` : '';
  // 見本 p7「数字を比較するときの注意」: 見本の行の骨に事実 (検査の種別・健診の月・項目名) を差し込む。条件に当たる行だけ
  const cmpItems = [
    series.length ? tplSameSeries(srcName(series[0].kind)) : '',
    kf.length && kf[0].testDate && !series.some((t) => t.points.some((pt) => pt.date === kf[0].testDate)) ? tplSeparateCheckup(Number(kf[0].testDate.slice(5, 7))) : '',
    ...kf.filter((f) => series.some((t) => t.name === f.name && (t.unit ?? '') !== (f.unit ?? ''))).map((f) => tplUnitDiffers(f.name)),
  ].filter(Boolean);
  const compareCard = cmpItems.length ? card(L.compareNote, `<ul class="dots good">${cmpItems.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>`) : '';
  if (series.length) {
    const box = series.map((s) => {
      const max = Math.max(...s.points.map((x) => x.value)) || 1;
      return card(`${L.bloodTest}${s.name}（${L.pastTimes}${s.points.length}${L.times2}）`, `<div class="trend">${s.points.map((x) => `
        <div class="tr"><span>${esc(slashDate(x.date))}</span><span class="track sm"><span class="fill" style="width:${Math.round((x.value / max) * 100)}%"></span></span><b>${esc(fmtNum(x.value))} ${esc(s.unit)}</b></div>`).join('')}</div>`);
    }).join('');
    pages.push(page(L.trendEyebrow, L.trendTitle, null,
      `${trendCharts.length ? `<div class="charts2">${trendCharts.map((c) => chartOne(c)).join('')}</div>` : `<div class="g2">${box}</div>`}
      <div class="g2">${keyVals}${E ? compareCard : card(L.howToCompare, ul(m.trends.commentary, 'good'))}</div>${note(NOTICES.trend)}`, undefined, AS('trend', L.subTrend)));
  }

  // ── 8 食材の選び方 ──
  const fc = m.diet.foodChoices.filter((r) => r.text.text);
  if (E) {
    const blks: Blk[] = [];
    for (const x of subsOf('food')) {
      const { head, groups } = groupsByBracket(x.body);
      blks.push(full(`${h2(x)}${paras(x, head)}`));
      groups.forEach((g, i) => blks.push(full(`<div class="rows"><div class="row"><span class="rn">${String(i + 1).padStart(2, '0')}</span>${lineEl(x.key, g.h, 'b')}<span>${paras(x, g.body)}</span></div></div>`)));
    }
    blks.push(full(`<div class="g2">${infoCard(L.foodHave, 'foodHave', 'good')}${infoCard(L.foodTry, 'foodTry', 'warn')}</div>`));
    if (blks.length) epages('food', L.foodEyebrow, L.foodTitle, blks, { photo: p.food, post: note(NOTICES.diet) });
  } else pages.push(page(L.foodEyebrow, L.foodTitle, null,
    `${fc.length ? `<div class="rows">${fc.map((r, i) => `<div class="row"><span class="rn">${String(i + 1).padStart(2, '0')}</span><b>${tx(r.category)}</b><span>${tx(r.text)}</span></div>`).join('')}</div>` : ''}
    ${(m.diet.foodKeep ?? []).some((t) => t.text) || (m.diet.foodTry ?? []).some((t) => t.text) ? `<div class="g2">${card(L.exGood, ul(m.diet.foodKeep ?? [], 'good'))}${card(L.exImprove, ul(m.diet.foodTry ?? [], 'warn'))}</div>` : ''}
    ${note(NOTICES.diet)}`, p.food, L.subFood));

  // ── 9-10 メニュー例 (LLM が書いた件数だけ。固定の献立は使わない) ──
  if (E) {
    // カテゴリの行は最初の 1 品に付け、同じカテゴリの続く品には同じ語を表示だけ添える (見本の型・行は数えない)
    const items: { html: string; menu: boolean }[] = [];
    for (const x of subsOf('menus')) {
      if (x.heading) items.push({ html: lineEl(x.key, x.heading, 'h2'), menu: false });
      let cat: { r: LineRef; shown: boolean } | null = null;
      for (const r of x.body) {
        if (r.line.kind === 'h' && r.line.level === 7) { cat = { r, shown: false }; continue; }
        if (r.line.kind === 'li') {
          const c = !cat ? '<span class="cat"></span>' : cat.shown ? `<span class="cat" aria-hidden="true">${esc(cat.r.line.display)}</span>` : lineEl(x.key, cat.r, 'span', 'cat');
          if (cat) cat.shown = true;
          items.push({ html: `<div class="menu">${c}${termLine(x.key, r, 'div', 'mi', 'b', 'p') ?? lineEl(x.key, r, 'div', 'mi')}</div>`, menu: true });
          continue;
        }
        if (cat && !cat.shown) { items.push({ html: `<div class="menus-cat">${lineEl(x.key, cat.r, 'span', 'cat')}</div>`, menu: false }); cat.shown = true; }
        items.push({ html: bodyHtml(x.key, [r]), menu: false });
      }
      if (cat && !cat.shown) items.push({ html: `<div class="menus-cat">${lineEl(x.key, cat.r, 'span', 'cat')}</div>`, menu: false });
    }
    const nMenu = items.filter((i) => i.menu).length;
    // 見本どおり前半・後半に分ける (品数の半分で区切る)。1 ページに入らなければ同じ型で続ける。
    let seen = 0; const front: string[] = []; const back: string[] = [];
    for (const it of items) { (seen < Math.ceil(nMenu / 2) || !nMenu ? front : back).push(it.html); if (it.menu) seen++; }
    [front, back].filter((x) => x.length).forEach((part, i, arr) => {
      const blks = part.map((h) => (h.startsWith('<div class="menu">') ? full(`<div class="menus">${h}</div>`) : { ...full(h), keepNext: h.startsWith('<h2') }));
      epages('menus', `${L.menuEyebrow} · ${nMenu}`, arr.length > 1 ? (i === 0 ? L.menuTitleFront : L.menuTitleBack) : L.menuTitle, blks);
    });
  }
  const menus = E ? [] : m.diet.menus.filter((x) => x.name.text);
  const half0 = Math.ceil(menus.length / 2);
  [menus.slice(0, half0), menus.slice(half0)].filter((ms) => ms.length).forEach((ms, i, arr) => {
    pages.push(page(`${L.menuEyebrow} · ${menus.length}`, arr.length > 1 ? (i === 0 ? L.menuTitleFront : L.menuTitleBack) : L.menuTitle, null,
      `<div class="menus">${ms.map((x) => `<div class="menu"><span class="cat">${tx(x.category)}</span><div><b>${tx(x.name)}</b>${para(x.description)}</div></div>`).join('')}</div>`, undefined, L.subMenu));
  });

  // ── 11 4 週間 ──
  if (E) {
    const isWeek = (r: LineRef) => /\u7b2c\s*[0-9\uFF10-\uFF19]+\s*\u9031|week/i.test(r.line.display);
    const blks: Blk[] = [];
    for (const x of subsOf('fourweek')) {
      const { head, groups } = groupsByBracket(x.body);
      if (groups.length && groups.every((g) => isWeek(g.h))) {
        blks.push(full(`${h2(x)}${paras(x, head)}`));
        groups.forEach((g, i) => blks.push(full(`<div class="w4"><span>W${i + 1}</span><div>${lineEl(x.key, g.h, 'b')}${paras(x, g.body)}</div></div>`)));
      } else blks.push(full(subCard(x)));
    }
    if (blks.length) epages('fourweek', L.fourEyebrow, L.fourTitle, [...blks, full(`<h2>${esc(L.fourChecks)}</h2>${fixedChecks(APPROVED.fourChecks)}`)]);
  } else pages.push(page(L.fourEyebrow, L.fourTitle, null,
    `${m.diet.fourWeek.map((w, i) => (w.text ? `<div class="w4"><span>W${i + 1}</span><div>${weekLabelled(w.text) ? '' : `<b>${esc(L.weekN)}${i + 1}${esc(L.weekS)}</b>`}<p>${tx(w)}</p></div></div>` : '')).join('')}
    ${card(L.convenience, ul(m.diet.convenience, 'good'))}
    ${(m.diet.fourWeekChecks ?? []).some((a) => a.text) ? `<h2>${esc(L.fourChecks)}</h2><div class="g2 checks">${m.diet.fourWeekChecks.filter((a) => a.text).map((a) => `<div class="ck"><span class="box"></span>${tx(a)}</div>`).join('')}</div>` : ''}`, undefined, L.subFour));

  // ── 12-13 運動 ──
  const activities = m.exercise.activities.filter((a) => a.name.text);
  const groups = [...new Set(activities.map((a) => a.group.text))];
  if (E) {
    // 見本 p12: 2 枚のカード (受領 §1 の段落) ／ 種目の帯 (受領 §2〜4 の見出しと種目名の再掲)
    // 「既にできていること」「改善したいこと」は運動 §1 の段落を対応表どおりに置く (info-slots.ts)。残りの段落はカードで続ける
    const exFrames = `<div class="g2">${infoCard(L.exGood, 'exGood', 'good')}${infoCard(L.exImprove, 'exImprove', 'warn')}</div>`;
    const ex1: Blk[] = subsOf('exercise').flatMap((x, i) => [
      ...(x.heading ? [{ ...full(lineEl(x.key, x.heading, 'h2')), keepNext: true }] : []),
      ...(i === 0 ? [full(exFrames)] : []),
      ...x.body.filter(notPlaced(x.key)).map((r) => half(`<div class="card">${r.line.kind === 'p' ? lineEl(x.key, r, 'p') : bodyHtml(x.key, [r])}</div>`, x.key))]);
    const strips = subsOf('exercise2').filter((x) => x.heading && x.body.some((r) => r.line.kind === 'li')).map((x) => {
      const names = x.body.filter((r) => r.line.kind === 'li').map((r) => (bodyOf(r.line).match(/^\*\*(.+?)\*\*/) ?? [])[1]).filter((n): n is string => !!n);
      return `<div class="strip">${copyEl(x.key, x.heading!, 'b')}<span data-elc="${attr(`${x.key}:names`)}">${esc(names.map((n) => n.replace(/\*\*/g, '')).join('\uFF0F'))}</span></div>`;
    }).join('');
    epages('exercise', L.exEyebrow, L.exTitle, [...ex1, ...(strips ? [full(`<div class="strips">${strips}</div>`)] : [])], { photo: p.exercise, post: note(NOTICES.exercise) });
    const blks: Blk[] = [];
    for (const x of subsOf('exercise2')) {
      const terms = x.body.filter((r) => r.line.kind === 'li');
      if (!terms.length) { blks.push(full(subCard(x))); continue; }
      blks.push({ ...full(h2(x)), keepNext: true });
      let ord = 0;
      for (const r of x.body) {
        if (r.line.kind === 'li') {
          // 2 列の読む順が分かるよう、原稿の順の通し番号を表示だけで添える (data-ord・文字は変えない) (2026-12-16 レビュー⑤)
          const t = termLine(x.key, r, 'div', 'card ex', 'h3', 'p', '<span class="box r"></span>')?.replace('class="card ex"', `class="card ex" data-ord="${++ord}"`);
          blks.push(t ? half(t, x.key) : full(bodyHtml(x.key, [r])));
        } else blks.push(full(paras(x, [r])));
      }
    }
    if (blks.length) epages('exercise2', L.exEyebrow2, L.exTitle2, blks);
  } else pages.push(page(L.exEyebrow, L.exTitle, m.exercise.lead,
    `<div class="g2">${card(L.exGood, ul(m.exercise.good, 'good'))}${card(L.exImprove, ul(m.exercise.improve, 'warn'))}</div>
    <div class="strips">${groups.map((g) => `<div class="strip"><b>${esc(g)}</b><span>${esc(activities.filter((a) => a.group.text === g).map((a) => a.name.text).join('／'))}</span></div>`).join('')}</div>
    ${note(NOTICES.exercise)}`, p.exercise, L.subEx));
  if (!E && activities.length) {
    pages.push(page(L.exEyebrow2, L.exTitle2, null,
      `<div class="g2">${activities.map((a) => `<div class="card ex"><span class="box r"></span><h3>${tx(a.name)}</h3>${para(a.description)}</div>`).join('')}</div>`, undefined, L.subEx2));
  }

  // ── 14 睡眠 ──
  const sleepFacts = br ? br.lifestyle.filter((a) => a.theme === 'sleep' || a.theme === 'stress')
    : doc.lifestyle.filter((l) => /\u7761\u7720|\u7720|\u30b9\u30c8\u30ec\u30b9/.test(l.question));
  /** 【小見出し】が 2 つ以上ある小節は、【】ごとのカードを 2 列で並べる (見本の型)。最後の箇条書きの後の段落は小節の結び。 */
  const bracketBlocks = (x: Sub): Blk[] => {
    const { head, groups } = groupsByBracket(x.body);
    if (groups.length < 2) return [full(subCard(x))];
    const last = groups[groups.length - 1];
    const li = last.body.map((r) => r.line.kind).lastIndexOf('li');
    const tail = li >= 0 ? last.body.slice(li + 1) : [];
    if (tail.length) last.body = last.body.slice(0, li + 1);
    return [full(`${h2(x)}${paras(x, head)}`), ...groups.map((g) => half(`<div class="card">${lineEl(x.key, g.h, 'h3')}${bodyHtml(x.key, g.body)}</div>`)), ...(tail.length ? [full(paras(x, tail))] : [])];
  };
  if (E) {
    const tilesS = sleepFacts.length ? `<div class="tiles">${sleepFacts.slice(0, 3).map((l) => `<div class="tile ok"><span>${esc(l.question)}</span><b class="sm">${esc(l.answer)}</b><small>${esc(jpDate(doc.lifestyleDate))}${esc(L.questionnaire)}</small></div>`).join('')}</div>` : '';
    epages('sleep', L.sleepEyebrow, L.sleepTitle, [full(`<div class="g2">${infoCard(L.sleepKeep, 'sleepKeep', 'good')}${infoCard(L.sleepImprove, 'sleepImprove', 'warn')}</div>`), ...subsOf('sleep').flatMap(bracketBlocks), full(`<h2>${esc(L.sleepActions)}</h2>${fixedChecks(APPROVED.sleepChecks)}`)], { photo: p.sleep, pre: tilesS, post: note(NOTICES.lifestyleSelfReport) });
  } else pages.push(page(L.sleepEyebrow, L.sleepTitle, m.sleep.lead,
    `${sleepFacts.length ? `<div class="tiles">${sleepFacts.slice(0, 3).map((l) => `<div class="tile ok"><span>${esc(l.question)}</span><b class="sm">${esc(l.answer)}</b><small>${esc(jpDate(doc.lifestyleDate))}${esc(L.questionnaire)}</small></div>`).join('')}</div>` : ''}
    <div class="g2">${card(L.sleepKeep, ul(m.sleep.keep, 'good'))}${card(L.sleepImprove, ul(m.sleep.improve, 'warn'))}</div>
    ${(m.sleep.actions ?? []).some((a) => a.text) ? `<h2>${esc(L.sleepActions)}</h2><div class="g2 checks">${m.sleep.actions.filter((a) => a.text).map((a) => `<div class="ck"><span class="box"></span>${tx(a)}</div>`).join('')}</div>` : ''}
    ${note(NOTICES.lifestyleSelfReport)}`, p.sleep, L.subSleep));

  // ── 15 飲酒・喫煙 ──
  const qa = (re: RegExp) => doc.lifestyle.filter((l) => re.test(l.question)).map((l) => `<li>${esc(l.question)}：${esc(l.answer)}</li>`).join('');
  const alc = qa(/\u98f2\u9152|\u304a\u9152|\u30a2\u30eb\u30b3\u30fc\u30eb|\u9152/);
  const smk = qa(/\u55ab\u7159|\u305f\u3070\u3053|\u30bf\u30d0\u30b3/);
  if (E) {
    const rec = alc || smk ? `<div class="g2">${alc ? card(L.alcRecord, `<ul class="dots warn">${alc}</ul>`) : ''}${smk ? card(L.smkRecord, `<ul class="dots good">${smk}</ul>`) : ''}</div>` : '';
    const blks = subsOf('alcohol').map((x) => (x.heading ? half(subCard(x), x.key) : full(paras(x, x.body))));
    // 4 つ目は見本の喫煙の行動。個人で変わるので Elith「喫煙習慣」の【行動提案】の最初の文を再掲する (無ければ出さない)
    const smkSub = E.subs.find((y) => y.key === 'lifestyle' && y.heading && /\u55ab\u7159/.test(y.heading.line.display));
    const smkG = smkSub ? groupsByBracket(smkSub.body).groups.find((g) => /\u884c\u52d5\u63d0\u6848/.test(g.h.line.display)) : undefined;
    const smkR = smkG?.body.find((r) => r.line.kind === 'p');
    const smkAct = smkSub && smkR ? [copyEl(smkSub.key, smkR, 'span', '', firstSentence(smkR.line.display))] : [];
    epages('alcohol', L.alcEyebrow, L.alcTitle, [...blks, full(`<h2>${esc(L.alcActions)}</h2>${fixedChecks(APPROVED.alcChecks, smkAct)}`)], { photo: p.alcohol, pre: rec });
  } else pages.push(page(L.alcEyebrow, L.alcTitle, m.alcoholSmoking.commentary,
    `<div class="g2">${alc ? card(L.alcRecord, `<ul class="dots warn">${alc}</ul>`) : ''}${smk ? card(L.smkRecord, `<ul class="dots good">${smk}</ul>`) : ''}</div>
    ${m.alcoholSmoking.actions.some((a) => a.text) ? `<h2>${esc(L.alcActions)}</h2><div class="g2 checks">${m.alcoholSmoking.actions.filter((a) => a.text).map((a) => `<div class="ck"><span class="box"></span>${tx(a)}</div>`).join('')}</div>` : ''}`, p.alcohol, L.subAlc));

  // ── 16 医療相談・健康管理 ──
  const labActs = finds.filter((c) => c.nextAction.text);
  if (E) {
    // 見本 p16: 健康管理の記録 (受領 生活習慣§6) ｜ 栄養・水分の確認 (受領 栄養素) ／ 検査値と対応する行動の行 (受領 医療受診の目安) ／ 持参するもの
    const hs = subsOf('health');
    const mgmt = hs.filter((x) => x.key === 'lifestyle');
    const nut = hs.filter((x) => x.key === 'nutrients');
    const med = hs.filter((x) => x.key === 'medical_visit');
    const others = hs.filter((x) => !['lifestyle', 'nutrients', 'medical_visit'].includes(x.key));
    const blksH: Blk[] = [
      // 見本 p16 の 2 枚のカード (欄名は見本どおり)。中身は対応表 (info-slots.ts) の小見出し
      half(slotCard(null, 'hmRecords'), 'hm'), half(slotCard(null, 'hmNutrition'), 'hm'),
      ...mgmt.filter((x) => !(x.heading && placedHere.has(`${x.key}:${x.heading.n}`))).map((x) => full(subCard(x))),
      ...nut.filter((x) => !x.body.every((r) => placedHere.has(`${x.key}:${r.n}`))).map((x) => full(subCard(x))),
      // 見本の「検査値と対応する行動」は内容依存の欄名 (中身は Elith「医療受診の目安」) なので出さず、Elith の章名を見出しにする。
      // 4 項目は気になる数値・結果のポイントと同じ 2 列のカード (番号は Elith の小見出しのまま・原稿順) (2026-12-16 レビュー⑤⑥)
      ...(med.length ? [{ ...full(`<h2 class="elsec">${esc(med[0].sectionName)}</h2>`), keepNext: true }, ...med.map((x) => (x.heading ? half(subCard(x), 'mv') : full(paras(x, x.body))))] : []),
      ...others.map((x) => full(subCard(x))),
    ];
    const lastBlood = doc.facts.filter((f) => sourceKind(f) === 'BloodTestData' && f.testDate).map((f) => f.testDate!).sort().pop() ?? null;
    const bring = [pd.checkupDate ? tplBring(jpDate(pd.checkupDate), srcName('HealthCheckupData')) : '', lastBlood ? tplBring(jpDate(lastBlood), srcName('BloodTestData')) : ''].filter(Boolean);
    blksH.push(full(`<h2>${esc(L.hmBring)}</h2>${fixedChecks([...bring, ...APPROVED.bringChecks])}`));
    if (blksH.length) epages('health', L.hmEyebrow, L.hmTitle, blksH, { photo: p.checkup, post: note(NOTICES.healthManagement) });
  } else pages.push(page(L.hmEyebrow, L.hmTitle, null,
    `<div class="g2">${card(L.hmRecords, ul(m.healthManagement.records, 'good'))}${card(L.hmNutrition, ul(m.healthManagement.nutrition, 'good'))}</div>
    ${labActs.length ? `<h2>${esc(L.hmLabActions)}</h2><div class="rows">${labActs.map((c) => `<div class="row"><b class="teal">${tx(c.area)}</b><span>${tx(c.nextAction)}</span></div>`).join('')}</div>` : ''}
    ${m.healthManagement.bring.some((x) => x.text) ? `<h2>${esc(L.hmBring)}</h2><div class="g2 checks">${m.healthManagement.bring.filter((x) => x.text).map((x) => `<div class="ck"><span class="box"></span>${tx(x)}</div>`).join('')}</div>` : ''}
    ${note(NOTICES.healthManagement)}`, p.checkup, L.subHm));

  // ── 17-19 チェックシート ・ 20 振り返り ──
  if (E) {
    // 行動チェックシート (見本 p17〜19): 食事・生活管理の行は見本の承認済み定型項目、運動の行は Elith の種目名の再掲 (data-elc)。
    // 曜日・チェック欄・メモ欄・注記は見本の固定要素。
    const exRows = subsOf('exercise2').flatMap((x) => x.body.filter((r) => r.line.kind === 'li').map((r) => {
      const n = (bodyOf(r.line).match(/^\*\*(.+?)\*\*/) ?? [])[1];
      return n ? copyEl(x.key, r, 'span', '', n.replace(/\*\*/g, '')) : '';
    }).filter(Boolean));
    const sheet = (rows: string[]) => `<table class="check"><thead><tr><th>${esc(L.actionItem)}</th>${WEEKDAYS.map((d) => `<th>${d}</th>`).join('')}</tr></thead>
<tbody>${(rows.length ? rows : Array.from({ length: 6 }, () => '')).map((c) => `<tr><td>${c}</td>${WEEKDAYS.map(() => '<td><span class="box"></span></td>').join('')}</tr>`).join('')}</tbody></table>`;
    const memo = (title: string, items: readonly string[], wide: string) => `<h2>${esc(title)}</h2><div class="card memo"><div class="g2">${items.map((t) => `<p>${esc(t)}</p>`).join('')}</div><p>${esc(wide)}<span class="uline"></span></p></div>`;
    pages.push(page(L.sheetEyebrow, L.sheetDiet, null,
      `${sheet(APPROVED.sheetDiet.map((t) => esc(t)))}<h2>${esc(L.sheetDietReview)}</h2>${sheet(APPROVED.sheetDietReview.map((t) => esc(t)))}${note(APPROVED.sheetDietNote)}`, undefined, APPROVED.sub.sheetDiet));
    pages.push(page(L.sheetEyebrow, L.sheetExercise, null,
      `${sheet(exRows)}${memo(L.exMemo, APPROVED.sheetExMemo, APPROVED.sheetExMemoWide)}${note(NOTICES.checksheet)}`, undefined, APPROVED.sub.sheetEx));
    pages.push(page(L.sheetEyebrow, L.sheetLife, null,
      `${sheet(APPROVED.sheetLife.map((t) => esc(t)))}${memo(L.lifeMemo, APPROVED.sheetLifeMemo, APPROVED.sheetLifeMemoWide)}${note(APPROVED.sheetLifeNote)}`, undefined, APPROVED.sub.sheetLife));
    // 振り返り (見本 p20): 1か月の振り返り = 承認済み定型 / 次回の確認 = 検査データの名前 + 承認済み定型 / 2 つの記入欄 /
    // 注意点 = 見本の文の骨に、紙面に載せたデータの日付・値を差し込む (載っていないデータの行は出さない)
    const kfNames = (br?.keyFindings ?? []).filter((k) => !k.supplementary).map((k) => F(k.factId)?.name).filter((n): n is string => !!n).slice(0, 3);
    const nextList = [...(kfNames.length ? [tplNextValues(kfNames)] : []), ...APPROVED.nextChecksFixed];
    const others = [doc.aiPredictions.length && doc.aiPredictionDate && doc.aiPredictionDate !== pd.checkupDate ? srcName('Other') : '',
      doc.geneticRisks.length && doc.geneticTestDate && doc.geneticTestDate !== pd.checkupDate ? srcName('GeneticTestResultData') : ''].filter(Boolean);
    const dNotes = [APPROVED.dateNote1, coverAge != null && pd.wellnessAgeTestDate ? tplWellness(fmtNum(coverAge), jpDate(pd.wellnessAgeTestDate)) : '',
      others.length ? tplOtherDates(others) : '', doc.lifestyleDate ? tplLifestyle(jpDate(doc.lifestyleDate)) : '', gHeld ? APPROVED.dateNoteHeld : ''].filter(Boolean);
    const li = (xs: readonly string[]) => `<ul class="dots good">${xs.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>`;
    pages.push(page(L.reviewEyebrow, L.reviewTitle, null,
      `<div class="g2">${card(L.reflection, li(APPROVED.reflection))}${card(L.nextChecks, li(nextList))}</div>
    <div class="g2"><div class="card"><h3>${esc(L.kept)}</h3><div class="lines"></div></div><div class="card"><h3>${esc(L.nextMonth)}</h3><div class="lines"></div></div></div>
    <h2>${esc(L.dateNotes)}</h2><ol class="nlist">${dNotes.map((t) => `<li>${esc(t)}</li>`).join('')}</ol>
    ${doc.draft ? `<div class="note warm"><b>${esc(L.usageHead)}</b>${esc(APPROVED.usage)}</div>` : ''}${note(NOTICES.disclaimer)}`, undefined, APPROVED.sub.review));
  } else {
    // ── 17-19 チェックシート (空欄固定・項目は LLM) ──
    ([[L.sheetDiet, m.checkSheets.diet], [L.sheetExercise, m.checkSheets.exercise], [L.sheetLife, m.checkSheets.lifestyle]] as const)
      .forEach(([title, items]) => {
        if (!items.some((i) => i.text)) return;
        pages.push(page(L.sheetEyebrow, title, null,
          `${checkTable([...items])}<div class="card memo"><h3>${esc(L.memo)}</h3><div class="lines"></div></div>${note(NOTICES.checksheet)}`, undefined, L.subSheet));
      });

    // ── 20 振り返り ──
    pages.push(page(L.reviewEyebrow, L.reviewTitle, null,
      `<div class="g2">${card(L.reflection, ul(m.review.reflection, 'good'))}${card(L.nextChecks, ul(m.review.nextChecks, 'good'))}</div>
      <div class="g2"><div class="card"><h3>${esc(L.kept)}</h3><div class="lines"></div></div><div class="card"><h3>${esc(L.nextMonth)}</h3><div class="lines"></div></div></div>
      ${m.review.dateNotes.some((x) => x.text) ? `<h2>${esc(L.dateNotes)}</h2><ol class="nlist">${m.review.dateNotes.filter((x) => x.text).map((n) => `<li>${tx(n)}</li>`).join('')}</ol>` : ''}
      ${doc.draft ? note(NOTICES.usage, 'warm') : ''}${note(NOTICES.disclaimer)}`, undefined, L.subReview));

  }

  // ── 21 AI解析の全文 = Elith 受領原稿 (2026-12-09 P0・1 文字も削らず変えず・受領の順・ページ数は文章量に合わせて増える) ──
  const elith = doc.elithText ?? [];
  // 参考資料が受領の最後の章なら参考資料ページに置く (順序は変わらない)。途中にあれば全文の中のその位置に置く。
  const elithRefs = elith.length && elith[elith.length - 1].key === 'references' ? elith[elith.length - 1] : undefined;
  const elithBody = elithRefs ? elith.slice(0, -1) : elith;
  const elithSection = (s: (typeof elith)[number]) => `<section class="els"><h2 class="elh" data-elh="${attr(s.key)}">${esc(s.sectionName)}</h2>${renderElithSectionBody(s)}</section>`;
  if (E) {
    const blks: Blk[] = [];
    for (const x of subsOf('refs')) {
      if (x.heading) blks.push({ ...full(lineEl(x.key, x.heading, 'h2')), keepNext: true });
      let item: string[] = [];
      const flush = () => { if (item.length) { blks.push(full(`<div class="ri">${item.join('')}</div>`)); item = []; } };
      for (const r of x.body) {
        if (/^\s*\d+[.)\uFF0E]/.test(r.line.display)) flush();
        item.push(lineEl(x.key, r, 'p', item.length ? 'ru' : 'rt'));
      }
      flush();
    }
    if (blks.length) epages('refs', L.refsEyebrow, L.references, blks.map((b) => ({ ...b, html: b.html.startsWith('<div class="ri">') ? `<div class="refs">${b.html}</div>` : b.html })));
  } else if (elithBody.length) {
    pages.push(page(L.elithEyebrow, L.elithTitle, null, `<div class="elith">${elithBody.map(elithSection).join('')}</div>`,
      undefined, L.subElith).replace('<section class="page">', '<section class="page elith-full">'));
  }

  // ── 22 参考資料 (受領の references は受領どおり全文・URL もそのまま。受領に無いときだけ従来の一覧) ──
  if (E) { /* 上で配置済み */ } else if (elithRefs) {
    pages.push(page(L.refsEyebrow, L.references, null, `<div class="refs"><div class="elith">${elithSection(elithRefs)}</div></div>`, undefined, L.subRefs));
  } else if (doc.references.length) {
    // 受領 JSON の件数・順序・資料名・URL をそのまま出す (件数で 1 ページに押し込まない。CSS の改ページに任せる)。
    pages.push(page(L.refsEyebrow, L.references, null, `<ol class="refs">${doc.references.map((r) => {
      const ok = !!r.url && /^https?:\/\//.test(r.url);
      return `<li><span class="rt">${esc(r.title)}</span>${ok ? `<a class="ru" href="${attr(r.url!)}">${esc(r.url!)}</a>` : ''}</li>`;
    }).join('')}</ol>`, undefined, L.subRefs));
  }

  // 中身の無い情報カードだけが入っていた並び (2 列・段) は器ごと外す (空いた隙間を残さない)
  let body = pages.join('\n')
    .replace(/<div class="g2[^"]*">((?:<!--unfilled:[^>]*-->)+)<\/div>/g, '$1')
    .replace(/<div class="blk[^"]*">((?:<!--unfilled:[^>]*-->)+)<\/div>/g, '$1');
  // 重要文の強調 (emphasis.ts の位置表だけ・文字は変えない)
  if (E) body = applyEmphasis(body, resolveEmphasis(E, sel).targets).html;
  return `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><title>${esc(L.reportTitle)}</title>
<style>${fontFaces((assets.fontBase ?? '').replace(/\/$/, ''))}${CSS}${CHART_CSS}</style></head><body>${body}<script>${FIT_JS}</script></body></html>`;
}


/**
 * 1 枚に収まらないページだけ、余白を段階的に詰める (文字の大きさは変えない・情報は削らない)。
 * A4 の本文領域 186mm × 269mm で測る。2 段階詰めても溢れるページはそのまま (次ページへ流れる)。
 */
const FIT_JS = `(function(){
function fit(){var b=document.body,w=b.style.width;
var mm=document.createElement('div');mm.style.height='269mm';b.appendChild(mm);var lim=mm.getBoundingClientRect().height-Math.round(mm.getBoundingClientRect().height*0.025);mm.style.height='296.5mm';var clim=mm.getBoundingClientRect().height;b.removeChild(mm);
var ok=true,n=0;var isNote=function(c){return c.matches('.note')||(c.children.length===1&&c.firstElementChild.matches('.note'));};
document.querySelectorAll('section.page[data-cont]').forEach(function(c){var q=c.previousElementSibling;while(q&&q.hasAttribute('data-cont'))q=q.previousElementSibling;var f=q&&(q.querySelector('.flow')||q.querySelector('.acts')),cf=c.querySelector('.flow')||c.querySelector('.acts');if(f&&cf)while(cf.firstChild)f.appendChild(cf.firstChild);c.parentNode.removeChild(c);});
document.querySelectorAll('section.page .flow').forEach(function(f){var p=f.closest('section.page');b.style.width='186mm';var over=function(x){return x.getBoundingClientRect().height>lim;};
while(over(p)&&f.children.length>1){var np=p.cloneNode(false);np.setAttribute('data-cont','');np.classList.remove('fit1','fit2','fit3');
[].forEach.call(p.children,function(ch){if(ch.matches('.preview-banner,header.ph,p.eyebrow'))np.appendChild(ch.cloneNode(true));});
var nf=document.createElement('div');nf.className='flow';np.appendChild(nf);p.parentNode.insertBefore(np,p.nextSibling);
while(over(p)&&f.children.length>1)nf.insertBefore(f.lastElementChild,nf.firstChild);
while(f.children.length>1&&f.lastElementChild.classList.contains('kn'))nf.insertBefore(f.lastElementChild,nf.firstChild);
if(f.children.length>1&&[].every.call(nf.children,isNote))nf.insertBefore(f.lastElementChild,nf.firstChild);p=np;f=nf;}});
document.querySelectorAll('section.page').forEach(function(p){p.classList.remove('fit1','fit2','fit3');var cov=p.classList.contains('cover');if(p.querySelector('.flow')){b.style.width='186mm';['fit1','fit2','fit3'].forEach(function(c){if(p.getBoundingClientRect().height>lim)p.classList.add(c);});if(p.getBoundingClientRect().height>lim)ok=false;n++;return;}
b.style.width=cov?'210mm':'186mm';
var over=function(){if(!cov)return p.getBoundingClientRect().height>lim;var fi=p.querySelector('.fine'),ft=p.querySelector('.cover-foot');return p.scrollHeight>clim+1||!!(fi&&ft&&fi.getBoundingClientRect().bottom>ft.getBoundingClientRect().top+1);};
['fit1','fit2','fit3'].forEach(function(c){if(over())p.classList.add(c);});
var ac=cov&&p.querySelector('.acts');
if(ac&&over()&&ac.children.length>1){var np=document.createElement('section');np.className='page acts-cont';np.setAttribute('data-cont','');np.setAttribute('data-slot','cover');
var bn=p.querySelector('.preview-banner'),hp=document.querySelector('section.page:not(.cover) header.ph'),ey=p.querySelector('p.eyebrow'),hd=null;
[bn,hp,ey].forEach(function(x){if(x)np.appendChild(x.cloneNode(true));});
var na=ac.cloneNode(false);np.appendChild(na);p.parentNode.insertBefore(np,p.nextSibling);
while(over()&&ac.children.length>1)na.insertBefore(ac.lastElementChild,na.firstChild);
b.style.width='186mm';if(np.getBoundingClientRect().height>lim)ok=false;n++;b.style.width='210mm';}
if(over())ok=false;n++;});
b.style.width=w;
var pn=document.querySelector('[data-cover-pageno]');if(pn){var z=function(x){return (x<10?'0':'')+x;};pn.textContent=ok?z(1)+' / '+z(n):z(1);}}
var need=['400 12px "Noto Sans CJK JP"','700 12px "Noto Sans CJK JP"','700 12px "Noto Serif CJK JP"'];
function done(ok){fit();document.documentElement.setAttribute('data-fonts',ok?'ready':'missing');window.__reportReady=true;}
var f=document.fonts;if(!f||!f.load){done(false);return;}
fit();
Promise.all(need.map(function(n){return f.load(n,'\\u3042\\u4e9c\\u6f22A1');})).then(function(){return f.ready;})
.then(function(){done(need.every(function(n){return f.check(n,'\\u3042\\u4e9c');}));},function(){done(false);});
})();`;

const CSS = `
@page { size: A4; margin: 14mm 12mm 14mm; background: #f5f3ee;
  @bottom-right { content: counter(page, decimal-leading-zero) " / " counter(pages, decimal-leading-zero); font-family: ${SANS}; font-size: 7.5pt; color: #8a8f8f; } }
@page :first { margin: 0; }
@media screen { .page.cover { height: auto; padding-bottom: 18mm; } }
* { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; background: #f5f3ee; color: #1d2b33; font-family: ${SANS}; font-size: 9pt; line-height: 1.65; }
.page { break-after: page; padding: 0 2mm; }
.page:last-child { break-after: auto; }
h1, h2, .ttl, .big { font-family: ${SERIF}; color: #12303d; }
h1 { font-size: 21pt; margin: 2mm 0 1mm; } h2 { font-size: 13pt; margin: 4.5mm 0 2.5mm; } h3 { font-size: 10.5pt; margin: 0 0 2mm; padding-bottom: 2mm; border-bottom: 1px solid #e6e3dc; }
.ph { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 1px solid #ddd8ce; padding-bottom: 3mm; margin-bottom: 5mm; }
.ph-r b { display: block; font-size: 10.5pt; } .ph-r span { font-size: 7.5pt; color: #7d8585; }
.logos { display: flex; align-items: flex-end; } .lg-tect { height: 14mm; width: auto; display: block; } .lg-fort { height: 8mm; width: auto; display: block; flex: none; } .lg-text { font-size: 14pt; color: #12303d; } .lg-text.sm { font-size: 8pt; color: #7d8585; }
.ph-r { display: flex; align-items: flex-end; gap: 4mm; } .ph-t { text-align: right; }
.eyebrow { color: #a8835a; letter-spacing: .12em; font-size: 7.5pt; font-weight: 700; margin: 4mm 0 0; }
.sub-l { color: #7d8585; font-size: 8.5pt; margin: 0 0 4mm; }
.toc { display: flex; gap: 2.5mm; align-items: baseline; margin: -2mm 0 4mm; padding: 1.8mm 3mm; border-left: 2px solid #2a7c80; background: #f3f8f8; font-size: 8.5pt; line-height: 1.6; } .toc-l { flex: none; color: #2a7c80; font-weight: 700; } .toc ol { margin: 0; padding: 0; list-style: none; display: flex; flex-wrap: wrap; gap: .5mm 4mm; } .toc li { color: #3c4646; } .page.fit3 .toc { margin-bottom: 2mm; padding-top: 1mm; padding-bottom: 1mm; }
.page.fit1 .ph { margin-bottom: 3mm; } .page.fit1 h2 { margin: 3mm 0 1.5mm; } .page.fit1 .note { margin: 2mm 0; padding: 2mm 3mm; }
.page.fit1 .card { padding-top: 2.5mm; padding-bottom: 2.5mm; } .page.fit1 .g2, .page.fit1 .g3, .page.fit1 .g4 { gap: 2.5mm; } .page.fit1 .sub-l { margin-bottom: 2.5mm; }
.page.fit2 { line-height: 1.55; } .page.fit2 .photo { width: 18mm; height: 12mm; } .page.fit2 h3 { margin-bottom: 1.2mm; padding-bottom: 1.2mm; } .page.fit2 .eyebrow { margin-top: 2mm; }
.lead { color: #33434a; margin: -1mm 0 4mm; font-size: 9.5pt; }
.card { background: #fff; border: 1px solid #e3dfd6; border-radius: 12px; padding: 4mm 4.5mm; break-inside: avoid; }
.g2 { display: grid; grid-template-columns: 1fr 1fr; gap: 3.5mm; margin-bottom: 3.5mm; } .g3 { display: grid; grid-template-columns: repeat(3,1fr); gap: 3mm; }
.dots { list-style: none; padding: 0; margin: 0; } .dots li { position: relative; padding-left: 4.5mm; margin: 1.5mm 0; }
.dots li::before { content: ""; position: absolute; left: 0; top: 1.9mm; width: 2.2mm; height: 2.2mm; border-radius: 50%; background: #2a7c80; }
.dots.warn li::before { background: #a8835a; }
.note { background: #eef2f1; border-left: 3px solid #2a7c80; border-radius: 0 8px 8px 0; padding: 3mm 4mm; color: #4f5a5c; font-size: 8.5pt; margin: 3.5mm 0; break-inside: avoid; }
.g2 > :only-child { grid-column: 1 / -1; }
mark.em { background: #dcefee; color: inherit; font-weight: 700; padding: .06em 0; border-radius: 3px; box-shadow: .22em 0 0 #dcefee, -.22em 0 0 #dcefee; -webkit-box-decoration-break: clone; box-decoration-break: clone; }
mark.em.em-g { background: #f7edd3; box-shadow: inset 2px 0 0 #c49a4a, .22em 0 0 #f7edd3; border-radius: 0 3px 3px 0; padding-left: .45em; }
.note.warm { background: #fbf4ea; border-left-color: #a8835a; } .note.strong { font-size: 9.5pt; color: #1d2b33; }
.muted { color: #7d8585; font-size: 8.5pt; } .fine { color: #7d8585; font-size: 7.5pt; margin-top: 4mm; }
/* 写真はアクセント (2026-12-16 Wellfort レビュー①): 題の右に小さく・元画像 (3:2) の縦横比のまま */
.photo { float: right; width: 21mm; height: 14mm; border-radius: 6px; background-size: cover; background-position: center; margin: 1mm 0 1mm 4mm; } .flow, .flow-c, .toc { clear: both; }
.cover-top { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 1px solid #ddd8ce; padding-bottom: 2mm; }
.brandline { color: #2a7c80; letter-spacing: .1em; font-size: 7.5pt; font-weight: 700; margin-top: 2mm; }
.page.cover { position: relative; height: 296.5mm; padding: 4mm 11mm 0; }
.cover .lg-tect.big { height: 18mm; } .cover-tr { display: flex; flex-direction: column; align-items: flex-end; gap: 2mm; } .cover-tr .lg-fort { height: 9mm; }
.ttl { font-size: 18pt; line-height: 1.3; margin: 2.2mm 0 0; } .sub { color: #2a7c80; font-size: 7pt; margin: .3mm 0 0; letter-spacing: .05em; }
.who { margin-top: 3mm; padding-bottom: 3.5mm; border-bottom: 1px solid #ddd8ce; }
.name { font-weight: 700; font-size: 10.5pt; margin: 0; line-height: 1.4; } .sub2 { color: #7d8585; font-size: 7.5pt; margin: .5mm 0 0; }
.band { display: flex; align-items: center; gap: 4mm; background: linear-gradient(100deg,#12303d,#2a7c80); color: #fff; border-radius: 12px; padding: 3.6mm 7mm; margin-top: 5mm; }
.band-l { font-size: 9pt; } .band b { font-size: 25pt; line-height: 1.15; font-family: ${SERIF}; } .band b small { font-size: 12pt; margin-left: .5mm; } .band-r { margin-left: auto; text-align: right; font-size: 7.5pt; line-height: 1.6; } .band-note { font-size: 7pt; opacity: .9; }
.cover .eyebrow { margin-top: 5mm; }
.big { font-size: 22pt; line-height: 1.35; margin: .5mm 0 .8mm; } .big em { font-style: normal; color: #a8835a; font-size: 28pt; }
.acts-intro { font-size: 8.5pt; color: #33434a; line-height: 1.55; margin: 0 0 3.5mm; }
.acts { display: grid; grid-template-columns: 1fr 1fr; gap: 4.2mm 4mm; }
.act { position: relative; display: flex; background: #fff; border: 1px solid #e3dfd6; border-radius: 12px; overflow: hidden; min-height: 39.5mm; break-inside: avoid; } .act.wide { grid-column: 1 / -1; }
.act-photo { position: relative; width: 18mm; height: 12mm; margin: 4mm 0 0 4mm; border-radius: 6px; background-size: cover; background-position: center; flex: none; } .act-photo .num { left: -1.6mm; top: -1.6mm; width: 6.5mm; height: 6.5mm; }
.act-b { padding: 4mm 4mm 3.5mm; position: relative; flex: 1; } .act-b h3 { border: 0; padding: 0; margin: 0 0 1.6mm; font-size: 10.5pt; line-height: 1.4; } .act-b p { margin: 0 0 1.6mm; font-size: 8pt; line-height: 1.55; }
.num { position: absolute; left: 2.5mm; top: 4mm; width: 8mm; height: 8mm; border-radius: 50%; background: #2a7c80; color: #fff; display: flex; align-items: center; justify-content: center; font-size: 7pt; font-family: ${SERIF}; box-shadow: 0 0 0 1.2px #fff; }
.act.nophoto .num { left: 4mm; top: 4mm; } .act.nophoto .act-b h3 { margin-left: 10mm; }
.track { display: block; } .act-b .track, p.track { color: #2a7c80; font-weight: 700; font-size: 7.5pt; border-top: 1px solid #ece9e2; padding-top: 1.5mm; margin: 0; }
.cover .fine { margin-top: 3mm; }
.cover-foot { position: absolute; left: 12mm; right: 12mm; bottom: 0; height: 14mm; display: flex; justify-content: space-between; align-items: center; font-size: 7.5pt; color: #8a8f8f; }
.page.cover.fit1 .act { min-height: 34mm; } .page.cover.fit1 .band { margin-top: 3.5mm; } .page.cover.fit1 .eyebrow { margin-top: 3.5mm; }
.page.cover.fit2 .act-b { padding-top: 3mm; padding-bottom: 2.5mm; } .page.cover.fit2 .acts { row-gap: 3mm; }
.page.cover.fit3 .act.wide { min-height: 24mm; } .page.cover.fit3 .eyebrow { margin-top: 2.5mm; } .page.cover.fit3 .band { margin-top: 2.5mm; } .page.cover.fit3 .acts-intro { margin-bottom: 2.5mm; }
.finds { margin-bottom: 2.5mm; } .find.supp { padding: 2.2mm 3.2mm; } .find.supp h3 { font-size: 9.5pt; } .find.supp p { font-size: 8pt; line-height: 1.5; }
.hi .chart { margin-bottom: 2.5mm; }
.page.findings.fit2 .find p { font-size: 8pt; line-height: 1.5; } .page.findings.fit2 .finds { gap: 2mm; }
.page.findings.fit3 .find { padding: 2.2mm 3mm; } .page.findings.fit3 .find h3 { font-size: 9.5pt; margin-bottom: .8mm; padding-bottom: .8mm; } .page.findings.fit3 .find p { font-size: 7.8pt; line-height: 1.42; margin: .6mm 0; }
.page.findings.fit3 .fv { font-size: 9pt; } .page.findings.fit3 .next { padding: 1mm 2.4mm; } .page.findings.fit3 .badge { top: 2.4mm; padding: .2mm 2.4mm; }
.page.findings.fit3 .chart .cs { height: 4.6mm; } .page.findings.fit3 .crs { gap: .8mm; } .page.findings.fit3 .chart { padding-top: 2.4mm; padding-bottom: 2.4mm; } .page.findings.fit3 .note { margin: 1.5mm 0 0; }
.page.fit3 .ph { margin-bottom: 2mm; padding-bottom: 2mm; } .page.fit3 h1 { margin-top: 1mm; } .page.fit3 .sub-l { margin-bottom: 1.5mm; }
.tiles { display: grid; grid-template-columns: repeat(4,1fr); gap: 3mm; margin-bottom: 4mm; }
.tile { background: #fff; border: 1px solid #e3dfd6; border-top: 3px solid #a8835a; border-radius: 10px; padding: 3mm; } .tile.ok { border-top-color: #2a7c80; }
.tile small.src { margin-top: .8mm; color: #9a9890; }
.tile span { display: block; font-size: 8pt; color: #5d6668; } .tile b { font-size: 18pt; font-family: ${SERIF}; } .tile b.sm { font-size: 13pt; } .tile small { display: block; color: #7d8585; font-size: 7.5pt; }
.bars { padding: 5mm; } .bar-row { display: grid; grid-template-columns: 30mm 1fr 18mm; align-items: center; gap: 3mm; }
.bl { font-weight: 700; font-size: 9pt; } .bv { text-align: right; font-weight: 700; }
span.track { height: 5mm; background: #e4ecea; border-radius: 6px; overflow: hidden; } span.track.sm { height: 4mm; }
.fill { display: block; height: 100%; background: linear-gradient(90deg,#2a7c80,#a8835a); border-radius: 6px; }
.bar-sub { margin: 1mm 0 3mm 33mm; font-size: 7.5pt; color: #7d8585; }
.find { position: relative; padding: 3.2mm 4mm; } .find h3 { margin-bottom: 1.2mm; padding-bottom: 1.2mm; } .find p { margin: 1mm 0; } .badge { position: absolute; right: 4mm; top: 4mm; background: #a8835a; color: #fff; border-radius: 10px; padding: .5mm 3mm; font-size: 7.5pt; }
.fv { font-weight: 700; font-size: 10.5pt; margin: 0; } .next { background: #eef2f1; border-radius: 6px; padding: 1.6mm 3mm; margin: 1.5mm 0 0; font-size: 8.5pt; }
.trend .tr { display: grid; grid-template-columns: 20mm 1fr 22mm; gap: 2mm; align-items: center; margin: 2mm 0; } .trend b { text-align: right; }
.rows .row { display: grid; grid-template-columns: 10mm 22mm 1fr; gap: 3mm; background: #fff; border: 1px solid #e3dfd6; border-radius: 8px; padding: 2.2mm 3mm; margin-bottom: 1.6mm; }
.rows .row:has(> b.teal:first-child) { grid-template-columns: 22mm 1fr; }
.rn { color: #a8835a; font-weight: 700; } .teal { color: #2a7c80; }
.elith .els { margin-bottom: 4mm; } .elith h2.elh { font-size: 12pt; margin: 5mm 0 2.5mm; padding-bottom: 1.5mm; border-bottom: 1px solid #ddd8ce; break-after: avoid; }
.elith h4.eh { font-size: 10pt; margin: 3.5mm 0 1.5mm; color: #12303d; break-after: avoid; } .elith h4.eh1, .elith h4.eh2 { font-size: 10.5pt; }
.elith p.ep { margin: 0 0 1.8mm; } .elith ul.el { margin: 0 0 1.8mm; padding-left: 5mm; } .elith li { margin: 0 0 .8mm; } .elith li.lv1 { margin-left: 4mm; } .elith li.lv2 { margin-left: 8mm; }
.elith blockquote.eq { margin: 0 0 1.8mm; padding-left: 3mm; border-left: 2px solid #ddd8ce; } .elith hr.ehr { border: 0; border-top: 1px solid #e6e3dc; margin: 3mm 0; }
.elith a.eu { color: #1f6f74; word-break: break-all; overflow-wrap: anywhere; } .elith p, .elith li, .elith h4 { overflow-wrap: anywhere; }
.menus .menu { display: grid; grid-template-columns: 28mm 1fr; background: #fff; border: 1px solid #e3dfd6; border-radius: 10px; padding: 2.2mm 3.5mm; margin-bottom: 1.6mm; break-inside: avoid; }
.menu .cat { color: #2a7c80; font-weight: 700; font-size: 8pt; } .menu p { margin: .5mm 0 0; font-size: 8pt; line-height: 1.5; }
.w4 { display: grid; grid-template-columns: 18mm 1fr; background: #fff; border: 1px solid #e3dfd6; border-radius: 10px; overflow: hidden; margin-bottom: 2mm; }
.w4 > span { background: #e6f0ef; color: #2a7c80; font-weight: 700; font-size: 13pt; display: flex; align-items: center; justify-content: center; } .w4 div { padding: 2.2mm 3.5mm; } .w4 p { margin: .6mm 0 0; font-size: 8pt; line-height: 1.5; }
.weeks .wk { background: #fff; border-left: 3px solid #a8835a; border-radius: 6px; padding: 2.5mm 4mm; } .wk b { display: block; color: #2a7c80; }
.strips { display: grid; grid-template-columns: 1fr 1fr; gap: 2mm; margin-bottom: 2mm; } .strip { background: #fff; border-left: 3px solid #2a7c80; padding: 2.2mm 3.5mm; } .strip b { display: block; }
.ex { position: relative; padding: 2.2mm 3.2mm; } .ex p { font-size: 8pt; line-height: 1.5; margin: 0; } .ex h3 { border: 0; margin-bottom: .8mm; padding-bottom: 0; font-size: 9.5pt; }
.box { display: inline-block; width: 3.6mm; height: 3.6mm; border: 1px solid #9aa3a3; border-radius: 2px; vertical-align: middle; } .box.r { position: absolute; right: 4mm; top: 4mm; }
.ex[data-ord] h3::before { content: attr(data-ord); display: inline-flex; align-items: center; justify-content: center; width: 4.6mm; height: 4.6mm; margin-right: 1.6mm; border-radius: 50%; background: #2a7c80; color: #fff; font-size: 6.8pt; font-weight: 700; vertical-align: .2mm; }
.card.pri { border-color: #2a7c80; box-shadow: inset 3px 0 0 #2a7c80; background: #f3f8f8; }
h2.elsec { font-size: 13pt; } h3.elsec { font-size: 10.5pt; }
.checks .ck { background: #fff; border: 1px solid #e3dfd6; border-radius: 8px; padding: 2.5mm 3mm; } .ck .box { margin-right: 2mm; }
table.check { width: 100%; border-collapse: collapse; background: #fff; border-radius: 10px; overflow: hidden; }
table.check th { background: #12303d; color: #fff; padding: 2.5mm; font-size: 8.5pt; } table.check td { border-bottom: 1px solid #ece9e2; padding: 2.5mm; text-align: center; } table.check td:first-child { text-align: left; }
thead { display: table-header-group; } tr { break-inside: avoid; }
.ck .ln { flex: 1; border-bottom: 1px solid #c9c5bc; min-height: 5.5mm; } .memo p { margin: 2mm 0; } .uline { display: inline-block; width: 70%; border-bottom: 1px solid #c9c5bc; height: 1em; margin-left: 2mm; vertical-align: bottom; } .lines { height: 14mm; background: repeating-linear-gradient(transparent 0 6.5mm,#c9c5bc 6.5mm 6.8mm); }
.nlist { background: #fff; padding: 2mm 4mm 2mm 9mm; border-radius: 6px; } .nlist li { padding: 1.5mm 0; border-bottom: 1px solid #ece9e2; }
.sub-l .elh { color: #9a9890; font-size: 7.5pt; } .sub-l .elh-sep { color: #c9c5bc; } .act.nophoto .act-b { padding-left: 14mm; } .act.nophoto .num { left: 4mm; }
.acts.abs .act-b p.abs { font-size: 8.3pt; line-height: 1.6; margin: 0; }
.ebody { margin: 0 0 2mm; } .elh-in { display: block; font-size: 8pt; color: #5a6b72; margin: 0.6mm 0 1mm; } .g2.swap > :first-child { order: 2; } .kv2 { display: grid; grid-template-columns: 1fr 1fr; gap: 0 6mm; margin: 2mm 0 3mm; } .kv2 div { display: flex; justify-content: space-between; font-size: 7.6pt; padding: 1mm 0; border-bottom: 1px solid #e3e8e8; } .kv2 b { font-weight: 700; color: #12303d; } .kv2 span { color: #33434a; } h4.bk { font-size: 9.5pt; margin: 2mm 0 1mm; color: #12303d; font-family: ${SERIF}; }
.card p { margin: 0 0 1.6mm; } .card p:last-child { margin-bottom: 0; } li.term b { font-weight: 700; }
.mi b { display: block; } .mi p { margin: .5mm 0 0; font-size: 8pt; line-height: 1.5; } .menus-cat { margin: 2mm 0 1mm; }
.rows .row > span p { margin: 0; } .w4 b { display: block; color: #12303d; }
.refs .ri { padding: 2mm 0; border-bottom: 1px solid #e3dfd6; break-inside: avoid; } .refs .ri p { margin: 0; } .refs .ri .ru { font-size: 7.5pt; color: #2a6f73; overflow-wrap: anywhere; } .refs .ri a.eu { color: #2a6f73; text-decoration: none; }
.elead { margin: 0; } .elead h2 { margin-top: 0; } .elead p { margin: 0 0 1.6mm; } .flow > .blk:has(> .elead) + .blk:not(:has(> .elead)) { margin-top: 1.4mm; }
.rows .row:has(> b.teal:first-child) span p { margin: 0 0 1mm; } .rows .row > b.teal { font-size: 9pt; }
.weeks .wk span { display: block; font-size: 8.3pt; } .note.strong b span { font-weight: 700; } .note.strong p { margin: 1mm 0 0; }
.flow > .blk + .blk, .flow > .g2 + .blk { margin-top: 3mm; } .flow > .g2 { margin-bottom: 3mm; }
.page[data-slot] .card, .page[data-slot] p, .page[data-slot] li { overflow-wrap: anywhere; }
.preview-banner { background: #7a2e2e; color: #fff; font-weight: 700; font-size: 8.5pt; padding: 2mm 4mm; border-radius: 6px; margin-bottom: 2mm; }
.refs { padding-left: 8mm; background: #fff; border-radius: 10px; padding: 3mm 5mm 3mm 10mm; } .refs li { padding: 2.5mm 0; border-bottom: 1px solid #e3dfd6; } .refs li { break-inside: avoid; } .refs .rt { display: block; } .refs .ru { display: block; font-size: 7.5pt; color: #2a6f73; text-decoration: none; word-break: break-all; } .refs small { color: #7d8585; }
`;

