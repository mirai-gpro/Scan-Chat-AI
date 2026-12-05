/**
 * 文章の組立 (固定文版) と ReportV2Document の組立。
 *
 * - `templateTextPlan` … LLM を使わず、事実から**決まった言い回し**で文を作る (origin=approved_template)。
 *   実患者データの外部送信が未承認でも紙面を組めるようにするための経路。
 * - `assembleDocument` … 文章案 (固定文でも LLM でも) に、**プログラムが確定した事実を注入**する。
 *   AI 予測・遺伝子・参考資料・推移は文章案からは一切取らない。
 */
import { createHash } from 'node:crypto';
import { LAB_AREAS } from './catalog';
import type {
  ActionItem, EvidenceBundle, EvidenceText, Fact, FindingCard, ReportV2Document, TextPlan,
} from './types';

export const fmtNum = (v: number) => (Number.isInteger(v) ? String(v) : String(v));
export const valueWithUnit = (f: Fact) => `${typeof f.value === 'number' ? fmtNum(f.value) : f.value}${f.unit ? ' ' + f.unit : ''}`;

/** 原票の基準範囲から外れているか。**基準値が無い項目は判定しない** (null)。 */
export function outOfRange(f: Fact): 'high' | 'low' | 'in' | null {
  if (typeof f.value !== 'number') return null;
  if (f.refHigh == null && f.refLow == null) return null;
  if (f.refHigh != null && f.value > f.refHigh) return 'high';
  if (f.refLow != null && f.value < f.refLow) return 'low';
  return 'in';
}

export function refLabel(f: Fact): string {
  if (f.refLow != null && f.refHigh != null) return `原票範囲${fmtNum(f.refLow)}–${fmtNum(f.refHigh)}`;
  if (f.refHigh != null) return `原票上限${fmtNum(f.refHigh)}`;
  if (f.refLow != null) return `原票下限${fmtNum(f.refLow)}`;
  return '';
}

const T = (text: string, evidenceIds: string[], medical = false, reason?: string): EvidenceText =>
  ({ text, evidenceIds, origin: 'approved_template', medicalReviewRequired: medical, ...(reason ? { reviewReason: reason } : {}) });

/** 今回の健診 (納品側・current_checkup) の事実。 */
export function currentLabFacts(b: EvidenceBundle): Fact[] {
  const keys = new Set(b.manifest.filter((m) => m.selectedRole === 'current_checkup').map((m) => m.relativeKey));
  return b.facts.filter((f) => f.domain === 'lab' && f.sourceSide === 'input' && keys.has(f.sourceKey));
}

export function areaOf(name: string) { return LAB_AREAS.find((a) => a.re.test(name)); }

const lifestyleBy = (b: EvidenceBundle, re: RegExp) => b.facts.filter((f) => f.domain === 'lifestyle' && re.test(f.name));
const SLEEP_RE = /睡眠|眠/;
const ALCOHOL_RE = /飲酒|お酒|アルコール|酒/;
const EXERCISE_RE = /運動|歩|ウォーキング|身体活動|座/;
const DIET_RE = /食|野菜|海藻|魚|間食|甘い|ご飯|主食|肉/;

