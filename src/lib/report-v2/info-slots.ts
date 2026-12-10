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
export interface SlotRef { key: string; heading: string | null; paragraph?: number; sentence?: number }
/** `ref` が配列のときは再掲専用 (複数の章から 1 文ずつ)。文の位置 `sentence` は段落の中の「。」で終わる文 (0 始まり) */
export interface SlotRule { ref: SlotRef | SlotRef[] | null; reason?: string }

export const INFO_SLOT_RULES: Record<InfoSlot, SlotRule> = {
  // 食事 p2: 「今回、特に見直したいこと」は検査値 (事実) の欄。値が無い回は未充足
  dietFocus: { ref: null, reason: '検査値で示す欄 (今回の健診に基準範囲外の値が無い)' },
  // 旧: アブストラクト第 1 段落第 1 文 (見本原稿 1 件で決めた位置。別の原稿では注意点の文が入った)
  dietGood: { ref: null, reason: '2026-12-10 Wellfort 指摘で停止: 文の位置で決めると回ごとに意味が変わる (注意点が「良い習慣」に出た)。LLM の選択方式へ移すまで出さない' },
  // 結果のポイント p3: 総評の小見出しをそのまま 3 つの枠へ (残りの小見出しはカード)
  summaryKeep: { ref: { key: 'summary', heading: 'これまでの変化と生活習慣' } },
  summaryCheck: { ref: { key: 'summary', heading: '現在の健康状態' } },
  summaryPriority: { ref: { key: 'summary', heading: 'これからの進め方' } },
  // 食材の選び方 p8
  foodHave: { ref: null, reason: '原稿全体に、問診で確認できた食習慣の良い点を述べる文が無い (野菜は「普通」との記載のみ)' },
  // 旧: 食事 §1 の第 4 文 (位置で決めていた)
  foodTry: { ref: null, reason: '2026-12-10 Wellfort 指摘で停止: 文の位置で決めると回ごとに意味が変わる (注意点が「良い習慣」に出た)。LLM の選択方式へ移すまで出さない' },
  // 運動 p12: 運動 §1「運動の目的と現在地」の第 1 段落 (現在地) と第 2 段落 (注意点と目標)
  exGood: { ref: { key: 'exercise', heading: '運動の目的と現在地', paragraph: 0 } },
  exImprove: { ref: { key: 'exercise', heading: '運動の目的と現在地', paragraph: 1 } },
  // 睡眠 p14
  // 旧: 総評 §2 の第 2 文 (位置で決めていた。別の原稿では腹囲の文が入る)
  sleepKeep: { ref: null, reason: '2026-12-10 Wellfort 指摘で停止: 文の位置で決めると回ごとに意味が変わる (注意点が「良い習慣」に出た)。LLM の選択方式へ移すまで出さない' },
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
export function pickInfoSlot(E: ElithPlan, slot: InfoSlot): SlotPick {
  const rule = INFO_SLOT_RULES[slot];
  if (!rule.ref) return { status: 'unmapped', subs: [], refs: [], items: [], reason: rule.reason };
  const picks = (Array.isArray(rule.ref) ? rule.ref : [rule.ref]).map((r) => pickOne(E, r));
  const bad = picks.find((p) => p.status !== 'filled');
  if (bad) return bad;
  return { status: 'filled', subs: picks.flatMap((p) => p.subs), refs: picks.flatMap((p) => p.refs), items: picks.flatMap((p) => p.items) };
}
