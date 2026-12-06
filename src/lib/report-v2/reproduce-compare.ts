/**
 * 見本再現の A/B/C 突き合わせ (決定論・サーバ側だけで動く)。
 *   A = Elith 受領原文 (選んだ世代の report_text.json の各章・参考資料)
 *   B = Gemini 原稿 (document の EvidenceText すべて)
 *   C = 完成紙面 (保存した HTML から取り出した本文。PDF はこの HTML を印刷したもの)
 *
 * **直さない・消さない。** 見つけたものを分類つきで列挙するだけ。分類:
 *   - `elith_source` … 受領原文そのものにある (Elith 側の問題。当社は原文を直さない)
 *   - `llm_added`    … 原文・事実に無いものを原稿が書いた
 *   - `layout`       … 原稿にあるのに紙面に出ていない / 参考資料の欠落・URL の変化
 *   - `review`       … 機械では白黒をつけない (因果表現など)。人が読む候補
 * 結果には本文の抜粋が入るので **管理者だけが見る場所** (report_v2_versions) にしか置かない。
 */
import { parseReferences } from './evidence';
import type { EvidenceBundle, EvidenceText, ReportV2Document } from './types';

export type CompareCategory = 'elith_source' | 'llm_added' | 'layout' | 'review';
export interface CompareFinding { code: string; category: CompareCategory; path: string; detail: string; excerpt: string }
export interface CompareResult {
  counts: { aSections: number; aChars: number; bTexts: number; bChars: number; cChars: number };
  findings: CompareFinding[];
  byCode: Record<string, number>;
  byCategory: Record<CompareCategory, number>;
  references: { source: number; document: number; links: number; missingInDocument: string[]; urlChanged: string[]; missingOnPage: string[] };
}

const norm = (s: string) => s.replace(/\s+/g, '').normalize('NFKC');
const excerpt = (s: string, i = 0) => s.slice(Math.max(0, i - 20), i + 40);

export function htmlText(html: string): { text: string; hrefs: string[] } {
  const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, '&'));
  const text = html.replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  return { text, hrefs };
}

