/**
 * LLM への入力・指示・送受信。**顧客向けの文章はすべて LLM が書く** (発注者指示 2026-12-05)。
 *
 * - 入力は**間引かない**: 全事実 (検査値・正常値・ウェルネス年齢・AI 予測・遺伝子・問診・過去分)、
 *   Elith 原文の全章 (`el:<key>`)・参考資料名・推移。氏名・UID・ファイルパス・SHA は送らない。
 *   入力が上限を超えたら**黙って切り詰めず**失敗にする (`input_exceeds_limit`。分割は未実装)。
 * - **実患者データの外部送信は未承認** (2026-12-05 時点)。`bundle.synthetic` が false なら
 *   `allowRealPatientData` を明示しない限り送らない (`generate.ts` が `generation_failed` にする)。
 * - 送受信の実体は `LlmTransport` で差し替える (本番 = `geminiTransport`、試験 = scripts/ のスタブ)。
 *   **src にはスタブを置かない**。
 */
import { currentLabFacts, outOfRange } from './compose';
import type { EvidenceBundle } from './types';

export const PROMPT_VERSION = 'report-v2-manuscript/1.4';
/** 入力の上限 (文字数)。超えたら切り詰めずに失敗させる。 */
export const MAX_INPUT_CHARS = 600_000;

export type LlmTask = 'generate' | 'revise' | 'audit';

export interface LlmTransport {
  readonly model: string;
  /** `user` は JSON 文字列で、先頭のキー `task` で用途が分かる。 */
  generate(system: string, user: string, schema: unknown): Promise<string>;
}

export class LlmNotAllowedError extends Error {}

/** LLM へ渡す入力 (全件)。 */
export function buildLlmInput(b: EvidenceBundle) {
  const current = new Set(currentLabFacts(b).map((f) => f.factId));
  return {
    facts: b.facts.map((f) => ({
      fact_id: f.factId,
      domain: f.domain,
      item: f.name,
      value: f.value,
      unit: f.unit ?? null,
      ref_low: f.refLow ?? null,
      ref_high: f.refHigh ?? null,
      flag: f.flag ?? null,
      range_vs_reference: f.domain === 'lab' ? outOfRange(f) : null,
      is_current_checkup: current.has(f.factId),
      test_date: f.testDate,
      date_origin: f.dateOrigin,
      attrs: f.attrs ?? null,
    })),
    elith_sections: b.elithSections.map((s) => ({ evidence_id: `el:${s.key}`, section_name: s.sectionName, text: s.text })),
    elith_wellness_age: b.elithHealthAge,
    references: b.references.map((r) => r.title),
    trends: b.trends.map((t) => ({ item: t.name, unit: t.unit, kind: t.kind, points: t.points.map((x) => ({ date: x.date, value: x.value, fact_id: x.factId })) })),
    held_items: b.flags.filter((f) => /duplicate_conflict/.test(f.code)).map((f) => f.scope),
  };
}

export function inputCoverage(b: EvidenceBundle) {
  return {
    facts: b.facts.length,
    elithSections: b.elithSections.map((s) => ({ key: s.key, chars: s.text.length })),
    references: b.references.length,
  };
}

