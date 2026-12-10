/**
 * Elith 受領原稿から「どの文をどの欄に出すか」を **LLM に選ばせる** (2026-12-10 発注者承認)。
 *
 * それまでは見本原稿 1 件を読んで決めた「章・小見出し・段落・何文目か」の位置表や語の一致で決めていた。
 * 原稿の書き方は方ごと・回ごとに変わるため、別の原稿では注意点の文が「すでに良い習慣」に出た (Wellfort 指摘)。
 *
 * 【約束】
 * - LLM は**文を書かない。選ぶだけ**。原稿の各文に番号 (`<章キー>:<行番号>:<文番号>`) を振って渡し、番号だけを返させる。
 * - 返ってきた番号は**プログラムが全部照合**する (原稿に在る・欄ごとに許された章・件数の上限)。外れた番号は捨てる。
 * - 該当なしを正解として扱う (無理に埋めない)。選ばれなかった欄は紙面に出さない。
 * - 判定は受領ごとに 1 回だけ行い、文書 (`document.elithSelection`) に保存する。原稿が変われば (`textHash` 不一致) 使わない。
 * - 実患者の原稿の送信は承認済み (2026-12-10)。呼び出し側が `allowRealPatientData` を確かめる。
 */
import { createHash } from 'node:crypto';
import type { ElithPlan, LineRef, Sub } from './elith-layout';
import type { ElithTextSection } from './elith-fulltext';
import type { LlmTransport } from './llm';

export const SELECT_VERSION = 'elith-select/2';
export const SELECT_PROMPT_VERSION = 'report-v2-select/1.1';

/** LLM が選ぶ情報欄 (見出し・小見出しで決まる欄は info-slots.ts の表のまま) */
export const SELECT_SLOTS = ['dietGood', 'foodHave', 'foodTry', 'exGood', 'exImprove', 'sleepKeep', 'sleepImprove', 'summaryKeep', 'summaryCheck'] as const;
export type SelectSlot = (typeof SELECT_SLOTS)[number];
export const COVER_THEMES = ['diet', 'exercise', 'sleep', 'alcohol', 'checkup'] as const;
export type CoverTheme = (typeof COVER_THEMES)[number];

export interface ElithSelection {
  version: string;
  promptVersion: string;
  model: string;
  at: string;
  /** 選んだ時の原稿の指紋。原稿が変われば使わない */
  textHash: string;
  slots: Partial<Record<SelectSlot, string[]>>;
  /** 強調する文 */
  emphasis: string[];
  /** 表紙の行動カード (アブストラクトの段落の塊 = 先頭行の `<章キー>:<行番号>`) → テーマ */
  coverThemes: Record<string, CoverTheme | null>;
  /** 気になる数値のカード (`<章キー>:<小見出しの行番号>`) → 医療受診の目安の文 */
  nextActions: Record<string, string | null>;
  /** 照合で捨てた番号の数 (監査用) */
  dropped: number;
}

const sentences = (t: string) => t.match(/[^。]+。|[^。]+$/g) ?? [];

export interface SentenceEntry { id: string; key: string; sub: Sub; ref: LineRef; index: number; text: string }

/** 原稿の全文に番号を振る (本文の段落・箇条書きだけ。見出し・参考資料は対象外) */
export function sentenceCatalog(E: ElithPlan): SentenceEntry[] {
  const out: SentenceEntry[] = [];
  for (const sub of E.subs) {
    if (sub.slot === 'refs') continue;
    for (const ref of sub.body) {
      if (ref.line.kind !== 'p' && ref.line.kind !== 'li') continue;
      sentences(ref.line.display).forEach((text, index) => out.push({ id: `${sub.key}:${ref.n}:${index}`, key: sub.key, sub, ref, index, text }));
    }
  }
  return out;
}

/** 表紙の行動カードの塊 (render.ts と同じ組み方)。id = 先頭行の `<章キー>:<行番号>` */
export function coverGroups(subs: Sub[]): { id: string; key: string; refs: LineRef[] }[] {
  const groups: { id: string; key: string; refs: LineRef[] }[] = [];
  for (const x of subs) {
    if (x.heading) groups.push({ id: `${x.key}:${x.heading.n}`, key: x.key, refs: [x.heading] });
    for (const r of x.body) {
      if (r.line.kind === 'p' || !groups.length) groups.push({ id: `${x.key}:${r.n}`, key: x.key, refs: [r] });
      else groups[groups.length - 1].refs.push(r);
    }
  }
  return groups;
}

/** 気になる数値のカード (小見出しのある findings の小節)。id = `<章キー>:<小見出しの行番号>` */
export function findingCards(E: ElithPlan): { id: string; sub: Sub }[] {
  return (E.bySlot.get('findings') ?? []).filter((x) => x.heading).map((x) => ({ id: `${x.key}:${x.heading!.n}`, sub: x }));
}

