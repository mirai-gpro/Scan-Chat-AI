/**
 * Elith 受領原稿を、承認済み見本 (Tect様 A4 見本 20261205・21 ページ) の各ページ・各カードへ配置する
 * (2026-12-09 発注者指示「JSONの全文を、見本の該当項目・カードに欠落なく配置」)。
 *
 * - 文字は 1 文字も変えない。行ごとに `data-elk`(章キー) / `data-ell`(行番号) を付け、`checkElithFullText` が全行を照合する。
 * - 配置は対応表 (`SECTION_SLOTS` と `subSlot`) だけで決まる。見本のページ構成・カードの型は変えない。
 *   1 ページに入らない分は同じデザインのまま次のページへ流れる (ページ数は固定しない)。
 * - 対応表に無い章キーは例外 (黙って捨てない・紙面を作らない)。章の中の知らない小見出しは直前と同じページへ置く。
 * - 章の中の行の順序は受領どおり (小見出しの行き先ページは前へ戻らない)。
 * - 日本語の文字列リテラルは置かない (見出しの判定に使う正規表現の文字コードだけ)。
 */
import { bodyOf, elithLines, inlineHtml, type ElithLine, type ElithTextSection } from './elith-fulltext';

/** 見本のページ (紙面の順)。 */
export const SLOTS = ['cover', 'diet', 'summary', 'findings', 'food', 'menus', 'fourweek', 'exercise', 'exercise2', 'sleep', 'alcohol', 'health', 'refs'] as const;
export type Slot = (typeof SLOTS)[number];

export interface LineRef { n: number; line: ElithLine }
export interface Sub { key: string; sectionName: string; heading: LineRef | null; body: LineRef[]; slot: Slot }
export interface ElithPlan { subs: Sub[]; bySlot: Map<Slot, Sub[]>; firstSlot: Map<string, Slot> }

/** 章キー → 既定のページ。ここに無い章キーは受け付けない。 */
const SECTION_SLOTS: Record<string, Slot> = {
  abstract: 'cover', summary: 'summary', blood_analysis: 'findings', diet: 'diet', exercise: 'exercise',
  sleep: 'sleep', lifestyle: 'alcohol', medical_visit: 'health', nutrients: 'health', references: 'refs',
};

const u = (s: string) => new RegExp(s);
// 小見出しの文字で行き先を決める (食事・運動・生活習慣だけ。複数ページにまたがる章)
const DIET_RULES: [RegExp, Slot][] = [
  [u('\\u76ee\\u7684|\\u8003\\u3048\\u65b9'), 'diet'],                         // 目的 / 考え方
  [u('\\u98df\\u6750|\\u9078\\u3073\\u65b9'), 'food'],                         // 食材 / 選び方
  [u('\\u30e1\\u30cb\\u30e5\\u30fc|\\u732e\\u7acb'), 'menus'],                 // メニュー / 献立
  [u('\\u30d7\\u30e9\\u30f3|\\u9031\\u9593|\\u304b\\u6708|\\u30f6\\u6708|\\u30b3\\u30f3\\u30d3\\u30cb|\\u5916\\u98df|\\u7d9a\\u3051\\u65b9'), 'fourweek'], // プラン/週間/か月/ヶ月/コンビニ/外食/続け方
];
const LIFESTYLE_HEALTH = u('\\u5065\\u5eb7\\u7ba1\\u7406'); // 健康管理

function subSlot(key: string, idx: number, heading: string, prev: Slot | null): Slot {
  const base = SECTION_SLOTS[key];
  let s: Slot = prev ?? base;
  if (key === 'diet') { const r = DIET_RULES.find(([re]) => re.test(heading)); if (r) s = r[1]; }
  else if (key === 'exercise') s = idx === 0 ? 'exercise' : 'exercise2';
  else if (key === 'lifestyle') s = LIFESTYLE_HEALTH.test(heading) ? 'health' : (prev ?? base);
  // 章の中の順序を崩さない (前のページへは戻らない)
  if (prev && SLOTS.indexOf(s) < SLOTS.indexOf(prev)) s = prev;
  return s;
}

/** 受領原稿を小見出し (#, ##, ###) ごとに分け、見本のページへ割り当てる。 */
export function planElithLayout(sections: ElithTextSection[]): ElithPlan {
  const unknown = sections.filter((s) => !(s.key in SECTION_SLOTS)).map((s) => s.key);
  if (unknown.length) throw new Error(`elith_unknown_section:${unknown.join(',')}`);
  const subs: Sub[] = [];
  for (const s of sections) {
    const parts: { heading: LineRef | null; body: LineRef[] }[] = [];
    let cur: { heading: LineRef | null; body: LineRef[] } = { heading: null, body: [] };
    elithLines(s.text).forEach((line, n) => {
      if (line.kind === 'blank' || line.kind === 'hr') return;
      if (line.kind === 'h' && line.level <= 3) {
        if (cur.heading || cur.body.length) parts.push(cur);
        cur = { heading: { n, line }, body: [] };
      } else cur.body.push({ n, line });
    });
    if (cur.heading || cur.body.length) parts.push(cur);
    let prev: Slot | null = null;
    parts.forEach((p, i) => {
      const slot = subSlot(s.key, i, p.heading?.line.display ?? '', prev);
      prev = slot;
      subs.push({ key: s.key, sectionName: s.sectionName, heading: p.heading, body: p.body, slot });
    });
  }
  const bySlot = new Map<Slot, Sub[]>();
  const firstSlot = new Map<string, Slot>();
  for (const x of subs) {
    bySlot.set(x.slot, [...(bySlot.get(x.slot) ?? []), x]);
    if (!firstSlot.has(x.key)) firstSlot.set(x.key, x.slot);
  }
  return { subs, bySlot, firstSlot };
}

