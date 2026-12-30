/**
 * 見本の**情報表示欄**に置く Elith 原稿の対応表 (2026-12-09 最終仕上げ指示)。
 *
 * 情報表示欄は記入欄ではない。中身は Elith 原稿の原文だけ。
 * 見出しで決まる欄は**章キー・小見出しで明示した表**で決め (文の意味で選ぶ欄は LLM の選択 = `select`)、語 (「良好」「運動」等) で文を拾わない
 * (別の文脈の文を誤って置かないため)。表の小見出し・段落が原稿に無い回は**未対応**として返し、
 * 枠は未充足 (`data-unfilled`) のまま残す (勝手に分類しない・新しい文で埋めない)。
 * 対応する小見出しが Elith 原稿の構造に無い欄は `null` (常に未充足。理由は `reason`)。
 */
import type { ElithPlan, LineRef, Sub } from './elith-layout';
import { sentenceById, type ElithSelection, type SelectSlot } from './elith-select';

export type InfoSlot =
  | 'dietFocus' | 'dietGood'
  | 'summaryKeep' | 'summaryCheck' | 'summaryPriority'
  | 'foodHave' | 'foodTry'
  | 'exGood' | 'exImprove'
  | 'sleepKeep' | 'sleepImprove'
  | 'hmRecords' | 'hmNutrition';

/** 章キー + 小見出し (番号「1. 」を除いた全文の一致) + 段落の位置 (0 始まり・p 行だけ数える。省略は小見出し全体) */
export interface SlotRef { key: string; heading: string | null; paragraph?: number; sentence?: number }
/** `ref` が配列のときは再掲専用 (複数の章から 1 文ずつ)。文の位置 `sentence` は段落の中の「。」で終わる文 (0 始まり) */
export interface SlotRule { ref: SlotRef | SlotRef[] | null; reason?: string; select?: true }

/**
 * 【2026-12-10 発注者承認】文の位置で決めていた欄 (別の原稿では注意点の文が「良い習慣」に出た = Wellfort 指摘) は、
 * LLM が Elith 原文の文番号を選ぶ方式 (`elith-select.ts`)。選択が無い・該当なしの回は欄を出さない。
 */
const SELECT: SlotRule = { ref: null, select: true, reason: 'LLM が Elith 原文から選ぶ欄 (選択が無い・該当なしの回は出さない)' };

export const INFO_SLOT_RULES: Record<InfoSlot, SlotRule> = {
  // 食事 p2: 「今回、特に見直したいこと」は検査値 (事実) の欄。値が無い回は未充足
  dietFocus: { ref: null, reason: '検査値で示す欄 (今回の健診に基準範囲外の値が無い)' },
  dietGood: SELECT,
  // 結果のポイント p3: 「できていること — 継続」「改善・確認が必要」は総評の文を LLM が選んで再掲 (2026-12-10 発注者指摘:
  // 小見出しを丸ごと入れると枠の名前と中身が合わない = 「改善・確認」に良好の文が入った)。総評の全文は枠の下に原稿の順で載せる
  summaryKeep: SELECT,
  summaryCheck: SELECT,
  summaryPriority: { ref: { key: 'summary', heading: 'これからの進め方' } },
  // 食材の選び方 p8
  foodHave: SELECT,
  foodTry: SELECT,
  // 運動 p12・睡眠 p14 (旧: 運動 §1 の第 1/第 2 段落・総評 §2 第 2 文・アブストラクト第 3 段落 = 位置で決めていた)
  exGood: SELECT,
  exImprove: SELECT,
  sleepKeep: SELECT,
  sleepImprove: SELECT,
  // 医療相談 p16
  hmRecords: { ref: { key: 'lifestyle', heading: '健康管理習慣' } },
  hmNutrition: { ref: { key: 'nutrients', heading: null } },
};