export function elithTextHash(sections: ElithTextSection[] | undefined): string {
  return createHash('sha256').update(JSON.stringify((sections ?? []).map((s) => [s.key, s.text]))).digest('hex').slice(0, 32);
}

/** 保存済みの選択がこの原稿に使えるか */
export function usableSelection(sel: ElithSelection | null | undefined, sections: ElithTextSection[] | undefined): ElithSelection | null {
  return sel && sel.version === SELECT_VERSION && sel.textHash === elithTextHash(sections) ? sel : null;
}

const SLOT_DEF: Record<SelectSlot, string> = {
  dietGood: '食事について、すでにできている良い習慣・良好な状態を述べた文 (注意点・基準外の値・改善の提案は選ばない)',
  foodHave: '食材の選び方・食習慣について、問診などから「できている」と確認できる点を述べた文 (改善の提案は選ばない)',
  foodTry: '食材の選び方について、改善候補として具体的に提案している文',
  exGood: '運動・身体活動について、すでにできていること・良好な点を述べた文 (改善の提案は選ばない)',
  exImprove: '運動・身体活動について、改善したいこと・これから取り組むことを述べた文',
  sleepKeep: '睡眠・休養について、継続したい良い習慣・良好な点を述べた文 (注意点は選ばない。睡眠と関係ない文は選ばない)',
  sleepImprove: '睡眠・休養について、確認や改善が必要なことを述べた文 (睡眠・休養と関係ない文は選ばない)',
  summaryKeep: '総評 (chapter=summary) の文のうち、検査結果や生活習慣で「できていること・良好で継続したいこと」を述べた文 (注意点・基準外・確認の勧め・データが無い旨の文は選ばない。良い点と注意点の両方を含む文は選ばない)',
  summaryCheck: '総評 (chapter=summary) の文のうち、「改善や確認が必要なこと」(基準外の値・注意点・確認の勧め) を述べた文 (良好な点だけを述べた文は選ばない。良い点と注意点の両方を含む文は選ばない)',
};
/** 欄ごとに選んでよい章 (書いていない欄はどの章でもよい) */
const SLOT_CHAPTERS: Partial<Record<SelectSlot, string[]>> = { summaryKeep: ['summary'], summaryCheck: ['summary'] };

const THEME_DEF = 'diet=食事 / exercise=運動・身体活動 / sleep=睡眠・休養 / alcohol=飲酒 / checkup=検査結果・受診。どれにも当たらなければ null';

const SYSTEM = [
  'あなたは健康報告書の編集補助です。受け取った原稿の文を書き換えず、番号で選ぶだけを行います。',
  '文章を新しく書かない・要約しない・言い換えない。出力は番号 (sentences の id) と指定された語だけ。',
  '該当する文が無ければ空の配列や null を返す (無理に選ばない)。迷う文は選ばない。',
  '意味で判断する: 例えば「血糖値が基準を上回っています」は注意点であり、良い習慣ではない。',
].join('\n');

export const SELECT_SCHEMA = {
  type: 'object',
  properties: {
    slots: { type: 'object', properties: Object.fromEntries(SELECT_SLOTS.map((s) => [s, { type: 'array', items: { type: 'string' } }])) },
    emphasis: { type: 'array', items: { type: 'string' } },
    coverThemes: { type: 'array', items: { type: 'object', properties: { group: { type: 'string' }, theme: { type: 'string', nullable: true } }, required: ['group'] } },
    nextActions: { type: 'array', items: { type: 'object', properties: { card: { type: 'string' }, sentence: { type: 'string', nullable: true } }, required: ['card'] } },
  },
  required: ['slots', 'emphasis', 'coverThemes', 'nextActions'],
};

export const LIMITS = { perSlot: 3, emphasis: 40, emphasisPerHeading: 2 } as const;

