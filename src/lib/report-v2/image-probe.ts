/**
 * 画像生成の単独検証と、写真だけの再生成 (発注者指示 2026-12-06)。
 *
 * - 画像は文章と切り離して扱う。写真が欠けた報告書のために文章の生成・再編集・監査をやり直さない。
 * - まず 1 枚だけ作る (probe)。成功したモデル・API・時間・費用、または 429 のときの
 *   quotaId・適用 Tier・鍵の属するプロジェクト番号を記録する (鍵・本文は記録しない)。
 * - probe が通るまで 11 枚の生成も報告書の再生成もしない。失敗後は 60 分空ける
 *   (配備が変わった=鍵や課金設定を変えた可能性があるときだけ待たずに 1 回)。
 * - probe が通ったら、保存済みの報告書 (実受領を先に・次に合成) の欠けた枠だけを作り、HTML を組み直す。
 *
 * 記録先: report_v2_versions の source_key=`image-probe:<時刻>` (合成 uid)。
 *   成功行は status=ready で、生成した 1 枚を html に載せる (確認用・個人情報なし)。
 * 読み出し: GET /api/report-v2/synthetic-latest?probe=1
 */
import { renderReportV2, RENDER_VERSION } from './render';
import { ADVISORY_CODES } from './generate';
import { geminiTransport, REPORT_V2_DEFAULT_MODEL } from './llm';
import { generatePhotos, geminiImageClient, imageModels, listImageModels, planImagePrompts, PHOTO_ASPECT, GENERIC_PHOTO,
  type ImageClient, type ImageSlot, type PhotoPrompt } from './visuals';
import { SYN_UID } from './synthetic-fixture';
import { openAiImageClient, OPENAI_IMAGE_MODELS } from './openai-image';
import type { ReportV2Document } from './types';

export const PROBE_RETRY_MS = 60 * 60 * 1000;
const PROBE_PROMPT = 'A bright Japanese breakfast table seen from above: grilled salmon, miso soup, rice and a small salad, on a light wood table.'
  + ' Style: soft natural-light lifestyle photograph, warm beige and calm teal palette, no text, no logos, no faces.';

/** 画像用の鍵: `GEMINI_IMAGE_API_KEY` があればそれ (課金プロジェクトで発行した画像専用鍵)、無ければ文章と同じ鍵。 */
export function imageKey(): { key: string; source: 'GEMINI_IMAGE_API_KEY' | 'GEMINI_API_KEY' } | null {
  const env = (k: string) => (import.meta as { env?: Record<string, string | undefined> }).env?.[k] || process.env[k];
  const img = env('GEMINI_IMAGE_API_KEY');
  if (img) return { key: img, source: 'GEMINI_IMAGE_API_KEY' };
  const txt = env('GEMINI_API_KEY');
  return txt ? { key: txt, source: 'GEMINI_API_KEY' } : null;
}

/**
 * 報告書の写真に使う画像クライアント (発注者指示 2026-12-06: 画像は OpenAI、文章は Gemini)。
 * `OPENAI_API_KEY` があれば OpenAI を先に使い、通らない回だけ Gemini を試す。どちらも無ければ null。
 */
export async function reportImageClient(): Promise<{ client: ImageClient & { attempts: unknown[] }; source: string } | null> {
  const env = (k: string) => (import.meta as { env?: Record<string, string | undefined> }).env?.[k] || process.env[k];
  const oa = env('OPENAI_API_KEY');
  const g = imageKey();
  const gem = g ? geminiImageClient(g.key, imageModels(await listImageModels(g.key).then((v) => (Array.isArray(v) ? v.map((m) => m.name) : [])))) : null;
  if (!oa) return gem && g ? { client: gem, source: g.source } : null;
  const openai = openAiImageClient(oa, openAiModels());
  const attempts: unknown[] = [];
  let openaiDown = '';
  const client = {
    attempts,
    async generate(prompt: string, aspect: '4:3' | '1:1' | '16:9') {
      if (!openaiDown) {
        try { const r = await openai.generate(prompt, aspect); attempts.splice(0, attempts.length, ...openai.attempts, ...(gem?.attempts ?? [])); return r; }
        catch (e) { attempts.splice(0, attempts.length, ...openai.attempts, ...(gem?.attempts ?? [])); if (!gem || /openai_stopped/.test(String((e as Error).message))) { if (!gem) throw e; openaiDown = String((e as Error).message); } else throw e; }
      }
      const r = await gem!.generate(prompt, aspect);
      attempts.splice(0, attempts.length, ...openai.attempts, ...gem!.attempts);
      return r;
    },
  };
  return { client, source: 'OPENAI_API_KEY' };
}
function openAiModels(): string[] {
  const m = (import.meta as { env?: Record<string, string | undefined> }).env?.REPORT_V2_OPENAI_IMAGE_MODEL || process.env.REPORT_V2_OPENAI_IMAGE_MODEL;
  return [...new Set([...(m ? [m] : []), ...OPENAI_IMAGE_MODELS])];
}