const title = (s: string) => s.replace(/^#+\s*/, '').replace(/^\d+[.．、]\s*/, '').trim();

/** 小見出しの一致する Elith の小節 (heading=null は章全体)。 */
export function subsFor(E: ElithPlan, ref: SlotRef): Sub[] {
  const subs = E.subs.filter((x) => x.key === ref.key);
  return ref.heading === null ? subs : subs.filter((x) => x.heading && title(x.heading.line.display) === ref.heading);
}

export interface SlotItem { key: string; ref: LineRef; text?: string }
export interface SlotPick { status: 'filled' | 'unmapped' | 'unsupported'; subs: Sub[]; refs: LineRef[]; items: SlotItem[]; reason?: string }

const sentences = (t: string) => t.match(/[^\u3002]+\u3002|[^\u3002]+$/g) ?? [];

function pickOne(E: ElithPlan, ref: SlotRef): SlotPick {
  const subs = subsFor(E, ref);
  const none = (reason: string): SlotPick => ({ status: 'unsupported', subs: [], refs: [], items: [], reason });
  if (!subs.length) return none(`小見出し「${ref.heading ?? ref.key}」が原稿に無い`);
  if (ref.paragraph === undefined) {
    const refs = subs.flatMap((x) => x.body);
    return { status: 'filled', subs, refs, items: subs.flatMap((x) => x.body.map((r) => ({ key: x.key, ref: r }))) };
  }
  const ps = subs[0].body.filter((r) => r.line.kind === 'p');
  const r = ps[ref.paragraph];
  if (!r) return none(`「${ref.heading ?? ref.key}」に第 ${ref.paragraph + 1} 段落が無い`);
  if (ref.sentence === undefined) return { status: 'filled', subs: [subs[0]], refs: [r], items: [{ key: subs[0].key, ref: r }] };
  const t = sentences(r.line.display)[ref.sentence];
  return t ? { status: 'filled', subs: [subs[0]], refs: [r], items: [{ key: subs[0].key, ref: r, text: t }] } : none(`「${ref.heading ?? ref.key}」第 ${ref.paragraph + 1} 段落に第 ${ref.sentence + 1} 文が無い`);
}

/** 欄の中身。`items` は再掲する原稿 (段落か、その中の 1 文)。複数の参照は 1 つでも無ければ未対応 (一部だけ出さない) */
export function pickInfoSlot(E: ElithPlan, slot: InfoSlot, sel: ElithSelection | null = null): SlotPick {
  const rule = INFO_SLOT_RULES[slot];
  if (rule.select) {
    const ids = sel?.slots[slot as SelectSlot] ?? [];
    const cat = sentenceById(E);
    const hits = ids.map((id) => cat.get(id)).filter((c): c is NonNullable<typeof c> => !!c);
    if (!hits.length) return { status: 'unmapped', subs: [], refs: [], items: [], reason: sel ? 'LLM が該当なしと判断' : 'LLM の選択が無い' };
    return { status: 'filled', subs: [...new Set(hits.map((c) => c.sub))], refs: [...new Set(hits.map((c) => c.ref))], items: hits.map((c) => ({ key: c.key, ref: c.ref, text: c.text })) };
  }
  if (!rule.ref) return { status: 'unmapped', subs: [], refs: [], items: [], reason: rule.reason };
  const picks = (Array.isArray(rule.ref) ? rule.ref : [rule.ref]).map((r) => pickOne(E, r));
  const bad = picks.find((p) => p.status !== 'filled');
  if (bad) return bad;
  return { status: 'filled', subs: picks.flatMap((p) => p.subs), refs: picks.flatMap((p) => p.refs), items: picks.flatMap((p) => p.items) };
}

/**
 * 【2026-12-16 正式仕様改訂・見出し適合ルール】見本の見出しの種類 (設計差分報告 §11)。
 * - `elith`  : Elith の章名・小見出し (そのまま出す)
 * - `structural`: 構造・案内の見出し (章題・チェック欄・持参するもの等。どの利用者にも同じ)
 * - `content`: 見本の**内容依存の見出し**。その見出しに十分一致する原稿があるときだけ出す。
 *   一致を機械で決めない (語の一致で拾わない) ので、出してよいのは
 *   `select` = LLM がその見出しに合う Elith の文を選んだときだけ / `facts` = 検査値の事実で埋まるときだけ / `never` = Elith 配置の紙面では出さない
 *   (中身の Elith 原文は、その章・小見出しの文脈のまま全文載る)。
 */
export const CONTENT_HEADINGS: Record<string, { label: string; show: 'select' | 'facts' | 'never'; note: string }> = {
  dietFocus: { label: 'dietFocus', show: 'facts', note: '基準範囲外の検査値 (事実) があるときだけ。無ければ LLM 選択 dietFocus' },
  dietGood: { label: 'dietGood', show: 'select', note: 'LLM 選択 dietGood' },
  strengths: { label: 'strengths', show: 'select', note: 'LLM 選択 summaryKeep' },
  improvements: { label: 'improvements', show: 'select', note: 'LLM 選択 summaryCheck' },
  foodHave: { label: 'foodHave', show: 'select', note: 'LLM 選択 foodHave' },
  foodTry: { label: 'foodTry', show: 'select', note: 'LLM 選択 foodTry' },
  exGood: { label: 'exGood', show: 'select', note: 'LLM 選択 exGood' },
  exImprove: { label: 'exImprove', show: 'select', note: 'LLM 選択 exImprove' },
  sleepKeep: { label: 'sleepKeep', show: 'select', note: 'LLM 選択 sleepKeep' },
  sleepImprove: { label: 'sleepImprove', show: 'select', note: 'LLM 選択 sleepImprove' },
  priority: { label: 'priority', show: 'never', note: '総評「これからの進め方」の小見出しをそのまま見出しにする' },
  hmRecords: { label: 'hmRecords', show: 'never', note: '生活習慣「健康管理習慣」の小見出しをそのまま見出しにする' },
  hmNutrition: { label: 'hmNutrition', show: 'never', note: '「必要とする栄養素」の章名を見出しにする' },
  hmLabActions: { label: 'hmLabActions', show: 'never', note: '「医療受診の目安」の章名を見出しにする (中身は受診の目安で検査値ごとの行動ではない)' },
  foodHead: { label: 'foodHead', show: 'never', note: '再掲した Elith の小見出し (例「2. 食材の選び方」) を見出しにする' },
  monthPlan: { label: 'monthPlan', show: 'never', note: '再掲した Elith の小見出し (例「4. 1か月の食事改善プラン」) を見出しにする' },
};
