/**
 * 保存済みの V2 報告書を「必要な章だけ」LLM で改訂する (発注者指示 2026-12-06 P1「内容の具体性」)。
 *
 * - **原稿全体・写真は作り直さない。** 対象は次だけ:
 *     actionsIntro (表紙の導入・新設) / diet.fourWeek / exercise.activities / trends.commentary
 *     ＋ 表記の誤り (尊敬語の受け身・同音異義語・単位・問診の語の置き換え・入力に無い断定) がある文だけ
 * - 文章は LLM (Gemini) が書く。**プログラムは 1 文字も書き換えない** (差し替えるのは LLM が返した文そのもの)。
 * - 返ってきた原稿は通常の生成と同じ検証 (構造・根拠 ID・数値・日付・範囲・禁止表現・網羅性) に通し、
 *   変えた箇所に問題が残れば 1 回だけ LLM へ戻す。それでも残れば needs_review (公開不可)。
 * - 既存の行・旧報告書は変えない。新しい行 (`revised:<版>:<元の source_key>`) として保存する。
 *   表示側 (`pick-version.ts`) は同じ受領から作った版のうち新しいものを選ぶ。
 * - 実データを使うのはこの認証済み worker の中だけ。応答・ログには件数とコードだけ。
 */
import { buildReportBrief, briefForLlm } from './brief';
import { buildLlmInput, type LlmTransport } from './llm';
import { readNode, SHAPE, toRaw, walkTexts, type Node, type TextMeta } from './manuscript';
import { checkCoverage, validateManuscript } from './validate';
import { renderReportV2, RENDER_VERSION } from './render';
import type { ReportSource } from './source';
import type { ElithSection, EvidenceBundle, EvidenceText, Manuscript, ManuscriptIssue, ReportV2Document } from './types';

/**
 * 改訂の計画。**改訂ごとに「書き直させる箇所」を決める** (発注者指示: 内容修正が必要な部分だけを個別に改訂する)。
 * 版 (`version`) を上げると、まだこの版で改訂していない報告書がもう一度対象になる。
 */
export interface RevisionPlan {
  version: string;
  /** 書き直させる箇所 (原稿のパス)。ここに無い章は LLM へ書き直しを頼まない・差し替えない。 */
  targets: string[];
  /** 対象外の文の表記の誤り (wording_fixes) も直させるか。 */
  wordingFixes: boolean;
}
/** 2026-12-07: 表紙の行動・4 週間・運動・推移の解説 (P1「内容の具体性」)。 */
export const PLAN_CHAPTERS_2026_12_07: RevisionPlan = {
  version: 'chapters-2026-12-07d',
  targets: ['actions', 'actionsIntro', 'diet.fourWeek', 'exercise.activities', 'trends'],
  wordingFixes: true,
};
/**
 * 2026-12-08: Wellfort レビュー (黄様の報告書)。食事の「今回、特に見直したいこと」は今後の行動なので
 * 「〜ましょう」の呼びかけに、「すでに良い習慣」は何のバランスかなど対象が分かる具体的な習慣に。
 * **この 2 か所だけ**を書き直す (他の章・写真は作り直さない)。
 */
export const PLAN_DIET_WORDING_2026_12_08: RevisionPlan = {
  version: 'diet-wording-2026-12-08a',
  targets: ['diet.focus', 'diet.good'],
  wordingFixes: false,
};
/** いま worker が適用する改訂。 */
export const CURRENT_PLAN: RevisionPlan = PLAN_DIET_WORDING_2026_12_08;
/** 改訂の版。上げると、まだこの版で改訂していない報告書がもう一度対象になる。 */
export const CONTENT_REVISION = CURRENT_PLAN.version;
export const REVISE_PROMPT_VERSION = 'report-v2-chapter-revise/1.1';

const fieldsOf = (n: Node) => (n.t === 'obj' ? n.fields : {});
const TXT: Node = { t: 'text' };
/** SHAPE の中の 1 箇所の形 (形は SHAPE から取る = 二重管理しない)。 */
function shapeAt(path: string): Node {
  let n: Node = SHAPE;
  for (const k of path.split('.')) {
    const f = fieldsOf(n)[k];
    if (!f) return k === 'actionsIntro' ? TXT : (() => { throw new Error('unknown_revision_target:' + path); })();
    n = f;
  }
  return n;
}
/** 計画の対象箇所だけを持つ形 (例: diet.focus と diet.good → { diet: { focus, good } })。 */
export function partFor(plan: RevisionPlan): Node {
  const root: Node = { t: 'obj', fields: {} };
  for (const path of plan.targets) {
    const keys = path.split('.');
    let cur = root as Extract<Node, { t: 'obj' }>;
    keys.slice(0, -1).forEach((k) => {
      if (!cur.fields[k]) cur.fields[k] = { t: 'obj', fields: {} };
      cur = cur.fields[k] as Extract<Node, { t: 'obj' }>;
    });
    cur.fields[keys.at(-1)!] = shapeAt(path);
  }
  return root;
}