const escA = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const at = (key: string, n: number) => `data-elk="${escA(key)}" data-ell="${n}"`;

/** 1 行を 1 つの要素で出す (文字は受領どおり・記号だけ外す)。 */
export function lineEl(key: string, r: LineRef, tag: string, cls = ''): string {
  return `<${tag}${cls ? ` class="${cls}"` : ''} ${at(key, r.n)}>${inlineHtml(bodyOf(r.line))}</${tag}>`;
}

/**
 * `- **名前**：説明` の行を、見出し (名前) と説明に分けて 1 つの要素の中に出す。
 * 文字は受領どおり (区切りの「：」も名前の後ろに残す)。形が合わなければ null。
 */
export function termLine(key: string, r: LineRef, outer: string, cls: string, nameTag: string, descTag: string, pre = ''): string | null {
  const m = bodyOf(r.line).match(/^\*\*(.+?)\*\*([：:])\s?([\s\S]*)$/);
  if (!m) return null;
  const sep = bodyOf(r.line).slice(m[1].length + 4, bodyOf(r.line).length - m[3].length); // 「：」と直後の空白
  return `<${outer} class="${cls}" ${at(key, r.n)}>${pre}<${nameTag}>${inlineHtml(m[1])}${inlineHtml(sep)}</${nameTag}><${descTag}>${inlineHtml(m[3])}</${descTag}></${outer}>`;
}

/** 本文の行の並びを、段落・箇条書き・【小見出し】として出す (汎用のカード本文)。 */
export function bodyHtml(key: string, refs: LineRef[], tone: 'good' | 'warn' = 'good'): string {
  const out: string[] = [];
  let list: string[] = [];
  const flush = () => { if (list.length) { out.push(`<ul class="dots ${tone}">${list.join('')}</ul>`); list = []; } };
  for (const r of refs) {
    if (r.line.kind === 'li') {
      list.push(termLine(key, r, 'li', `term lv${r.line.level}`, 'b', 'span') ?? lineEl(key, r, 'li', `lv${r.line.level}`));
      continue;
    }
    flush();
    if (r.line.kind === 'h') out.push(lineEl(key, r, 'h4', 'bk'));
    else if (r.line.kind === 'quote') out.push(lineEl(key, r, 'blockquote', 'eq'));
    else out.push(lineEl(key, r, 'p'));
  }
  flush();
  return out.join('');
}

/** 【小見出し】ごとのまとまりに分ける (最初の【】より前の行は head、最後のまとまりの後ろは分けない)。 */
export function groupsByBracket(refs: LineRef[]): { head: LineRef[]; groups: { h: LineRef; body: LineRef[] }[] } {
  const head: LineRef[] = []; const groups: { h: LineRef; body: LineRef[] }[] = [];
  for (const r of refs) {
    if (r.line.kind === 'h' && r.line.level === 7) groups.push({ h: r, body: [] });
    else if (groups.length) groups[groups.length - 1].body.push(r);
    else head.push(r);
  }
  return { head, groups };
}

/** 汎用のカード 1 枚 = 小見出し (###) + 本文。 */
export function subCard(x: Sub, cls = 'card', tone: 'good' | 'warn' = 'good'): string {
  return `<div class="${cls}">${x.heading ? lineEl(x.key, x.heading, 'h3') : ''}${bodyHtml(x.key, x.body, tone)}</div>`;
}

/** 章の見出し (Elith の section_name) を、その章が始まるページの小見出し欄に出す。 */
export function sectionNames(plan: ElithPlan, slot: Slot): string {
  const names: string[] = [];
  for (const [key, s] of plan.firstSlot) {
    if (s !== slot) continue;
    const sub = plan.subs.find((x) => x.key === key)!;
    names.push(`<span class="elh" data-elh="${escA(key)}">${escA(sub.sectionName)}</span>`);
  }
  return names.join('<span class="elh-sep"> \uFF0F </span>');
}

/**
 * 配置の検証: 各行が対応表どおりのページ (`data-slot`) に出ているか。
 * 紙面に「全文の付録ページ」(`elith-full`) が残っていないことも見る。
 */
export function checkElithPlacement(sections: ElithTextSection[], html: string): { ok: boolean; misplaced: number; outside: number; lines: number; fullTextPage: boolean } {
  const plan = planElithLayout(sections);
  const expect = new Map<string, Slot>();
  for (const x of plan.subs) for (const r of [...(x.heading ? [x.heading] : []), ...x.body]) expect.set(`${x.key}:${r.n}`, x.slot);
  const pages = [...html.matchAll(/<section class="page[^"]*"[^>]*>/g)].map((m) => ({ pos: m.index!, slot: m[0].match(/data-slot="([^"]*)"/)?.[1] ?? '' }));
  let misplaced = 0; let outside = 0; let lines = 0;
  for (const m of html.matchAll(/data-elk="([^"]*)" data-ell="(\d+)"/g)) {
    lines++;
    const pg = [...pages].reverse().find((p) => p.pos < m.index!);
    const want = expect.get(`${m[1]}:${m[2]}`);
    if (!pg || !pg.slot) { outside++; continue; }
    if (want && pg.slot !== want) misplaced++;
  }
  const fullTextPage = /<section class="page[^"]*elith-full/.test(html);
  return { ok: misplaced === 0 && outside === 0 && !fullTextPage, misplaced, outside, lines, fullTextPage };
}
