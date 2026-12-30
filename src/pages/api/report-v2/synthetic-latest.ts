/**
 * 合成データで生成した V2 報告書の最新結果を返す (検証用・合成行だけ)。
 * `source_key` が `synthetic:` で始まる行しか読まないので、実利用者の報告書は返らない。
 * 中身は合成 fixture と、それを材料に Gemini が書いた文章だけ (個人情報・鍵を含まない)。
 *   GET /api/report-v2/synthetic-latest            … 状態・原稿・検証/監査履歴・呼び出し記録 (JSON)
 *   GET /api/report-v2/synthetic-latest?format=html … 紙面 HTML
 *   GET /api/report-v2/synthetic-latest?model=<id>  … そのモデルの最新 (モデル比較用・format=html と併用可)
 *   GET /api/report-v2/synthetic-latest?probe=1 … 画像 1 枚の probe の履歴 (`&format=html` で成功した 1 枚を表示)
 *   GET /api/report-v2/synthetic-latest?live=1&days=7 … **実受領の生成の集計だけ** (件数・状態・写真/グラフの成否・時間・推定費用)。
 *     実利用者の uid・氏名・本文・数値・日時は返さない (サーバ内で数えるだけ)。
 */
import type { APIRoute } from 'astro';
import { getServerSupabase } from '../../../lib/supabase';
import { SYN_UID } from '../../../lib/report-v2/synthetic-fixture';
import { CONTENT_REVISION, revisionQueue } from '../../../lib/report-v2/chapter-revise';

export const prerender = false;