export function templateTextPlan(b: EvidenceBundle): TextPlan {
  const labs = currentLabFacts(b);
  const attention = labs.filter((f) => { const r = outOfRange(f); return r === 'high' || r === 'low'; });
  const inRange = labs.filter((f) => outOfRange(f) === 'in' && /BMI|腹囲|血圧/.test(f.name));

  const strengths = inRange.slice(0, 3).map((f) => T(`${f.name} ${valueWithUnit(f)}は検査票の基準範囲内（${refLabel(f)}）`, [f.factId]));
  const needsAttention = attention.slice(0, 5).map((f) => T(`${f.name} ${valueWithUnit(f)}（${refLabel(f)}）`, [f.factId]));

  // 領域ごとの「気になる数値と次の行動」
  const byArea = new Map<string, Fact[]>();
  for (const f of attention) {
    const a = areaOf(f.name)?.area ?? 'その他';
    (byArea.get(a) ?? byArea.set(a, []).get(a)!).push(f);
  }
  const findings: FindingCard[] = [...byArea.entries()].map(([area, fs]) => ({
    area,
    factIds: fs.map((f) => f.factId),
    nextAction: T(
      `次の行動｜${LAB_AREAS.find((x) => x.area === area)?.action ?? '結果票を持参し、医療機関で確認する。'}`,
      fs.map((f) => f.factId), true, '受診行動に関わる表現のため医学的確認が必要',
    ),
  }));

  const sleep = lifestyleBy(b, SLEEP_RE);
  const alcohol = lifestyleBy(b, ALCOHOL_RE);
  const exercise = lifestyleBy(b, EXERCISE_RE);
  const diet = lifestyleBy(b, DIET_RE);
  const ids = (fs: Fact[]) => fs.map((f) => f.factId);

  const actions: ActionItem[] = [];
  const add = (theme: ActionItem['theme'], title: string, why: string, ev: string[], track: string, medical = false) => {
    actions.push({ id: `act-${actions.length + 1}`, theme, title: T(title, ev), rationale: T(why, ev, medical), trackingLabel: track });
  };
  if (diet.length || attention.some((f) => /血糖|コレステロール|中性脂肪|尿酸/.test(f.name))) {
    add('diet', '食事を整える', '主食・主菜・副菜の組み合わせを整え、内容を記録する。', ids(diet.length ? diet : attention).slice(0, 4), '食事バランスを記録');
  }
  if (exercise.length) add('exercise', '体を動かす', '歩行や立ち上がりなど、続けやすい活動を記録する。', ids(exercise).slice(0, 4), '歩いた日・立った回数');
  if (sleep.length) add('sleep', '睡眠を整える', '睡眠時間と朝の休養感を記録する。', ids(sleep).slice(0, 4), '睡眠時間と休養感');
  if (alcohol.length) add('alcohol', '飲酒を見直す', '飲酒日と量を見える化して振り返る。', ids(alcohol).slice(0, 4), '飲酒日と量');
  if (attention.length) {
    add('checkup', '検査結果を確認', `${[...new Set(attention.map((f) => f.name))].slice(0, 3).join('・')}などの確認事項を持って医療機関へ。`,
      ids(attention).slice(0, 5), '検査結果・相談事項', true);
  }

  return {
    strengths,
    needsAttention,
    priorityAction: attention.length
      ? T('健診原票を持参して医療機関に相談し、日々の食事・歩行・飲酒・睡眠を記録する。', ids(attention).slice(0, 5), true, '受診行動に関わる表現')
      : null,
    actions,
    findings,
    dietFocus: needsAttention.slice(0, 3),
    dietGood: diet.slice(0, 3).map((f) => T(`${f.name}：${f.value}`, [f.factId])),
    exerciseGood: exercise.slice(0, 3).map((f) => T(`${f.name}：${f.value}`, [f.factId])),
    exerciseImprove: [],
    sleepKeep: sleep.slice(0, 3).map((f) => T(`${f.name}：${f.value}`, [f.factId])),
    sleepImprove: [],
    generator: 'template/0.1',
  };
}

export function manifestHash(b: EvidenceBundle): string {
  const rows = b.manifest.map((m) => `${m.sourcePrefix}|${m.relativeKey}|${m.sha256}|${m.selectedRole}`).sort();
  return createHash('sha256').update(rows.join('\n')).digest('hex');
}

export function assembleDocument(
  b: EvidenceBundle, text: TextPlan, opts: { displayName: string; dropped?: { text: string; reason: string }[] },
): ReportV2Document {
  const byName = (n: string) => b.facts.find((f) => f.domain === 'health_age' && f.name === n);
  const wa = byName('ウェルネス年齢');
  const age = byName('実年齢');
  const labs = currentLabFacts(b);
  const ai = b.facts.filter((f) => f.domain === 'ai_prediction');
  const gn = b.facts.filter((f) => f.domain === 'genetic');
  const ls = b.facts.filter((f) => f.domain === 'lifestyle');
  return {
    schemaVersion: 'report-v2/0.1',
    uid: b.uid,
    selectedGeneration: b.selectedGeneration,
    selectionManifestHash: manifestHash(b),
    patientDisplay: {
      name: opts.displayName.replace(/様\s*$/, ''),
      age: typeof age?.value === 'number' ? age.value : null,
      wellnessAge: typeof wa?.value === 'number' ? wa.value : null,
      wellnessAgeTestDate: wa?.testDate ?? null,
      checkupDate: labs[0]?.testDate ?? wa?.testDate ?? null,
    },
    facts: b.facts,
    text,
    // 順位・縮尺はコードで決める (医学的重要度のランキングではない)。
    aiPredictions: [...ai].sort((x, y) => Number(y.value) - Number(x.value)).map((f) => ({
      name: f.name, tenYearFactId: f.factId, fiveYearFactId: f.factId, relativeRiskFactId: f.factId,
    })),
    aiPredictionDate: ai[0]?.testDate ?? null,
    geneticRisks: [...gn].sort((x, y) => Number(y.value) - Number(x.value)).map((f) => ({
      name: f.name, ratioFactId: f.factId,
      category: (f.attrs?.category as string | null) ?? null, incidence: (f.attrs?.incidence as string | null) ?? null,
    })),
    geneticTestDate: gn[0]?.testDate ?? null,
    trends: b.trends,
    lifestyle: ls.map((f) => ({ factId: f.factId, question: f.name, answer: String(f.value) })),
    lifestyleDate: ls[0]?.testDate ?? null,
    references: b.references,
    audit: { reviewFlags: b.flags, droppedTexts: opts.dropped ?? [] },
    draft: true,
  };
}
