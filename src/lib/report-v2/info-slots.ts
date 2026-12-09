/**
 * 見本の**情報表示欄**に置く Elith 原稿の対応表 (2026-12-09 最終仕上げ指示)。
 *
 * 情報表示欄は記入欄ではない。中身は Elith 原稿の原文だけ。
 * 対応は**章キー・小見出し・段落の位置で明示した表**だけで決め、語 (「良好」「運動」等) で文を拾わない
 * (別の文脈の文を誤って置かないため)。表の小見出し・段落が原稿に無い回は**未対応**として返し、
 * 枠は未充足 (`data-unfilled`) のまま残す (勝手に分類しない・新しい文で埋めない)。
 * 対応する小見出しが Elith 原稿の構造に無い欄は `null` (常に未充足。理由は `reason`)。
 */
import type { ElithPlan, LineRef, Sub } from './elith-layout';

export type InfoSlot =
  | 'dietFocus' | 'dietGood'
  | 'summaryKeep' | 'summaryCheck' | 'summaryPriority'
  | 'foodHave' | 'foodTry'
  | 'exGood' | 'exImprove'
  | 'sleepKeep' | 'sleepImprove'
  | 'hmRecords' | 'hmNutrition';

/** 章キー + 小見出し (番号「1. 」を除いた全文の一致) + 段落の位置 (0 始まり・p 行だけ数える。省略は小見出し全体) */
export interface SlotRef { key: string; heading: string | null; paragraph?: number }
export interface SlotRule { ref: SlotRef | null; reason?: string }

export const INFO_SLOT_RULES: Record<InfoSlot, SlotRule> = {
  // 食事 p2: 「今回、特に見直したいこと」は検査値 (事実) の欄。値が無い回は未充足
  dietFocus: { ref: null, reason: '検査値で示す欄 (今回の健診に基準範囲外の値が無い)' },
  dietGood: { ref: null, reason: '食事の章に「良い習慣」を述べる小見出しが無い' },
  // 結果のポイント p3: 総評の小見出しをそのまま 3 つの枠へ (残りの小見出しはカード)
  summaryKeep: { ref: { key: 'summary', heading: 'これまでの変化と生活習慣' } },
  summaryCheck: { ref: { key: 'summary', heading: '現在の健康状態' } },
  summaryPriority: { ref: { key: 'summary', heading: 'これからの進め方' } },
  // 食材の選び方 p8
  foodHave: { ref: null, reason: '食事の章に問診でできていることを述べる小見出しが無い' },
  foodTry: { ref: null, reason: '食事の章に改善候補を述べる小見出しが無い' },
  // 運動 p12: 運動 §1「運動の目的と現在地」の第 1 段落 (現在地) と第 2 段落 (注意点と目標)
  exGood: { ref: { key: 'exercise', heading: '運動の目的と現在地', paragraph: 0 } },
  exImprove: { ref: { key: 'exercise', heading: '運動の目的と現在地', paragraph: 1 } },
  // 睡眠 p14
  sleepKeep: { ref: null, reason: '睡眠の章に継続したい習慣を述べる小見出しが無い' },
  // アブストラクトは見出しの無い 3 段落 (食事・身体活動・休養の順)。休養の段落を再掲する
  sleepImprove: { ref: { key: 'abstract', heading: null, paragraph: 2 } },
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

export interface SlotPick { status: 'filled' | 'unmapped' | 'unsupported'; subs: Sub[]; refs: LineRef[]; reason?: string }

/** 欄の中身。`refs` は原稿の行 (段落指定なら 1 段落・無ければ小節の本文すべて)。 */
export function pickInfoSlot(E: ElithPlan, slot: InfoSlot): SlotPick {
  const rule = INFO_SLOT_RULES[slot];
  if (!rule.ref) return { status: 'unmapped', subs: [], refs: [], reason: rule.reason };
  const subs = subsFor(E, rule.ref);
  if (!subs.length) return { status: 'unsupported', subs: [], refs: [], reason: `小見出し「${rule.ref.heading ?? rule.ref.key}」が原稿に無い` };
  if (rule.ref.paragraph === undefined) return { status: 'filled', subs, refs: subs.flatMap((x) => x.body) };
  const ps = subs[0].body.filter((r) => r.line.kind === 'p');
  const r = ps[rule.ref.paragraph];
  return r ? { status: 'filled', subs: [subs[0]], refs: [r] } : { status: 'unsupported', subs: [], refs: [], reason: `「${rule.ref.heading}」に第 ${rule.ref.paragraph + 1} 段落が無い` };
}
