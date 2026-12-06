/**
 * 実データの見本再現 (reproduce) 生成 — 発注者指示 2026-12-06「実際の Elith 納品 JSON ＋ 受領 JSON による V2 生成テスト」。
 *
 * - 対象は 1 人・1 受領世代だけ (`REPRODUCE_TARGET`)。受領世代は**固定** (normal の「最新」ではない)。
 * - 納品データの固定 (pins) は**フォルダ日付の一致で決めない**。次の 3 つの証拠を全部残して決める:
 *     ① S3 の LastModified: 受領世代のファイルより**前に**置かれていた納品ファイルか
 *     ② 中身: 受領側 (health_checkup / blood_test / cancer_risk) の値と日付が納品ファイルに在るか
 *     ③ 納品台帳: `elith_deliveries` / `elith_delivery_items` の受領前の記録
 *   ①②が一致した format だけを「対応確認済み」とし、確認できない format は `link_unproven:<format>` を立てる。
 * - 保存先は既存行と別の `source_key` (`reproduce:<commit>:output/user/<uid>/date/<gen>/`)。既存の行・旧報告書には触れない。
 * - S3 は読み取りのみ。文章は Gemini・写真は OpenAI (既存の本番鍵)。実データを使うのはこの認証済み worker の中だけ。
 * - A (Elith 原文) / B (Gemini 原稿) / C (紙面) の突き合わせはサーバ内で行い (`reproduce-compare.ts`)、
 *   抜粋つきの結果は管理者だけが見る行 (`generation.reproduce.compare`) にだけ置く。応答・ログには件数とコードだけ。
 */
import { createHash } from 'node:crypto';
import { ListObjectsV2Command } from '@aws-sdk/client-s3';
import { getS3Config, makeS3Client } from '../s3';

/** 2 プレフィックスの LastModified (読み取りのみ・ページング全件)。V1 の `s3.ts` は変えない。 */
async function listTimes(prefix: string): Promise<{ key: string; lastModified?: string }[]> {
  const cfg = getS3Config();
  if (!cfg) throw new Error('S3 is not configured');
  const client = makeS3Client(cfg);
  const out: { key: string; lastModified?: string }[] = [];
  let token: string | undefined;
  do {
    const res = await client.send(new ListObjectsV2Command({ Bucket: cfg.bucket, Prefix: prefix, ContinuationToken: token }));
    for (const o of res.Contents ?? []) if (o.Key) out.push({ key: o.Key, lastModified: o.LastModified ? new Date(o.LastModified).toISOString() : undefined });
    token = res.IsTruncated ? res.NextContinuationToken : undefined;
  } while (token);
  return out;
}
import { S3Source } from './s3-source';
import { prefixesFor } from './source';
import { runReportV2 } from './pipeline';
import { reportImageClient } from './image-probe';
import { geminiTransport, REPORT_V2_DEFAULT_MODEL, type LlmCallRecord } from './llm';
import { hasAiForecastPayload, type CurrentFormat } from './selection';
import type { LoadedFile } from './inventory';
import { buildInventory } from './inventory';
import { compareReproduce } from './reproduce-compare';

/** 対象は uid の SHA-256 だけを持つ (uid そのものを Git に置かない)。実行時に受領行から引き当てる。 */
export const REPRODUCE_TARGET = { uidSha256: '04589433053717b3a567edcca68bb7804b36e92226c6a3b629e008311bb3d71a', generation: '2026_11_29' } as const;

/** 受領行 (diagnosis_results.source_key = output/user/<uid>/date/<gen>/) から対象 uid を引き当てる。 */
export async function resolveReproduceUid(db: { from: (t: string) => any }): Promise<string | null> {
  const { data, error } = await db.from('diagnosis_results').select('diagnostic_user_id,source_key')
    .like('source_key', `output/user/%/date/${REPRODUCE_TARGET.generation}/%`).limit(500);
  if (error) return null;
  for (const r of (data ?? []) as { diagnostic_user_id: string }[]) {
    const u = String(r.diagnostic_user_id).toLowerCase();
    if (createHash('sha256').update(u).digest('hex') === REPRODUCE_TARGET.uidSha256) return u;
  }
  return null;
}