const deployment = () => String(process.env.VERCEL_DEPLOYMENT_ID || process.env.VERCEL_GIT_COMMIT_SHA || 'local').slice(0, 40);

export interface ProbeRow { status?: string; started_at?: string | null; generation?: { deployment?: string; key_source?: string } | null }
/** 次の probe をしてよいか。成功済みなら同じ配備ではもうしない。失敗後は 60 分空ける (配備か鍵が変われば即)。 */
export function probeDue(last: ProbeRow | null, dep: string, keySource: string, now = Date.now()): boolean {
  if (!last) return true;
  if (last.generation?.deployment !== dep || last.generation?.key_source !== keySource) return true;
  if (last.status === 'ready') return false;
  if (last.status === 'processing') return now - Date.parse(last.started_at || '1970-01-01') > 10 * 60 * 1000;
  return now - Date.parse(last.started_at || '1970-01-01') >= PROBE_RETRY_MS;
}

/** 1 枚だけ作る。結果を行に残し、成功したかを返す。 */
export async function runImageProbe(db: any, client?: ImageClient & { attempts?: unknown[] }): Promise<Record<string, unknown>> {
  const picked = client ? { client, source: 'test' } : await reportImageClient();
  if (!picked) return { status: 'image_not_configured' };
  const k = { source: picked.source };
  const dep = deployment();
  const { data: last, error } = await db.from('report_v2_versions').select('status,started_at,generation')
    .eq('diagnostic_user_id', SYN_UID).like('source_key', 'image-probe:%')
    .order('started_at', { ascending: false }).limit(1).maybeSingle();
  if (error) return { status: 'v2_store_unavailable' };
  if (!probeDue(last, dep, k.source)) return { status: last?.status === 'ready' ? 'probe_ok' : 'probe_waiting', last_at: last?.started_at };

  const start = new Date().toISOString();
  const sourceKey = `image-probe:${start}`;
  const claim = await db.from('report_v2_versions').insert({ diagnostic_user_id: SYN_UID, source_key: sourceKey, status: 'processing',
    attempt_count: 1, started_at: start, generation: { deployment: dep, key_source: k.source } }).select('id').maybeSingle();
  if (claim.error || !claim.data) return { status: 'lost_claim' };

  const visible: unknown[] = [];
  const c = picked.client;
  const { images, records } = await generatePhotos(new Map([['diet' as ImageSlot, PROBE_PROMPT]]), c, 1);
  const rec = records[0];
  const attempts = (c as { attempts?: Record<string, unknown>[] }).attempts ?? [];
  const last429 = [...attempts].reverse().find((a) => a.status === 429 && a.api !== 'openai') as Record<string, unknown> | undefined;
  const ok = !!images.diet;
  const probe = {
    deployment: dep, key_source: k.source, ok,
    model: ok ? rec.model : null, api: ok ? rec.api : null, ms: rec?.ms ?? null, usd_estimate: ok ? rec.usdEstimate : 0,
    // 429 の診断 (鍵・本文は含まない)。consumer_project は課金を有効にしたプロジェクトと照合するための番号。
    quota: last429 ? { quota_id: last429.quotaId ?? null, quota_metric: last429.quotaMetric ?? null, quota_value: last429.quotaValue ?? null,
      tier: last429.tier ?? null, consumer_project: last429.consumerProject ?? null, quota_dimensions: last429.quotaDimensions ?? null,
      reason: last429.reason ?? null, message: last429.message ?? null } : null,
    attempts,
    error: ok ? null : rec?.error?.slice(0, 400) ?? null,
  };
  const now = new Date().toISOString();
  await db.from('report_v2_versions').update({
    status: ok ? 'ready' : 'failed', generation: probe, completed_at: now, updated_at: now,
    html: ok ? `<!doctype html><meta charset="utf-8"><title>image probe</title><img src="${images.diet}" alt="probe">` : null,
    document: ok ? { probe: true } : null, error: ok ? null : 'image_probe_failed',
  }).eq('id', claim.data.id);
  return { status: ok ? 'probe_ok' : 'probe_failed', sourceKey, model: probe.model, tier: probe.quota?.tier ?? null };
}

