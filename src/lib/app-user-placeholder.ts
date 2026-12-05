/**
 * 管理者が**本人のサインインより先に**データを入れるときに、`diagnosis.app_users` の行を用意する。
 *
 * 【なぜ要るか (2026-12-05・実障害)】
 *   スペシャルアカウントは登録した時点で診断ユーザーID が発行される (仕様書 §4.1.1) が、
 *   `app_users` の行は**本人がサインインしたとき**に `/api/auth/resolve` が作る。
 *   `test_artifacts` / `interview_completions` / `elith_delivery_*` などは `app_users` への
 *   外部キーを持つので、**サインイン前の人へ管理者が健診を登録すると
 *   `test_artifacts_diagnostic_user_id_fkey` 違反で必ず落ちていた**。
 *   (トランスコスモス 10 名の報告書 PDF の口は同じ理由でこれを自前で書いている:
 *    `api/admin/transcosmos-reports.ts` / `special-additional-tests/report-finalize.ts`)
 *
 * 【入れるのは `diagnostic_user_id` 1 列だけ】
 *   `auth_user_id` / `google_sub` / `hp_customer_user_id` / `display_name_cache` は書かない。
 *   Supabase Auth のユーザーもパスワードも作らない。
 *   `ignoreDuplicates: true` なので**既存行があれば 1 列も上書きしない** (本人が既に
 *   サインインしていた回の `auth_user_id` を壊さない)。本人が後で Sign up / Sign in すると
 *   `/api/auth/resolve` がこの**同じ行**へ認証を紐付ける (別の ID を発行しない)。
 *
 * **呼んでよいのは、送り先がスペシャルアカウントであることを確かめた後だけ。**
 * 任意の ID に行を作れる口にしない。
 */
type AppUsersClient = {
  schema: (s: string) => {
    from: (t: string) => {
      upsert: (
        row: { diagnostic_user_id: string },
        opts: { onConflict: string; ignoreDuplicates: boolean },
      ) => PromiseLike<{ error: { message: string } | null }>;
    };
  };
};

export async function ensureAppUserRow(
  sb: unknown,
  uid: string,
): Promise<{ ok: true } | { ok: false; detail: string }> {
  try {
    const { error } = await (sb as AppUsersClient).schema('diagnosis').from('app_users').upsert(
      { diagnostic_user_id: uid },
      { onConflict: 'diagnostic_user_id', ignoreDuplicates: true },
    );
    return error ? { ok: false, detail: error.message } : { ok: true };
  } catch (e) {
    return { ok: false, detail: e instanceof Error ? e.message : String(e) };
  }
}
