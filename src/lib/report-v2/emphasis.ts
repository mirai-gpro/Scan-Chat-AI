/**
 * 重要文の**強調表示** (2026-12-09 発注者指示「重要文の強調表示・空欄の非表示」)。
 *
 * - **文字は 1 つも変えない**。紙面を組み上げたあとの HTML で、原稿の文 (受領 JSON の「。」で終わる 1 文) を
 *   `<mark>` で囲むだけ。全文照合はタグを外して比べるので、強調の有無は完全性に影響しない。
 * - 強調する文は**下の表 (章キー・小見出し・段落・文の位置) だけ**で決める。語の一致・LLM・検査値の評価では決めない。
 *   表の小見出し・段落・文が原稿に無いときは何もしない (未知の構造は通常表示)。
 * - 色の意味: `key` = 淡いティール (原稿の重要文) / `gold` = 淡いゴールド (Elith が見出しで「最優先」と明示した所見)。
 *   色で医学的な危険度を新たに判定しない。
 * - 位置はこの受領原稿 (Elith 2026-12 形式) の章立てで確認したもの。原稿の形が変われば表を見直す。
 */
import type { ElithPlan, LineRef } from './elith-layout';

export type EmTone = 'key' | 'gold';
/** heading = 小見出し (番号を除いた全文・null は見出しの無い章の冒頭) / paragraph・sentence は 0 始まり */
export interface EmRule { key: string; heading: string | null; paragraph: number; sentence: number; tone: EmTone }

const k = (key: string, heading: string | null, paragraph: number, sentence: number, tone: EmTone = 'key'): EmRule => ({ key, heading, paragraph, sentence, tone });

export const EMPHASIS_RULES: readonly EmRule[] = [
  // 表紙 5 つの行動 (アブストラクト: 食事・身体活動・休養の各段落の現状と最初の行動)
  k('abstract', null, 0, 0), k('abstract', null, 0, 2),
  k('abstract', null, 1, 0), k('abstract', null, 1, 2),
  k('abstract', null, 2, 0), k('abstract', null, 2, 2),
  // 結果のポイント (総評: 良好な状態・注意点・確認の優先・今後の進め方)
  k('summary', '現在の健康状態', 0, 0), k('summary', '現在の健康状態', 0, 6),
  k('summary', '健康管理で大切にしたいこと', 0, 1),
  k('summary', 'これからの進め方', 0, 0),
  // 気になる数値 (検査値フィードバック: 各系統の結果の文)
  k('blood_analysis', '腎機能', 0, 3), k('blood_analysis', '糖代謝', 0, 3), k('blood_analysis', '脂質代謝', 0, 3),
  k('blood_analysis', '尿酸', 0, 2), k('blood_analysis', '肝機能', 0, 2), k('blood_analysis', '血球', 0, 2), k('blood_analysis', 'その他', 0, 2),
  // 食事 (改善の目的と最初の一歩・続け方)
  k('diet', '食事改善の目的', 0, 1), k('diet', '食事改善の目的', 0, 4),
  k('diet', '続け方と注意点', 0, 0),
  // 運動 (目標・各種目の始め方・安全)
  k('exercise', '運動の目的と現在地', 1, 3),
  k('exercise', '有酸素運動', 1, 1), k('exercise', '筋力を維持する運動', 1, 1),
  k('exercise', '日常活動・疲労をためない動き', 0, 1), k('exercise', '安全に続けるポイント', 1, 0),
  // 睡眠・ストレス (重視する点・相談の目安・選択肢・記録・小さな目標)
  k('sleep', '睡眠の質を整える', 0, 1), k('sleep', '睡眠の質を整える', 2, 2),
  k('sleep', 'ストレス対処法', 5, 1),
  k('sleep', '個別コンディションの確認と記録', 3, 1),
  k('sleep', '生活リズムを整える', 3, 1),
  // 生活習慣 (飲酒の現状・各項目の行動提案の最初の文)
  k('lifestyle', '飲酒習慣', 0, 0), k('lifestyle', '飲酒習慣', 1, 0),
  k('lifestyle', '喫煙習慣', 1, 0), k('lifestyle', '仕事中の過ごし方', 1, 0), k('lifestyle', '通勤・移動の活かし方', 1, 0),
  k('lifestyle', '余暇の充実と社会的なつながり', 1, 0), k('lifestyle', '健康管理習慣', 1, 0),
  // 医療相談 (見出しが「最優先」と明示する所見だけゴールド)
  k('medical_visit', '最優先の所見とその理由', 0, 0, 'gold'),
  k('medical_visit', '相談先とタイミング', 0, 0), k('medical_visit', '相談時の準備と確認後の進め方', 0, 0),
  // 栄養素 (確認の優先・主治医の指示)
  k('nutrients', '優先栄養素と理由', 0, 2), k('nutrients', '補給方法', 0, 3),
];

const title = (s: string) => s.replace(/^#+\s*/, '').replace(/^\d+[.．、]\s*/, '').trim();
const sentences = (t: string) => t.match(/[^。]+。|[^。]+$/g) ?? [];

export interface EmTarget { key: string; n: number; text: string; tone: EmTone; rule: EmRule }

/** 表を原稿に当てて、強調する文 (章キー・行番号・文) を返す。当たらない規則は `missed`。 */
export function resolveEmphasis(E: ElithPlan, rules: readonly EmRule[] = EMPHASIS_RULES): { targets: EmTarget[]; missed: EmRule[] } {
  const targets: EmTarget[] = []; const missed: EmRule[] = [];
  for (const rule of rules) {
    const sub = E.subs.find((x) => x.key === rule.key && (rule.heading === null ? !x.heading : !!x.heading && title(x.heading.line.display) === rule.heading));
    const p: LineRef | undefined = sub?.body.filter((r) => r.line.kind === 'p')[rule.paragraph];
    const text = p ? sentences(p.line.display)[rule.sentence] : undefined;
    if (!p || !text) { missed.push(rule); continue; }
    targets.push({ key: rule.key, n: p.n, text, tone: rule.tone, rule });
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
