/**
 * LLM 原稿の生成ループ。**固定文への切り替え (フォールバック) は無い。**
 *
 *   第 1 段 生成 → プログラム検証 (構造・根拠・数値・日付・範囲・禁止表現)
 *     → 問題があれば LLM に返して再編集 (最大 MAX_REVISIONS 回)
 *   → 第 2 段 LLM 監査 (矛盾・過度な解釈・根拠不一致・意味の不一致・具体性)
 *     → 問題があれば残りの回数で再編集 → 再検証 → 再監査
 *   → 状態: complete_pending_approval / needs_review / generation_failed
 *
 * - LLM が応答しない・JSON でない・実患者データで未承認 → `generation_failed` (紙面を作らない)
 * - 原稿はあるが問題が解消しない → `needs_review` (原稿はそのまま・公開不可・未解決を記録)
 * - プログラムは文章を 1 文字も書き換えない (問題は `GenerationTrace.unresolved` に残す)。
 */
import { parseManuscript, manuscriptSchema, toRaw } from './manuscript';
import { validateManuscript } from './validate';
import {
  AUDIT_SCHEMA, buildLlmInput, inputCoverage, MAX_INPUT_CHARS, PROMPT_VERSION,
  SYSTEM_AUDIT, SYSTEM_GENERATE, SYSTEM_REVISE, type LlmTransport,
} from './llm';
import type { EvidenceBundle, GenerationTrace, Manuscript, ManuscriptIssue } from './types';

// One additional revision lets Gemini repair a stray evidence ID without
// weakening the validator or silently mutating customer-facing prose.
export const MAX_REVISIONS = 3;
/** 公開を止めない指摘 (情報量の目安)。再編集は頼むが、残っても needs_review にしない。 */
export const ADVISORY_CODES: ReadonlySet<string> = new Set(['too_thin', 'too_dense']);
const isBlocking = (i: ManuscriptIssue) => !ADVISORY_CODES.has(i.code);
/** 再編集で文章が短くなる (見本より薄くなる) のを防ぐ指示。本番 run 9 で献立・運動・4 週間が再編集のたびに短くなった。 */
const KEEP_LENGTH = 'Do NOT shorten, summarize or drop any existing text, list item or array element. Every description must stay at least as long and as specific as in previous_manuscript.';

export interface GenerateOptions {
  allowRealPatientData?: boolean;
  now?: () => Date;
}

export interface GenerateResult { manuscript: Manuscript | null; trace: GenerationTrace }

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 200);

