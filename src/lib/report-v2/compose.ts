/**
 * ReportV2Document の組立。**文章は作らない。**
 *
 * - 文章は LLM 原稿 (`Manuscript`) をそのまま入れる (1 文字も変えない)。
 * - AI 予測・遺伝子・参考資料・推移・検査値は事実 (`Fact`) から入れ、原稿からは一切取らない。
 * - 並び順・縮尺はコードで決める (医学的重要度のランキングではない)。
 *
 * 2026-12-05 の発注者指示で、固定文で組む `templateTextPlan` は**撤去**した (V2 の文章は LLM 専任)。
 */
import { buildReportBrief } from './brief';
import { createHash } from 'node:crypto';
import { L } from './labels';
import { HEALTH_AGE_NAMES } from './evidence';
import type { EvidenceBundle, Fact, GenerationTrace, Manuscript, ReportV2Document } from './types';

export const fmtNum = (v: number) => String(v);
export const valueWithUnit = (f: Fact) => `${typeof f.value === 'number' ? fmtNum(f.value) : f.value}${f.unit ? ' ' + f.unit : ''}`;

/** 原票の基準範囲から外れているか。**基準値が無い項目は判定しない** (null)。 */
export function outOfRange(f: Fact): 'high' | 'low' | 'in' | null {
  if (typeof f.value !== 'number') return null;
  if (f.refHigh == null && f.refLow == null) return null;
  if (f.refHigh != null && f.value > f.refHigh) return 'high';
  if (f.refLow != null && f.value < f.refLow) return 'low';
  return 'in';
}

/** 事実の出どころの検査種別 (Elith 受け渡しの format_id)。取れなければ ''。 */
export function sourceKind(f: Pick<Fact, 'sourceKey'>): string {
  return (String(f.sourceKey ?? '').match(/(HealthCheckupData|BloodTestData|CancerRiskAssessmentData|GeneticTestResultData|LifestyleQuestionnaireData|HealthAgeData|Other)_date/) ?? [])[1] ?? '';
}

export function refLabel(f: Fact): string {
  if (f.refLow != null && f.refHigh != null) return `${L.refRange}${fmtNum(f.refLow)}–${fmtNum(f.refHigh)}`;
  if (f.refHigh != null) return `${L.refHigh}${fmtNum(f.refHigh)}`;
  if (f.refLow != null) return `${L.refLow}${fmtNum(f.refLow)}`;
  return '';
}

/** 今回の健診 (納品側・current_checkup) の事実。 */
export function currentLabFacts(b: EvidenceBundle): Fact[] {
  const keys = new Set(b.manifest.filter((m) => m.selectedRole === 'current_checkup').map((m) => m.relativeKey));
  return b.facts.filter((f) => f.domain === 'lab' && f.sourceSide === 'input' && keys.has(f.sourceKey));
}

export function manifestHash(b: EvidenceBundle): string {
  const rows = b.manifest.map((m) => `${m.sourcePrefix}|${m.relativeKey}|${m.sha256}|${m.selectedRole}`).sort();
  return createHash('sha256').update(rows.join('\n')).digest('hex');
}

export function assembleDocument(
  b: EvidenceBundle, manuscript: Manuscript, generation: GenerationTrace, opts: { displayName: string },
): ReportV2Document {
  const byName = (n: string) => b.facts.find((f) => f.domain === 'health_age' && f.name === n);
  const wa = byName(HEALTH_AGE_NAMES.wellness);
  const age = byName(HEALTH_AGE_NAMES.actual);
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
      name: opts.displayName.replace(new RegExp(`${L.honorific}\\s*$`), ''),
      age: typeof age?.value === 'number' ? age.value : null,
      wellnessAge: typeof wa?.value === 'number' ? wa.value : null,
      wellnessAgeTestDate: wa?.testDate ?? null,
      checkupDate: labs[0]?.testDate ?? wa?.testDate ?? null,
    },
    facts: b.facts,
    manuscript,
    generation,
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
    elithText: b.elithSource?.sections ?? [],
    elithUndisplayedKeys: b.elithSource?.otherKeys ?? [],
    elithHealthAge: b.elithSource?.healthAge ?? b.elithHealthAge ?? null,
    audit: { reviewFlags: b.flags },
    draft: true,
    brief: buildReportBrief(b),
  };
}
