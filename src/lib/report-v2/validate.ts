/**
 * LLM 原稿の検証。**問題を列挙するだけで、文章は 1 文字も変えない・削らない。**
 *
 * 発注者指示 (2026-12-05): 不合格の文を黙って落として完成扱いにしてはいけない。
 * ここで見つけた問題は `generate.ts` が LLM へ返して再編集させ、直らなければ `needs_review` にする。
 *
 * 見るもの (いずれも事実・構造の照合で、文の良し悪しの判定はしない):
 *   1. 根拠 ID が 1 つ以上あり、すべて Evidence Bundle (事実 or Elith 原文の章 `el:<key>`) に在る
 *   2. 文中の数値が、引いた根拠のどれかに在る (または引いた事実の件数) = 元データに無い数値を書いていない
 *   3. 文中の日付が、引いた根拠の検査日・回答日・原文の日付のどれかと一致する
 *   4. 原票の基準範囲と逆のこと (範囲外なのに「基準内」等) を書いていない
 *   5. 禁止表現 (診断の断定・効果の約束・受診時期の独断・治療の指示・恐怖をあおる語) が無い
 *   6. マークアップ・URL が無い・長すぎない
 *   7. 材料がある章が欠けていない (AI 予測・遺伝子・推移・範囲外の検査値の扱い)
 */
import { currentLabFacts, outOfRange } from './compose';
import { walkTexts } from './manuscript';
import type { EvidenceBundle, EvidenceText, Fact, Manuscript, ManuscriptIssue } from './types';

export const FORBIDDEN: { re: RegExp; reason: string }[] = [
  { re: /と診断|診断されます|病気です|がんです|罹患しています/, reason: '診断の断定' },
  { re: /必ず(治|改善|下が|防げ)|治ります|完治|予防できます/, reason: '効果の断定' },
  { re: /要注意|危険です|手遅れ|命に関わ/, reason: '不安をあおる表現' },
  { re: /(今すぐ|直ちに|至急|すぐに)(受診|病院)/, reason: '受診時期の独断指定' },
  { re: /(服薬|薬)を(やめ|中止|減ら)/, reason: '治療の指示' },
  { re: /(\d+)\s*(kcal|キロカロリー)\s*(以下|以内|まで)に(制限|抑え)/, reason: '栄養制限の創作' },
];

export const MAX_LEN = 240;

/** 英字に続く数字 (HbA1c・CA19-9 等) は項目名の一部。数字で始まる語 (1200kcal) は数値として扱う。 */
const ALNUM_NAME = /[A-Za-z]+\d+[A-Za-z\d-]*/g;
const DATE_RE = /(\d{4})\s*[年/.\-]\s*(\d{1,2})\s*[月/.\-]\s*(\d{1,2})/g;