export async function generateManuscript(
  b: EvidenceBundle, transport: LlmTransport | null, opt: GenerateOptions = {},
): Promise<GenerateResult> {
  const now = opt.now ?? (() => new Date());
  const trace: GenerationTrace = {
    status: 'generation_failed', model: transport?.model ?? null, promptVersion: PROMPT_VERSION,
    rounds: [], unresolved: [], inputCoverage: inputCoverage(b),
  };
  const fail = (error: string): GenerateResult => { trace.status = 'generation_failed'; trace.error = error; return { manuscript: null, trace }; };

  if (!transport) return fail('no_llm_transport');
  if (!b.synthetic && !opt.allowRealPatientData) return fail('real_patient_data_not_approved');

  const input = buildLlmInput(b);
  const inputJson = JSON.stringify(input);
  if (inputJson.length > MAX_INPUT_CHARS) return fail(`input_exceeds_limit:${inputJson.length}`);
  const schema = manuscriptSchema();

  // 1 回の LLM 呼び出し → 原稿 (JSON でなければ null)
  const call = async (round: number, kind: 'generate' | 'revise', user: string) => {
    const t0 = Date.now();
    let raw: string;
    try {
      raw = await transport.generate(kind === 'generate' ? SYSTEM_GENERATE : SYSTEM_REVISE, user, schema);
    } catch (e) {
      trace.rounds.push({ round, kind, ok: false, issues: [], error: `llm_error:${errText(e)}`, ms: Date.now() - t0 });
      return null;
    }
    const parsed = parseManuscript(raw, { model: transport.model, promptVersion: PROMPT_VERSION, generatedAt: now().toISOString(), round });
    if (!parsed.ok) {
      trace.rounds.push({ round, kind, ok: false, issues: [], error: `llm_${parsed.error}`, ms: Date.now() - t0 });
      return null;
    }
    const issues = [...parsed.issues, ...validateManuscript(parsed.manuscript, b)];
    trace.rounds.push({ round, kind, ok: issues.length === 0, issues, ms: Date.now() - t0 });
    return { manuscript: parsed.manuscript, issues };
  };

  const audit = async (round: number, m: Manuscript): Promise<ManuscriptIssue[] | null> => {
    const t0 = Date.now();
    try {
      const raw = await transport.generate(SYSTEM_AUDIT, JSON.stringify({ task: 'audit', input, manuscript: toRaw(m) }), AUDIT_SCHEMA);
      const j = JSON.parse(raw.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, '')) as { issues?: unknown };
      if (!Array.isArray(j.issues)) throw new Error('audit_unparsable');
      const issues: ManuscriptIssue[] = j.issues.map((x) => {
        const o = x as Record<string, unknown>;
        return { path: String(o.path ?? ''), code: String(o.code ?? 'audit'), message: String(o.message ?? ''), source: 'llm_audit' as const };
      });
      trace.rounds.push({ round, kind: 'audit', ok: issues.length === 0, issues, ms: Date.now() - t0 });
      return issues;
    } catch (e) {
      trace.rounds.push({ round, kind: 'audit', ok: false, issues: [], error: `audit_error:${errText(e)}`, ms: Date.now() - t0 });
      return null;
    }
  };

  let round = 0;
  let cur = await call(round, 'generate', JSON.stringify({ task: 'generate', input }));
  let revisions = 0;
  // JSON にならない応答は、残りの回数で生成し直す (それでも駄目なら原稿なし)
  while (!cur && revisions < MAX_REVISIONS) {
    revisions++; round++;
    cur = await call(round, 'generate', JSON.stringify({ task: 'generate', input }));
  }
  if (!cur) return fail(trace.rounds[trace.rounds.length - 1]?.error ?? 'llm_failed');

  let audited = false;
  let advisoryTried = false;
  for (;;) {
    let issues = cur.issues;
    // 情報量の不足 (too_thin) は公開を止めない。再編集を 1 回だけ頼み、
    // その結果が新たな問題を生んだら前の原稿のまま進む (どちらも LLM の原稿・文章は直さない)。
    if (issues.length && !issues.some(isBlocking)) {
      if (!advisoryTried && revisions < MAX_REVISIONS) {
        advisoryTried = true; revisions++; round++;
        const next = await call(round, 'revise', JSON.stringify({
          task: 'revise', input, previous_manuscript: toRaw(cur.manuscript),
          issues: issues.map(({ path, code, message }) => ({ path, code, message })),
          valid_evidence_ids: [...b.facts.map(f => f.factId), ...b.elithSections.map(e => 'el:' + e.key)],
          revision_rule: KEEP_LENGTH + ' Only add concrete detail to the listed items so they reach the requested length or count. Keep every other part unchanged. Use only EXISTING evidence ids.',
        }));
        // 情報量が減った再編集は採らない (薄くなった原稿で上書きしない)。
        if (next && !next.issues.some(isBlocking) && next.issues.length < issues.length) cur = next;
        continue;
      }
      issues = [];
    }
    if (!issues.length) {
      const a = await audit(round, cur.manuscript);
      audited = true;
      if (a === null) {
        trace.unresolved = [{ path: '(audit)', code: 'audit_unavailable', message: 'LLM 監査が完了しませんでした', source: 'llm_audit' }];
        trace.status = 'needs_review';
        return { manuscript: cur.manuscript, trace };
      }
      issues = a;
      if (!issues.length) { trace.status = 'complete_pending_approval'; trace.unresolved = []; return { manuscript: cur.manuscript, trace }; }
    }
    if (revisions >= MAX_REVISIONS) {
      trace.status = 'needs_review';
      trace.unresolved = issues;
      if (!audited) trace.unresolved.push({ path: '(audit)', code: 'audit_not_run', message: 'プログラム検証が解消しなかったため LLM 監査は未実施', source: 'program' });
      return { manuscript: cur.manuscript, trace };
    }
    revisions++; round++;
    const next = await call(round, 'revise', JSON.stringify({
      task: 'revise', input, previous_manuscript: toRaw(cur.manuscript),
      issues: issues.map(({ path, code, message }) => ({ path, code, message })),
      valid_evidence_ids: [
        ...b.facts.map(f => f.factId),
        ...b.elithSections.map(e => 'el:' + e.key),
      ],
      revision_rule: KEEP_LENGTH + ' Replace every invalid evidence_id with an EXISTING suitable fact_id or elith evidence_id from valid_evidence_ids. Never invent new identifiers and do not remove valid content. For too_thin items, add concrete detail until they reach the requested length or count.',

    }));
    if (!next) {
      // 再編集が応答しなかった: 直前の原稿と未解決を残して要確認 (原稿は書き換えない)
      trace.status = 'needs_review';
      trace.unresolved = [...issues, { path: '(revise)', code: 'revise_failed', message: trace.rounds[trace.rounds.length - 1]?.error ?? 'llm_failed', source: 'program' }];
      return { manuscript: cur.manuscript, trace };
    }
    cur = next;
  }
}