/** 写真の欠け以外に完成を止める問題が残っていなければ、承認待ち (完成) に戻す。 */
export function statusAfterPhotos(unresolved: { code: string }[]): 'complete_pending_approval' | 'needs_review' {
  return unresolved.some((i) => !ADVISORY_CODES.has(i.code)) ? 'needs_review' : 'complete_pending_approval';
}

/**
 * 保存済みの合成報告書の、欠けた写真の枠だけを作って差し込む。文章・グラフ・検証結果には触れない。
 * 指示文を保存していない旧い回は、原稿から写真の指示文だけを 1 回書かせる (文章は作り直さない)。
 */
export async function fillMissingPhotos(db: any, opts: { client?: ImageClient; llm?: Parameters<typeof planImagePrompts>[1] } = {}): Promise<Record<string, unknown>> {
  // 実受領 (Elith) の報告書を先に、次に合成の検証報告書。写真が欠けて止まった回だけが対象。
  const real = await db.from('report_v2_versions').select('id,source_key,status,document,generation')
    .like('source_key', 'output/user/%').eq('status', 'needs_review').order('started_at', { ascending: false }).limit(10);
  // 実データの見本再現 (reproduce-run.ts) も実受領と同じ扱い (写真の欠けだけを埋める・文章は作り直さない)
  const repro = await db.from('report_v2_versions').select('id,source_key,status,document,generation')
    .like('source_key', 'reproduce:%').eq('status', 'needs_review').order('started_at', { ascending: false }).limit(3);
  const syn = await db.from('report_v2_versions').select('id,source_key,status,document,generation')
    .eq('diagnostic_user_id', SYN_UID).like('source_key', 'synthetic:%').in('status', ['ready', 'needs_review'])
    .order('started_at', { ascending: false }).limit(1);
  if (real.error || syn.error) return { status: 'v2_store_unavailable' };
  const reproRows = repro.error ? [] : (repro.data ?? []);
  const hasGap = (r: { document?: ReportV2Document | null }) => {
    const v = r.document?.visuals;
    return !!v && ((v.trace.missingPhotos ?? []).some((s) => !v.images?.[s as ImageSlot]) || Object.keys(v.prompts ?? {}).some((s) => !v.images?.[s as ImageSlot]));
  };
  const row = [...(real.data ?? []), ...reproRows, ...(syn.data ?? [])].find(hasGap) ?? (syn.data ?? [])[0];
  const doc = row?.document as ReportV2Document | null;
  if (!row || !doc?.visuals) return { status: 'no_report' };
  const filled = doc.visuals.images ?? {};
  const prompts = doc.visuals.prompts ?? {};
  const all = (doc.visuals.trace.missingPhotos?.length ? doc.visuals.trace.missingPhotos : Object.keys(prompts)) as ImageSlot[];
  const missing = all.filter((s) => !filled[s]);
  if (!missing.length) return { status: 'photos_complete', sourceKey: row.source_key };
  // 同じ配備で 2 回失敗したら、その配備では繰り返さない (同じエラーで連続リトライしない)
  const failures = ((row.generation as { photo_fill_failures?: { deployment?: string }[] } | null)?.photo_fill_failures ?? []);
  if (failures.filter((f) => f.deployment === deployment()).length >= 2) return { status: 'photo_fill_gave_up', sourceKey: row.source_key };

  const claim = await db.from('report_v2_versions').update({ status: 'processing', updated_at: new Date().toISOString() })
    .eq('id', row.id).eq('status', row.status).select('id').maybeSingle();
  if (claim.error || !claim.data) return { status: 'lost_claim' };
  const t0 = Date.now();
  try {
    const picked = opts.client ? { client: opts.client, source: 'test' } : await reportImageClient();
    if (!picked) throw new Error('image_not_configured');
    const k = { source: picked.source };
    let planned = false;
    if (missing.some((s) => !prompts[s])) {
      const txt = (import.meta as { env?: Record<string, string | undefined> }).env?.GEMINI_API_KEY || process.env.GEMINI_API_KEY || '';
      const llm = opts.llm ?? await geminiTransport(txt, (row.generation as { model?: string } | null)?.model || REPORT_V2_DEFAULT_MODEL, () => {});
      // 指示文を書かせられなかった回は枠ごとの一般描写で作る (写真の指示文は顧客向けの文章ではない)
      const p = await planImagePrompts(doc, llm).catch(() => new Map<ImageSlot, string>());
      for (const s of missing) if (!p.has(s)) p.set(s, GENERIC_PHOTO[s]);
      for (const [s, v] of p) if (!prompts[s]) prompts[s] = { prompt: v, aspect: PHOTO_ASPECT[s] };
      planned = true;
    }
    const jobs = new Map(missing.filter((s) => prompts[s]).map((s) => [s, prompts[s]!.prompt] as [ImageSlot, string]));
    const client = picked.client;
    const { images, records } = await generatePhotos(jobs, client, 4);
    doc.visuals.images = { ...filled, ...images };
    doc.visuals.prompts = prompts as Partial<Record<ImageSlot, PhotoPrompt>>;
    doc.visuals.trace.images.push(...records);
    doc.visuals.trace.imageUsd = Math.round(doc.visuals.trace.images.reduce((s, r) => s + (r.ok ? r.usdEstimate ?? 0 : 0), 0) * 10000) / 10000;
    const still = all.filter((s) => !doc.visuals!.images[s]);
    doc.visuals.trace.missingPhotos = still;
    const gen = doc.generation;
    gen.unresolved = gen.unresolved.filter((i) => i.code !== 'photos_missing');
    if (still.length) gen.unresolved.push({ path: 'visuals.images', code: 'photos_missing', source: 'program',
      message: `${still.length} photo slot(s) have no generated image: ${still.join(', ')}` } as typeof gen.unresolved[number]);
    gen.status = statusAfterPhotos(gen.unresolved);
    doc.renderVersion = RENDER_VERSION;
    const html = renderReportV2(doc, { wellfortLogo: '/wellfort_logo.png', welltectLogo: '/welltect_logo.png' });
    const status = gen.status === 'complete_pending_approval' ? 'ready' : 'needs_review';
    const now = new Date().toISOString();
    const fills = [...((row.generation as { photo_fills?: unknown[] } | null)?.photo_fills ?? []),
      { at: now, key_source: k.source, planned_prompts: planned, requested: missing.length, generated: Object.keys(images).length,
        ms: Date.now() - t0, usd_estimate: Math.round(records.reduce((s, r) => s + (r.ok ? r.usdEstimate ?? 0 : 0), 0) * 10000) / 10000,
        models: [...new Set(records.filter((r) => r.ok).map((r) => `${r.model}/${r.api}`))],
        errors: records.filter((r) => !r.ok).map((r) => `${r.slot}: ${String(r.error).slice(0, 160)}`).slice(0, 4) }];
    const { error: wErr } = await db.from('report_v2_versions').update({ status, html, document: doc,
      generation: { ...(row.generation ?? {}), status: gen.status, unresolved: gen.unresolved, photo_fills: fills },
      updated_at: now, error: null }).eq('id', row.id);
    if (wErr) throw new Error(`write_failed: ${String(wErr.message ?? wErr).slice(0, 200)}`);
    return { status: still.length ? 'photos_partial' : 'photos_filled', sourceKey: row.source_key, generated: Object.keys(images).length, missing: still };
  } catch (e) {
    const err = String(e instanceof Error ? e.message : e).slice(0, 300);
    await db.from('report_v2_versions').update({ status: row.status, updated_at: new Date().toISOString(),
      generation: { ...(row.generation ?? {}), photo_fill_failures: [...failures, { at: new Date().toISOString(), deployment: deployment(), error: err }].slice(-10) } }).eq('id', row.id);
    return { status: 'photo_fill_failed', error: err };
  }
}

