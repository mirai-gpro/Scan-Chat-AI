/**
 * 写真の生成を OpenAI Image API で行う (発注者指示 2026-12-06: Google の画像 API は無料枠扱いのまま 429 のため)。
 * 文章は Gemini のまま。ここは `ImageClient` の実装を 1 つ足すだけで、文章・グラフ・検証には触れない。
 *
 * - 呼び出しは `POST https://api.openai.com/v1/images/generations` (サーバ側のみ・鍵は Vercel の `OPENAI_API_KEY`)。
 * - モデルは `gpt-image-2` を先に試し、使えなければ次の GPT Image モデルへ (最初に通った組み合わせを以後も使う)。
 * - 認証・残高・組織認証のように**どのモデルでも同じ**失敗は 1 回で止める (同じエラーで総当たりしない)。
 * - 送るのは一般化した生活の描写だけ (`safeImagePrompt` を通した文)。氏名・検査値・病名・UID は送らない。
 */
import type { ImageAttemptDiag, ImageCallRecord, ImageClient } from './visuals';

const URL_ = 'https://api.openai.com/v1/images/generations';
// gpt-image-1 は 2026-10-23 に提供終了 (developers.openai.com/api/reference/resources/images)。
export const OPENAI_IMAGE_MODELS = ['gpt-image-2', 'gpt-image-1.5', 'gpt-image-1-mini'];
const SIZE: Record<'4:3' | '1:1' | '16:9', string> = { '1:1': '1024x1024', '4:3': '1536x1024', '16:9': '1536x1024' };

export interface OpenAiImageAttempt extends Pick<ImageAttemptDiag, 'model' | 'status' | 'message'> {
  api: 'openai'; code?: string | null; type?: string | null; cause?: string;
  usage?: Record<string, unknown> | null; ms?: number;
}

/** OpenAI のエラーを原因の種類へ分ける (表示・判断用。本文は 200 字まで)。 */
export function classifyOpenAiError(status: number, body: string): { cause: string; code: string | null; type: string | null; message: string; global: boolean } {
  let code: string | null = null, type: string | null = null, message = `HTTP ${status}`;
  try { const j = JSON.parse(body) as { error?: { code?: string; type?: string; message?: string } }; code = j.error?.code ?? null; type = j.error?.type ?? null; message = String(j.error?.message ?? message); } catch { /* not json */ }
  const m = `${code} ${type} ${message}`.toLowerCase();
  const cause = status === 401 ? 'authentication'
    : /verif/.test(m) ? 'organization_verification'
    : /insufficient_quota|billing|credit|hard_limit|balance/.test(m) ? 'quota_or_balance'
    : status === 429 ? 'rate_limit'
    : /model_not_found|does not exist|not have access to model|invalid model|unsupported.*model|model.*not.*(found|supported|available)/.test(m) || status === 404 ? 'model_unavailable'
    : /safety|moderation|content_policy/.test(m) ? 'safety'
    : status >= 500 ? 'server' : 'request';
  // モデルを変えても直らない失敗 (この鍵・組織・残高の問題)
  const global = cause === 'authentication' || cause === 'quota_or_balance';
  return { cause, code, type, message: message.replace(/sk-[A-Za-z0-9_-]{8,}/g, 'sk-…').slice(0, 200), global };
}

export interface OpenAiImageClient extends ImageClient { attempts: OpenAiImageAttempt[] }

export function openAiImageClient(apiKey: string, models: string[] = OPENAI_IMAGE_MODELS, opt: { quality?: string; timeoutMs?: number } = {}): OpenAiImageClient {
  let chosen: string | null = null;
  let stop = '';
  const bad = new Set<string>();
  const attempts: OpenAiImageAttempt[] = [];
  const once = async (model: string, prompt: string, aspect: '4:3' | '1:1' | '16:9') => {
    const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), opt.timeoutMs ?? 180_000);
    const t = Date.now();
    try {
      const res = await fetch(URL_, { method: 'POST', signal: ac.signal,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ model, prompt, size: SIZE[aspect], quality: opt.quality ?? 'medium', n: 1, output_format: 'jpeg' }) });
      const text = await res.text();
      if (!res.ok) {
        const c = classifyOpenAiError(res.status, text);
        if (attempts.length < 40) attempts.push({ model, api: 'openai', status: res.status, message: c.message, code: c.code, type: c.type, cause: c.cause, ms: Date.now() - t });
        throw Object.assign(new Error(`openai ${res.status} ${c.cause}: ${c.message}`), { model, api: 'openai' as const, cause_: c });
      }
      const j = JSON.parse(text) as { data?: { b64_json?: string }[]; usage?: Record<string, unknown> };
      const b64 = j.data?.[0]?.b64_json;
      if (!b64) throw Object.assign(new Error('openai: no image in response'), { model, api: 'openai' as const });
      if (attempts.length < 40) attempts.push({ model, api: 'openai', status: 200, message: 'ok', usage: j.usage ?? null, ms: Date.now() - t });
      return { bytes: Uint8Array.from(Buffer.from(b64, 'base64')), mime: 'image/jpeg', model, api: 'openai' as ImageCallRecord['api'], usd: openAiImageUsd(model, aspect, opt.quality ?? 'medium', j.usage) };
    } finally { clearTimeout(timer); }
  };
  return {
    attempts,
    async generate(prompt, aspect) {
      if (stop) throw Object.assign(new Error(stop), { model: chosen ?? models.join(','), api: 'openai' as const });
      if (chosen) return once(chosen, prompt, aspect);
      const errs: string[] = [];
      for (const model of models) {
        if (bad.has(model)) continue;
        try { const r = await once(model, prompt, aspect); chosen = model; return r; }
        catch (e) {
          const c = (e as { cause_?: ReturnType<typeof classifyOpenAiError> }).cause_;
          errs.push(String((e as Error).message).slice(0, 200));
          if (c?.cause === 'model_unavailable') { bad.add(model); continue; }
          if (c?.global) { stop = `openai_stopped: ${c.cause} (${c.code ?? c.type ?? ''})`; throw Object.assign(new Error(stop), { model, api: 'openai' as const }); }
          if (c?.cause === 'organization_verification') { bad.add(model); continue; }
          throw Object.assign(e as Error, { model, api: 'openai' as const });
        }
      }
      throw Object.assign(new Error(errs.join(' || ').slice(0, 1200) || 'openai: no usable model'), { model: models.join(','), api: 'openai' as const });
    },
  };
}

/**
 * 費用 (USD)。gpt-image-2 系は応答の usage からトークン単価で計算する (1M あたり 文章入力 $5 / 画像入力 $8 / 画像出力 $30)。
 * usage が無ければ medium の 1 枚単価 (1024x1024 $0.053 / 1536x1024 $0.041)。それ以外のモデルは推定しない (null)。
 * 出典: developers.openai.com/api/docs/pricing・/api/docs/guides/image-generation (2026-12-06 取得)。
 */
export function openAiImageUsd(model: string, aspect: '4:3' | '1:1' | '16:9', quality: string, usage?: Record<string, any> | null): number | null {
  if (!/^gpt-image-2/.test(model)) return null;
  if (usage && typeof usage.output_tokens === 'number') {
    const inText = Number(usage.input_tokens_details?.text_tokens ?? usage.input_tokens ?? 0);
    const inImg = Number(usage.input_tokens_details?.image_tokens ?? 0);
    return Math.round((inText * 5 + inImg * 8 + usage.output_tokens * 30) / 1e6 * 10000) / 10000;
  }
  if (quality !== 'medium') return null;
  return SIZE[aspect] === '1024x1024' ? 0.053 : 0.041;
}