function partSchema(node: Node): unknown {
  switch (node.t) {
    case 'text': return { type: 'object', properties: { text: { type: 'string' }, evidence_ids: { type: 'array', items: { type: 'string' } } }, required: ['text', 'evidence_ids'] };
    case 'list': return { type: 'array', items: partSchema(node.of), minItems: node.min, maxItems: node.max };
    case 'obj': return { type: 'object', properties: Object.fromEntries(Object.entries(node.fields).map(([k, v]) => [k, partSchema(v)])), required: Object.keys(node.fields) };
    case 'enum': return { type: 'string', enum: [...node.values] };
    case 'ids': return { type: 'array', items: { type: 'string' } };
    case 'nullable': return partSchema(node.of);
  }
}
export function reviseSchema(plan: RevisionPlan) {
  return {
  type: 'object',
  properties: {
    chapters: partSchema(partFor(plan)),
    wording_fixes: { type: 'array', maxItems: 40, items: { type: 'object', properties: {
      path: { type: 'string' }, problem: { type: 'string', enum: ['honorific', 'homophone', 'unit', 'answer_wording', 'unsupported_claim'] },
      text: { type: 'string' }, evidence_ids: { type: 'array', items: { type: 'string' } } }, required: ['path', 'problem', 'text', 'evidence_ids'] } },
  },
  required: ['chapters', 'wording_fixes'],
  };
}
export const REVISE_SCHEMA = reviseSchema(CURRENT_PLAN);

/** 書き直させる箇所ごとの指示 (計画の targets に入っているものだけをプロンプトへ入れる)。 */
export const TARGET_INSTRUCTIONS: Record<string, string> = {
  actions: '  actions … 表紙の 5 つの行動。theme は前回と同じ順・同じ値。title は 14 字以内の短い行動名 (例の型:「食事を整える」「体を動かす」)。description は 1〜2 文・60 字以内で、その人の回答や検査値に結び付けた具体的な行動。tracking は 20 字以内で「何を記録するか」だけ (行動の説明と重ねない)。問診の回答を引くときは回答の語のまま。',
  actionsIntro: '  actionsIntro … 表紙の「今月から始める 5 つの行動」の下に置く 2 文 (合計 80 字以内)。previous_manuscript.actions の 5 つに取り組む姿勢を短く伝える。数値を入れない。',
  'diet.fourWeek': '  diet.fourWeek … 4 件。各週 3〜4 文で、その週に取り組む具体的な行動、食事やメニューの例 (previous_manuscript.diet.menus から選んでよい)、週末の振り返り方を書く。文を「第1週」などの見出しで始めない (見出しは紙面が付ける)。',
  'exercise.activities': '  exercise.activities … 11 件。group と name は前回と同じでよい。description は 2〜3 文で、やり方、強さの目安 (「会話ができる程度」など言葉で)、注意点を書く。新しい回数・時間の数値を作らない。',
  trends: '  trends.commentary … chapter_briefs の trends 章 (must_cover) が選んだ系列だけを、同じ検査種別・同じ項目の点で、最初と最後の日付と向きを正しく説明する。別の系列・別の検査の値を混ぜない。',
  'diet.focus': '  diet.focus … 食事の「今回、特に見直したいこと」1〜4 件 (件数は前回と同じでよい)。これから取り組むことなので、読者への呼びかけ「〜ましょう」で終える (「〜します」「〜を取り入れます」と言い切らない)。何を・どのように見直すかが分かる具体的な行動にし、その人の検査値や問診の回答に結び付ける。前回の文の趣旨と根拠は保つ。',
  'diet.good': '  diet.good … 食事の「すでに良い習慣」1〜4 件 (件数は前回と同じでよい)。問診の回答から確認できる、すでにできている食習慣を、何をしているかが分かるように書く (例の型:「朝食を毎日とっている」「野菜を毎食とるようにしている」)。「バランス」「意識」のような語だけで終えず、何の (食事のどの部分の) ことかを明示する。心がけの一般論 (「〜が大切です」) にしない。問診で確認できない習慣を「できている」と書かない。根拠になる回答の fact_id を evidence_ids に入れる。',
};
const WORDING_FIX_RULES = [
  '■ wording_fixes: 上で書き直す箇所以外で、次の誤りがある文だけを挙げ、直した文を返す。誤りの無い文は挙げない。path は previous_manuscript の位置 (例 summary.strengths[1]・actions[2].description・exercise.lead)。',
  '  honorific … 読者自身の行動に尊敬語の受け身を使っている (「ウォーキングを行われている」→「ウォーキングを続けている」)。',
  '  homophone … 同音異義語の取り違え (姿勢の意味で「体制」と書いている、など)。',
  '  unit … 単位が facts の unit と違う (eGFR などは facts の表記どおりに)。',
  '  answer_wording … 問診の回答の語 (量・単位・飲み物の種類) を変えたり組み替えたりしている。回答の語のまま書き直す。例: 回答が「1合未満（ビール中瓶1本未満）」なのに「ビール1合未満」と書く (単位と飲み物を組み替えている) のは誤り。「1回1合未満（ビール中瓶1本未満）」のように回答の語で書く。facts の lifestyle の answer を必ず突き合わせる。',
  '  unsupported_claim … 入力 (facts・Elith 原文) に書かれていない事柄を断定している。入力で言えることだけに直す。',
  '  直すのは誤りの部分だけで、文の趣旨・長さ・根拠は変えない。',
];
const COMMON_RULES = '■ 共通の規則: すべての文に evidence_ids (facts の fact_id か Elith 原文の el:…) を付け、入力に実在する ID だけを使う。文に書く数値・日付はその根拠に在るものだけ。range_vs_reference が high/low の値を基準内と書かない。診断の断定・治療の指示・受診時期の指定・恐怖をあおる言い方をしない。マークアップ・URL・箇条書き記号を入れない。1 文 240 字以内。';