export const GET: APIRoute = async ({ url }) => {
  const sb = getServerSupabase();
  if (!sb) return new Response('unavailable', { status: 503 });
  if (url.searchParams.get('probe') === '1') {
    // 画像 1 枚の probe の履歴 (成功のモデル・API・時間・費用 / 429 の quotaId・Tier・プロジェクト番号)。鍵は含まない。
    const { data, error } = await (sb.schema('diagnosis') as any).from('report_v2_versions')
      .select('source_key,status,generation,started_at,completed_at').eq('diagnostic_user_id', SYN_UID)
      .like('source_key', 'image-probe:%').order('started_at', { ascending: false }).limit(10);
    if (error) return new Response('lookup_failed', { status: 503 });
    if (url.searchParams.get('format') === 'html') {
      const { data: ok } = await (sb.schema('diagnosis') as any).from('report_v2_versions').select('html').eq('diagnostic_user_id', SYN_UID)
        .like('source_key', 'image-probe:%').eq('status', 'ready').order('started_at', { ascending: false }).limit(1).maybeSingle();
      if (!ok?.html) return new Response('no_successful_probe', { status: 404 });
      return new Response(String(ok.html), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
    }
    return new Response(JSON.stringify(data ?? []), { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
  }
  if (url.searchParams.get('preflight') === '1') {
    // 本番 Gemini キーの事前確認の記録 (キーの指紋・プロジェクト番号・モデル・HTTP 状態・quota。キー本体と患者データは含まない)
    const { data, error } = await (sb.schema('diagnosis') as any).from('report_v2_versions').select('generation')
      .eq('diagnostic_user_id', SYN_UID).like('source_key', 'gemini-preflight:%').order('started_at', { ascending: false }).limit(10);
    if (error) return new Response('lookup_failed', { status: 503 });
    return new Response(JSON.stringify((data ?? []).map((r: { generation: unknown }) => r.generation)), { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
  }
  if (url.searchParams.get('worker') === '1') {
    // report-v2-worker の起動ごとの進み具合 (段階・行の種類・時間・エラーコードだけ。uid・本文は含まない)
    const { data, error } = await (sb.schema('diagnosis') as any).from('report_v2_versions').select('generation')
      .eq('diagnostic_user_id', SYN_UID).like('source_key', 'worker-run:%').order('started_at', { ascending: false }).limit(30);
    if (error) return new Response('lookup_failed', { status: 503 });
    return new Response(JSON.stringify((data ?? []).map((r: { generation: unknown }) => r.generation)), { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
  }
  if (url.searchParams.get('reproduce') === '1') return reproduceSummary(sb);
  if (url.searchParams.get('revised') === '1') return revisedSummary(sb);
  if (url.searchParams.get('fulltext') === '1' && url.searchParams.get('rows') === '1') return fullTextRows(sb);
  if (url.searchParams.get('fulltext') === '1') return fullTextSummary(sb);
  if (url.searchParams.get('live') === '1') return liveSummary(sb, Number(url.searchParams.get('days') || 7));
  // ?model=gemini-3.5-flash でモデルごとの最新 (比較用)。英数字と . - だけ受ける
  const mq = url.searchParams.get('model') ?? '';
  const model = /^[a-z0-9.\-]{3,60}$/.test(mq) ? mq : '';
  const { data, error } = await (sb.schema('diagnosis') as any).from('report_v2_versions')
    .select('source_key,status,html,document,generation,calls,timings,error,attempt_count,started_at,completed_at')
    .eq('diagnostic_user_id', SYN_UID).like('source_key', model ? `synthetic:%:${model}` : 'synthetic:%')
    .order('started_at', { ascending: false }).limit(1).maybeSingle();
  if (error) return new Response('lookup_failed', { status: 503 });
  if (!data) return new Response('not_found', { status: 404 });
  if (url.searchParams.get('format') === 'html') {
    if (!data.html) return new Response('no_html', { status: 404 });
    return new Response(String(data.html), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
  }
  const { html, ...rest } = data;
  return new Response(JSON.stringify({ ...rest, has_html: !!html }), {
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' },
  });
};

type Trace = { images?: { ok?: boolean; ms?: number; usdEstimate?: number | null; model?: string; api?: string }[]; imagesMs?: number; planMs?: number; reviseMs?: number | null; imageUsd?: number; planOk?: boolean } | null;
async function liveSummary(sb: any, daysRaw: number) {
  const days = Math.min(30, Math.max(1, Number.isFinite(daysRaw) ? Math.floor(daysRaw) : 7));
  const since = new Date(Date.now() - days * 86400000).toISOString();
  const { data, error } = await sb.schema('diagnosis').from('report_v2_versions')
    .select('status,timings,trace:document->visuals->trace,charts:document->visuals->charts')
    .neq('diagnostic_user_id', SYN_UID).like('source_key', 'output/user/%').gte('started_at', since).limit(500);
  if (error) return new Response('lookup_failed', { status: 503 });
  const rows = (data ?? []) as { status: string; timings: Record<string, number> | null; trace: Trace; charts: { origin?: string }[] | null }[];
  const byStatus: Record<string, number> = {};
  const models: Record<string, number> = {};
  let withVisuals = 0, imgOk = 0, imgFail = 0, usd = 0, chartsLlm = 0, chartsProgram = 0;
  const totals: number[] = []; const visMs: number[] = []; const imgMs: number[] = [];
  for (const r of rows) {
    byStatus[r.status] = (byStatus[r.status] ?? 0) + 1;
    if (r.timings?.total_ms) totals.push(r.timings.total_ms);
    if (r.timings?.visuals_ms) visMs.push(r.timings.visuals_ms);
    if (r.trace) {
      withVisuals++;
      for (const i of r.trace.images ?? []) { if (i.ok) { imgOk++; if (i.ms) imgMs.push(i.ms); if (i.model) models[`${i.model}/${i.api}`] = (models[`${i.model}/${i.api}`] ?? 0) + 1; } else imgFail++; }
      usd += r.trace.imageUsd ?? 0;
    }
    for (const c of r.charts ?? []) c.origin === 'llm' ? chartsLlm++ : chartsProgram++;
  }
  const stat = (xs: number[]) => (xs.length ? { n: xs.length, avg_ms: Math.round(xs.reduce((a, b) => a + b, 0) / xs.length), max_ms: Math.max(...xs) } : null);
  return new Response(JSON.stringify({ days, runs: rows.length, by_status: byStatus, with_visuals: withVisuals,
    images: { ok: imgOk, failed: imgFail, per_image: stat(imgMs), models, usd_estimate: Math.round(usd * 10000) / 10000 },
    charts: { llm_designed: chartsLlm, program_fallback: chartsProgram },
    time: { total: stat(totals), visuals: stat(visMs) } }), {
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' },
  });
}

/**
 * 実データの見本再現の結果を **件数とコードだけ** 返す (uid・氏名・本文・検査値・抜粋・日付は返さない)。
 * 抜粋つきの突き合わせ結果は管理者の画面 (`/report-v2?run=reproduce&view=compare`) でだけ見る。
 */
/**
 * 章だけの改訂 (`chapter-revise.ts`) の最新 1 件の**件数とコードだけ** (2026-12-07)。
 * 本文・項目名・値・uid・キー・どの系統が範囲外かは返さない。
 */
/**
 * Elith 受領原稿の全文掲載の検証結果 (2026-12-09 P0)。表示中の版 (受領ごとに最新 1 行) の**件数だけ**。
 * uid・本文・行の中身は返さない。
 */
async function fullTextSummary(sb: any) {
  const res = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
  const { data, error } = await sb.schema('diagnosis').from('report_v2_versions')
    .select('diagnostic_user_id,source_key,status,completed_at,rv:document->>renderVersion,ft:generation->elithFullText,gs:generation->>status,un:generation->unresolved,rr:generation->rerenders,rf:generation->rerenderFail')
    .in('status', ['ready', 'needs_review']).not('document', 'is', null).not('source_key', 'like', 'synthetic:%')
    .not('source_key', 'like', 'image-probe:%') // 画像の疎通確認の記録は報告書ではないので数えない
    .order('completed_at', { ascending: false }).limit(500);
  if (error || !Array.isArray(data)) return res({ status: 'lookup_failed' }, 503);
  const receiptOf = (k: string) => k.replace(/^revised:[^:]+:/, '').replace(/^reproduce:[^:]+:/, '');
  const seen = new Set<string>();
  type Row = { status: string; rv: string | null; ft: Record<string, number | boolean> | null; gs: string | null; un: { code?: string }[] | null; rr: { render_version?: string }[] | null; rf: { render_version?: string; status?: string; code?: string; heading?: string } | null };
  const rows: Row[] = [];
  for (const r of data as (Row & { diagnostic_user_id: string; source_key: string })[]) {
    const k = `${r.diagnostic_user_id}|${receiptOf(r.source_key)}`;
    if (seen.has(k)) continue; seen.add(k); rows.push(r);
  }
  const { RENDER_VERSION } = await import('../../../lib/report-v2/render');
  const checked = rows.filter((r) => r.ft && typeof r.ft.ok === 'boolean');
  const n = (f: string) => checked.reduce((a, r) => a + Number(r.ft?.[f] ?? 0), 0);
  return res({
    render_version: RENDER_VERSION, displayed: rows.length, checked: checked.length,
    pass: checked.filter((r) => r.ft!.ok === true).length, fail: checked.filter((r) => r.ft!.ok !== true).length,
    not_yet: rows.filter((r) => !(r.ft && typeof r.ft.ok === 'boolean')).length,
    old_render: rows.filter((r) => r.rv !== RENDER_VERSION).length, needs_review: rows.filter((r) => r.status === 'needs_review').length,
    // 2026-12-09 停止前後の記録 (件数だけ)。復旧の判断材料で、ここからは何も変えない。
    by_render_version: rows.reduce((a, r) => { const k = r.rv ?? 'none'; a[k] = (a[k] ?? 0) + 1; return a; }, {} as Record<string, number>),
    // 作り直せなかった行の理由 (コードと章キーだけ・原稿の文は出さない)
    rerender_failed: rows.reduce((a, r) => { if (r.rf?.render_version === RENDER_VERSION) { const k = `${r.rf.status}${r.rf.code ? `:${r.rf.code}` : ''}`; a[k] = (a[k] ?? 0) + 1; } return a; }, {} as Record<string, number>),
    rerendered_rows: rows.filter((r) => Array.isArray(r.rr) && r.rr.length > 0).length,
    rerendered_by_version: rows.reduce((a, r) => { for (const x of Array.isArray(r.rr) ? r.rr : []) { const k = String(x?.render_version ?? 'unknown'); a[k] = (a[k] ?? 0) + 1; } return a; }, {} as Record<string, number>),
    hidden_by_rerender_gate: rows.filter((r) => r.status === 'needs_review' && r.gs === 'complete_pending_approval' && r.ft?.ok === false).length,
    hidden_by_pipeline_gate: rows.filter((r) => r.status === 'needs_review' && Array.isArray(r.un) && r.un.length > 0 && r.un.every((u) => u?.code === 'elith_fulltext_incomplete')).length,
    totals: { textLines: n('textLines'), shown: n('shown'), missing: n('missing'), altered: n('altered'), outOfOrder: n('outOfOrder'), duplicated: n('duplicated'),
      urlsExpected: n('urlsExpected'), urlsShown: n('urlsShown'), undisplayedKeys: n('undisplayed_keys'), headingsMissing: n('headings_missing') },
  });
}

async function revisedSummary(sb: any) {
  const { data, error } = await sb.schema('diagnosis').from('report_v2_versions')
    .select('source_key,status,error,attempt_count,started_at,completed_at,rev:generation->chapterRevision,brief:document->brief,html')
    .like('source_key', 'revised:%').order('started_at', { ascending: false }).limit(1).maybeSingle();
  const res = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
  if (error) return res({ status: 'lookup_failed' }, 503);
  if (!data) return res({ status: 'not_started' }, 404);
  type Rev = { content_revision?: string; model?: string; changed?: string[]; rejected_fixes?: { reason: string }[]; fixes_by_problem?: Record<string, number>; unresolved?: { code: string }[]; rounds?: { ok: boolean; issues: number; ms: number; error?: string }[]; ms?: number };
  const rev = (data.rev ?? {}) as Rev;
  type BI = { system?: string; supplementary?: boolean };
  const br = (data.brief ?? {}) as { keyFindings?: BI[]; findingGroups?: { system: string }[] };
  const html = String(data.html ?? '');
  const count = (re: RegExp) => (html.match(re) ?? []).length;
  const codes: Record<string, number> = {};
  for (const u of rev.unresolved ?? []) codes[u.code] = (codes[u.code] ?? 0) + 1;
  // いまの改訂がどこまで進んだか (表示中の報告書の件数だけ。誰の報告書かは返さない)
  const q = await revisionQueue(sb.schema('diagnosis'));
  return res({
    progress: q.ok ? { content_revision: CONTENT_REVISION, ...q.counts } : { content_revision: CONTENT_REVISION, error: 'lookup_failed' },
    status: data.status, error: data.error ? String(data.error).replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, '<id>').slice(0, 160) : null, attempts: data.attempt_count,
    content_revision: rev.content_revision ?? null, model: rev.model ?? null, started_at: data.started_at, completed_at: data.completed_at, ms: rev.ms ?? null,
    changed_paths: (rev.changed ?? []).map((p) => p.replace(/\[\d+\]/g, '[]')).reduce<Record<string, number>>((a, p) => ((a[p] = (a[p] ?? 0) + 1), a), {}),
    wording_fixes_by_problem: rev.fixes_by_problem ?? {}, rejected_fixes: (rev.rejected_fixes ?? []).map((r) => r.reason),
    unresolved_codes: codes, rounds: (rev.rounds ?? []).map((r) => ({ ok: r.ok, issues: r.issues, ms: r.ms, error: r.error ? 'error' : null })),
    // 患者の所見の中身 (どの系統が範囲外か) は出さない。並びが規則どおりかだけ。
    order_check: { key_findings: (br.keyFindings ?? []).length, supplementary_after_main: (br.keyFindings ?? []).every((i, k, a) => !i.supplementary || a.slice(k).every((j) => j.supplementary)) },
    page: { sections: count(/<section class="page/g), cover_footer: /data-cover-pageno/.test(html), first_page_margin0: /@page :first \{ margin: 0; \}/.test(html),
      acts_intro: /class="acts-intro"/.test(html), double_honorific: /様様/.test(html), charts: count(/class="chart card"/g), photos: count(/background-image:url\('data:image/g) },
  });
}


/**
 * 作り直しの切り分け用 (2026-12-09): 報告書の行ごとの版と作り直せなかった理由。
 * uid は sha256 の先頭 12 文字だけ・原稿の文・氏名・HTML は返さない。各 uid の「最新の受領」の世代と、
 * 画面がその受領から選ぶ行 (pick-version と同じ規則) に印を付ける。
 */
async function fullTextRows(sb: any) {
  const { createHash } = await import('node:crypto');
  const { RENDER_VERSION } = await import('../../../lib/report-v2/render');
  const res = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
  const db = sb.schema('diagnosis');
  const { data, error } = await db.from('report_v2_versions')
    .select('diagnostic_user_id,source_key,status,completed_at,updated_at,rv:document->>renderVersion,has_elith:document->elithText->0->>key,rf:generation->rerenderFail,rt:generation->rerenderTry,ft_ok:generation->elithFullText->>ok')
    .in('status', ['ready', 'needs_review']).not('document', 'is', null)
    .not('source_key', 'like', 'synthetic:%').not('source_key', 'like', 'image-probe:%')
    .order('completed_at', { ascending: false }).limit(500);
  if (error || !Array.isArray(data)) return res({ status: 'lookup_failed' }, 503);
  const uids = [...new Set((data as { diagnostic_user_id: string }[]).map((r) => r.diagnostic_user_id))];
  const latest = new Map<string, string>();
  for (const u of uids) {
    const r = await db.from('diagnosis_results').select('source_key').eq('diagnostic_user_id', u).neq('status', 'superseded').order('received_at', { ascending: false }).limit(1).maybeSingle();
    if (r.data?.source_key) latest.set(u, String(r.data.source_key));
  }
  const h = (u: string) => createHash('sha256').update(u).digest('hex').slice(0, 12);
  const gen = (k: string) => /date\/(\d{4}_\d{2}_\d{2})/.exec(k)?.[1] ?? null;
  const kind = (k: string) => k.startsWith('reproduce:') ? 'reproduce' : k.startsWith('revised:') ? `revised:${k.split(':')[1]}` : k.startsWith('output/') ? 'normal' : k.split(':')[0];
  const rows = (data as any[]).map((r) => {
    const rec = latest.get(r.diagnostic_user_id);
    const forLatest = !!rec && (r.source_key === rec || r.source_key.endsWith(`:${rec}`));
    return { u: h(r.diagnostic_user_id), kind: kind(r.source_key), gen: gen(r.source_key), latest_receipt_gen: rec ? gen(rec) : null, for_latest_receipt: forLatest,
      status: r.status, completed_at: r.completed_at, updated_at: r.updated_at, render: r.rv ?? null, current: r.rv === RENDER_VERSION,
      has_elith_text: !!r.has_elith, fulltext_ok: r.ft_ok ?? null,
      rerender_fail: r.rf?.render_version === RENDER_VERSION ? `${r.rf.status ?? ''}${r.rf.code ? ':' + r.rf.code : ''}` : null,
      // 対応表に無い小見出しの名前だけ (最大 40 字・発注者承認 2026-12-09)。本文は返さない
      fail_heading: r.rf?.render_version === RENDER_VERSION && typeof r.rf.heading === 'string' ? r.rf.heading.slice(0, 40) : null,
      // 作り直しを試し始めたまま終わっていない (起動ごと止まった) 行。試し始めた時刻だけ
      rerender_tried_at: r.rt?.render_version === RENDER_VERSION && typeof r.rt.at === 'string' ? r.rt.at.slice(0, 24) : null };
  });
  return res({ render_version: RENDER_VERSION, rows });
}
async function reproduceSummary(sb: any) {
  const { data, error } = await sb.schema('diagnosis').from('report_v2_versions')
    .select('source_key,status,error,attempt_count,started_at,completed_at,updated_at,timings,calls,gen:generation->status,gen_error:generation->error,unresolved:generation->unresolved,meta:generation->reproduce,vis:document->visuals->trace,nrefs:document->references,charts:document->visuals->charts')
    .like('source_key', 'reproduce:%').order('started_at', { ascending: false }).limit(1).maybeSingle();
  if (error) return new Response('lookup_failed', { status: 503 });
  const res = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
  if (!data) return res({ status: 'not_started' }, 404);
  type Meta = { model?: string; text_usd?: number; image_usd?: number | null; html_sha256?: string | null;
    link?: { formats?: Record<string, { pin: string | null; method: string; candidates: unknown[] }>; unproven?: string[]; afterReceipt?: string[]; ledger?: unknown[]; ledgerItems?: unknown[] };
    manifest?: { selectedRole: string; sourcePrefix: string }[]; flags?: { code: string }[]; received?: unknown[];
    compare?: { counts: Record<string, number>; byCode: Record<string, number>; byCategory: Record<string, number>; references: { source: number; document: number; links: number; missingInDocument: unknown[]; urlChanged: unknown[]; missingOnPage: unknown[] } } | null };
  const meta = (data.meta ?? {}) as Meta;
  const codes: Record<string, number> = {};
  for (const u of (data.unresolved ?? []) as { code: string }[]) codes[u.code] = (codes[u.code] ?? 0) + 1;
  const roles: Record<string, number> = {};
  for (const m of meta.manifest ?? []) roles[`${m.sourcePrefix}:${m.selectedRole}`] = (roles[`${m.sourcePrefix}:${m.selectedRole}`] ?? 0) + 1;
  const imgs = ((data.vis ?? {}) as { images?: { ok?: boolean; model?: string }[]; imageUsd?: number }).images ?? [];
  const calls = (data.calls ?? []) as { task: string; ms: number; ok: boolean; promptTokens: number | null; outputTokens: number | null; thoughtsTokens: number | null; modelVersion?: string | null; finishReason?: string | null; error?: string }[];
  // 失敗の理由は API の状態と文言だけ (要求本文は記録していない)。念のため uid 形と長い数字を伏せる。
  const mask = (x: unknown) => x == null ? null : String(x).replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, '<id>').replace(/\d{5,}/g, '<n>').slice(0, 240);
  const cmp = meta.compare;
  return res({
    status: data.status, generation_status: data.gen, error: data.error, attempts: data.attempt_count,
    commit: String(data.source_key).split(':')[1], started_at: data.started_at, completed_at: data.completed_at, updated_at: data.updated_at,
    timings: data.timings, model: meta.model, text_usd: meta.text_usd, image_usd: ((data.vis ?? {}) as { imageUsd?: number }).imageUsd ?? meta.image_usd ?? null,
    calls: calls.map((c) => ({ task: c.task, ms: c.ms, ok: c.ok, in: c.promptTokens, out: c.outputTokens, think: c.thoughtsTokens, model: c.modelVersion, finish: c.finishReason ?? null, error: mask(c.error) })),
    generation_error: mask(data.gen_error),
    link: meta.link ? { unproven: meta.link.unproven ?? [], after_receipt_files: meta.link.afterReceipt?.length ?? 0,
      ledger_rows: meta.link.ledger?.length ?? 0, ledger_item_rows: meta.link.ledgerItems?.length ?? 0,
      formats: Object.fromEntries(Object.entries(meta.link.formats ?? {}).map(([k, v]) => [k, { pinned: !!v.pin, method: v.method, candidates: v.candidates.length }])) } : null,
    received_files: meta.received?.length ?? 0, manifest_roles: roles, flags: (meta.flags ?? []).map((f) => f.code), unresolved_codes: codes,
    images: { total: imgs.length, ok: imgs.filter((i) => i.ok).length, models: [...new Set(imgs.filter((i) => i.ok).map((i) => i.model))] },
    charts: ((data.charts ?? []) as unknown[]).length, references_in_document: ((data.nrefs ?? []) as unknown[]).length,
    compare: cmp ? { counts: cmp.counts, by_code: cmp.byCode, by_category: cmp.byCategory,
      references: { source: cmp.references.source, document: cmp.references.document, links: cmp.references.links,
        missing_in_document: cmp.references.missingInDocument.length, url_changed: cmp.references.urlChanged.length, missing_on_page: cmp.references.missingOnPage.length } } : null,
    has_html_sha256: !!meta.html_sha256,
  });
}

