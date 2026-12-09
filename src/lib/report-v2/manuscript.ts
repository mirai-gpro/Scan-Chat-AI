/**
 * LLM 原稿の**形**(章立て・件数) と、応答 JSON → `Manuscript` の読み取り。
 *
 * - 形は `SHAPE` 1 か所に書き、Gemini の responseSchema・読み取り・件数検査の 3 つをそこから作る
 *   (二重管理しない)。
 * - **読み取りは文章を 1 文字も変えない** (trim も短縮も補完もしない)。欠けた欄は空文字/空配列として
 *   置き、`structure_missing` / `count_out_of_range` を問題として返すだけ。埋めるのは LLM の再編集。
 * - 生成履歴 (モデル・プロンプト版・生成時刻・回) はここでプログラムが付ける。本文には触れない。
 */
import type { EvidenceText, Manuscript, ManuscriptIssue } from './types';

export type Node =
  | { t: 'text' }
  | { t: 'ids' }
  | { t: 'enum'; values: readonly string[] }
  | { t: 'list'; of: Node; min: number; max: number }
  | { t: 'obj'; fields: Record<string, Node> }
  | { t: 'nullable'; of: Node };

const TXT: Node = { t: 'text' };
const list = (of: Node, min: number, max: number): Node => ({ t: 'list', of, min, max });
const obj = (fields: Record<string, Node>): Node => ({ t: 'obj', fields });
const nullable = (of: Node): Node => ({ t: 'nullable', of });

export const ACTION_THEMES = ['diet', 'exercise', 'sleep', 'alcohol', 'checkup'] as const;

/**
 * 章立てと件数。件数の下限は 2026-12-05 の見本の情報量に合わせた**構造の要件**で、
 * 内容は 1 つも決めていない (何を書くかは LLM)。
 */
export const SHAPE: Node = obj({
  actions: list(obj({ theme: { t: 'enum', values: ACTION_THEMES }, title: TXT, description: TXT, tracking: TXT }), 5, 5),
  actionsIntro: TXT,
  summary: obj({ lead: TXT, strengths: list(TXT, 1, 5), improvements: list(TXT, 0, 5), priority: TXT }),
  diet: obj({
    lead: TXT, focus: list(TXT, 1, 4), good: list(TXT, 1, 4),
    staple: TXT, main: TXT, side: TXT,
    weekly: list(TXT, 4, 4),
    foodChoices: list(obj({ category: TXT, text: TXT }), 5, 5),
    foodKeep: list(TXT, 3, 4), foodTry: list(TXT, 3, 4),
    menus: list(obj({ category: TXT, name: TXT, description: TXT }), 18, 18),
    fourWeek: list(TXT, 4, 4),
    convenience: list(TXT, 2, 5),
    fourWeekChecks: list(TXT, 3, 4),
  }),
  findings: list(obj({ area: TXT, factIds: { t: 'ids' }, explanation: TXT, nextAction: TXT }), 0, 8),
  aiPrediction: nullable(obj({ commentary: TXT })),
  genetic: nullable(obj({ commentary: TXT })),
  trends: obj({ commentary: list(TXT, 0, 6) }),
  exercise: obj({
    lead: TXT, good: list(TXT, 3, 4), improve: list(TXT, 3, 4),
    activities: list(obj({ group: TXT, name: TXT, description: TXT }), 11, 11),
  }),
  sleep: obj({ lead: TXT, keep: list(TXT, 1, 4), improve: list(TXT, 1, 4), actions: list(TXT, 0, 5) }),
  alcoholSmoking: obj({ commentary: TXT, actions: list(TXT, 2, 5) }),
  healthManagement: obj({ records: list(TXT, 2, 5), nutrition: list(TXT, 2, 5), bring: list(TXT, 2, 5) }),
  checkSheets: obj({ diet: list(TXT, 5, 8), exercise: list(TXT, 5, 12), lifestyle: list(TXT, 5, 8) }),
  review: obj({ reflection: list(TXT, 2, 5), nextChecks: list(TXT, 2, 5), dateNotes: list(TXT, 2, 6) }),
});

/** Gemini responseSchema (OpenAPI サブセット)。 */
export function manuscriptSchema(node: Node = SHAPE): Record<string, unknown> {
  switch (node.t) {
    case 'text':
      return { type: 'object', properties: { text: { type: 'string' }, evidence_ids: { type: 'array', items: { type: 'string' } } }, required: ['text', 'evidence_ids'] };
    case 'ids': return { type: 'array', items: { type: 'string' } };
    case 'enum': return { type: 'string', enum: [...node.values] };
    case 'list': return { type: 'array', items: manuscriptSchema(node.of), minItems: node.min, maxItems: node.max };
    case 'obj': return {
      type: 'object',
      properties: Object.fromEntries(Object.entries(node.fields).map(([k, v]) => [k, manuscriptSchema(v)])),
      required: Object.keys(node.fields),
    };
    case 'nullable': return { ...manuscriptSchema(node.of), nullable: true };
  }
}

export interface TextMeta { model: string; promptVersion: string; generatedAt: string; round: number }

const issue = (path: string, code: string, message: string): ManuscriptIssue => ({ path, code, message, source: 'program' });