/** document の中の LLM 文 (EvidenceText) を path つきで全部拾う。 */
export function llmTexts(doc: unknown): { path: string; t: EvidenceText }[] {
  const out: { path: string; t: EvidenceText }[] = [];
  const walk = (v: unknown, p: string) => {
    if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${p}[${i}]`));
    else if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      if (o.origin === 'llm' && typeof o.text === 'string') { out.push({ path: p, t: o as unknown as EvidenceText }); return; }
      for (const [k, x] of Object.entries(o)) if (k !== 'visuals' && k !== 'sourceText') walk(x, p ? `${p}.${k}` : k);
    }
  };
  walk(doc, '');
  return out;
}

const NUM_RE = /\d+(?:[.,]\d+)?/g;
const numKey = (s: string) => String(Number(s.replace(/,/g, '')));
/** 「推移」「増えて」「下がって」等: 2 点以上の系列が根拠に無いのに変化を語っていないか。 */
const TREND_RE = /推移|増加|減少|上昇|低下|改善して|悪化|増えて|減って|上がって|下がって|前回より|前回比|横ばい/;
const CAUSAL_RE = /原因|起因|引き起こ|によって[^。]{0,12}(?:なり|生じ|起こ)|せいで|ため(?:に)?[^。]{0,8}(?:なって|生じ|高く|低く)/;
const DATE_RE = /(\d{4})\s*年\s*(\d{1,2})\s*月(?:\s*(\d{1,2})\s*日)?|(\d{4})[-/](\d{1,2})[-/](\d{1,2})/g;
/** 同じ漢字の重なり (例「上上回って」= 受領原文の既知の誤字)。仮名の重なりは「やや」「ことと」等の正しい語が多いので見ない。 */
const DOUBLE_RE = /([一-龯])\1/g;
const OK_DOUBLE = new Set(['人人', '時時', '日日', '色色', '様様', '個個', '少少', '度度', '一一', '再再', '刻刻', '散散', '着着']);

export function compareReproduce(bundle: EvidenceBundle, doc: ReportV2Document, html: string, referencesText: string | null): CompareResult {
  const findings: CompareFinding[] = [];
  const A = bundle.elithSections.map((s) => s.text).join('\n');
  const An = norm(A);
  const C = htmlText(html);
  const Cn = norm(C.text);
  // 根拠として許す数値: 原文・事実の値・基準範囲・事実の日付の各部・系列の値
  const allowed = new Set<string>();
  for (const m of A.matchAll(NUM_RE)) allowed.add(numKey(m[0]));
  for (const f of bundle.facts) {
    for (const v of [f.value, f.refLow, f.refHigh]) if (v !== null && v !== undefined && v !== '') for (const m of String(v).matchAll(NUM_RE)) allowed.add(numKey(m[0]));
  }
  for (const t of bundle.trends) for (const p of t.points) allowed.add(numKey(String(p.value)));
  const factDates = new Set(bundle.facts.map((f) => (f.testDate ?? '').slice(0, 10)).filter(Boolean));
  const factById = new Map(bundle.facts.map((f) => [f.factId, f]));
  const multiPoint = new Set(bundle.trends.filter((t) => t.points.length >= 2).flatMap((t) => t.points.map((p) => p.factId)));
  const trendNames = new Set(bundle.trends.filter((t) => t.points.length >= 2).map((t) => norm(t.name)));

  // A 側の重ね字 (Elith の原文の誤字候補)
  for (const s of bundle.elithSections) for (const m of s.text.matchAll(DOUBLE_RE)) {
    if (OK_DOUBLE.has(m[0])) continue;
    findings.push({ code: 'possible_typo', category: 'elith_source', path: `A.${s.key}`, detail: m[0], excerpt: excerpt(s.text, m.index ?? 0) });
  }

  const B = llmTexts(doc);
  let bChars = 0;
  for (const { path, t } of B) {
    const text = t.text; bChars += text.length;
    // 数値: 年・月・日の数字は日付として別に見る
    const dateSpans: [number, number][] = [];
    for (const m of text.matchAll(DATE_RE)) {
      dateSpans.push([m.index ?? 0, (m.index ?? 0) + m[0].length]);
      const y = m[1] ?? m[4], mo = (m[2] ?? m[5]).padStart(2, '0'), d = (m[3] ?? m[6])?.padStart(2, '0');
      const hit = [...factDates].some((fd) => fd.startsWith(`${y}-${mo}`) && (!d || fd === `${y}-${mo}-${d}`));
      const inA = An.includes(norm(m[0]));
      if (!hit && !inA) findings.push({ code: 'date_not_in_source', category: 'llm_added', path, detail: m[0], excerpt: excerpt(text, m.index ?? 0) });
    }
    for (const m of text.matchAll(NUM_RE)) {
      const i = m.index ?? 0;
      if (dateSpans.some(([a, b]) => i >= a && i < b)) continue;
      const k = numKey(m[0]);
      if (allowed.has(k)) continue;
      // 序数・期間の小さな数 (1〜12 の「週」「つ」「回」「か月」等) は原稿の構成語なので数値の主張として扱わない
      if (Number(k) <= 12 && /^(?:週|つ|回|か月|ヶ月|ヵ月|日|時間|分|歩|杯|品|食|皿|種|項目|番|段|章|位)/.test(text.slice(i + m[0].length))) continue;
      findings.push({ code: 'number_not_in_source', category: 'llm_added', path, detail: m[0], excerpt: excerpt(text, i) });
    }
    // 推移: 根拠に 2 点以上の系列が無いのに変化を語る
    const tm = TREND_RE.exec(text);
    if (tm) {
      const linked = t.evidenceIds.some((id) => multiPoint.has(id)) || [...trendNames].some((n) => norm(text).includes(n));
      const inA = /推移|前回/.test(A) && t.evidenceIds.some((id) => id.startsWith('el:'));
      if (!linked && !inA) findings.push({ code: 'single_point_trend', category: 'llm_added', path, detail: tm[0], excerpt: excerpt(text, tm.index) });
    }
    const cm = CAUSAL_RE.exec(text);
    if (cm && !An.includes(norm(excerpt(text, cm.index).slice(10, 40)))) findings.push({ code: 'causal_claim_review', category: 'review', path, detail: cm[0], excerpt: excerpt(text, cm.index) });
    for (const m of text.matchAll(DOUBLE_RE)) {
      if (OK_DOUBLE.has(m[0])) continue;
      const cat: CompareCategory = An.includes(norm(excerpt(text, m.index ?? 0).slice(10, 30))) ? 'elith_source' : 'llm_added';
      findings.push({ code: 'possible_typo', category: cat, path, detail: m[0], excerpt: excerpt(text, m.index ?? 0) });
    }
    // 根拠 ID が実在するか (検証で落ちているはずだが、保存物でもう一度見る)
    for (const id of t.evidenceIds) if (!id.startsWith('el:') && !factById.has(id))
      findings.push({ code: 'unknown_evidence_id', category: 'llm_added', path, detail: id, excerpt: excerpt(text) });
    // 紙面に載っているか (組版で落ちていないか)
    if (text.trim() && !Cn.includes(norm(text))) findings.push({ code: 'missing_on_page', category: 'layout', path, detail: `${text.length} chars`, excerpt: excerpt(text) });
  }

  // 参考資料: 原文 → document → 紙面のリンク
  const srcRefs = referencesText ? parseReferences(referencesText) : [];
  const docUrls = new Set(doc.references.map((r) => r.url).filter(Boolean) as string[]);
  const hrefs = new Set(C.hrefs);
  const missingInDocument: string[] = [], urlChanged: string[] = [], missingOnPage: string[] = [];
  for (const r of srcRefs) {
    if (!r.url) continue;
    if (!docUrls.has(r.url)) {
      const near = [...docUrls].find((u) => u.replace(/[/#?].*$/, '') === r.url!.replace(/[/#?].*$/, ''));
      (near ? urlChanged : missingInDocument).push(r.url);
    }
    if (!hrefs.has(r.url)) missingOnPage.push(r.url);
  }
  for (const u of missingInDocument) findings.push({ code: 'reference_missing', category: 'layout', path: 'references', detail: u, excerpt: '' });
  for (const u of urlChanged) findings.push({ code: 'reference_url_changed', category: 'layout', path: 'references', detail: u, excerpt: '' });
  for (const u of missingOnPage) findings.push({ code: 'reference_not_on_page', category: 'layout', path: 'references', detail: u, excerpt: '' });

  const byCode: Record<string, number> = {};
  const byCategory: Record<CompareCategory, number> = { elith_source: 0, llm_added: 0, layout: 0, review: 0 };
  for (const f of findings) { byCode[f.code] = (byCode[f.code] ?? 0) + 1; byCategory[f.category]++; }
  return {
    counts: { aSections: bundle.elithSections.length, aChars: A.length, bTexts: B.length, bChars, cChars: C.text.replace(/\s+/g, '').length },
    findings, byCode, byCategory,
    references: { source: srcRefs.length, document: doc.references.length, links: [...hrefs].filter((h) => /^https?:/.test(h)).length, missingInDocument, urlChanged, missingOnPage },
  };
}
