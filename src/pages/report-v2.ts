/**
 * V2 document viewing route. Uses existing resolveViewer owner/admin/share auth.
 * HTML was produced by our deterministic report-v2 renderer and stored privately.
 * Admins can preview needs_review; public only sees ready when rollout flag is on.
 */
import type {APIRoute} from 'astro';
import {resolveViewer} from '../lib/viewer';
import {getServerSupabase} from '../lib/supabase';
export const prerender = false;
export const GET: APIRoute = async (ctx) => {
  const v = await resolveViewer(ctx);
  const enabled = (import.meta.env.REPORT_V2_PUBLIC_ENABLED || process.env.REPORT_V2_PUBLIC_ENABLED) === 'true';
  if (!v.uid) return new Response('Unauthorized',{status:401,headers:{'cache-control':'no-store'}});
  if (!v.isAdmin && !enabled) return new Response('Not available',{status:404,headers:{'cache-control':'no-store'}});
  const sb = getServerSupabase();
  if (!sb) return new Response('Report service unavailable',{status:503,headers:{'cache-control':'no-store'}});
  const db = sb.schema('diagnosis') as any;
  const statuses = v.isAdmin ? ['ready','needs_review'] : ['ready'];
  const {data: latestReceipt, error: receiptErr} = await db.from('diagnosis_results')
    .select('source_key').eq('diagnostic_user_id',v.uid)
    .neq('status','superseded').order('received_at',{ascending:false}).limit(1).maybeSingle();
  if (receiptErr || !latestReceipt?.source_key) return new Response('No current Elith report',{status:404,headers:{'cache-control':'no-store'}});
  const {data,error} = await db.from('report_v2_versions')
    .select('html,status,source_key').eq('diagnostic_user_id',v.uid)
    .eq('source_key',latestReceipt.source_key)
    .in('status',statuses).limit(1).maybeSingle();
  if (error) return new Response('Report lookup failed',{status:503,headers:{'cache-control':'no-store'}});
  if (!data?.html) return new Response('Report not generated yet',{status:404,headers:{'cache-control':'no-store'}});
  const html = String(data.html).replace('</body>', '<script src="/report-v2-print.js" defer></script></body>');
  return new Response(html,{
    headers:{'content-type':'text/html; charset=utf-8','cache-control':'private, no-store',
      'x-content-type-options':'nosniff','referrer-policy':'no-referrer',
      'content-security-policy':"default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; script-src 'self'; font-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'"}
  });
};
