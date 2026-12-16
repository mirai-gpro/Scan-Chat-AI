/**
 * Elith 受領原稿を、承認済み見本 (Tect様 A4 見本 20261205・21 ページ) の各ページ・各カードへ配置する
 * (2026-12-09 発注者指示「JSONの全文を、見本の該当項目・カードに欠落なく配置」)。
 *
 * - 文字は 1 文字も変えない。行ごとに `data-elk`(章キー) / `data-ell`(行番号) を付け、`checkElithFullText` が全行を照合する。
 * - 配置は対応表 (`SECTION_RULES`) だけで決まる。見本のページ構成・カードの型は変えない。
 *   1 ページに入らない分は同じデザインのまま次のページへ流れる (ページ数は固定しない)。
 * - 対応表に無い章キー・複数ページの章の知らない小見出しは例外 (推測で置かない・紙面を作らない)。
 * - 章の中の行の順序は受領どおり (小見出しの行き先ページは前へ戻らない)。
 * - 日本語は既知の見出しの照合パターンにだけ置く (紙面に出す文はここで作らない)。
 */
import { bodyOf, elithLines, inlineHtml, type ElithLine, type ElithTextSection } from './elith-fulltext';

/** 見本のページ (紙面の順)。 */
export const SLOTS = ['cover', 'diet', 'summary', 'findings', 'food', 'menus', 'fourweek', 'exercise', 'exercise2', 'sleep', 'alcohol', 'health', 'refs'] as const;
export type Slot = (typeof SLOTS)[number];

export interface LineRef { n: number; line: ElithLine }
export interface Sub { key: string; sectionName: string; heading: LineRef | null; body: LineRef[]; slot: Slot }
export interface ElithPlan { subs: Sub[]; bySlot: Map<Slot, Sub[]>; firstSlot: Map<string, Slot> }

/**
 * 明示的な対応表 (2026-12-09 追加修正指示 D)。
 * - 1 ページに収まる章 (`single`) … 章の中の小見出しはすべて「章内の通常の小見出し」としてその章のページに置く
 *   (行き先が 1 つしかないので誤配置が起きない)。
 * - 複数ページにまたがる章 (食事・運動・生活習慣) … 小見出しを**既知の見出しの表**と照合して行き先を決める。
 *   表に無い小見出しは推測で置かず `elith_unknown_heading` で止める (紙面を作らない)。
 * 対応表に無い章キーは `elith_unknown_section`。
 * 見出しの照合に使う文字は受領原稿の見出しそのもの (2026-12-05 受領の書式と、合成データの旧書式)。
 * 受領原稿の誤字も見出しとして実在すれば表に足す (原文は直さない)。例: 2026-12-09 実データ「日常活動・疲労をめない動き」。
 * 2026-12-16 血液検査のみの受領は運動の章の先頭に章名と同じ「# 運動アドバイス」を持つので、運動のページの見出しとして足した。
 */
type SectionRule = { single: Slot } | { preamble: Slot | null; heads: [RegExp, Slot][] };
const N = '^(?:\\d+[.\\uFF0E]\\s*)?';
const h = (re: string, slot: Slot): [RegExp, Slot] => [new RegExp(`${N}(?:${re})\\s*$`), slot];
export const SECTION_RULES: Record<string, SectionRule> = {
  abstract: { single: 'cover' },
  summary: { single: 'summary' },
  blood_analysis: { single: 'findings' },
  sleep: { single: 'sleep' },
  medical_visit: { single: 'health' },
  nutrients: { single: 'health' },
  references: { single: 'refs' },
  diet: { preamble: 'diet', heads: [
    h('食事改善の目的|食事の考え方', 'diet'), h('食材の選び方', 'food'), h('具体的なメニュー例', 'menus'),
    h('1か月の食事改善プラン|4週間の食事改善プラン', 'fourweek'), h('コンビニ・外食での選び方', 'fourweek'), h('続け方と注意点', 'fourweek')] },
  exercise: { preamble: 'exercise', heads: [
    h('運動の目的と現在地|運動|運動アドバイス', 'exercise'), h('有酸素運動', 'exercise2'), h('筋力を維持する運動', 'exercise2'),
    h('日常活動・疲労をためない動き|日常活動・疲労をめない動き', 'exercise2'), h('安全に続けるポイント', 'exercise2')] },
  lifestyle: { preamble: 'alcohol', heads: [
    h('飲酒習慣|喫煙習慣|仕事中の過ごし方|通勤・移動の活かし方|余暇の充実と社会的なつながり|生活習慣', 'alcohol'), h('健康管理習慣', 'health')] },
};

function subSlot(key: string, heading: string | null, prev: Slot | null): Slot {
  const r = SECTION_RULES[key];
  if ('single' in r) return r.single;
  if (heading === null) {
    if (!r.preamble) throw new Error(`elith_unknown_heading:${key}:(preamble)`);
    return r.preamble;
  }
  const hit = r.heads.find(([re]) => re.test(heading));
  if (!hit) throw new Error(`elith_unknown_heading:${key}:${heading.slice(0, 40)}`);
  // 章の中の順序を崩す並び (前のページへ戻る) は推測で直さず止める
  if (prev && SLOTS.indexOf(hit[1]) < SLOTS.indexOf(prev)) throw new Error(`elith_heading_out_of_order:${key}:${heading.slice(0, 40)}`);
  return hit[1];
}

/** 受領原稿を小見出し (#, ##, ###) ごとに分け、見本のページへ割り当てる。 */
export function planElithLayout(sections: ElithTextSection[]): ElithPlan {
  const unknown = sections.filter((s) => !(s.key in SECTION_RULES)).map((s) => s.key);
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
    for (const p of parts) {
      const slot = subSlot(s.key, p.heading?.line.display ?? null, prev);
      prev = slot;
      subs.push({ key: s.key, sectionName: s.sectionName, heading: p.heading, body: p.body, slot });
    }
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