/** 計画に合わせた改訂の指示。 */
export function systemFor(plan: RevisionPlan): string {
  return [
    'あなたは健康報告書の執筆者です。既に書いた原稿 (previous_manuscript) のうち、指定した章だけを書き直します。他の章は書き直しません。',
    `■ chapters: 次の ${plan.targets.length} か所を書き直して返す。`,
    ...plan.targets.map((t) => TARGET_INSTRUCTIONS[t] ?? `  ${t}`),
    ...(plan.wordingFixes ? WORDING_FIX_RULES : ['■ wording_fixes: 今回は使わない。空の配列を返す。']),
    COMMON_RULES,
  ].join('\n');
}
export const SYSTEM_CHAPTER_REVISE = systemFor(CURRENT_PLAN);

type Raw = { chapters?: unknown; wording_fixes?: unknown };

/** 原稿のパス ("a.b[2].c") の EvidenceText を取る/置く。 */
function getAt(m: unknown, path: string): unknown {
  return path.split(/\.|(?=\[)/).reduce<unknown>((o, k) => {
    if (o == null) return undefined;
    const i = /^\[(\d+)\]$/.exec(k);
    return i ? (o as unknown[])[Number(i[1])] : (o as Record<string, unknown>)[k];
  }, m);
}
function setAt(m: unknown, path: string, v: unknown): boolean {
  const parts = path.split(/\.|(?=\[)/);
  const last = parts.pop()!;
  const parent = getAt(m, parts.join('.').replace(/\.\[/g, '['));
  if (parent == null || typeof parent !== 'object') return false;
  const i = /^\[(\d+)\]$/.exec(last);
  if (i) (parent as unknown[])[Number(i[1])] = v; else (parent as Record<string, unknown>)[last] = v;
  return true;
}

export interface MergeResult { manuscript: Manuscript; changed: string[]; rejectedFixes: { path: string; reason: string }[]; issues: ManuscriptIssue[] }

/** LLM の応答を前回原稿へ差し込む。**文は LLM が返したものをそのまま使う。** */
export function mergeRevision(prev: Manuscript, raw: Raw, meta: TextMeta, plan: RevisionPlan = CURRENT_PLAN): MergeResult {
  const issues: ManuscriptIssue[] = [];
  const part = readNode(partFor(plan), raw.chapters, '', meta, issues);
  const m = structuredClone(prev) as Manuscript;
  // 対象箇所だけを LLM が返した文で差し替える (それ以外は 1 文字も変えない)
  for (const path of plan.targets) setAt(m, path, getAt(part, path));
  const changed = [...plan.targets];
  const valid = new Set(walkTexts(prev).filter(({ t }) => t.text).map(({ path }) => path));
  const rejectedFixes: MergeResult['rejectedFixes'] = [];
  for (const f of Array.isArray(raw.wording_fixes) ? raw.wording_fixes as Record<string, unknown>[] : []) {
    const path = String(f.path ?? '');
    if (!plan.wordingFixes) { rejectedFixes.push({ path, reason: 'wording_fixes_not_in_plan' }); continue; }
    if (plan.targets.some((p) => path === p || path.startsWith(p + '[') || path.startsWith(p + '.'))) { rejectedFixes.push({ path, reason: 'inside_rewritten_chapter' }); continue; }
    if (!valid.has(path)) { rejectedFixes.push({ path, reason: 'unknown_path' }); continue; }
    if (typeof f.text !== 'string' || !f.text) { rejectedFixes.push({ path, reason: 'empty_text' }); continue; }
    const t = readNode(TXT, { text: f.text, evidence_ids: f.evidence_ids }, path, meta, issues) as EvidenceText;
    if (setAt(m, path, t)) changed.push(path); else rejectedFixes.push({ path, reason: 'not_settable' });
  }
  return { manuscript: m, changed, rejectedFixes, issues };
}

/** 保存済みの文書から、検証と LLM 入力に使う束を組み直す (S3 は受領本文 1 ファイルだけ読む)。 */
export async function bundleFromDocument(doc: ReportV2Document, src: ReportSource | null): Promise<EvidenceBundle> {
  const elithSections: ElithSection[] = [];
  let elithHealthAge: number | null = null;
  const gen = doc.selectedGeneration;
  if (src && gen && /^\d{4}_\d{2}_\d{2}$/.test(gen)) {
    try {
      const raw = JSON.parse(new TextDecoder().decode(await src.read('output', `date/${gen}/report_text.json`))) as Record<string, unknown>;
      elithHealthAge = typeof raw.health_age === 'number' ? raw.health_age : null;
      for (const [key, v] of Object.entries(raw)) {
        if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
        const o = v as { text?: unknown; section_name?: unknown };
        if (typeof o.text === 'string' && o.text) elithSections.push({ key, sectionName: typeof o.section_name === 'string' ? o.section_name : key, text: o.text });
      }
    } catch { /* 読めなければ Elith 原文なし (el: の根拠は検証で問題として出る) */ }
  }
  // 今回の健診 = 生成時の brief が今回の健診として扱った事実と同じファイル
  const curIds = new Set([...(doc.brief?.keyFindings ?? []), ...(doc.brief?.goodItems ?? [])].map((i) => i.factId));
  const curKeys = new Set(doc.facts.filter((f) => curIds.has(f.factId)).map((f) => f.sourceKey));
  const manifest = [...curKeys].map((k) => ({ sourcePrefix: 'input' as const, relativeKey: k, sha256: '', internalTestDate: null, receivedGeneration: null,
    selectedRole: 'current_checkup' as const, selectionReason: null, excludedReason: null, warnings: [] }));
  return {
    uid: doc.uid, mode: 'normal', selectedGeneration: gen, facts: doc.facts, elithSections, elithHealthAge,
    references: doc.references, trends: doc.trends, inventory: [], manifest: manifest as EvidenceBundle['manifest'],
    flags: doc.audit.reviewFlags, synthetic: false,
  };
}

const ADVISORY = new Set(['too_thin', 'too_dense']);
/** 表紙の行動カードの長さ (見本の型: 見出しは短く、記録は説明と重ねない)。文は直さず問題として返す。 */
export function checkActionLengths(m: Manuscript): ManuscriptIssue[] {
  const out: ManuscriptIssue[] = [];
  const len = (t: string) => [...t].length;
  m.actions.forEach((a, i) => {
    if (len(a.title.text) > 16) out.push({ path: `actions[${i}].title`, code: 'action_title_too_long', message: `14 字以内にする (現在 ${len(a.title.text)} 字)`, source: 'program' });
    if (len(a.description.text) > 70) out.push({ path: `actions[${i}].description`, code: 'action_description_too_long', message: `60 字以内にする (現在 ${len(a.description.text)} 字)`, source: 'program' });
    if (len(a.tracking.text) > 24) out.push({ path: `actions[${i}].tracking`, code: 'action_tracking_too_long', message: `20 字以内で記録する内容だけにする (現在 ${len(a.tracking.text)} 字)`, source: 'program' });
  });
  return out;
}
const inChanged = (changed: string[]) => (i: ManuscriptIssue) =>
  changed.some((p) => i.path === p || i.path.startsWith(p + '[') || i.path.startsWith(p + '.'))
  || (i.code === 'coverage_missing' && changed.includes('trends') && /^trends/.test(i.path));

export interface ChapterReviseResult {
  manuscript: Manuscript | null;
  changed: string[];
  rejectedFixes: MergeResult['rejectedFixes'];
  unresolved: ManuscriptIssue[];
  rounds: { kind: string; ok: boolean; issues: number; ms: number; error?: string }[];
  fixesByProblem: Record<string, number>;
}

export async function reviseChapters(doc: ReportV2Document, b: EvidenceBundle, llm: LlmTransport, now = () => new Date(), plan: RevisionPlan = CURRENT_PLAN): Promise<ChapterReviseResult> {
  const rounds: ChapterReviseResult['rounds'] = [];
  const brief = buildReportBrief(b);
  const input = { ...buildLlmInput(b), chapter_briefs: briefForLlm(brief) };
  const ids = [...b.facts.map((f) => f.factId), ...b.elithSections.map((e) => 'el:' + e.key)];
  let prev = doc.manuscript;
  let extra: ManuscriptIssue[] = [];
  let last: MergeResult | null = null;
  let fixesByProblem: Record<string, number> = {};
  for (let round = 1; round <= 2; round++) {
    const t0 = Date.now();
    // 1 回目は Gemini に JSON の形を強制させる。形の強制が通らない・JSON が壊れていたときは、
    // 形をプロンプトに書く方式でやり直す (最大 3 回)。文は LLM が返したものだけを使う。
    const user = (task: string) => JSON.stringify({
      task, input, previous_manuscript: toRaw(prev), valid_evidence_ids: ids,
      ...(extra.length ? { issues: extra.map(({ path, code, message }) => ({ path, code, message })) } : {}),
    });
    let raw: Raw | null = null;
    let lastErr = '';
    for (const task of ['revise_chapters', 'revise_chapters_plain', 'revise_chapters_plain']) {
      try {
        const out = await llm.generate(systemFor(plan), user(task), reviseSchema(plan));
        const body = out.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, '');
        let j: unknown;
        try { j = JSON.parse(body); } catch {
          const a = body.indexOf('{'), z = body.lastIndexOf('}');
          j = JSON.parse(a >= 0 && z > a ? body.slice(a, z + 1) : body);
        }
        if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error('not_an_object');
        raw = j as Raw; break;
      } catch (e) {
        lastErr = String(e instanceof Error ? e.message : e).slice(0, 160);
        rounds.push({ kind: task, ok: false, issues: 0, ms: Date.now() - t0, error: lastErr });
      }
    }
    if (!raw) break;
    const meta: TextMeta = { model: llm.model, promptVersion: REVISE_PROMPT_VERSION, generatedAt: now().toISOString(), round };
    const merged = mergeRevision(round === 1 ? doc.manuscript : last!.manuscript, raw, meta, plan);
    if (round > 1 && last) merged.changed = [...new Set([...last.changed, ...merged.changed])];
    if (round === 1) fixesByProblem = {};
    for (const f of Array.isArray(raw.wording_fixes) ? raw.wording_fixes as { problem?: unknown }[] : []) {
      const k = String(f.problem ?? 'other'); fixesByProblem[k] = (fixesByProblem[k] ?? 0) + 1;
    }
    const all = [...merged.issues, ...validateManuscript(merged.manuscript, b), ...checkCoverage(merged.manuscript, brief), ...checkActionLengths(merged.manuscript)];
    const blocking = all.filter(inChanged(merged.changed)).filter((i) => !ADVISORY.has(i.code));
    rounds.push({ kind: 'revise_chapters', ok: blocking.length === 0, issues: blocking.length, ms: Date.now() - t0 });
    last = merged;
    if (!blocking.length) return { manuscript: merged.manuscript, changed: merged.changed, rejectedFixes: merged.rejectedFixes, unresolved: [], rounds, fixesByProblem };
    extra = blocking; prev = merged.manuscript;
  }
  if (!last) return { manuscript: null, changed: [], rejectedFixes: [], unresolved: [], rounds, fixesByProblem };
  const all = [...validateManuscript(last.manuscript, b), ...checkCoverage(last.manuscript, brief), ...checkActionLengths(last.manuscript)].filter(inChanged(last.changed)).filter((i) => !ADVISORY.has(i.code));
  return { manuscript: last.manuscript, changed: last.changed, rejectedFixes: last.rejectedFixes, unresolved: all, rounds, fixesByProblem };
}

type Db = { from: (t: string) => any };

/**
 * 保存済みの文書で、版の古さにより欠けている配列・入れ物を空で補う (中身は作らない)。
 * 2026-12-06: 本番の改訂 1 回目が「undefined の filter」で止まった (古い文書に欠けた欄があった)。
 */
export function normalizeStoredDocument(doc: ReportV2Document): ReportV2Document {
  const d = doc as unknown as Record<string, unknown>;
  for (const k of ['facts', 'trends', 'lifestyle', 'references', 'aiPredictions', 'geneticRisks']) if (!Array.isArray(d[k])) d[k] = [];
  if (!doc.audit || !Array.isArray(doc.audit.reviewFlags)) doc.audit = { reviewFlags: [] };
  // 原稿: 欠けた配列・入れ物だけ空で補う (文は 1 つも作らない・変えない)
  const fill = (node: Node, v: unknown): unknown => {
    if (node.t === 'list') return Array.isArray(v) ? v.map((x) => fill(node.of, x)) : [];
    if (node.t === 'obj') {
      if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
      for (const [k, n] of Object.entries(node.fields)) if (n.t === 'list' || n.t === 'obj') (v as Record<string, unknown>)[k] = (v as Record<string, unknown>)[k] == null && n.t === 'obj' ? (v as Record<string, unknown>)[k] : fill(n, (v as Record<string, unknown>)[k]);
      return v;
    }
    return v;
  };
  if (doc.manuscript) fill(SHAPE, doc.manuscript);
  if (!doc.patientDisplay) (d.patientDisplay as unknown) = { name: '', age: null, wellnessAge: null, wellnessAgeTestDate: null, checkupDate: null };
  return doc;
}

/** worker から 1 件だけ。改訂の対象 = 合成データ以外の ready / needs_review で、まだこの版で改訂していない最新の行。 */
type QueueRow = { id: string; diagnostic_user_id: string; source_key: string; status: string; cr: string | null; ma: unknown };
export interface RevisionQueue {
  ok: boolean;
  /** 表示中の版 (受領ごとに最新の 1 行) のうち、まだこの版で改訂していないもの (新しい順)。 */
  pending: QueueRow[];
  /** 表示中の版の数・改訂済み・3 回失敗して諦めた数 (件数だけ)。 */
  counts: { receipts: number; done: number; pending: number; gaveUp: number };
}
/**
 * 改訂の対象を数える (worker と状況確認が同じ関数を使う = 数え方を二重に持たない)。
 * 3 回失敗した受領は飛ばす (以前は先頭の 1 件が諦めになると、後ろの報告書へ一生進まなかった)。
 */
/** 章の改訂 (LLM による顧客向け文章の書き直し) を行うか。2026-12-09 最終仕様で停止。 */
export const CHAPTER_REVISION_ENABLED = false;

export async function revisionQueue(db: Db): Promise<RevisionQueue> {
  const empty = { ok: false, pending: [], counts: { receipts: 0, done: 0, pending: 0, gaveUp: 0 } };
  const { data, error } = await db.from('report_v2_versions')
    .select('id,diagnostic_user_id,source_key,status,completed_at,cr:document->>contentRevision,ma:document->manuscript->actions')
    .in('status', ['ready', 'needs_review']).not('document', 'is', null)
    .not('source_key', 'like', 'synthetic:%').order('completed_at', { ascending: false }).limit(500);
  if (error || !Array.isArray(data)) return empty;
  const { data: tried, error: triedErr } = await db.from('report_v2_versions')
    .select('source_key,status,attempt_count').like('source_key', `revised:${CONTENT_REVISION}:%`).limit(1000);
  if (triedErr) return empty;
  const gaveUpKeys = new Set(((tried ?? []) as { source_key: string; status: string; attempt_count: number | null }[])
    .filter((t) => !['ready', 'needs_review', 'processing'].includes(t.status) && (t.attempt_count ?? 0) >= 3).map((t) => t.source_key));
  const seen = new Set<string>();
  const pending: QueueRow[] = [];
  let receipts = 0, done = 0, gaveUp = 0;
  for (const r of data as QueueRow[]) {
    // LLM 原稿を持たない古い形の文書 (2026-12-05 以前の試作) は改訂の対象にしない (2026-12-06 本番で発覚)
    if (!Array.isArray(r.ma)) continue;
    const rk = `${r.diagnostic_user_id}|${receiptOf(r.source_key)}`;
    if (seen.has(rk)) continue;
    seen.add(rk);
    receipts++;
    if (r.cr === CONTENT_REVISION) { done++; continue; }
    if (gaveUpKeys.has(`revised:${CONTENT_REVISION}:${baseOf(r.source_key)}`)) { gaveUp++; continue; }
    pending.push(r);
  }
  return { ok: true, pending, counts: { receipts, done, pending: pending.length, gaveUp } };
}
// 受領ごとに最新の 1 行だけ (古い版は改訂しない)。改訂済みの行は元の source_key から除く。
const baseOf = (k: string) => k.replace(/^revised:[^:]+:/, '');
const receiptOf = (k: string) => baseOf(k).replace(/^reproduce:[^:]+:/, '');

export async function reviseStoredOnce(db: Db, deps: { llm: () => Promise<LlmTransport>; sourceFor: (uid: string) => ReportSource }): Promise<Record<string, unknown>> {
  // 【2026-12-09 最終仕様・発注者指示】顧客向け文章を LLM で書き直さない (改訂は LLM の文章だけを対象にしていた)。停止。
  if (!CHAPTER_REVISION_ENABLED) return { status: 'stopped_llm_text_disabled' };
  const q = await revisionQueue(db);
  if (!q.ok) return { status: 'v2_store_unavailable' };
  const target = q.pending[0] ?? null;
  if (!target) return { status: 'nothing_to_revise' };
  const newKey = `revised:${CONTENT_REVISION}:${baseOf(target.source_key)}`;
  const { data: dup, error: dupErr } = await db.from('report_v2_versions').select('id,status,attempt_count,started_at').eq('source_key', newKey).maybeSingle();
  if (dupErr) return { status: 'v2_store_unavailable' };
  if (dup && ['ready', 'needs_review'].includes(dup.status)) return { status: 'already_revised' };
  if (dup?.status === 'processing' && Date.now() - Date.parse(dup.started_at || '1970-01-01') < 20 * 60 * 1000) return { status: 'in_progress' };
  if (dup && (dup.attempt_count ?? 0) >= 3) return { status: 'gave_up' };
  const start = new Date().toISOString();
  const claim = dup
    ? await db.from('report_v2_versions').update({ status: 'processing', attempt_count: (dup.attempt_count ?? 0) + 1, started_at: start, error: null }).eq('id', dup.id).eq('attempt_count', dup.attempt_count).select('id').maybeSingle()
    : await db.from('report_v2_versions').insert({ diagnostic_user_id: target.diagnostic_user_id, source_key: newKey, status: 'processing', attempt_count: 1, started_at: start }).select('id').maybeSingle();
  if (claim.error || !claim.data) return { status: 'lost_claim' };
  const id = claim.data.id;
  const t0 = Date.now();
  try {
    const one = await db.from('report_v2_versions').select('document,generation,selected_generation').eq('id', target.id).maybeSingle();
    const doc = one.data?.document as (ReportV2Document & { contentRevision?: string }) | null;
    if (!doc || !doc.manuscript) throw new Error('base_document_missing');
    normalizeStoredDocument(doc);
    const b = await bundleFromDocument(doc, deps.sourceFor(target.diagnostic_user_id));
    const llm = await deps.llm();
    const r = await reviseChapters(doc, b, llm);
    if (!r.manuscript) throw new Error('revise_failed:' + (r.rounds.at(-1)?.error ?? 'no_response'));
    const next: ReportV2Document & { contentRevision?: string } = { ...doc, manuscript: r.manuscript, brief: buildReportBrief(b), contentRevision: CONTENT_REVISION, renderVersion: RENDER_VERSION };
    const html = renderReportV2(next, { wellfortLogo: '/wellfort_logo.png', welltectLogo: '/welltect_logo.png' });
    const status = r.unresolved.length ? 'needs_review' : target.status;
    const now = new Date().toISOString();
    const revision = {
      from_id: target.id, content_revision: CONTENT_REVISION, model: llm.model, prompt_version: REVISE_PROMPT_VERSION,
      changed: r.changed, rejected_fixes: r.rejectedFixes, fixes_by_problem: r.fixesByProblem,
      unresolved: r.unresolved.map(({ path, code }) => ({ path, code })), rounds: r.rounds, ms: Date.now() - t0,
    };
    const gen = { ...((one.data?.generation as Record<string, unknown>) ?? {}), chapterRevision: revision };
    if (r.unresolved.length) (gen as { unresolved?: unknown[] }).unresolved = [...(((gen as { unresolved?: unknown[] }).unresolved) ?? []), ...r.unresolved];
    const w = await db.from('report_v2_versions').update({ status, selected_generation: one.data?.selected_generation ?? doc.selectedGeneration,
      html, document: next, generation: gen, completed_at: now, updated_at: now, error: null }).eq('id', id);
    if (w.error) throw new Error('v2_write_failed');
    return { status, changed: r.changed.length, fixes: r.fixesByProblem, unresolved: r.unresolved.length, rejected: r.rejectedFixes.length, ms: Date.now() - t0 };
  } catch (e) {
    // どこで落ちたかを残す (関数名と位置だけ。本文・値は含まない)
    const at = e instanceof Error ? (e.stack ?? '').split('\n').slice(1, 4).map((l) => l.trim().replace(/^at /, '').replace(/\(.*[\/]([^\/]+:\d+):\d+\)/, '($1)')).join(' < ') : '';
    const msg = (String(e instanceof Error ? e.message : e).slice(0, 120) + (at ? ' @ ' + at : '')).slice(0, 300);
    await db.from('report_v2_versions').update({ status: 'failed', error: msg, updated_at: new Date().toISOString() }).eq('id', id);
    return { status: 'failed', error: msg };
  }
}

/** 写真・グラフの後追い生成の版。上げると、まだこの版で埋めていない報告書がもう一度対象になる。 */
export const VISUALS_FILL = 'visuals-2026-12-07a';

/**
 * 写真・グラフが無い保存済みの報告書に、写真・グラフだけを後から作って足す (2026-12-07・発注者報告
 * 「報告書を見ると写真が使われていない」)。
 *
 * - 原因: 通常の生成経路 (`live-run.ts`) に写真・グラフが入る前 (2026-12-06 15:42 JST より前) に作られた
 *   報告書は `document.visuals` を持たない。写真の後追い (`image-probe.fillMissingPhotos`) は needs_review の行と
 *   プロンプト済みの行だけが対象で、visuals そのものが無い ready の行は埋まらなかった。
 * - **文章は作り直さない** (原稿はそのまま)。写真は OpenAI (一般化した描写だけを送る `safeImagePrompt`)、
 *   グラフは事実だけ。元の行は変えず、新しい行 `revised:<VISUALS_FILL>:<元の source_key>` に保存する。
 * - 写真が全部そろわなければ needs_review (写真は必須・2026-12-06 発注者指示)。
 */
export async function fillVisualsOnce(db: Db, deps: { llm: () => Promise<LlmTransport>; imageClient: () => Promise<import('./visuals').ImageClient | null> }): Promise<Record<string, unknown>> {
  const { data, error } = await db.from('report_v2_versions')
    .select('id,diagnostic_user_id,source_key,status,completed_at,ma:document->manuscript->actions,ch:document->visuals->charts,mp:document->visuals->trace->missingPhotos')
    .in('status', ['ready', 'needs_review']).not('document', 'is', null)
    .not('source_key', 'like', 'synthetic:%').order('completed_at', { ascending: false }).limit(50);
  if (error || !Array.isArray(data)) return { status: 'v2_store_unavailable' };
  const baseOf = (k: string) => k.replace(/^revised:[^:]+:/, '');
  const receiptOf = (k: string) => baseOf(k).replace(/^reproduce:[^:]+:/, '');
  const seen = new Set<string>();
  let target: { id: string; diagnostic_user_id: string; source_key: string; status: string } | null = null;
  for (const r of data as { id: string; diagnostic_user_id: string; source_key: string; status: string; ma: unknown; ch: unknown; mp: unknown }[]) {
    if (!Array.isArray(r.ma)) continue;
    const rk = `${r.diagnostic_user_id}|${receiptOf(r.source_key)}`;
    if (seen.has(rk)) continue;
    seen.add(rk);
    // 表示される版 (受領ごとに最新) に visuals が無いときだけ。写真の欠けだけの行は既存の fillMissingPhotos に任せる。
    if (Array.isArray(r.ch)) continue;
    target = r; break;
  }
  if (!target) return { status: 'nothing_to_fill' };
  const newKey = `revised:${VISUALS_FILL}:${baseOf(target.source_key)}`;
  const { data: dup, error: dupErr } = await db.from('report_v2_versions').select('id,status,attempt_count,started_at').eq('source_key', newKey).maybeSingle();
  if (dupErr) return { status: 'v2_store_unavailable' };
  if (dup && ['ready', 'needs_review'].includes(dup.status)) return { status: 'already_filled' };
  if (dup?.status === 'processing' && Date.now() - Date.parse(dup.started_at || '1970-01-01') < 20 * 60 * 1000) return { status: 'in_progress' };
  if (dup && (dup.attempt_count ?? 0) >= 3) return { status: 'gave_up' };
  const start = new Date().toISOString();
  const claim = dup
    ? await db.from('report_v2_versions').update({ status: 'processing', attempt_count: (dup.attempt_count ?? 0) + 1, started_at: start, error: null }).eq('id', dup.id).eq('attempt_count', dup.attempt_count).select('id').maybeSingle()
    : await db.from('report_v2_versions').insert({ diagnostic_user_id: target.diagnostic_user_id, source_key: newKey, status: 'processing', attempt_count: 1, started_at: start }).select('id').maybeSingle();
  if (claim.error || !claim.data) return { status: 'lost_claim' };
  const id = claim.data.id;
  const t0 = Date.now();
  try {
    const one = await db.from('report_v2_versions').select('document,generation,selected_generation').eq('id', target.id).maybeSingle();
    const doc = one.data?.document as (ReportV2Document & { contentRevision?: string }) | null;
    if (!doc || !doc.manuscript) throw new Error('base_document_missing');
    normalizeStoredDocument(doc);
    const { generateVisuals } = await import('./visuals');
    const img = await deps.imageClient();
    doc.visuals = await generateVisuals(doc, await deps.llm(), { imageClient: img });
    doc.renderVersion = RENDER_VERSION;
    const missing = doc.visuals.trace.missingPhotos ?? [];
    const html = renderReportV2(doc, { wellfortLogo: '/wellfort_logo.png', welltectLogo: '/welltect_logo.png' });
    const status = missing.length ? 'needs_review' : target.status;
    const now = new Date().toISOString();
    const gen = { ...((one.data?.generation as Record<string, unknown>) ?? {}),
      visualsFill: { from_id: target.id, version: VISUALS_FILL, missing_photos: missing, charts: doc.visuals.charts.length, images: Object.keys(doc.visuals.images ?? {}).length, ms: Date.now() - t0 } };
    if (missing.length) (gen as { unresolved?: unknown[] }).unresolved = [...(((gen as { unresolved?: unknown[] }).unresolved) ?? []),
      { path: 'visuals.images', code: 'photos_missing', source: 'program', message: `${missing.length} photo slot(s) have no generated image` }];
    const w = await db.from('report_v2_versions').update({ status, selected_generation: one.data?.selected_generation ?? doc.selectedGeneration,
      html, document: doc, generation: gen, completed_at: now, updated_at: now, error: null }).eq('id', id);
    if (w.error) throw new Error('v2_write_failed');
    return { status, charts: doc.visuals.charts.length, images: Object.keys(doc.visuals.images ?? {}).length, missing: missing.length, ms: Date.now() - t0 };
  } catch (e) {
    const at = e instanceof Error ? (e.stack ?? '').split('\n').slice(1, 4).map((l) => l.trim().replace(/^at /, '').replace(/\(.*[\/]([^\/]+:\d+):\d+\)/, '($1)')).join(' < ') : '';
    const msg = (String(e instanceof Error ? e.message : e).slice(0, 120) + (at ? ' @ ' + at : '')).slice(0, 300);
    await db.from('report_v2_versions').update({ status: 'failed', error: msg, updated_at: new Date().toISOString() }).eq('id', id);
    return { status: 'failed', error: msg };
  }
}