/** LLM へ渡す入力 (原稿の文と番号・課題の定義)。検査値・氏名・UID は入れない */
export function buildSelectInput(E: ElithPlan) {
  const cat = sentenceCatalog(E);
  const head = (s: Sub) => (s.heading ? s.heading.line.display : '');
  return {
    task: 'select_elith',
    rules: {
      slots: Object.fromEntries(SELECT_SLOTS.map((s) => [s, `${SLOT_DEF[s]}。0〜${LIMITS.perSlot} 件`])),
      emphasis: `読者に特に伝えたい重要な文。1 つの小見出しにつき最大 ${LIMITS.emphasisPerHeading} 件、全体で最大 ${LIMITS.emphasis} 件`,
      coverThemes: `cover_groups の各 group が何の行動かを 1 つ選ぶ: ${THEME_DEF}`,
      nextActions: 'finding_cards の各 card (検査値の系統) について、chapter=medical_visit の文のうち、その系統について次にとる行動 (受診・相談・再検査など) を述べた文を 1 つ。無ければ null',
    },
    sentences: cat.map((c) => ({ id: c.id, chapter: c.key, section: c.sub.sectionName, heading: head(c.sub), text: c.text })),
    cover_groups: coverGroups(E.bySlot.get('cover') ?? []).map((g) => ({ group: g.id, text: g.refs.map((r) => r.line.display).join(' ') })),
    finding_cards: findingCards(E).map((c) => ({ card: c.id, heading: c.sub.heading!.line.display })),
  };
}

/** LLM の応答を照合して保存できる形にする (外れた番号は捨てて数える) */
export function validateSelection(E: ElithPlan, raw: unknown, meta: { model: string; at: string; sections: ElithTextSection[] }): ElithSelection {
  const cat = new Map(sentenceCatalog(E).map((c) => [c.id, c]));
  const r = (raw ?? {}) as { slots?: Record<string, unknown>; emphasis?: unknown; coverThemes?: unknown; nextActions?: unknown };
  let dropped = 0;
  const ids = (v: unknown, ok: (c: SentenceEntry) => boolean, max: number): string[] => {
    const out: string[] = [];
    for (const x of Array.isArray(v) ? v : []) {
      const c = typeof x === 'string' ? cat.get(x) : undefined;
      if (!c || !ok(c) || out.includes(c.id)) { dropped++; continue; }
      if (out.length >= max) { dropped++; continue; }
      out.push(c.id);
    }
    return out;
  };
  const slots: Partial<Record<SelectSlot, string[]>> = {};
  for (const s of SELECT_SLOTS) {
    const ch = SLOT_CHAPTERS[s];
    const v = ids(r.slots?.[s], (c) => !ch || ch.includes(c.key), LIMITS.perSlot);
    if (v.length) slots[s] = v;
  }
  const perHead = new Map<string, number>();
  const emphasis = ids(r.emphasis, (c) => {
    const h = `${c.key}:${c.sub.heading?.n ?? -1}`;
    const n = (perHead.get(h) ?? 0) + 1;
    if (n > LIMITS.emphasisPerHeading) return false;
    perHead.set(h, n); return true;
  }, LIMITS.emphasis);
  const groups = new Set(coverGroups(E.bySlot.get('cover') ?? []).map((g) => g.id));
  const coverThemes: Record<string, CoverTheme | null> = {};
  for (const x of Array.isArray(r.coverThemes) ? r.coverThemes : []) {
    const g = (x as { group?: unknown })?.group; const th = (x as { theme?: unknown })?.theme;
    if (typeof g !== 'string' || !groups.has(g) || g in coverThemes) { dropped++; continue; }
    coverThemes[g] = (COVER_THEMES as readonly string[]).includes(String(th)) ? (th as CoverTheme) : null;
  }
  const cards = new Set(findingCards(E).map((c) => c.id));
  const nextActions: Record<string, string | null> = {};
  for (const x of Array.isArray(r.nextActions) ? r.nextActions : []) {
    const k = (x as { card?: unknown })?.card; const sid = (x as { sentence?: unknown })?.sentence;
    if (typeof k !== 'string' || !cards.has(k) || k in nextActions) { dropped++; continue; }
    const c = typeof sid === 'string' ? cat.get(sid) : undefined;
    if (sid != null && (!c || c.key !== 'medical_visit')) dropped++;
    nextActions[k] = c && c.key === 'medical_visit' ? c.id : null;
  }
  return { version: SELECT_VERSION, promptVersion: SELECT_PROMPT_VERSION, model: meta.model, at: meta.at, textHash: elithTextHash(meta.sections), slots, emphasis, coverThemes, nextActions, dropped };
}

/** LLM に選ばせる (1 回)。失敗は例外 (呼び出し側が選択なし = 該当欄を出さない で組む) */
export async function selectElith(E: ElithPlan, sections: ElithTextSection[], llm: LlmTransport, now = () => new Date()): Promise<ElithSelection> {
  const text = await llm.generate(SYSTEM, JSON.stringify(buildSelectInput(E)), SELECT_SCHEMA);
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new Error('select_not_json'); }
  return validateSelection(E, raw, { model: llm.model, at: now().toISOString(), sections });
}

/** 番号 → 原稿の文 (照合済みの番号だけ) */
export function sentenceById(E: ElithPlan): Map<string, SentenceEntry> {
  return new Map(sentenceCatalog(E).map((c) => [c.id, c]));
}