export function readNode(node: Node, raw: unknown, path: string, meta: TextMeta, issues: ManuscriptIssue[]): unknown {
  switch (node.t) {
    case 'text': {
      const r = raw as { text?: unknown; evidence_ids?: unknown } | null;
      if (!r || typeof r !== 'object' || typeof r.text !== 'string') issues.push(issue(path, 'structure_missing', '文章がありません'));
      const ids = r && Array.isArray(r.evidence_ids) ? r.evidence_ids.filter((x): x is string => typeof x === 'string') : [];
      const t: EvidenceText = {
        text: r && typeof r.text === 'string' ? r.text : '', // 本文はそのまま (trim もしない)
        evidenceIds: ids, origin: 'llm', model: meta.model, promptVersion: meta.promptVersion,
        generatedAt: meta.generatedAt, round: meta.round, medicalReviewRequired: true,
      };
      return t;
    }
    case 'ids':
      if (!Array.isArray(raw)) { issues.push(issue(path, 'structure_missing', '根拠 ID の配列がありません')); return []; }
      return raw.filter((x): x is string => typeof x === 'string');
    case 'enum':
      if (typeof raw !== 'string' || !node.values.includes(raw)) { issues.push(issue(path, 'structure_invalid', `値は ${node.values.join('/')} のいずれか`)); return ''; }
      return raw;
    case 'list': {
      const arr = Array.isArray(raw) ? raw : [];
      if (!Array.isArray(raw)) issues.push(issue(path, 'structure_missing', '配列がありません'));
      else if (arr.length < node.min || arr.length > node.max) {
        issues.push(issue(path, 'count_out_of_range', `件数は ${node.min === node.max ? node.min : `${node.min}〜${node.max}`} 件 (現在 ${arr.length} 件)`));
      }
      return arr.map((x, i) => readNode(node.of, x, `${path}[${i}]`, meta, issues));
    }
    case 'obj': {
      const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : null;
      if (!o) issues.push(issue(path || '(root)', 'structure_missing', 'オブジェクトがありません'));
      return Object.fromEntries(Object.entries(node.fields).map(([k, v]) => [k, readNode(v, o?.[k], path ? `${path}.${k}` : k, meta, issues)]));
    }
    case 'nullable':
      return raw === null || raw === undefined ? null : readNode(node.of, raw, path, meta, issues);
  }
}

export type ParseResult =
  | { ok: true; manuscript: Manuscript; issues: ManuscriptIssue[] }
  | { ok: false; error: string };

/** LLM 応答 (JSON 文字列) → Manuscript。JSON でなければ失敗 (文章を推測で組まない)。 */
export function parseManuscript(raw: string, meta: TextMeta): ParseResult {
  let j: unknown;
  // JSON の前後に説明やコードフェンスが付いた応答も、本体の { … } だけを取り出して読む (文章には触れない)
  const body = raw.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, '');
  try { j = JSON.parse(body); } catch {
    const a = body.indexOf('{'), b = body.lastIndexOf('}');
    try { if (a < 0 || b <= a) throw new Error('no object'); j = JSON.parse(body.slice(a, b + 1)); }
    catch { return { ok: false, error: 'unparsable' }; }
  }
  if (!j || typeof j !== 'object' || Array.isArray(j)) return { ok: false, error: 'not_an_object' };
  const issues: ManuscriptIssue[] = [];
  const manuscript = readNode(SHAPE, j, '', meta, issues) as Manuscript;
  return { ok: true, manuscript, issues };
}

/**
 * 文章を 1 つも持たない原稿 (2026-12-09 最終仕様)。Elith 受領原稿で組む正式な V2 は LLM に顧客向け文章を書かせない。
 * 器の形 (SHAPE) だけを満たし、文章はすべて空・根拠なし・origin は 'llm' のまま (書いた者がいない = 空文字)。
 */
export function emptyManuscript(meta: TextMeta): Manuscript {
  return readNode(SHAPE, {}, '', meta, []) as Manuscript;
}

/** 原稿中の全文章をパスつきで列挙する (検証・監査・静的確認用)。 */
export function walkTexts(m: Manuscript): { path: string; t: EvidenceText }[] {
  const out: { path: string; t: EvidenceText }[] = [];
  const walk = (node: Node, v: unknown, path: string) => {
    if (v == null) return;
    if (node.t === 'text') out.push({ path, t: v as EvidenceText });
    else if (node.t === 'list') (v as unknown[]).forEach((x, i) => walk(node.of, x, `${path}[${i}]`));
    else if (node.t === 'obj') for (const [k, n] of Object.entries(node.fields)) walk(n, (v as Record<string, unknown>)[k], path ? `${path}.${k}` : k);
    else if (node.t === 'nullable') walk(node.of, v, path);
  };
  walk(SHAPE, m, '');
  return out;
}

/** 再編集のため LLM に戻す形 (自分の前回原稿をそのまま返す。生成履歴は渡さない)。 */
export function toRaw(m: Manuscript): unknown {
  const conv = (node: Node, v: unknown): unknown => {
    if (v == null) return null;
    switch (node.t) {
      case 'text': { const t = v as EvidenceText; return { text: t.text, evidence_ids: t.evidenceIds }; }
      case 'list': return (v as unknown[]).map((x) => conv(node.of, x));
      case 'obj': return Object.fromEntries(Object.entries(node.fields).map(([k, n]) => [k, conv(n, (v as Record<string, unknown>)[k])]));
      case 'nullable': return conv(node.of, v);
      default: return v;
    }
  };
  return conv(SHAPE, m);
}
