/**
 * 重要文の**強調表示** (2026-12-09 発注者指示「重要文の強調表示・空欄の非表示」)。
 *
 * - **文字は 1 つも変えない**。紙面を組み上げたあとの HTML で、原稿の文 (受領 JSON の「。」で終わる 1 文) を
 *   `<mark>` で囲むだけ。全文照合はタグを外して比べるので、強調の有無は完全性に影響しない。
 * - 強調する文は **LLM が Elith 原文の文番号を選んだもの** (`elith-select.ts`・2026-12-10 発注者承認)。
 *   それまでの「章・小見出し・段落・何文目か」の位置表は、原稿の書き方が変わると別の文に当たるので廃止した。
 *   選択が無い回は何も強調しない。
 * - 色の意味: `key` = 淡いティール (原稿の重要文) / `gold` = 淡いゴールド (Elith が見出しで「最優先」と明示した所見)。
 *   ゴールドは小見出しの名前だけで決める (色で医学的な危険度を新たに判定しない)。
 */
import type { ElithPlan } from './elith-layout';
import { sentenceById, type ElithSelection } from './elith-select';

export type EmTone = 'key' | 'gold';

/** ゴールドにする小見出し (Elith が「最優先」と書いた見出しそのもの) */
export const GOLD_HEADINGS = new Set(['\u6700\u512a\u5148\u306e\u6240\u898b\u3068\u305d\u306e\u7406\u7531']);
const title = (s: string) => s.replace(/^#+\s*/, '').replace(/^\d+[.\uFF0E\u3001]\s*/, '').trim();

export interface EmTarget { key: string; n: number; text: string; tone: EmTone; id: string }

/** 選ばれた文番号を原稿に当てて、強調する文 (章キー・行番号・文) を返す。原稿に無い番号は `missed`。 */
export function resolveEmphasis(E: ElithPlan, sel: ElithSelection | null): { targets: EmTarget[]; missed: string[] } {
  const targets: EmTarget[] = []; const missed: string[] = [];
  if (!sel) return { targets, missed };
  const cat = sentenceById(E);
  for (const id of sel.emphasis) {
    const c = cat.get(id);
    if (!c) { missed.push(id); continue; }
    const gold = !!c.sub.heading && GOLD_HEADINGS.has(title(c.sub.heading.line.display));
    targets.push({ key: c.key, n: c.ref.n, text: c.text, tone: gold ? 'gold' : 'key', id });
  }
  return { targets, missed };
}

const ENT: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };

/**
 * 1 つの要素の中身 (HTML) で、文 `text` に当たる範囲を `<mark>` で囲む。
 * 範囲の途中にタグがある (太字・リンクをまたぐ) 場合は囲まない (入れ子を壊さない)。
 */
function wrapIn(inner: string, text: string, tone: EmTone): string | null {
  // 表示文字ごとに、元の HTML のどこから始まりどこで終わるかを記録する
  const chars: { ch: string; s: number; e: number }[] = [];
  let i = 0;
  const tagAt: boolean[] = [];
  while (i < inner.length) {
    if (inner[i] === '<') { const j = inner.indexOf('>', i); tagAt[chars.length] = true; i = j < 0 ? inner.length : j + 1; continue; }
    if (inner[i] === '&') {
      const m = inner.slice(i).match(/^&(?:amp|lt|gt|quot|#39);/);
      if (m) { chars.push({ ch: ENT[m[0]], s: i, e: i + m[0].length }); i += m[0].length; continue; }
    }
    chars.push({ ch: inner[i], s: i, e: i + 1 }); i++;
  }
  const plain = chars.map((c) => c.ch).join('');
  const at = plain.indexOf(text);
  if (at < 0) return null;
  for (let x = at + 1; x < at + text.length; x++) if (tagAt[x]) return null;
  const s = chars[at].s; const e = chars[at + text.length - 1].e;
  return `${inner.slice(0, s)}<mark class="em${tone === 'gold' ? ' em-g' : ''}">${inner.slice(s, e)}</mark>${inner.slice(e)}`;
}

export interface EmApplied { key: string; n: number; tone: EmTone; text: string; copies: number; placed: number }

/**
 * 紙面 HTML の Elith 原稿の要素 (主たる掲載 `data-elk`/`data-ell` と再掲 `data-elc`) に強調を付ける。
 * 返す HTML はタグを外すと元と同じ (文字の追加・削除なし)。
 */
export function applyEmphasis(html: string, targets: EmTarget[]): { html: string; applied: EmApplied[] } {
  const applied: EmApplied[] = targets.map((t) => ({ key: t.key, n: t.n, tone: t.tone, text: t.text, copies: 0, placed: 0 }));
  const byId = new Map<string, number[]>();
  targets.forEach((t, i) => byId.set(`${t.key}:${t.n}`, [...(byId.get(`${t.key}:${t.n}`) ?? []), i]));
  const re = /<(p|li|span|div|h4|b)\b([^>]*?)(?:data-elk="([^"]*)" data-ell="(\d+)"|data-elc="([^"]*)")([^>]*)>([\s\S]*?)<\/\1>/g;
  const out = html.replace(re, (all, tag, a1, ek, el, ec, a2, inner) => {
    const id = ec ? String(ec).replace(/&quot;/g, '"') : `${ek}:${el}`;
    const idx = byId.get(id);
    if (!idx) return all;
    let body = inner as string;
    for (const i of idx) {
      const w = wrapIn(body, targets[i].text, targets[i].tone);
      if (w) { body = w; ec ? applied[i].copies++ : applied[i].placed++; }
    }
    return body === inner ? all : all.replace(`>${inner}</${tag}>`, `>${body}</${tag}>`);
  });
  return { html: out, applied };
}