const CURRENT: CurrentFormat[] = ['HealthCheckupData', 'HealthAgeData', 'Other', 'GeneticTestResultData', 'LifestyleQuestionnaireData', 'CancerRiskAssessmentData'];
/** 受領側の検査ファイル ↔ 納品 format。中身で対応を確かめられるのはこの 3 つ。 */
const RECEIVED_LAB: Record<string, string> = { health_checkup: 'HealthCheckupData', blood_test: 'BloodTestData', cancer_risk: 'CancerRiskAssessmentData' };

function num(v: unknown): string | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^-?\d+(?:\.\d+)?$/.test(v.trim()) ? Number(v) : NaN;
  return Number.isFinite(n) ? String(Number(n.toFixed(4))) : null;
}
function leaves(v: unknown, out: string[] = []): string[] {
  if (Array.isArray(v)) v.forEach((x) => leaves(x, out));
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => leaves(x, out));
  else { const n = num(v); if (n !== null) out.push(n); else if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)) out.push('d:' + v.slice(0, 10)); }
  return out;
}
/** 受領 `{ "項目 [単位]": [{date,value}] }` の (日付, 値) を取り出す。 */
function receivedPairs(json: unknown): { date: string; value: string }[] {
  const out: { date: string; value: string }[] = [];
  if (!json || typeof json !== 'object' || Array.isArray(json)) return out;
  for (const arr of Object.values(json as Record<string, unknown>)) {
    if (!Array.isArray(arr)) continue;
    for (const e of arr) {
      const r = e as { date?: unknown; value?: unknown };
      const v = num(r?.value);
      if (typeof r?.date === 'string' && v !== null) out.push({ date: r.date.slice(0, 10), value: v });
    }
  }
  return out;
}

export interface LinkEvidence {
  receivedAt: string | null;
  formats: Record<string, { pin: string | null; method: 'timestamp+content' | 'content' | 'timestamp' | 'none';
    candidates: { folder: string | null; lastModified: string | null; beforeReceipt: boolean; contentMatch: number | null; dateMatch: boolean | null }[] }>;
  ledger: { bundle_date: string; format_ids: string[]; delivered_at: string; status: string }[];
  ledgerItems: { format_id: string; test_date: string; delivered_at: string | null; status: string }[];
  unproven: string[];
  /** 受領世代より後に置かれた納品ファイル (相対キー)。過去分に混ざっていないかを後で確かめる。 */
  afterReceipt: string[];
}