const RULES = [
  '【根拠】すべての文に evidence_ids を付ける。値は facts の fact_id か、Elith 原文の evidence_id (el:…) だけ。',
  '【数値】文に書く数値・日付は、その文の evidence_ids が指す根拠に在るものだけ。新しい数値・目標値・カロリー・回数を作らない。',
  '【範囲】range_vs_reference が high/low の検査値を「基準内」「問題なし」と書かない。in を「基準外」と書かない。',
  '【禁止】診断の断定、治癒や効果の約束、受診時期の指定、薬や治療の指示、恐怖をあおる言い方、叱責・恥を与える言い方をしない。',
  '【範囲外の値】is_current_checkup が true で range_vs_reference が high/low の検査値は、すべて findings のどれかの factIds に入れる。',
  '【材料】AI疾病予測 (domain=ai_prediction)・遺伝子 (genetic) の事実がある場合だけ、その解説を書く。無い場合は null。held_items は掲載保留の項目なので触れない。',
  '【日付】健診・AI予測・遺伝子・問診は検査日・回答日が違う。日付を書くときは、その事実の test_date を使い、混同しない。',
  '【形式】マークアップ・URL・箇条書き記号を文に入れない。1 文 240 字以内。一般の読者が短時間で理解でき、具体的に行動できる日本語にする。',
  '【範囲】良好な点も評価する。食事・運動・睡眠・飲酒の提案は、問診の回答と検査値に結び付けて具体的に書く。',
  '【見本の情報密度・献立】diet.menus は必ず18品。各 description は日本語40〜65文字を目安に2文で書く。具体的な食材の組み合わせ＋その食事を選ぶ理由や実践方法を記す。短い定型文や料理名の言い換えだけにしない。根拠にない数値は書かない。',
  '【見本の情報密度・運動】exercise.activities は必ず11種目。各 description は日本語65〜115文字を目安に2〜3文で書く。種目の進め方・負荷の調整・日常生活での実践例を具体化する。根拠にない回数・期間・運動強度の数値を作らない。',
  '【見本の情報密度・1か月プラン】diet.weekly は4件。食事ページに載る各週の見出しで、日本語20〜40文字の1文 (例の形: 主食を雑穀にして野菜を先に食べる)。diet.fourWeek の文をそのまま写さない。',
  '【見本の情報密度・4週間】diet.fourWeek は4件。各週は日本語110〜170文字・3文で書く。その週に試す具体的な行動、diet.menus に書いた料理名を1〜2品挙げた使い方、週末に振り返る観点を必ず含める。1文だけの要約にしない。',
  '【見本の情報密度・食材】diet.foodChoices は5件 (category は 主食・主菜・副菜・飲み物・調理法 の順)。各 text は日本語30〜60文字で具体的な食材名と選び方を書く。diet.convenience は3件、各25〜45文字で外食・コンビニでの具体的な選び方を書く。diet.foodKeep (食材選びで既にできていること) と diet.foodTry (食材選びで改善したいこと) はそれぞれ3件、各20〜40文字で問診の回答に結び付けて書く。diet.fourWeekChecks は3件、4週間プランを実行できたか記録する「〜した」で終わる20文字以内の項目にする。',
  '【見本の情報密度・要点】summary.strengths と summary.improvements はそれぞれ3件 (該当が無い場合のみ減らす)。各40〜90文字で、検査値・問診のどの結果かを具体的に名指しする。summary.priority は60〜110文字。diet.focus と diet.good もそれぞれ3件。',
  '【見本の情報密度・生活】sleep.keep と sleep.improve はそれぞれ3件。sleep.actions は4件 (就寝・起床・休養感など記録できる具体的な行動を20文字以内で)。alcoholSmoking.actions は4件 (記録できる具体的な行動)。exercise.good と exercise.improve はそれぞれ3件。healthManagement の各欄は3件。review の各欄は3件。',
  '【見本の情報密度・行動とチェック】actions の description は日本語60〜100文字・2文、tracking は記録の仕方を具体的に書く。checkSheets.diet は8件、checkSheets.exercise は exercise.activities の11種目に対応する11件、checkSheets.lifestyle は8件。各項目は「〜した」で記録できる20文字以内の短い文にする。',
  '【根拠IDの厳守】evidence_ids は入力 facts[].fact_id または elith_sections[].evidence_id に実在する文字列だけ。連番の推測で新しい ls-XXX / hc-XXX 等を作らない。裏付けのある根拠がなければ文章を根拠のある内容へ書き換える。',
].join('\n');

export const SYSTEM_GENERATE = [
  'あなたは健康報告書の執筆者です。与えられた検査結果・Elith の解析文・問診をもとに、一般の読者向けの報告書原稿を書きます。',
  '原稿の文章はすべてあなたが書きます。プログラムは文章を一切補いません。指定の JSON の形で全章を書いてください。',
  RULES,
].join('\n');

export const SYSTEM_REVISE = [
  'あなたは健康報告書の執筆者です。前回の原稿に、検証で見つかった問題 (issues) があります。',
  '問題をすべて解消した原稿全体を、同じ JSON の形で書き直してください。問題の無い箇所も含めて全章を返します。',
  RULES,
].join('\n');

export const SYSTEM_AUDIT = [
  'あなたは健康報告書の監査担当です。原稿を入力 (facts・Elith 原文) と照らし、次の問題だけを issues に挙げてください。',
  'contradiction (入力や原稿内の他の記述と矛盾)、over_interpretation (入力が言っていないことを言う・過度な解釈)、',
  'ungrounded (evidence_ids の根拠が文の内容を支えていない)、semantic_mismatch (数値は合っているが意味が違う)、vague (具体性が無く行動に移せない)。',
  '【厳密な監査基準】原稿が現在の検査値について正しい記述をしていれば、過去に異なる測定値があっただけで contradiction としない。正常な LDL と基準外の総コレステロールは両立する。現在値への正しい言及に追加の背景説明が無いこと自体は semantic_mismatch ではない。',
  '【推移の表現】「高めの推移」「変動が見られる」は必ずしも単調増加を意味しない。「上がり続けている」と明記していない限り、その表現だけで矛盾と判定しない。明確に反証できる箇所だけ報告する。',
  '【指摘の質】推論や一般論だけで問題を作らない。入力の具体的な証拠と原稿の実際の語句が矛盾する場合だけ指摘する。問題が確認できない場合は issues:[] を返す。',
  'path は原稿内の位置 (例 summary.strengths[0])。問題が無ければ issues は空配列。文章を書き直さないでください。',
].join('\n');

