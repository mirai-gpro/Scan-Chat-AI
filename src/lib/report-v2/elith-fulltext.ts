/**
 * Elith 受領 JSON (`report_text.json`) の顧客向け原稿を**1 文字も削らず・変えずに**紙面へ出し、
 * 出ていることを機械で確かめる (2026-12-09・発注者指示 P0「Elith受領JSONの完全反映」)。
 *
 * - 表示対象 = 受領 JSON の各キーのうち `text` (文字列) を持つもの**全部**。受領の順序のまま。
 *   `section_name` は章の見出しとして出す (Elith が付けた名前をそのまま)。`actual_chars` 等の管理情報は出さない。
 *   `health_age` (数値) は表紙のウェルネス年齢で出す。**それ以外のキーは「表示していない」として検証で必ず数える**
 *   (黙って捨てない)。
 * - 変換してよいのは Markdown の記号だけ (見出しの `#`・箇条書きの `- ` / `* `・引用の `> `・強調の `**`・区切り線)。
 *   記号を取った結果、**取り除いた文字が記号以外を含んでいないこと**を `checkElithFullText` が 1 行ずつ確かめる。
 * - 要約・間引き・言い換え・結合・並べ替え・LLM による書き直しはしない。改ページは紙面の流れに任せる
 *   (文章量に合わせてページが増える。高さを固定した枠に入れない)。
 */

export interface ElithTextSection { key: string; sectionName: string; text: string }
export interface ElithSource { sections: ElithTextSection[]; healthAge: number | null; otherKeys: string[] }

/** 受領 JSON から表示対象を取り出す (順序は JSON のまま・本文は受領どおり)。 */
export function extractElithSource(raw: unknown): ElithSource {
  const sections: ElithTextSection[] = [];
  const otherKeys: string[] = [];
  let healthAge: number | null = null;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { sections, healthAge, otherKeys };
  for (const [key, v] of Object.entries(raw as Record<string, unknown>)) {
    if (key === 'health_age' && (typeof v === 'number' || v === null)) { healthAge = typeof v === 'number' ? v : null; continue; }
    if (v && typeof v === 'object' && !Array.isArray(v) && typeof (v as { text?: unknown }).text === 'string') {
      const o = v as { text: string; section_name?: unknown };
      sections.push({ key, sectionName: typeof o.section_name === 'string' && o.section_name.trim() ? o.section_name : key, text: o.text });
      // text 以外に顧客向けになり得る文字列フィールドがあれば、表示していないものとして数える
      for (const [k2, v2] of Object.entries(o)) {
        if (k2 === 'text' || k2 === 'section_name' || k2 === 'actual_chars') continue;
        if (typeof v2 === 'string' && v2.trim()) otherKeys.push(`${key}.${k2}`);
      }
      continue;
    }
    otherKeys.push(key);
  }
  return { sections, healthAge, otherKeys };
}

export type LineKind = 'h' | 'li' | 'quote' | 'p' | 'hr' | 'blank';
export interface ElithLine { kind: LineKind; level: number; raw: string; display: string }