const nums = (s: string) => (s.replace(ALNUM_NAME, ' ').match(/\d+(?:\.\d+)?/g) ?? []).map((n) => String(Number(n)));
const isoOf = (y: string, m: string, d: string) => `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
const datesIn = (s: string) => [...s.matchAll(DATE_RE)].map((m) => isoOf(m[1], m[2], m[3]));

function factNumbers(f: Fact, into: Set<string>) {
  const add = (v: unknown) => { if (v != null) for (const n of String(v).match(/\d+(?:\.\d+)?/g) ?? []) into.add(String(Number(n))); };
  add(f.value); add(f.refLow); add(f.refHigh); add(f.name); add(f.unit); add(f.testDate);
  for (const v of Object.values(f.attrs ?? {})) add(v);
  // AI 疾病予測の値は「5 年・10 年発症率」と定義されている (期間は事実の定義の一部)
  if (f.domain === 'ai_prediction') { into.add('5'); into.add('10'); }
}

export interface EvidenceIndex {
  facts: Map<string, Fact>;
  sections: Map<string, string>; // el:<key> → 原文
}

export function indexEvidence(b: EvidenceBundle): EvidenceIndex {
  return {
    facts: new Map(b.facts.map((f) => [f.factId, f])),
    sections: new Map(b.elithSections.map((s) => [`el:${s.key}`, s.text])),
  };
}

const p = (path: string, code: string, message: string): ManuscriptIssue => ({ path, code, message, source: 'program' });

/** 1 つの文章の検査。問題の一覧を返す (文章は返さない = 直さない)。 */
export function checkText(path: string, t: EvidenceText, ix: EvidenceIndex): ManuscriptIssue[] {
  const out: ManuscriptIssue[] = [];
  if (!t.text.trim()) return [p(path, 'empty_text', '文章が空です')];
  if (t.text.length > MAX_LEN) out.push(p(path, 'too_long', `${MAX_LEN} 字以内にしてください (現在 ${t.text.length} 字)`));
  if (/[<>]|https?:\/\//.test(t.text)) out.push(p(path, 'markup_or_url', 'マークアップや URL を含めないでください'));
  if (!t.evidenceIds.length) out.push(p(path, 'no_evidence', '根拠 ID がありません'));
  const cited: Fact[] = [];
  const allowed = new Set<string>();
  const allowedDates = new Set<string>();
  for (const id of t.evidenceIds) {
    const f = ix.facts.get(id);
    const sec = ix.sections.get(id);
    if (f) { cited.push(f); factNumbers(f, allowed); if (f.testDate) allowedDates.add(f.testDate); }
    else if (sec != null) { for (const n of nums(sec)) allowed.add(n); for (const d of datesIn(sec)) allowedDates.add(d); }
    else out.push(p(path, 'unknown_evidence', `根拠 ID「${id}」は入力にありません`));
  }
  // 引いた事実の件数 (「4 回分の記録」等) は根拠から導ける数
  if (cited.length) allowed.add(String(cited.length));
  for (const d of datesIn(t.text)) {
    if (!allowedDates.has(d)) out.push(p(path, 'date_not_in_evidence', `日付 ${d} は引いた根拠の検査日・回答日にありません`));
  }
  const textNoDates = t.text.replace(DATE_RE, ' ');
  for (const n of new Set(nums(textNoDates))) {
    if (!allowed.has(n)) out.push(p(path, 'number_not_in_evidence', `数値 ${n} は引いた根拠にありません`));
  }
  // 基準範囲と逆のことを書いていないか (文中に名前が出る検査値だけを見る)
  const named = cited.filter((f) => f.domain === 'lab' && t.text.includes(f.name));
  const states = new Set(named.map((f) => outOfRange(f)).filter((r) => r !== null));
  if (states.size === 1) {
    const st = [...states][0];
    if ((st === 'high' || st === 'low') && /基準(範囲)?内|正常範囲|問題(は)?ありません/.test(t.text)) {
      out.push(p(path, 'range_contradiction', `${named.map((f) => f.name).join('・')} は原票の基準範囲外ですが、範囲内と読める書き方です`));
    }
    if (st === 'in' && /基準(範囲)?(を|より)?(上|下)回|基準外|範囲外|高値|低値/.test(t.text)) {
      out.push(p(path, 'range_contradiction', `${named.map((f) => f.name).join('・')} は原票の基準範囲内ですが、範囲外と読める書き方です`));
    }
  }
  for (const fb of FORBIDDEN) if (fb.re.test(t.text)) out.push(p(path, 'forbidden_expression', `禁止表現 (${fb.reason})`));
  return out;
}

/** 原稿全体の検査。空配列なら構造・事実の照合では問題なし。 */
export function validateManuscript(m: Manuscript, b: EvidenceBundle): ManuscriptIssue[] {
  const ix = indexEvidence(b);
  const out: ManuscriptIssue[] = [];
  for (const { path, t } of walkTexts(m)) out.push(...checkText(path, t, ix));

  const cites = (t: EvidenceText | undefined, domain: Fact['domain']) => !!t && t.evidenceIds.some((id) => ix.facts.get(id)?.domain === domain);
  const has = (d: Fact['domain']) => b.facts.some((f) => f.domain === d);

  if (has('ai_prediction')) {
    if (!m.aiPrediction) out.push(p('aiPrediction', 'chapter_missing', 'AI疾病予測の結果があるのに解説がありません'));
    else if (!cites(m.aiPrediction.commentary, 'ai_prediction')) out.push(p('aiPrediction.commentary', 'chapter_evidence', 'AI疾病予測の事実を根拠に引いてください'));
  } else if (m.aiPrediction) out.push(p('aiPrediction', 'chapter_without_data', 'AI疾病予測の結果が無いのに解説があります'));
  if (has('genetic')) {
    if (!m.genetic) out.push(p('genetic', 'chapter_missing', '遺伝子検査の結果があるのに解説がありません'));
    else if (!cites(m.genetic.commentary, 'genetic')) out.push(p('genetic.commentary', 'chapter_evidence', '遺伝子検査の事実を根拠に引いてください'));
  } else if (m.genetic) out.push(p('genetic', 'chapter_without_data', '遺伝子検査の結果が無いのに解説があります'));
  if (b.trends.length && !m.trends.commentary.length) out.push(p('trends.commentary', 'chapter_missing', '推移データがあるのに解説がありません'));

  const attention = currentLabFacts(b).filter((f) => { const r = outOfRange(f); return r === 'high' || r === 'low'; });
  if (attention.length && !m.summary.improvements.length) out.push(p('summary.improvements', 'chapter_missing', '原票の基準範囲外の検査値があるのに改善・確認の項目がありません'));
  const covered = new Set<string>();
  m.findings.forEach((c, i) => {
    for (const id of c.factIds) {
      const f = ix.facts.get(id);
      if (!f) out.push(p(`findings[${i}].factIds`, 'unknown_evidence', `根拠 ID「${id}」は入力にありません`));
      else if (f.domain !== 'lab') out.push(p(`findings[${i}].factIds`, 'wrong_domain', `「${id}」は検査値ではありません`));
      else covered.add(id);
    }
    if (!c.factIds.length) out.push(p(`findings[${i}].factIds`, 'no_evidence', '対象の検査値がありません'));
  });
  const missed = attention.filter((f) => !covered.has(f.factId));
  if (missed.length) out.push(p('findings', 'finding_not_covered', `基準範囲外の検査値が「気になる数値」に入っていません: ${missed.map((f) => `${f.name}(${f.factId})`).join('、')}`));
  return out;
}