/** 受領世代と納品データの対応を S3 時刻・中身・台帳で決める。pins はここで決まる。 */
export async function linkInputs(db: { from: (t: string) => any }, uid: string, generation: string, files: LoadedFile[]): Promise<{ pins: Partial<Record<CurrentFormat, string>>; evidence: LinkEvidence }> {
  const p = prefixesFor(uid);
  const lm = new Map<string, string | undefined>();
  for (const side of ['output', 'input'] as const) for (const o of await listTimes(p[side])) lm.set(side + ':' + o.key.slice(p[side].length), o.lastModified);
  const recv = files.filter((f) => f.entry.side === 'output' && f.entry.folderDate === generation);
  const recvTimes = recv.map((f) => lm.get('output:' + f.entry.relativeKey)).filter((x): x is string => !!x).sort();
  const receivedAt = recvTimes[0] ?? null;

  const inputs = files.filter((f) => f.entry.side === 'input' && f.json && (!f.entry.clientId || f.entry.clientId.toLowerCase() === uid));
  // 受領側の (日付,値)。format ごと。
  const recvByFormat = new Map<string, { date: string; value: string }[]>();
  for (const f of recv) { const fmt = RECEIVED_LAB[f.entry.kind]; if (fmt) recvByFormat.set(fmt, receivedPairs(f.json)); }

  const evidence: LinkEvidence = { receivedAt, formats: {}, ledger: [], ledgerItems: [], unproven: [],
    afterReceipt: inputs.filter((f) => { const t = lm.get('input:' + f.entry.relativeKey); return !!(t && receivedAt && t > receivedAt); }).map((f) => f.entry.relativeKey) };
  const pins: Partial<Record<CurrentFormat, string>> = {};
  for (const fmt of [...CURRENT, 'BloodTestData']) {
    const cands = inputs.filter((f) => f.entry.kind === fmt && (fmt !== 'Other' || hasAiForecastPayload(f)));
    const pairs = recvByFormat.get(fmt) ?? null;
    const rows = cands.map((f) => {
      const t = lm.get('input:' + f.entry.relativeKey) ?? null;
      let contentMatch: number | null = null, dateMatch: boolean | null = null;
      if (pairs && pairs.length) {
        const vals = new Set(leaves(f.json));
        const dateKey = (f.entry.internalTestDate ?? '').slice(0, 10);
        const sameDate = pairs.filter((x) => x.date === dateKey);
        dateMatch = sameDate.length > 0;
        const target = sameDate.length ? sameDate : pairs;
        contentMatch = Number((target.filter((x) => vals.has(x.value)).length / target.length).toFixed(3));
      }
      return { f, folder: f.entry.folderDate, lastModified: t, beforeReceipt: !!(t && receivedAt && t <= receivedAt), contentMatch, dateMatch };
    });
    if (!rows.length) continue;
    const before = rows.filter((r) => r.beforeReceipt).sort((a, b) => (a.folder ?? '').localeCompare(b.folder ?? ''));
    const byTime = before.at(-1) ?? null;
    const contentRows = rows.filter((r) => r.dateMatch && (r.contentMatch ?? 0) >= 0.8).sort((a, b) => (a.folder ?? '').localeCompare(b.folder ?? ''));
    const byContent = contentRows.at(-1) ?? null;
    let pick = byTime, method: LinkEvidence['formats'][string]['method'] = 'none';
    if (byTime && byContent && byTime.f === byContent.f) method = 'timestamp+content';
    else if (byContent && pairs) { pick = byContent; method = 'content'; }
    else if (byTime) method = pairs ? 'timestamp' : 'timestamp';
    if (pairs && method !== 'timestamp+content' && method !== 'content') evidence.unproven.push(fmt);
    if (!pairs && method === 'none') evidence.unproven.push(fmt);
    evidence.formats[fmt] = { pin: pick?.folder ?? null, method,
      candidates: rows.map(({ folder, lastModified, beforeReceipt, contentMatch, dateMatch }) => ({ folder, lastModified, beforeReceipt, contentMatch, dateMatch })) };
    if (pick?.folder && (CURRENT as string[]).includes(fmt)) pins[fmt as CurrentFormat] = pick.folder;
  }
  const led = await db.from('elith_deliveries').select('bundle_date,format_ids,delivered_at,status,delivery_prefix').eq('diagnostic_user_id', uid).order('delivered_at', { ascending: true }).limit(100);
  if (!led.error) evidence.ledger = (led.data ?? []).filter((r: { delivery_prefix: string }) => r.delivery_prefix === '').map((r: any) => ({ bundle_date: r.bundle_date, format_ids: r.format_ids, delivered_at: r.delivered_at, status: r.status }));
  const items = await db.from('elith_delivery_items').select('format_id,test_date,delivered_at,status').eq('diagnostic_user_id', uid).limit(200);
  if (!items.error) evidence.ledgerItems = (items.data ?? []) as LinkEvidence['ledgerItems'];
  return { pins, evidence };
}

function usdOf(calls: LlmCallRecord[]): number {
  // gemini-3.5-flash の公開単価に合わせた概算 (generate.ts の記録と同じ方式)。詳細は設計差分報告 §10.5。
  let usd = 0;
  for (const c of calls) usd += ((c.promptTokens ?? 0) * 0.5 + ((c.outputTokens ?? 0) + (c.thoughtsTokens ?? 0)) * 3) / 1e6;
  return Number(usd.toFixed(4));
}

