/**
 * 本番 Gemini キーの事前確認 (発注者指示 2026-12-06: 課金・認証の問題を推測でなく確定させる)。
 *
 * - **患者データを含まない最小の 1 回**だけ generateContent を呼ぶ (再試行しない)。
 * - 記録するのは: キーの指紋 (先頭 4 字・末尾 4 字・長さ・SHA-256 の先頭 16 桁。キー本体は残さない)、
 *   呼んだモデルと応答したモデル、HTTP 状態、429 なら quotaId と Tier、
 *   そして**キーが属する Google Cloud プロジェクト番号** (無効な API を 1 回呼んだ 403 の `consumer` から読む)。
 * - 実データの生成 (`reproduce-run.ts`) はこの確認が 200 のときだけ走る。429 のまま 5 回再試行して空振りしない。
 */
import { createHash } from 'node:crypto';
import { diagnoseError } from './visuals';
import { SYN_UID } from './synthetic-fixture';

export interface PreflightResult {
  at: string; deployment: string; ok: boolean; status: number | null; ms: number;
  model: string; responseModel: string | null;
  key: { source: string; prefix: string; last4: string; length: number; sha256_16: string } | null;
  quotaId: string | null; quotaValue: string | null; tier: string | null; message: string | null;
  project: { number: string | null; via: string; status: number | null; reason: string | null };
}

const env = (k: string) => (import.meta as { env?: Record<string, string | undefined> }).env?.[k] || process.env[k];
export const deploymentId = () => String(process.env.VERCEL_DEPLOYMENT_ID || process.env.VERCEL_GIT_COMMIT_SHA || 'local').slice(0, 40);

/** キーが属するプロジェクト番号。Gemini 以外の Google API を 1 回呼び、403 の `consumer: projects/<番号>` か文言から読む。 */
async function keyProject(key: string): Promise<PreflightResult['project']> {
  const via = 'translation.googleapis.com/v2/languages';
  try {
    const r = await fetch(`https://translation.googleapis.com/language/translate/v2/languages`, { headers: { 'x-goog-api-key': key }, signal: AbortSignal.timeout(15000) });
    const body = await r.text();
    let reason: string | null = null, number: string | null = null;
    try {
      const j = JSON.parse(body) as { error?: { message?: string; details?: { reason?: string; metadata?: Record<string, string> }[] } };
      for (const d of j.error?.details ?? []) {
        if (d.reason) reason = d.reason;
        const c = d.metadata?.consumer ?? d.metadata?.containerInfo ?? '';
        const m = /projects\/(\d+)/.exec(c) ?? /^(\d{6,})$/.exec(c);
        if (m) number = m[1];
      }
      if (!number) number = /project (\d{6,})/.exec(j.error?.message ?? '')?.[1] ?? null;
    } catch { /* 文言は保存しない */ }
    return { number, via, status: r.status, reason };
  } catch (e) {
    return { number: null, via, status: null, reason: String(e instanceof Error ? e.name : e).slice(0, 60) };
  }
}

export async function geminiPreflight(model: string): Promise<PreflightResult> {
  const at = new Date().toISOString();
  const key = env('GEMINI_API_KEY');
  const base = { at, deployment: deploymentId(), model, responseModel: null, quotaId: null, quotaValue: null, tier: null, message: null };
  if (!key) return { ...base, ok: false, status: null, ms: 0, key: null, project: { number: null, via: '', status: null, reason: 'no_key' } };
  const fp = { source: 'GEMINI_API_KEY', prefix: key.slice(0, 4), last4: key.slice(-4), length: key.length, sha256_16: createHash('sha256').update(key).digest('hex').slice(0, 16) };
  const t0 = Date.now();
  let status: number | null = null, text = '';
  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': key }, signal: AbortSignal.timeout(60000),
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'Reply with the single word OK.' }] }], generationConfig: { maxOutputTokens: 256 } }),
    });
    status = r.status; text = await r.text();
  } catch (e) { text = String(e instanceof Error ? e.name : e); }
  const ms = Date.now() - t0;
  let responseModel: string | null = null;
  let d: ReturnType<typeof diagnoseError> | null = null;
  if (status === 200) { try { responseModel = (JSON.parse(text) as { modelVersion?: string }).modelVersion ?? null; } catch { /* */ } }
  else if (status) d = diagnoseError(status, text);
  return { ...base, ok: status === 200, status, ms, responseModel, key: fp,
    quotaId: d?.quotaId ?? null, quotaValue: d?.quotaValue ?? null, tier: d?.tier ?? (status === 200 ? null : null),
    message: d?.message?.slice(0, 200) ?? (status ? null : text.slice(0, 80)), project: await keyProject(key) };
}

type Db = { from: (t: string) => any };
/**
 * worker から呼ぶ。直近の確認が成功なら再確認しない (同じ配備・同じキー)。失敗なら 10 分あけて 1 回だけ確かめる。
 * 戻り値の ok が true のときだけ実データの生成へ進む。
 */
export async function preflightGate(db: Db, model: string): Promise<{ ok: boolean; result: PreflightResult | null; cached: boolean }> {
  const key = env('GEMINI_API_KEY') ?? '';
  const fp16 = key ? createHash('sha256').update(key).digest('hex').slice(0, 16) : '';
  const { data: last } = await db.from('report_v2_versions').select('status,started_at,generation').eq('diagnostic_user_id', SYN_UID)
    .like('source_key', 'gemini-preflight:%').order('started_at', { ascending: false }).limit(1).maybeSingle();
  const g = (last?.generation ?? null) as PreflightResult | null;
  const same = !!g && g.deployment === deploymentId() && g.key?.sha256_16 === fp16 && g.model === model;
  if (same && g!.ok) return { ok: true, result: g, cached: true };
  if (same && Date.now() - Date.parse(last.started_at) < 10 * 60 * 1000) return { ok: false, result: g, cached: true };
  const r = await geminiPreflight(model);
  await db.from('report_v2_versions').insert({ diagnostic_user_id: SYN_UID, source_key: `gemini-preflight:${r.at}`, status: 'failed',
    attempt_count: 1, started_at: r.at, completed_at: new Date().toISOString(), generation: r, error: r.ok ? null : `gemini_${r.status ?? 'error'}` });
  return { ok: r.ok, result: r, cached: false };
}
