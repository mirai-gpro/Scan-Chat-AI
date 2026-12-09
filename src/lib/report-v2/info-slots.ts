/**
 * 見本の**情報表示欄**に置く Elith 原稿の文 (2026-12-09 最終仕様の追加指示)。
 *
 * 「すでに良い習慣」「既にできていること」「改善したいこと」「継続したい習慣」「確認・改善したい習慣」は
 * 報告書が利用者に情報を示す欄で、記入欄ではない。中身は**Elith 原稿の文をそのまま再掲**する (`data-elc`)。
 * 文の選び方はここに書いた**明示の規則だけ** (章・小見出し・語) で、文は 1 文字も変えない・作らない。
 * 規則に当たる文が無い回は、その欄を「未充足」として記録する (新しい文で埋めない)。
 */
import type { ElithPlan, LineRef } from './elith-layout';

export type InfoSlot = 'dietFocus' | 'dietGood' | 'exGood' | 'exImprove' | 'sleepKeep' | 'sleepImprove';

interface Source { key: string; heading?: RegExp; firstSub?: boolean; paragraph?: RegExp }
interface Rule { from: Source[]; match: RegExp; exclude?: RegExp }

const NOT_KNOWN = /未提出|未確認|確認できません|評価ができておりません/;

export const INFO_SLOT_RULES: Record<InfoSlot, Rule> = {
  // 食事 §1 (目的) のうち、検査結果に触れた文 (検査値の事実が無い回だけ使う)
  dietFocus: { from: [{ key: 'diet', firstSub: true }], match: /健診|検査結果|基準/ },
  // アブストラクトの食事の段落と食事 §1 のうち、良好と評価した文
  dietGood: { from: [{ key: 'abstract', paragraph: /^[^。]*食事/ }, { key: 'diet', firstSub: true }], match: /良好|良い状態|良いと回答|強み/ },
  // 総評「これまでの変化と生活習慣」のうち、運動・歩行に触れた文
  exGood: { from: [{ key: 'summary', heading: /生活習慣/ }], match: /運動|歩|身体活動/, exclude: NOT_KNOWN },
  // 運動 §1 (現在地) のうち、注意点と目標を述べた文
  exImprove: { from: [{ key: 'exercise', firstSub: true }], match: /一方で|留意|目標/ },
  // 総評「これまでの変化と生活習慣」のうち、睡眠・休養に触れた文
  sleepKeep: { from: [{ key: 'summary', heading: /生活習慣/ }], match: /睡眠|休養/, exclude: NOT_KNOWN },
  // アブストラクトの休養の段落のうち、記録・振り返りを勧める文
  sleepImprove: { from: [{ key: 'abstract', paragraph: /^[^。]*(休養|睡眠)/ }], match: /記録|振り返/ },
};

export interface PickedSentence { key: string; ref: LineRef; sentence: string }

const sentences = (t: string) => t.match(/[^。]+。|[^。]+$/g) ?? [];

/** 規則に当たる Elith 原稿の文を、受領の順で返す (文は原文のまま・重複しない)。 */
export function pickInfoSentences(E: ElithPlan, slot: InfoSlot): PickedSentence[] {
  const rule = INFO_SLOT_RULES[slot];
  const out: PickedSentence[] = [];
  const seen = new Set<string>();
  for (const src of rule.from) {
    const subs = E.subs.filter((x) => x.key === src.key);
    const chosen = src.firstSub ? subs.slice(0, 1) : src.heading ? subs.filter((x) => x.heading && src.heading!.test(x.heading.line.display)) : subs;
    for (const x of chosen) {
      for (const r of x.body) {
        if (r.line.kind !== 'p') continue;
        if (src.paragraph && !src.paragraph.test(r.line.display)) continue;
        for (const s of sentences(r.line.display)) {
          const t = s.trim();
          if (!t || !rule.match.test(t) || (rule.exclude && rule.exclude.test(t)) || seen.has(t)) continue;
          seen.add(t);
          out.push({ key: x.key, ref: r, sentence: t });
        }
      }
    }
  }
  return out;
}