/** 1 回の worker 起動で呼ぶ。同じコミットでは 1 回だけ (成功・要確認・失敗 2 回で止める)。 */
export async function runReproduceOnce(db: { from: (t: string) => any }): Promise<Record<string, unknown>> {
  const { generation } = REPRODUCE_TARGET;
  const uid = await resolveReproduceUid(db);
  if (!uid) return { status: 'target_not_found' };
  const commit = (process.env.VERCEL_GIT_COMMIT_SHA || 'local').slice(0, 12);
  const sourceKey = `reproduce:${commit}:output/user/${uid}/date/${generation}/`;
  const prior = await db.from('report_v2_versions').select('source_key,status').eq('diagnostic_user_id', uid)
    .like('source_key', 'reproduce:%').in('status', ['ready', 'needs_review']).limit(1).maybeSingle();
  if (prior.error) return { status: 'v2_store_unavailable' };
  if (prior.data) return { status: 'already_done', source_key_head: prior.data.source_key.split(':').slice(0, 2).join(':') };
  const { data: existing, error: seenErr } = await db.from('report_v2_versions').select('status,attempt_count,started_at,updated_at,error').eq('source_key', sourceKey).maybeSingle();
  if (seenErr) return { status: 'v2_store_unavailable' };
  if (existing?.status === 'processing' && Date.now() - Date.parse(existing.started_at || '1970-01-01') < 20 * 60 * 1000) return { status: 'in_progress' };
  const n = (existing?.attempt_count ?? 0) + 1;
  // Gemini の割り当て超過 (429) は待てば通る: 30 分おきに最大 60 回 (= 約 30 時間。無料枠の日次リセット=太平洋時間 0 時を必ず跨ぐ) 試す。他の失敗は 2 回で止める。
  const quotaWait = existing?.status === 'failed' && String(existing.error ?? '').startsWith('quota_429');
  if (quotaWait) {
    if (n > 60) return { status: 'gave_up_quota', attempts: existing?.attempt_count };
    if (Date.now() - Date.parse(existing.updated_at || '1970-01-01') < 30 * 60 * 1000) return { status: 'waiting_quota' };
  } else if (n > 2) return { status: 'gave_up', attempts: existing?.attempt_count };
  const start = new Date().toISOString();
  const claim = existing
    ? await db.from('report_v2_versions').update({ status: 'processing', attempt_count: n, started_at: start, error: null })
        .eq('source_key', sourceKey).eq('attempt_count', existing.attempt_count).select('id').maybeSingle()
    : await db.from('report_v2_versions').insert({ diagnostic_user_id: uid, source_key: sourceKey, selected_generation: generation,
        status: 'processing', attempt_count: 1, started_at: start }).select('id').maybeSingle();
  if (claim.error || !claim.data) return { status: 'lost_claim' };
  const id = claim.data.id;
  const t0 = Date.now();
  try {
    const apiKey = import.meta.env.GEMINI_API_KEY || process.env.GEMINI_API_KEY;
    if (!apiKey) throw new Error('GEMINI_API_KEY is not configured');
    const model = import.meta.env.REPORT_V2_MODEL || REPORT_V2_DEFAULT_MODEL;
    const src = new S3Source(uid);
    // 台帳 (全件) → 対応確認 → pins。台帳は runReportV2 の中でもう一度作られる (同じ S3 を読むだけ)。
    let s = Date.now();
    const inv = await buildInventory(src);
    const { pins, evidence } = await linkInputs(db, uid, generation, inv.files);
    const linkMs = Date.now() - s;
    const { data: profile } = await db.from('app_users').select('display_name_cache').eq('diagnostic_user_id', uid).maybeSingle();
    const displayName = profile?.display_name_cache ? String(profile.display_name_cache) + '様' : 'お客様';
    const calls: LlmCallRecord[] = [];
    const llm = await geminiTransport(apiKey, model, (c) => calls.push(c));
    const img = await reportImageClient();
    s = Date.now();
    const result = await runReportV2(src, {
      uid, mode: 'reproduce', generation, pins, displayName, synthetic: false,
      allowRealPatientData: true, llm, visuals: { imageClient: img?.client ?? null },
      assets: { wellfortLogo: '/wellfort_logo.png', welltectLogo: '/welltect_logo.png' },
    });
    const runMs = Date.now() - s;
    if (result.bundle.selectedGeneration !== generation) throw new Error('selected_generation_changed');
    // 対応を確認できなかった format は報告書全体を要確認にする (外さない・握りつぶさない)。
    for (const f of evidence.unproven) result.generation.unresolved.push({ path: 'input_link', code: 'input_link_unproven', source: 'program', message: `link not proven for ${f}` });
    // 受領より後に納品されたファイルが過去分として使われていれば、それも要確認 (この受領の材料ではない)。
    const late = new Set(evidence.afterReceipt);
    for (const m of result.bundle.manifest) if (m.sourcePrefix === 'input' && m.selectedRole !== 'excluded' && late.has(m.relativeKey))
      result.generation.unresolved.push({ path: 'input_link', code: 'post_receipt_input_used', source: 'program', message: `${m.selectedRole}: ${m.relativeKey.split('/').slice(0, 3).join('/')}` });
    if ((evidence.unproven.length || result.generation.unresolved.some((u) => u.code === 'post_receipt_input_used')) && result.generation.status === 'complete_pending_approval') result.generation.status = 'needs_review';
    const status = result.generation.status === 'complete_pending_approval' ? 'ready' : result.generation.status === 'needs_review' ? 'needs_review' : 'failed';
    const received = inv.files.filter((f) => f.entry.side === 'output' && f.entry.folderDate === generation).map((f) => ({ key: f.entry.relativeKey, sha256: f.entry.sha256 }));
    // A/B/C 突き合わせ (紙面ができた回だけ)。参考資料の原文は選定世代の report_text.json から。
    const refText = await src.read('output', `date/${generation}/report_text.json`)
      .then((b) => (JSON.parse(new TextDecoder().decode(b)) as { references?: { text?: unknown } })?.references?.text).catch(() => null);
    const compare = result.document && result.html
      ? compareReproduce(result.bundle, result.document, result.html, typeof refText === 'string' ? refText : null) : null;
    const timings = { ...result.timings, link_ms: linkMs, run_ms: runMs, total_ms: Date.now() - t0 };
    const vis = (result.document as { visuals?: { trace?: Record<string, unknown> } } | null)?.visuals?.trace ?? null;
    const meta = {
      model, pins, link: evidence, manifest: result.bundle.manifest, flags: result.bundle.flags, received, compare,
      text_usd: usdOf(calls), image_usd: (vis as { imageUsd?: number } | null)?.imageUsd ?? null,
      html_sha256: result.html ? createHash('sha256').update(result.html).digest('hex') : null,
    };
    const now = new Date().toISOString();
    const { error: wErr } = await db.from('report_v2_versions').update({
      status, selected_generation: generation, html: result.html, document: result.document,
      generation: { ...result.generation, reproduce: meta }, calls, timings,
      completed_at: now, updated_at: now,
      error: status !== 'failed' ? null : calls.some((c) => /\b429\b/.test(c.error ?? '')) ? 'quota_429' : 'generation_failed',
    }).eq('id', id);
    if (wErr) throw new Error('v2_write_failed: ' + String(wErr.message ?? wErr).slice(0, 120));
    return { status, generation, rounds: calls.length, total_ms: timings.total_ms, unproven: evidence.unproven };
  } catch (e) {
    const msg = e instanceof Error ? e.message.slice(0, 160) : 'reproduce_exception';
    await db.from('report_v2_versions').update({ status: 'failed', error: msg, updated_at: new Date().toISOString(),
      timings: { total_ms: Date.now() - t0 } }).eq('id', id);
    console.error('[report-v2] reproduce failed:', msg);
    return { status: 'failed', error: msg };
  }
}