export const AUDIT_SCHEMA = {
  type: 'object',
  properties: {
    issues: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          code: { type: 'string', enum: ['contradiction', 'over_interpretation', 'ungrounded', 'semantic_mismatch', 'vague'] },
          message: { type: 'string' },
        },
        required: ['path', 'code', 'message'],
      },
    },
  },
  required: ['issues'],
};

/** 本番用の送受信 (既存 `gemini.ts` を使う)。サーバ側からだけ呼ぶ。 */
/** 1 回の呼び出しの記録 (トークン数・所要時間)。本文は持たない。 */
export interface LlmCallRecord {
  task: string;
  ms: number;
  ok: boolean;
  promptTokens: number | null;
  outputTokens: number | null;
  thoughtsTokens: number | null;
  totalTokens: number | null;
  finishReason: string | null;
  error?: string;
}

/** Google responseSchema can return 400 'too many states' for nested minItems/maxItems.
 * Remove only these server-side generation constraints; parseManuscript and
 * validateManuscript continue to enforce the original SHAPE exact counts.
 */
function schemaForGemini(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(schemaForGemini);
  if (v && typeof v === 'object') {
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>)
        .filter(([k]) => k !== 'minItems' && k !== 'maxItems')
        .map(([k, value]) => [k, schemaForGemini(value)]),
    );
  }
  return v;
}

export async function geminiTransport(apiKey: string, model: string, onCall?: (r: LlmCallRecord) => void): Promise<LlmTransport> {
  const { callGemini, extractText } = await import('../gemini');
  return {
    model,
    async generate(system, user, schema) {
      let task = 'unknown';
      try { task = String((JSON.parse(user) as { task?: unknown }).task ?? 'unknown'); } catch { /* 記録用のみ */ }
      const t0 = Date.now();
      try {
        // Gemini's constrained schema rejects this long multi-chapter document
        // with HTTP 400 "too many states". Keep the COMPLETE shape in the prompt,
        // use JSON MIME without a provider-enforced schema, then run our strict
        // SHAPE + evidence + numeric validation on the generated manuscript.
        const isAudit = task === 'audit';
        const payload = JSON.parse(user) as Record<string, unknown>;
        const effectiveUser = isAudit ? user : JSON.stringify({
          ...payload,
          required_output_json_schema: schema,
          output_rule: 'Return one valid JSON object matching every property and all array length constraints in required_output_json_schema. Do not omit fields.',
        });
        const res = await callGemini(apiKey, {
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: effectiveUser }] }],
          generationConfig: { responseMimeType: 'application/json', ...(isAudit ? { responseSchema: schemaForGemini(schema) } : {}), maxOutputTokens: 32768 },
        }, model);
        const u = res.usageMetadata ?? {};
        onCall?.({ task, ms: Date.now() - t0, ok: true,
          promptTokens: u.promptTokenCount ?? null, outputTokens: u.candidatesTokenCount ?? null,
          thoughtsTokens: u.thoughtsTokenCount ?? null, totalTokens: u.totalTokenCount ?? null,
          finishReason: (res.candidates?.[0] as { finishReason?: string } | undefined)?.finishReason ?? null });
        return extractText(res);
      } catch (e) {
        onCall?.({ task, ms: Date.now() - t0, ok: false, promptTokens: null, outputTokens: null, thoughtsTokens: null, totalTokens: null, finishReason: null, error: (() => {
          const err = e as Error & { body?: string; status?: number };
          // Provider 4xx details are essential to identify response-schema
          // incompatibility. Never log request contents, prompts or API keys.
          let provider = '';
          try {
            const j = JSON.parse(err.body ?? '') as {error?: {message?: string; status?: string}};
            provider = String(j.error?.status ?? '') + ': ' + String(j.error?.message ?? '');
          } catch { /* Do not persist unstructured provider responses. */ }
          return [String(err.message ?? e), provider].filter(Boolean).join(' | ').slice(0, 500);
        })() });
        throw e;
      }
    },
  };
}
