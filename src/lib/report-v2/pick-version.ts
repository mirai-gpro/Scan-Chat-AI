/**
 * V1 は廃止 (発注者指示 2026-12-06「既存V1報告書は新V2へ置き換える」)。
 * `/report` と `/report-v2` が「この人に出す V2 の版」を同じ規則で選ぶための leaf
 * (S3 や LLM の処理を import しない = SSR に重い依存を入れない)。
 *
 * 対象は**最新の受領** (superseded でない diagnosis_results の最新 1 件) から作られた版だけ:
 *   - 通常の生成  source_key = <受領の source_key>
 *   - 見本再現    source_key = reproduce:<commit>:<受領の source_key>
 *   - 章だけの改訂 source_key = revised:<改訂の版>:<上のどちらか> (`chapter-revise.ts`)
 * のうち完了が新しいもの。古い受領の版へは遡らない。
 */
type Db = { from: (t: string) => any };

export async function pickV2ForLatestReceipt(db: Db, uid: string, statuses: string[]):
    Promise<{ receipt: string | null; version: { html: string | null; status: string; source_key: string } | null; error: boolean }> {
  const { data: latest, error: e1 } = await db.from('diagnosis_results')
    .select('source_key').eq('diagnostic_user_id', uid)
    .neq('status', 'superseded').order('received_at', { ascending: false }).limit(1).maybeSingle();
  if (e1) return { receipt: null, version: null, error: true };
  const key = latest?.source_key ? String(latest.source_key) : null;
  if (!key) return { receipt: null, version: null, error: false };
  const sel = 'html,status,source_key,completed_at';
  const [a, b, c] = await Promise.all([
    db.from('report_v2_versions').select(sel).eq('diagnostic_user_id', uid).eq('source_key', key)
      .in('status', statuses).limit(1).maybeSingle(),
    db.from('report_v2_versions').select(sel).eq('diagnostic_user_id', uid).like('source_key', `reproduce:%:${key}`)
      .in('status', statuses).order('completed_at', { ascending: false }).limit(1).maybeSingle(),
    db.from('report_v2_versions').select(sel).eq('diagnostic_user_id', uid).like('source_key', `revised:%:${key}`)
      .in('status', statuses).order('completed_at', { ascending: false }).limit(1).maybeSingle(),
  ]);
  if (a.error || b.error || c.error) return { receipt: key, version: null, error: true };
  const rows = [a.data, b.data, c.data].filter((r) => r && r.html) as { html: string; status: string; source_key: string; completed_at: string | null }[];
  rows.sort((x, y) => String(y.completed_at ?? '').localeCompare(String(x.completed_at ?? '')));
  return { receipt: key, version: rows[0] ?? null, error: false };
}

/**
 * 最新の受領 (superseded でない diagnosis_results の最新 1 件) の source_key。
 * 報告書のチェック状態 (`report_v2_checks`) は受領ごとに持つので、版 (改訂・組版の作り直し) が変わっても引き継ぐ。
 */
export async function latestReceiptKey(db: Db, uid: string): Promise<{ key: string | null; error: boolean }> {
  const { data, error } = await db.from('diagnosis_results')
    .select('source_key').eq('diagnostic_user_id', uid)
    .neq('status', 'superseded').order('received_at', { ascending: false }).limit(1).maybeSingle();
  if (error) return { key: null, error: true };
  return { key: data?.source_key ? String(data.source_key) : null, error: false };
}
