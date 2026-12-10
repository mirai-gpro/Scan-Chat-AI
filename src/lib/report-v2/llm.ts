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
import { briefForLlm, buildReportBrief } from './brief';
import { currentLabFacts, outOfRange, sourceKind } from './compose';
import type { EvidenceBundle } from './types';

/**
 * V2 本番の採用モデル (2026-12-06 比較で決定・品質優先)。gemini-3.1-flash-lite と同一合成データ・同一コミットで比較し、
 * 具体性・個別性・情報量と推移方向の正確さで上回った。公式モデルページ上 gemini-3.5-flash は gemini-3.6-flash へ転送される
 * (実際の応答モデルは呼び出し記録の modelVersion に残る)。設計差分報告 §10.5。
 */
import { diagnoseError } from './visuals';
export const REPORT_V2_DEFAULT_MODEL = 'gemini-3.5-flash';
export const PROMPT_VERSION = 'report-v2-manuscript/3.3';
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
      source: sourceKind(f) || null,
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
    // 何を載せるかはプログラムが決めている (brief.ts)。LLM はこれを説明する。
    chapter_briefs: briefForLlm(buildReportBrief(b)),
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
  '【何を書くか】入力の chapter_briefs が、各章で扱う重要情報をすでに選んでいる (プログラムが決定済み)。あなたは選び直さず、それを説明する。chapters[].must_cover の各項目は、その章の文で必ず扱い、any_of のどれかの根拠 ID を evidence_ids に入れる。brief に無い事実は補足として使ってよいが主役にしない。',
  '【どう書くか】検査値・問診の回答・推移を結び付けて、その値が何を意味するか、なぜこの人にとって大事か、何をすればよいかを自然な日本語で説明する。relations は「一緒に見直すとよい組み合わせ」の手掛かりで、因果の根拠ではない。数値は理解を助けるときに使い、すべての文に数値を入れる必要はない。短く具体的に、1 項目 1〜2 文で書く。',
  '【根拠】すべての文に evidence_ids を付ける。値は facts の fact_id か、Elith 原文の evidence_id (el:…) だけ。入力に実在する ID だけを使い、連番を推測して作らない。',
  '【数値】文に書く数値・日付は、その文の evidence_ids が指す根拠に在るものだけ。新しい数値・目標値・カロリー・回数を作らない。',
  '【範囲】range_vs_reference が high/low の値を「基準内」「問題なし」「基準値付近」と書かない。in を「基準外」と書かない。',
  '【出どころと日付】source が違う検査 (健診・血液検査・AI疾病予測・遺伝子・問診) は別の系列。finding_groups[].other_source は別の検査の値なので「今回の健診」の値として書かない。推移は同じ source・同じ項目の点だけで述べる。日付はその事実の test_date を使う。',
  '【因果・未実施】入力に書かれていない因果 (「〜のおかげで下がった」) を書かない。問診で確認できない行動を「できている」「続けている」と書かない。提案は提案として書く。',
  '【禁止】診断の断定、治癒や効果の約束、受診時期の指定、薬や治療の指示、恐怖をあおる言い方、叱責・恥を与える言い方をしない。',
  '【範囲外の値】is_current_checkup が true で range_vs_reference が high/low の検査値は、すべて findings のどれかの factIds に入れる。findings は chapter_briefs.finding_groups ごとに 1 件、同じ順で書く。',
  '【材料】AI疾病予測・遺伝子の事実がある場合だけ解説を書く。無い場合は null。held_items は掲載保留なので触れない。',
  '【章ごとの書き方】actions の title は 14 字以内の短い行動名、description は 1〜2 文・60 字以内、tracking は 20 字以内で記録する内容だけ。actionsIntro は表紙の「今月から始める 5 つの行動」の下に置く 2 文 (合計 80 字以内) で、5 つの行動に取り組む姿勢を短く伝える (数値を入れない)。diet.fourWeek は各週 3〜4 文で、その週に取り組む具体的な行動・食事やメニューの例・週末の振り返り方を書く (「第1週」などの見出しは文に入れない。見出しは紙面が付ける)。exercise.activities[].description は 2〜3 文で、やり方・強さの目安 (「会話ができる程度」など言葉で)・注意点を書く (新しい回数や時間の数値は作らない)。これらは「1 項目 1〜2 文」の例外。',
  '【食事の見直しと良い習慣】diet.focus (今回、特に見直したいこと) はこれから取り組むことなので、読者への呼びかけ「〜ましょう」で終える (「〜します」「〜を取り入れます」と言い切らない)。何を・どのように見直すかが分かる具体的な行動にする。diet.good (すでに良い習慣) は問診の回答から確認できる、すでにできている食習慣を、何をしているかが分かるように書く。「バランス」「意識」のような語だけで終えず何のことかを明示し、心がけの一般論 (「〜が大切です」) にしない。',
  '【表記】読者自身の行動に尊敬語の受け身を使わない (「ウォーキングを行われている」ではなく「ウォーキングを続けている」)。同音異義語を取り違えない (姿勢は「体勢」、組織は「体制」)。単位は facts の unit をそのまま使う (eGFR などは facts の表記どおり)。問診の回答を引くときは、回答の語 (量・単位・飲み物の種類) を変えたり組み替えたりしない (回答「1合未満（ビール中瓶1本未満）」を「ビール1合未満」と書かない)。入力に書かれていない事柄を断定しない。',
  '【形式】マークアップ・URL・箇条書き記号を文に入れない。1 文 240 字以内。diet.menus は18品・exercise.activities は11種目・diet.weekly と diet.fourWeek は各4件・diet.foodChoices は5件 (主食・主菜・副菜・飲み物・調理法)・checkSheets.exercise は activities に対応する11件。diet.weekly は各週の見出し (40 字以内の1文)。チェック項目は「〜した」で終わる20文字以内。字数を埋めるための言い換えや章をまたぐ同じ文の繰り返しをしない。',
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
  'あなたは健康報告書の監査と品質レビューの担当です。原稿を入力 (facts・Elith 原文・chapter_briefs) と照らし、2 つを別々に返してください。文章は書き直さないでください。',
  '■ issues (正確性): 入力の具体的な証拠と原稿の語句が食い違う箇所だけ。contradiction (矛盾)、over_interpretation (入力が言っていないことを言う)、ungrounded (根拠 ID が文を支えていない)、semantic_mismatch (数値は合うが意味が違う)、source_date_confusion (別の検査種別・別の日の値を今回の値として書く・系列を混ぜる)、unsupported_causality (入力に無い因果)、not_done_as_done (確認できない行動を実施済みとして書く)。',
  '  正常な LDL と基準外の総コレステロールは両立する。「高めの推移」は単調増加の主張ではない。推論や一般論だけで問題を作らない。確認できなければ issues:[]。',
  '■ quality (読みやすさ・個別性): 見本の水準 = 一般の読者が短時間で理解でき、その人の検査値・問診・推移に結び付いた具体的な説明と行動がある、自然で簡潔な日本語。',
  '  chapters: summary / findings / trends / diet / exercise / sleep / alcoholSmoking / actions / aiPrediction / genetic (材料がある章) を 1〜5 で採点する。specificity (具体性)、linkage (検査値・問診・推移の結び付け)、clarity (分かりやすさ)、naturalness (自然さ)。comment は 1 文。',
  '  findings: 改善すべき箇所。code = generic (誰にでも当てはまる)、vague (行動に移せない)、missing_link (結び付けられる値や回答があるのに結び付けていない)、unnatural (不自然・機械的)、hard_to_read (長い・難しい)、repetitive (同じ内容の繰り返し)。severity は major (読者の理解や行動を明らかに損なう) か minor。数値が入っていないこと自体は問題にしない。',
  'path は原稿内の位置 (例 summary.strengths[0])。',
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
          code: { type: 'string', enum: ['contradiction', 'over_interpretation', 'ungrounded', 'semantic_mismatch', 'source_date_confusion', 'unsupported_causality', 'not_done_as_done'] },
          message: { type: 'string' },
        },
        required: ['path', 'code', 'message'],
      },
    },
    quality: {
      type: 'object',
      properties: {
        chapters: { type: 'array', items: { type: 'object', properties: {
          chapter: { type: 'string' }, specificity: { type: 'integer' }, linkage: { type: 'integer' },
          clarity: { type: 'integer' }, naturalness: { type: 'integer' }, comment: { type: 'string' },
        }, required: ['chapter', 'specificity', 'linkage', 'clarity', 'naturalness', 'comment'] } },
        findings: { type: 'array', items: { type: 'object', properties: {
          path: { type: 'string' },
          code: { type: 'string', enum: ['generic', 'vague', 'missing_link', 'unnatural', 'hard_to_read', 'repetitive'] },
          severity: { type: 'string', enum: ['major', 'minor'] },
          message: { type: 'string' },
        }, required: ['path', 'code', 'severity', 'message'] } },
      },
      required: ['chapters', 'findings'],
    },
  },
  required: ['issues', 'quality'],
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
  /** 実際に応答したモデル (Gemini 応答の modelVersion)。指定モデルと違えば転送されている。 */
  modelVersion?: string | null;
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
        // 監査と章だけの改訂 (形が小さい) は Gemini 側で JSON の形を強制する (壊れた JSON を返させない)。
        const isAudit = task === 'audit' || task === 'revise_chapters' || task === 'select_elith';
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
          finishReason: (res.candidates?.[0] as { finishReason?: string } | undefined)?.finishReason ?? null,
          modelVersion: (res as { modelVersion?: string }).modelVersion ?? null });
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
          // 429 は quotaId (分/日・Free/有料) と retryDelay を残す (鍵・本文は含まない)。
          let quota = '';
          if (err.status === 429 || /\b429\b/.test(String(err.message))) {
            const d = diagnoseError(429, err.body ?? '');
            const retry = /"retryDelay"\s*:\s*"([^"]+)"/.exec(err.body ?? '')?.[1] ?? '';
            quota = `project=${d.consumer ?? '?'} quota=${d.quotaId ?? '?'} value=${d.quotaValue ?? '?'} tier=${d.tier ?? '?'} retry=${retry || '?'}`;
          }
          return [String(err.message ?? e), quota, provider].filter(Boolean).join(' | ').slice(0, 500);
        })() });
        throw e;
      }
    },
  };
}
