/**
 * スペシャルアカウントの追加検査登録で、**管理者が読み取り結果から行を外す**ための処理。
 *
 * 【なぜ要るか (2026-12-05・発注者指示)】
 *   検査票の「今回 / 前回 / 前々回」の並ぶ所見欄で、読み取りが**前回の所見を今回として**
 *   拾うことがある (実例: 上腹部超音波の「胆のうポリープ単発 / 2mm」は前回の欄にしか無いのに、
 *   2 回読み直して 2 回とも今回として出た)。このまま登録すると Elith に
 *   「今回、胆のうポリープあり」と渡り、報告書がありもしない所見を語る。
 *   読み取りはやり直しても同じ誤りを繰り返すので、**人が見て外す口**が要る。
 *
 * 【できることは「外す」だけ】
 *   値を書き換える・行を足すことはさせない (それは人が値を作ること=捏造の入口)。
 *   外す行は **ページ番号 + 項目名 + 値** の 3 つで指す。
 *
 * 【`measurements` だけでなく Markdown からも外す — ここが要点】
 *   Elith への検診納品は保存した `scan_md` (= 各ページの `raw_markdown`) から
 *   `measurementsFromMarkdown()` で**組み直す** (`elith-delivery.ts` の
 *   `materializeHealthCheckups`)。`measurements` だけ外すと、画面からは消えるのに
 *   **Elith へはそのまま渡る**。だから Markdown の表の行も外し、
 *   **外した後に本物のパーサで組み直して、その行が本当に消えたかを確かめる**。
 *   消えなければ (表の行を特定できなければ) 失敗として返す = 黙って残さない。
 */
import { measurementsFromMarkdown } from './elith-export';

export interface RowExclusion {
  page: number;
  name: string;
  value: string;
}

export interface ExclusionPart {
  page?: unknown;
  measurements?: unknown;
  raw_markdown?: unknown;
}

const MAX_EXCLUSIONS = 50;

const norm = (s: unknown): string => String(s ?? '').replace(/\s+/g, ' ').trim();

/** body.exclude を検査する。形が違えば null (呼び出し側が 400 にする) */
export function parseExclusions(raw: unknown): RowExclusion[] | null {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > MAX_EXCLUSIONS) return null;
  const out: RowExclusion[] = [];
  for (const e of raw) {
    if (!e || typeof e !== 'object') return null;
    const r = e as Record<string, unknown>;
    const page = typeof r.page === 'number' && Number.isInteger(r.page) && r.page > 0 ? r.page : null;
    const name = norm(r.name);
    const value = norm(r.value);
    if (page === null || !name || !value) return null;
    out.push({ page, name, value });
  }
  return out;
}

const pageOf = (p: ExclusionPart, i: number): number =>
  typeof p.page === 'number' && p.page > 0 ? Math.floor(p.page) : i + 1;

/**
 * Markdown を本物のパーサで組み直して、**値が一致する行**が何行あるか。
 * 名前では数えない — 組み直しの整形 (`sanitizeMeasurementsForDelivery`) が名前を
 * 揃え直すことがあり、画面に出ていた名前と一致しないと「表に無い」と誤判定して
 * **外したつもりの行が Elith へ残る**ため。名前は「どの表の行か」を選ぶ方で使う。
 */
function countParsedValue(md: string, ex: RowExclusion): number {
  if (!md.trim()) return 0;
  return measurementsFromMarkdown(md).kept.filter((m) => norm(m.value) === ex.value).length;
}

const isTableRow = (line: string) => /^\s*\|.*\|\s*$/.test(line) && !/^\s*\|[\s:|-]+\|\s*$/.test(line);
const cellsOf = (line: string) => line.trim().replace(/^\||\|$/g, '').split('|').map(norm);

/**
 * 外す。**元の parts は書き換えない** (コピーを返す)。
 * `unmatched` が 1 件でもあれば、呼び出し側は何も保存せずに止めること。
 */
export function applyRowExclusions<T extends ExclusionPart>(
  parts: T[],
  exclusions: RowExclusion[],
): { parts: T[]; unmatched: RowExclusion[]; removed: number } {
  const next = parts.map((p) => ({
    ...p,
    measurements: Array.isArray(p.measurements) ? [...(p.measurements as unknown[])] : p.measurements,
  })) as T[];
  const unmatched: RowExclusion[] = [];
  let removed = 0;

  for (const ex of exclusions) {
    const idx = next.findIndex((p, i) => pageOf(p, i) === ex.page);
    if (idx < 0) { unmatched.push(ex); continue; }
    const part = next[idx];

    // ① 画面に出していた行 (measurements) から外す
    const ms = Array.isArray(part.measurements) ? (part.measurements as Record<string, unknown>[]) : [];
    const mi = ms.findIndex((m) => norm(m?.name) === ex.name && norm(m?.value) === ex.value);
    if (mi < 0) { unmatched.push(ex); continue; }

    // ② Markdown の表から外す。値が一致する行を候補にし、
    //    **外したら本物のパーサの結果からその行が 1 つ減る**ものだけを採る。
    const md = typeof part.raw_markdown === 'string' ? part.raw_markdown : '';
    const before = countParsedValue(md, ex);
    let nextMd = md;
    if (before > 0) {
      const lines = md.split('\n');
      let hit = -1;
      for (let li = 0; li < lines.length; li++) {
        if (!isTableRow(lines[li])) continue;
        const cells = cellsOf(lines[li]);
        if (!cells.includes(ex.value)) continue;
        // どの行かは名前で選ぶ: 同じ値 (例 "(-)") の行はほかにいくらでもある
        const named = cells.some((c) => c && c !== ex.value && (c === ex.name || ex.name.includes(c) && c.length >= 2 || c.includes(ex.name)));
        if (!named) continue;
        const trial = [...lines.slice(0, li), ...lines.slice(li + 1)].join('\n');
        if (countParsedValue(trial, ex) === before - 1) { hit = li; nextMd = trial; break; }
      }
      if (hit < 0) { unmatched.push(ex); continue; }
    }
    // before === 0: Markdown を組み直してもその値の行は出ない = Elith には元から渡らない。

    ms.splice(mi, 1);
    part.measurements = ms;
    if (typeof part.raw_markdown === 'string') part.raw_markdown = nextMd;
    removed++;
  }
  return { parts: next, unmatched, removed };
}
