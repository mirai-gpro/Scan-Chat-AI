/**
 * LLM 原稿の検証。**問題を列挙するだけで、文章は 1 文字も変えない・削らない。**
 *
 * 発注者指示 (2026-12-05): 不合格の文を黙って落として完成扱いにしてはいけない。
 * ここで見つけた問題は `generate.ts` が LLM へ返して再編集させ、直らなければ `needs_review` にする。
 *
 * 見るもの (いずれも事実・構造の照合で、文の良し悪しの判定はしない):
 *   1. 根拠 ID が 1 つ以上あり、すべて Evidence Bundle (事実 or Elith 原文の章 `el:<key>`) に在る
 *   2. 文中の数値が、引いた根拠のどれかに在る = 元データに無い数値を書いていない
 *      - 検査日の年月日の数字は**数値の根拠にしない** (日付は 3. で日付として照合する)
 *      - AI疾病予測の「5 年」「10 年」は、その期間の結果が対象の事実に在るときだけ
 *      - 件数 (「3 回分」等) は、推移系列の全点を引いたときのその系列の点数だけ
 *        (根拠 ID の個数を件数とみなさない)
 *   3. 文中の日付 (年月日・年月・年・月日) が、引いた根拠の検査日・回答日・原文の日付と一致する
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
/** 年月日でない部分日付。**日付として**照合し、数値の照合からは外す。 */
const PARTIAL_DATE_RES: { re: RegExp; key: (m: RegExpMatchArray) => (iso: string) => boolean }[] = [
  { re: /(\d{4})\s*年\s*(\d{1,2})\s*月/g, key: (m) => (iso) => iso.startsWith(`${m[1]}-${m[2].padStart(2, '0')}-`) },
  { re: /(\d{1,2})\s*月\s*(\d{1,2})\s*日/g, key: (m) => (iso) => iso.endsWith(`-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`) },
  { re: /(\d{4})\s*年(?!\s*\d)/g, key: (m) => (iso) => iso.startsWith(`${m[1]}-`) },
];