const MARKER_CHARS = /^[#*\->\s_=【】]*$/;

/** 1 行の Markdown 記号だけを取る。**文字の中身は変えない。** */
export function parseLine(raw: string): ElithLine {
  const t = raw.replace(/\s+$/, '');
  if (!t.trim()) return { kind: 'blank', level: 0, raw, display: '' };
  if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(t)) return { kind: 'hr', level: 0, raw, display: '' };
  let m = t.match(/^\s*(#{1,6})\s+(.*)$/);
  if (m) return { kind: 'h', level: m[1].length, raw, display: stripBold(m[2]) };
  // 1 行まるごと【…】は Elith の小見出しの記号 (括弧だけを取る。中身は変えない)
  m = t.match(/^\s*【([^【】]+)】\s*$/);
  if (m) return { kind: 'h', level: 7, raw, display: stripBold(m[1]) };
  m = t.match(/^(\s*)[-*]\s+(.*)$/);
  if (m) return { kind: 'li', level: Math.min(3, Math.floor(m[1].length / 2)), raw, display: stripBold(m[2]) };
  m = t.match(/^\s*>\s?(.*)$/);
  if (m) return { kind: 'quote', level: 0, raw, display: stripBold(m[1]) };
  return { kind: 'p', level: 0, raw, display: stripBold(t.replace(/^\s+/, '')) };
}
/** `**強調**` の記号だけを取る (対になっていない `**` は文字として残す)。 */
function stripBold(s: string): string { return s.replace(/\*\*(.+?)\*\*/g, '$1'); }

export function elithLines(text: string): ElithLine[] { return text.split(/\r?\n/).map(parseLine); }

/** 取り除いた文字が記号だけかを確かめる (原文から表示文字列を順に消し込み、残りが記号だけなら OK)。 */
export function removedOnlyMarkers(raw: string, display: string): boolean {
  let i = 0; let rest = '';
  for (const ch of raw) {
    if (i < display.length && ch === display[i]) { i++; continue; }
    rest += ch;
  }
  return i === display.length && MARKER_CHARS.test(rest);
}

const escHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const URL_RE = /https?:\/\/[^\s<>"'）」』、，,]+/g;

/** 1 行の表示 (強調は太字・URL はリンク)。**文字は display そのもの**。 */
export function inlineHtml(rawBody: string): string {
  // 強調の範囲を保ったまま記号だけ外す
  const parts: { t: string; b: boolean }[] = [];
  let last = 0;
  for (const m of rawBody.matchAll(/\*\*(.+?)\*\*/g)) {
    if (m.index! > last) parts.push({ t: rawBody.slice(last, m.index), b: false });
    parts.push({ t: m[1], b: true });
    last = m.index! + m[0].length;
  }
  if (last < rawBody.length) parts.push({ t: rawBody.slice(last), b: false });
  const link = (s: string) => {
    let out = ''; let p = 0;
    for (const m of s.matchAll(URL_RE)) {
      out += escHtml(s.slice(p, m.index)) + `<a class="eu" href="${escHtml(m[0])}">${escHtml(m[0])}</a>`;
      p = m.index! + m[0].length;
    }
    return out + escHtml(s.slice(p));
  };
  return parts.map((x) => (x.b ? `<b>${link(x.t)}</b>` : link(x.t))).join('');
}

export function bodyOf(l: ElithLine): string {
  const t = l.raw.replace(/\s+$/, '');
  if (l.kind === 'h' && l.level === 7) return t.replace(/^\s*【/, '').replace(/】\s*$/, '');
  if (l.kind === 'h') return t.replace(/^\s*#{1,6}\s+/, '');
  if (l.kind === 'li') return t.replace(/^\s*[-*]\s+/, '');
  if (l.kind === 'quote') return t.replace(/^\s*>\s?/, '');
  return t.replace(/^\s+/, '');
}

/** 1 章の本文の HTML。各行に `data-elk`(章キー) と `data-ell`(行番号) を付ける (検証と位置の記録に使う)。 */
export function renderElithSectionBody(s: ElithTextSection): string {
  const out: string[] = [];
  let inList = false;
  const close = () => { if (inList) { out.push('</ul>'); inList = false; } };
  elithLines(s.text).forEach((l, n) => {
    const at = `data-elk="${escHtml(s.key)}" data-ell="${n}"`;
    if (l.kind === 'blank') { close(); return; }
    if (l.kind === 'hr') { close(); out.push('<hr class="ehr">'); return; }
    const body = inlineHtml(bodyOf(l));
    if (l.kind === 'li') {
      if (!inList) { out.push('<ul class="el">'); inList = true; }
      out.push(`<li class="lv${l.level}" ${at}>${body}</li>`);
      return;
    }
    close();
    if (l.kind === 'h') out.push(`<h4 class="eh eh${l.level}" ${at}>${body}</h4>`);
    else if (l.kind === 'quote') out.push(`<blockquote class="eq" ${at}>${body}</blockquote>`);
    else out.push(`<p class="ep" ${at}>${body}</p>`);
  });
  close();
  return out.join('');
}

// ── 検証 ────────────────────────────────────────────────────────────────────

export interface SectionCheck {
  key: string; sectionName: string; lines: number; textLines: number; shown: number;
  missing: number[]; altered: number[]; outOfOrder: number[]; duplicated: number[]; markerProblems: number[];
  urls: { expected: number; shown: number }; headingShown: boolean;
}
export interface FullTextCheck {
  ok: boolean; sections: SectionCheck[]; undisplayedKeys: string[];
  totals: { sections: number; textLines: number; shown: number; missing: number; altered: number; outOfOrder: number; duplicated: number; markerProblems: number; urlsExpected: number; urlsShown: number };
}

const decode = (s: string) => s.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

/**
 * 紙面 HTML と受領原稿を 1 行ずつ突き合わせる。許す差は Markdown の記号を取ったことだけ (行末の空白を含む)。
 * 章の見出し (`section_name`) が出ていること・URL の件数・行の順序・同じ行の重複も見る。
 */
export function checkElithFullText(src: ElithSource, html: string): FullTextCheck {
  const found = new Map<string, { n: number; text: string; pos: number }[]>();
  const re = /<(h2|h3|h4|p|li|blockquote|div|span|b)\b[^>]*?data-elk="([^"]*)" data-ell="(\d+)"[^>]*>([\s\S]*?)<\/\1>/g;
  for (const m of html.matchAll(re)) {
    const key = decode(m[2]);
    const arr = found.get(key) ?? [];
    arr.push({ n: Number(m[3]), text: decode(m[4]), pos: m.index! });
    found.set(key, arr);
  }
  const sections: SectionCheck[] = src.sections.map((s) => {
    const lines = elithLines(s.text);
    const got = found.get(s.key) ?? [];
    const byLine = new Map<number, string[]>();
    got.forEach((g) => byLine.set(g.n, [...(byLine.get(g.n) ?? []), g.text]));
    const missing: number[] = []; const altered: number[] = []; const duplicated: number[] = []; const markerProblems: number[] = [];
    let textLines = 0; let shown = 0;
    lines.forEach((l, n) => {
      if (l.kind === 'blank' || l.kind === 'hr') return;
      textLines++;
      if (!removedOnlyMarkers(l.raw.trim(), l.display)) markerProblems.push(n);
      const g = byLine.get(n);
      if (!g) { missing.push(n); return; }
      if (g.length > 1) duplicated.push(n);
      if (g[0] !== l.display) altered.push(n); else shown++;
    });
    const outOfOrder: number[] = [];
    got.forEach((g, i) => { if (i > 0 && g.n <= got[i - 1].n) outOfOrder.push(g.n); });
    const urlsExpected = (s.text.match(URL_RE) ?? []).length;
    const urlsShown = got.reduce((a, g) => a + (g.text.match(URL_RE) ?? []).length, 0);
    const headingShown = new RegExp(`data-elh="${s.key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*>${escHtml(s.sectionName).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}<`).test(html);
    return { key: s.key, sectionName: s.sectionName, lines: lines.length, textLines, shown, missing, altered, outOfOrder, duplicated, markerProblems,
      urls: { expected: urlsExpected, shown: urlsShown }, headingShown };
  });
  // 章の中の行は受領の順 (上の outOfOrder)。章どうしの並びは見本の紙面の配置に従う (elith-layout.ts の対応表)。
  const sum = (f: (c: SectionCheck) => number) => sections.reduce((a, c) => a + f(c), 0);
  const totals = {
    sections: sections.length, textLines: sum((c) => c.textLines), shown: sum((c) => c.shown),
    missing: sum((c) => c.missing.length), altered: sum((c) => c.altered.length), outOfOrder: sum((c) => c.outOfOrder.length),
    duplicated: sum((c) => c.duplicated.length), markerProblems: sum((c) => c.markerProblems.length),
    urlsExpected: sum((c) => c.urls.expected), urlsShown: sum((c) => c.urls.shown),
  };
  const ok = sections.length > 0 && totals.missing === 0 && totals.altered === 0 && totals.outOfOrder === 0 && totals.duplicated === 0
    && totals.markerProblems === 0 && totals.urlsShown === totals.urlsExpected && sections.every((c) => c.headingShown) && src.otherKeys.length === 0
    && totals.shown === totals.textLines;
  return { ok, sections, undisplayedKeys: src.otherKeys, totals };
}

/** 人が読む形 (Markdown)。**本文は載せない** (件数と行番号だけ)。 */
export function fullTextCheckMarkdown(c: FullTextCheck, pages?: Record<string, number[]>): string {
  const t = c.totals;
  const rows = c.sections.map((s) => `| ${s.key} | ${s.textLines} | ${s.shown} | ${s.missing.length} | ${s.altered.length} | ${s.outOfOrder.length} | ${s.duplicated.length} | ${s.urls.shown}/${s.urls.expected} | ${s.headingShown ? 'OK' : 'NG'} |${pages ? ` ${(pages[s.key] ?? []).join(',')} |` : ''}`);
  return [
    `# Elith 受領原稿の全文掲載 検証結果: ${c.ok ? 'PASS / GO' : 'FAIL / NO-GO'}`,
    '',
    '| 検証項目 | 結果 | 合格条件 |', '|---|---|---|',
    `| 対象セクション | ${c.sections.filter((s) => s.shown === s.textLines && s.headingShown).length} / ${t.sections} | 100% |`,
    `| 本文掲載 (行) | ${t.shown} / ${t.textLines} | 全文一致 |`,
    `| 欠落 | ${t.missing} | 0 |`, `| 改変 | ${t.altered} | 0 |`, `| 順序の乱れ | ${t.outOfOrder} | 0 |`, `| 重複 | ${t.duplicated} | 0 |`,
    `| 記号以外の除去 | ${t.markerProblems} | 0 |`, `| URL | ${t.urlsShown} / ${t.urlsExpected} | 全件 |`,
    `| 表示していないキー | ${c.undisplayedKeys.length ? c.undisplayedKeys.join(', ') : 'なし'} | なし |`,
    '',
    `| セクション | 行 | 掲載 | 欠落 | 改変 | 順序 | 重複 | URL | 見出し |${pages ? ' ページ |' : ''}`,
    `|---|---|---|---|---|---|---|---|---|${pages ? '---|' : ''}`,
    ...rows,
  ].join('\n');
}

/** 保存した文書と組んだ HTML の全文掲載を確かめる (件数だけの要約も返す・本文は含まない)。 */
export function fullTextGate(doc: { elithText?: ElithTextSection[]; elithUndisplayedKeys?: string[] }, html: string): { check: FullTextCheck; summary: Record<string, unknown> } {
  const check = checkElithFullText({ sections: doc.elithText ?? [], healthAge: null, otherKeys: doc.elithUndisplayedKeys ?? [] }, html);
  return { check, summary: { ok: check.ok, ...check.totals, undisplayed_keys: check.undisplayedKeys.length, headings_missing: check.sections.filter((s) => !s.headingShown).length } };
}
