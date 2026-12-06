/**
 * 合成データで V2 を本番の Gemini キーで生成する検証ジョブ (コミット×モデルごとに 1 回)。
 * 実報告書の worker が**処理待ちなし**のときだけ呼ぶ (実 Elith 受領を優先する)。
 * 入力は合成 fixture だけ。S3 は読まない。結果は report_v2_versions に
 * source_key=synthetic:<commit>:<model> で保存し、/api/report-v2/synthetic-latest で読む。
 */
import { runReportV2 } from './pipeline';
import { geminiImageClient, imageModels, listImageModels } from './visuals';
import { geminiTransport, inputCoverage, REPORT_V2_DEFAULT_MODEL, type LlmCallRecord } from './llm';
import { buildSyntheticFiles, MemorySource, SYN_UID } from './synthetic-fixture';

const PINS = {
  HealthCheckupData: '2025_12_25', HealthAgeData: '2025_12_25', Other: '2026_09_02',
  GeneticTestResultData: '2026_10_05', LifestyleQuestionnaireData: '2026_10_05',
} as const;

/**
 * 比較するモデル (発注者指示 2026-12-06: 同じ合成 JSON・同じ条件で比べて本番モデルを決める)。
 * 1 回の worker 起動で 1 モデルだけ進める (関数の実行時間を分ける)。
 */
// 比較は 2026-12-06 に完了 (§10.5)。以後のコミットでは採用モデルだけを検証生成する。
export const COMPARE_MODELS = [REPORT_V2_DEFAULT_MODEL] as const;

export async function runSyntheticOnce(db: any): Promise<Record<string, unknown>> {
  const apiKey = import.meta.env.GEMINI_API_KEY || process.env.GEMINI_API_KEY;
  if (!apiKey) return { status: 'gemini_not_configured' };
  const env = String(import.meta.env.REPORT_V2_MODELS || process.env.REPORT_V2_MODELS || '');
  const models = env ? env.split(',').map((x) => x.trim()).filter(Boolean) : [...COMPARE_MODELS];
  const out: Record<string, unknown>[] = [];
  for (const model of models) {
    const r = await runSyntheticModel(db, apiKey, model);
    out.push(r);
    // 処理した (or 処理中の) モデルがあればこの起動は終わり。済みのモデルは飛ばして次へ。
    if (!['already_done', 'gave_up'].includes(String(r.status))) break;
  }
  return { status: 'synthetic', runs: out };
}

/**
 * 写真だけが欠けて止まった回は、間隔を空けて (課金・割り当ての反映後に) 生成し直す。
 * 同じコミットでも最大 3 回まで (attempt_count)。文章の問題が残る回はやり直さない。
 */
export const PHOTO_RETRY_COOLDOWN_MS = 30 * 60 * 1000;
export function photosOnlyRetry(row: { status?: string; attempt_count?: number; completed_at?: string | null; generation?: { unresolved?: { code?: string }[] } | null }, now = Date.now()): boolean {
  if (row.status !== 'needs_review' || (row.attempt_count || 0) >= 3) return false;
  const u = row.generation?.unresolved ?? [];
  if (!u.length || !u.every((i) => i.code === 'photos_missing')) return false;
  return now - Date.parse(row.completed_at || '1970-01-01') >= PHOTO_RETRY_COOLDOWN_MS;
}

async function runSyntheticModel(db: any, apiKey: string, model: string): Promise<Record<string, unknown>> {
  const commit = (process.env.VERCEL_GIT_COMMIT_SHA || 'local').slice(0, 12);
  const sourceKey = `synthetic:${commit}:${model}`;

  const { data: existing, error: seenErr } = await db.from('report_v2_versions')
    .select('status,attempt_count,started_at,completed_at,generation').eq('source_key', sourceKey).maybeSingle();
  if (seenErr) return { status: 'v2_store_unavailable' };
  if (existing && ['ready', 'needs_review'].includes(existing.status) && !photosOnlyRetry(existing)) return { status: 'already_done', sourceKey };
  if (existing?.status === 'processing' && Date.now() - Date.parse(existing.started_at || '1970-01-01') < 20 * 60 * 1000) return { status: 'in_progress', sourceKey };
  const n = (existing?.attempt_count || 0) + 1;
  if (n > 3) return { status: 'gave_up', sourceKey };
  const start = new Date().toISOString();
  const claim = existing
    ? await db.from('report_v2_versions').update({ status: 'processing', attempt_count: n, started_at: start, error: null })
        .eq('source_key', sourceKey).eq('attempt_count', existing.attempt_count).select('id').maybeSingle()
    : await db.from('report_v2_versions').insert({ diagnostic_user_id: SYN_UID, source_key: sourceKey,
        selected_generation: '2026_11_29', status: 'processing', attempt_count: 1, started_at: start })
        .select('id').maybeSingle();
  if (claim.error || !claim.data) return { status: 'lost_claim', sourceKey };

  const calls: LlmCallRecord[] = [];
  const t0 = Date.now();
  try {
    const llm = await geminiTransport(apiKey, model, (c) => calls.push(c));
    // 画像の権限・課金・割り当ての診断: この鍵で見える画像モデルを先に引き、候補に足す
    const visible = await listImageModels(apiKey);
    const imageClient = geminiImageClient(apiKey, imageModels(Array.isArray(visible) ? visible.map((m) => m.name) : []));
    const r = await runReportV2(new MemorySource(buildSyntheticFiles()), {
      uid: SYN_UID, mode: 'reproduce', generation: '2026_11_29', pins: PINS,
      displayName: '（合成データ）', synthetic: true, llm,
      visuals: { imageClient },
      assets: { wellfortLogo: '/wellfort_logo.png', welltectLogo: '/welltect_logo.png' },
    });
    const status = r.generation.status === 'complete_pending_approval' ? 'ready'
      : r.generation.status === 'needs_review' ? 'needs_review' : 'failed';
    const now = new Date().toISOString();
    await db.from('report_v2_versions').update({
      status, html: r.html, document: r.document,
      generation: { ...r.generation, model, input_coverage: inputCoverage(r.bundle),
        image_probe: { visible_models: visible, attempts: imageClient.attempts } },
      calls, timings: { ...r.timings, total_ms: Date.now() - t0 },
      completed_at: now, updated_at: now, error: status === 'failed' ? 'generation_failed' : null,
    }).eq('id', claim.data.id);
    return { status, sourceKey, calls: calls.length };
  } catch (e) {
    const msg = e instanceof Error ? e.message.slice(0, 200) : 'exception';
    await db.from('report_v2_versions').update({ status: 'failed', error: msg, calls, updated_at: new Date().toISOString() })
      .eq('id', claim.data.id);
    return { status: 'failed', sourceKey, error: msg };
  }
}