// 助言の期間・回数・量 (「1ヶ月」「週3回」「1日2杯」) は検査の事実ではないので数値照合から外す。
// 年 (5年/10年=AI予測の期間)・%・単位つきの検査値 (mg/dL 等) は外さない。
const PLAN_QTY_RE = /\d+(?:\.\d+)?\s*(?:ヶ月|か月|カ月|ヵ月|週間|週目|日間|日|回|杯|分間|分|時間|食|品目|品|皿|歩|口|本|セット|秒)/g;
const nums = (s: string) => (s.replace(ALNUM_NAME, ' ').replace(PLAN_QTY_RE, ' ').match(/\d+(?:\.\d+)?/g) ?? []).map((n) => String(Number(n)));
const isoOf = (y: string, m: string, d: string) => `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
/** 年月日・年月・月日・年 を空白にする (日付の数字を数値として扱わない)。 */
const stripDates = (s: string) => PARTIAL_DATE_RES.reduce((acc, { re }) => acc.replace(re, ' '), s.replace(DATE_RE, ' '));
const datesIn = (s: string) => [...s.matchAll(DATE_RE)].map((m) => isoOf(m[1], m[2], m[3]));

function factNumbers(f: Fact, into: Set<string>) {
  const add = (v: unknown) => { if (v != null) for (const n of String(v).match(/\d+(?:\.\d+)?/g) ?? []) into.add(String(Number(n))); };
  // 検査日は入れない (年月日の数字が無関係な数値の根拠にならないように)
  add(f.value); add(f.refLow); add(f.refHigh); add(f.name); add(f.unit);
  for (const v of Object.values(f.attrs ?? {})) add(v);
  // AI 疾病予測: 期間は、その期間の結果が在るときだけ根拠になる
  //   value = 10 年発症率 (evidence.ts は 10 年が数値の行しか事実にしない) / attrs.five_year = 5 年発症率
  if (f.domain === 'ai_prediction') {
    if (typeof f.value === 'number' && Number.isFinite(f.value)) into.add('10');
    if (/\d/.test(String(f.attrs?.five_year ?? ''))) into.add('5');
  }
}

export interface EvidenceIndex {
  facts: Map<string, Fact>;
  sections: Map<string, string>; // el:<key> → 原文
  /** 推移系列ごとの事実 ID (件数を根拠にできるのは系列の全点を引いたときだけ)。 */
  series: string[][];
}

export function indexEvidence(b: EvidenceBundle): EvidenceIndex {
  return {
    facts: new Map(b.facts.map((f) => [f.factId, f])),
    sections: new Map(b.elithSections.map((s) => [`el:${s.key}`, s.text])),
    series: b.trends.map((t) => t.points.map((pt) => pt.factId)),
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
    else if (sec != null) { for (const n of nums(stripDates(sec))) allowed.add(n); for (const d of datesIn(sec)) allowedDates.add(d); }
    else out.push(p(path, 'unknown_evidence', `根拠 ID「${id}」は入力にありません`));
  }
  // 件数は「推移系列の全点を引いた」ときのその系列の点数だけ (根拠 ID の個数は件数ではない)
  const citedIds = new Set(t.evidenceIds);
  for (const ids of ix.series) if (ids.length && ids.every((id) => citedIds.has(id))) allowed.add(String(ids.length));
  for (const d of datesIn(t.text)) {
    if (!allowedDates.has(d)) out.push(p(path, 'date_not_in_evidence', `日付 ${d} は引いた根拠の検査日・回答日にありません`));
  }
  const noFull = t.text.replace(DATE_RE, ' ');
  for (const { re, key } of PARTIAL_DATE_RES) {
    for (const m of noFull.matchAll(re)) {
      const hit = key(m);
      if (![...allowedDates].some(hit)) out.push(p(path, 'date_not_in_evidence', `日付「${m[0]}」は引いた根拠の検査日・回答日にありません`));
    }
  }
  const textNoDates = stripDates(t.text);
  for (const n of new Set(nums(textNoDates))) {
    if (!allowed.has(n)) out.push(p(path, 'number_not_in_evidence', `数値 ${n} は引いた根拠にありません`));
  }
  // Compare normal/abnormal claims WITHIN their clause. The approved sample
  // frequently contrasts good results and abnormal results in one sentence:
  // "blood pressure is in range, but glucose is high". Scanning the entire
  // sentence made that accurate text a false range_contradiction.
  const clauses = t.text.split(/[。！？；;\n]/)
    .flatMap(sentence => sentence.split(/が、|一方、|しかし、|ただし、|ものの、|けれども、/))
    .map(x => x.trim()).filter(Boolean);
  for (const clause of clauses) {
    const named = cited.filter(f => f.domain === 'lab' && clause.includes(f.name));
    const states = new Set(named.map(f => outOfRange(f)).filter(r => r !== null));
    if (states.size !== 1) continue;
    const st = [...states][0];
    if ((st === 'high' || st === 'low') && /基準(範囲)?内|正常範囲|問題(は)?ありません/.test(clause)) {
      out.push(p(path, 'range_contradiction', `${named.map(f => f.name).join('・')} は原票の基準範囲外ですが、範囲内と読める書き方です`));
    }
    if (st === 'in' && /基準(範囲)?(を|より)?(上|下)回|基準外|範囲外|高値|低値/.test(clause)) {
      out.push(p(path, 'range_contradiction', `${named.map(f => f.name).join('・')} は原票の基準範囲内ですが、範囲外と読める書き方です`));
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
  out.push(...checkTrendDirection(m, b));
  out.push(...checkDensity(m));
  return out;
}

/**
 * 推移の向きの照合 (正確性)。文が項目名と「上昇・低下・改善・悪化」等の向きを述べたとき、
 * その項目の推移系列 (`b.trends`) が**すべて逆向き**なら指摘する。系列が無い・向きが混在する場合は何も言わない。
 * 実例 (2026-12-06 本番): 健診の eGFR は 56.5 → 59.5 と上昇しているのに「eGFR が低下傾向」と書いた。
 */
// 推移を述べる言い方だけ (「上昇が懸念される」のような一般論は対象外)
const UP = /(上昇|増加)(傾向|して|が続|しつつ)|上がって(い|き)|高くなって(い|き)/;
const DOWN = /(低下|減少|下降)(傾向|して|が続|しつつ)|下がって(い|き)|低くなって(い|き)/;
export function checkTrendDirection(m: Manuscript, b: EvidenceBundle): ManuscriptIssue[] {
  const out: ManuscriptIssue[] = [];
  const dir = (pts: { value: number }[]) => Math.sign(pts[pts.length - 1].value - pts[0].value);
  for (const { path, t } of walkTexts(m)) {
    for (const sentence of t.text.split(/[。！？]/)) {
      const up = UP.test(sentence), down = DOWN.test(sentence);
      if (up === down) continue;
      for (const name of new Set(b.trends.map((s) => s.name))) {
        if (!sentence.includes(name)) continue;
        // 同じ文に別の項目名が複数あるときは、向きの語が直後にある項目だけを見る
        const after = sentence.slice(sentence.indexOf(name) + name.length, sentence.indexOf(name) + name.length + 24);
        if (!(up ? UP : DOWN).test(after)) continue;
        const ds = b.trends.filter((s) => s.name === name).map((s) => dir(s.points));
        const want = up ? 1 : -1;
        if (ds.length && ds.every((d) => d === -want)) {
          out.push(p(path, 'trend_direction_mismatch', `「${name}」の推移は${want > 0 ? '下がって' : '上がって'}いますが、文は${want > 0 ? '上がって' : '下がって'}いると述べています。推移の向きを事実に合わせてください`));
        }
      }
    }
  }
  return out;
}

/**
 * 見本 (A4 縦 20 ページ) と同等の情報量の下限。**指摘するだけで文章は直さない** (書き足すのは LLM の再編集)。
 * 下限は見本の平均字数の 6〜7 割に置き、生成指示 (llm.ts) の目安より低くしてある。
 */
export const DENSITY = {
  sleepActions: 4,
  exercisePoints: 3,
  foodPoints: 3,
  checkDiet: 8,
  checkLifestyle: 7,
  foodChoices: 5,
  /** 食事ページの「1か月の食事改善プラン」は 1 行の見出し (見本どおり)。長いとページからあふれる。 */
  weeklyMax: 40,
} as const;

export function checkDensity(m: Manuscript): ManuscriptIssue[] {
  const out: ManuscriptIssue[] = [];
  const len = (t: EvidenceText | undefined) => [...(t?.text ?? '')].length;
  m.diet.weekly.forEach((x, i) => {
    if (x?.text && len(x) > DENSITY.weeklyMax) out.push(p(`diet.weekly[${i}]`, 'too_dense', `1か月プランの週の見出しが ${len(x)} 文字です。食事ページに収まるよう ${DENSITY.weeklyMax} 文字以内の1文にし、詳細は diet.fourWeek に書いてください`));
  });
  const fc = m.diet.foodChoices.filter((r) => r.text.text).length;
  if (fc < DENSITY.foodChoices) out.push(p('diet.foodChoices', 'too_thin', `食材の選び方が ${fc} 件です。主食・主菜・副菜・飲み物・調理法の ${DENSITY.foodChoices} 件で書いてください`));
  const n = (ts: EvidenceText[]) => ts.filter((t) => t.text).length;
  const few = (path: string, ts: EvidenceText[], min: number, what: string) => {
    if (n(ts) < min) out.push(p(path, 'too_thin', `${what}が ${n(ts)} 件です。見本と同等の情報量にするため ${min} 件以上書いてください`));
  };
  few('exercise.good', m.exercise.good ?? [], DENSITY.exercisePoints, '運動のできていること');
  few('exercise.improve', m.exercise.improve ?? [], DENSITY.exercisePoints, '運動の改善したいこと');
  few('diet.foodKeep', m.diet.foodKeep ?? [], DENSITY.foodPoints, '食材選びで既にできていること');
  few('diet.foodTry', m.diet.foodTry ?? [], DENSITY.foodPoints, '食材選びで改善したいこと');
  few('diet.fourWeekChecks', m.diet.fourWeekChecks ?? [], DENSITY.foodPoints, '4週間プランのチェック項目');
  few('sleep.actions', m.sleep.actions ?? [], DENSITY.sleepActions, '睡眠・休養の記録できる行動');
  few('checkSheets.diet', m.checkSheets.diet, DENSITY.checkDiet, '食事のチェック項目');
  few('checkSheets.lifestyle', m.checkSheets.lifestyle, DENSITY.checkLifestyle, '生活管理のチェック項目');
  return out;
}

/**
 * 網羅性 (2026-12-06・発注者指示「重要情報のカバー率を分けて検証」)。
 * `brief.ts` がプログラムで決めた章ごとの必須項目 (`mustCover`) を、その章の文の根拠 ID が
 * 1 つでも引いているかだけを見る。**文の良し悪しや数値の有無は見ない** (正確性は上の検査、
 * 読みやすさは LLM の品質レビューが見る)。
 */
export function checkCoverage(m: Manuscript, br: import('./brief').ReportBrief): ManuscriptIssue[] {
  const cited = new Map<string, Set<string>>();
  for (const { path, t } of walkTexts(m)) {
    const ch = path.split(/[.[]/)[0];
    const s = cited.get(ch) ?? cited.set(ch, new Set()).get(ch)!;
    for (const id of t.evidenceIds) s.add(id);
  }
  const fs = cited.get('findings') ?? cited.set('findings', new Set()).get('findings')!;
  for (const c of m.findings) for (const id of c.factIds) fs.add(id);
  const out: ManuscriptIssue[] = [];
  for (const ch of br.chapters) {
    const have = cited.get(ch.chapter) ?? new Set<string>();
    const miss = ch.mustCover.filter((r) => !r.anyOf.some((id) => have.has(id)));
    if (miss.length) out.push(p(ch.chapter, 'coverage_missing',
      `この章で扱う重要項目に触れていません: ${miss.map((r) => `${r.label} [${r.anyOf.join(',')}]`).join(' / ')}。説明の中で扱い、その根拠 ID を evidence_ids に入れてください`));
  }
  return out;
}
