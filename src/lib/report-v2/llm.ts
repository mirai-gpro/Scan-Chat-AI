/**
 * LLM による文章案 (Structured Output)。**文章だけ。数値・病名・URL は使わない。**
 *
 * - 入力は Evidence Bundle から抜いた最小限 (fact_id・項目名・値・基準値・問診回答)。
 *   氏名・UID・ファイルパスは送らない。
 * - **実患者データの外部送信は未承認** (2026-12-05 時点)。`bundle.synthetic` が false のときは
 *   `allowRealPatientData` を明示しない限り呼ばずに例外にする。
 * - 応答は JSON Schema で縛り、さらに `validate.ts` で根拠・数値・禁止表現を検査する。
 * - 送受信の実体は `LlmTransport` で差し替える (試験はスタブ、本番は `geminiTransport`)。
 */
import { outOfRange } from './compose';
import type { ActionItem, EvidenceBundle, EvidenceText, FindingCard, TextPlan } from './types';

export interface LlmTransport {
  readonly model: string;
  generate(system: string, user: string, schema: unknown): Promise<string>;
}

const TEXT = {
  type: 'object',
  properties: {
    text: { type: 'string' },
    evidence_ids: { type: 'array', items: { type: 'string' } },
    medical_review_required: { type: 'boolean' },
  },
  required: ['text', 'evidence_ids', 'medical_review_required'],
};
const TEXTS = { type: 'array', items: TEXT };

export const PLAN_SCHEMA = {
  type: 'object',
  properties: {
    strengths: TEXTS,
    needs_attention: TEXTS,
    priority_action: TEXT,
    actions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          theme: { type: 'string', enum: ['diet', 'exercise', 'sleep', 'alcohol', 'checkup'] },
          title: TEXT, rationale: TEXT, tracking_label: { type: 'string' },
        },
        required: ['theme', 'title', 'rationale', 'tracking_label'],
      },
    },
    diet_good: TEXTS, exercise_good: TEXTS, exercise_improve: TEXTS, sleep_keep: TEXTS, sleep_improve: TEXTS,
  },
  required: ['strengths', 'needs_attention', 'actions'],
};

export const SYSTEM_PROMPT = [
  'あなたは健康報告書の文章を、一般の読者が短時間で理解できる日本語に整える編集者です。',
  '【厳守】与えられた facts にある項目名・数値・単位だけを使う。新しい数値・病名・目標値を作らない。',
  '【厳守】各文の evidence_ids には、その文の根拠になった fact_id だけを入れる。',
  '【厳守】診断の断定、治癒や効果の約束、受診時期の指定、薬や治療の指示、恐怖をあおる表現をしない。',
  '受診・相談に触れる文は medical_review_required を true にする。',
  '5つの行動 (actions) は「食事・運動・睡眠・飲酒・検査結果の確認」のうち根拠がある主題だけを、1文で具体的に書く。',
  '1文は80字以内。叱責や恥を与える言い方をしない。',
].join('\n');

/** LLM へ渡す最小入力 (氏名・UID・パスを含めない)。 */
export function buildLlmInput(b: EvidenceBundle) {
  return {
    facts: b.facts
      .filter((f) => f.domain === 'lab' && f.sourceSide === 'input' && f.dateOrigin !== 'folder_date' || f.domain === 'lifestyle')
      .filter((f) => f.domain !== 'lab' || outOfRange(f) !== null)
      .slice(0, 80)
      .map((f) => ({
        fact_id: f.factId, item: f.name, value: f.value, unit: f.unit ?? null,
        ref_low: f.refLow ?? null, ref_high: f.refHigh ?? null,
        range: f.domain === 'lab' ? outOfRange(f) : null,
      })),
  };
}

type Raw = { text?: unknown; evidence_ids?: unknown; medical_review_required?: unknown };
const toText = (r: Raw | undefined | null): EvidenceText | null => {
  if (!r || typeof r.text !== 'string') return null;
  return {
    text: r.text.trim(),
    evidenceIds: Array.isArray(r.evidence_ids) ? r.evidence_ids.filter((x): x is string => typeof x === 'string') : [],
    origin: 'llm_rephrase',
    // LLM の言い換えは全文を医学的確認の対象にする (本人申告の false を信用しない)。
    medicalReviewRequired: true,
    reviewReason: r.medical_review_required === true ? 'LLM が受診・相談に関わると申告' : 'LLM による言い換え',
  };
};
const toTexts = (v: unknown) => (Array.isArray(v) ? v.map((x) => toText(x as Raw)).filter((x): x is EvidenceText => !!x) : []);

export class LlmNotAllowedError extends Error {}

export async function llmTextPlan(
  b: EvidenceBundle, transport: LlmTransport, opts: { allowRealPatientData?: boolean; findings?: FindingCard[] } = {},
): Promise<TextPlan> {
  if (!b.synthetic && !opts.allowRealPatientData) {
    throw new LlmNotAllowedError('実患者データの外部 LLM 送信は未承認です (合成データのみ可)');
  }
  const input = buildLlmInput(b);
  const raw = await transport.generate(SYSTEM_PROMPT, JSON.stringify(input), PLAN_SCHEMA);
  let j: Record<string, unknown>;
  try { j = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, '')); }
  catch { throw new Error('llm_unparsable'); }
  const actions: ActionItem[] = (Array.isArray(j.actions) ? j.actions : []).slice(0, 5).flatMap((a, i) => {
    const o = a as Record<string, unknown>;
    const title = toText(o.title as Raw);
    const rationale = toText(o.rationale as Raw);
    const theme = o.theme as ActionItem['theme'];
    if (!title || !rationale || !['diet', 'exercise', 'sleep', 'alcohol', 'checkup'].includes(theme)) return [];
    return [{ id: `act-${i + 1}`, theme, title, rationale, trackingLabel: String(o.tracking_label ?? '').slice(0, 30) }];
  });
  return {
    strengths: toTexts(j.strengths),
    needsAttention: toTexts(j.needs_attention),
    priorityAction: toText(j.priority_action as Raw),
    actions,
    findings: opts.findings ?? [],
    dietFocus: toTexts(j.needs_attention).slice(0, 3),
    dietGood: toTexts(j.diet_good),
    exerciseGood: toTexts(j.exercise_good),
    exerciseImprove: toTexts(j.exercise_improve),
    sleepKeep: toTexts(j.sleep_keep),
    sleepImprove: toTexts(j.sleep_improve),
    generator: `llm:${transport.model}`,
  };
}

/** 本番用の送受信 (既存 `gemini.ts` を使う)。サーバ側からだけ呼ぶ。 */
export async function geminiTransport(apiKey: string, model: string): Promise<LlmTransport> {
  const { callGemini, extractText } = await import('../gemini');
  return {
    model,
    async generate(system, user, schema) {
      const res = await callGemini(apiKey, {
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: user }] }],
        generationConfig: { responseMimeType: 'application/json', responseSchema: schema, maxOutputTokens: 4096 },
      }, model);
      return extractText(res);
    },
  };
}
