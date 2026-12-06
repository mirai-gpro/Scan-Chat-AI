/**
 * 合成データで生成した V2 報告書の最新結果を返す (検証用・合成行だけ)。
 * `source_key` が `synthetic:` で始まる行しか読まないので、実利用者の報告書は返らない。
 * 中身は合成 fixture と、それを材料に Gemini が書いた文章だけ (個人情報・鍵を含まない)。
 *   GET /api/report-v2/synthetic-latest            … 状態・原稿・検証/監査履歴・呼び出し記録 (JSON)
 *   GET /api/report-v2/synthetic-latest?format=html … 紙面 HTML
 */
import type { APIRoute } from 'astro';
import { getServerSupabase } from '../../../lib/supabase';
import { SYN_UID } from '../../../lib/report-v2/synthetic-fixture';

export const prerender = false;

export const GET: APIRoute = async ({ url }) => {
  const sb = getServerSupabase();
  if (!sb) return new Response('unavailable', { status: 503 });
  const { data, error } = await (sb.schema('diagnosis') as any).from('report_v2_versions')
    .select('source_key,status,html,document,generation,calls,timings,error,attempt_count,started_at,completed_at')
    .eq('diagnostic_user_id', SYN_UID).like('source_key', 'synthetic:%')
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
