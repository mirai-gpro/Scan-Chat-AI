/**
 * V2 の写真・イラストとグラフ (発注者指示 2026-12-06「写真もグラフも LLM が生成する」)。
 *
 * 入力は**原稿 (LLM) と事実 (プログラム確定)** だけ。写真素材やグラフ画像の提出は求めない。
 *
 * 1. 計画 (テキスト LLM・task=`visual_plan`)
 *    - 写真: 紙面の枠 (表紙の 5 つの行動・食事・食材・運動・睡眠・飲酒・健康管理) ごとに画像の指示文を書く。
 *      人物の特定・文字・数値・医療行為の場面は描かせない (指示文にも入れさせない)。
 *    - グラフ: AI 疾病予測・遺伝子・検査値の推移・基準範囲との比較について、
 *      **グラフの種類・掲載する項目・並べ方・強調・題・説明文**を LLM が設計する。
 * 2. 検証 (プログラム) … グラフに載る**項目名・値・日付・並び**を事実と突き合わせる。
 *    食い違えば LLM へ返して 1 回だけ設計し直させ、それでも合わないグラフは
 *    事実から機械で組んだ既定のグラフ (`origin:'program'`) に置き換えて記録する。
 *    **値をプログラムが黙って書き換えて LLM の設計として出すことはしない。**
 * 3. 画像生成 (画像モデル・既存の GEMINI_API_KEY) → sharp で縮小 → data URI。
 *    失敗しても報告書は止めない (その枠に写真が出ないだけ。固定素材へは落とさない)。
 *
 * 呼び出しはすべて記録する (件数・所要時間・モデル・API・バイト数・推定費用)。本文と画像は記録に入れない。
 */
import type { LlmTransport } from './llm';
import type { Fact, ReportV2Document } from './types';
import { sourceKind } from './compose';
import { prioritizeBrief, rankTrends } from './brief';

export const VISUAL_PROMPT_VERSION = 'report-v2-visuals/1.0';

export const IMAGE_SLOTS = [
  'act_diet', 'act_exercise', 'act_sleep', 'act_alcohol', 'act_checkup',
  'diet', 'food', 'exercise', 'sleep', 'alcohol', 'checkup',
] as const;
export type ImageSlot = typeof IMAGE_SLOTS[number];

export type ChartSlot = 'ai' | 'genetic' | 'trend' | 'health_index';
export type ChartType = 'hbar' | 'paired_hbar' | 'ratio_hbar' | 'lollipop' | 'line' | 'range';
const CHART_TYPES: Record<ChartSlot, ChartType[]> = {
  ai: ['hbar', 'paired_hbar', 'lollipop'],
  genetic: ['ratio_hbar', 'hbar', 'lollipop'],
  trend: ['line'],
  health_index: ['range'],
};

export interface ChartItem { factId: string; label: string; value: number; date: string | null; unit: string;
  /** 出どころの検査種別 (format_id)。グラフの下に日付と並べて出す。 */
  source?: string;
  refLow: number | null; refHigh: number | null; secondary: number | null;
  /** 補足 (AI 予測の相対リスク比・遺伝子のカテゴリと発症率)。事実の attrs をそのまま写す。 */
  attrs?: Record<string, string | number | null> }
export interface ChartSpec {
  slot: ChartSlot; type: ChartType; title: string; caption: string;
  items: ChartItem[]; highlight: string[];
  /** `llm` = LLM の設計が検証を通った / `program` = 検証に通らず事実から機械で組んだ既定のグラフ。 */
  origin: 'llm' | 'program';
  issues: string[];
}

export interface ImageCallRecord {
  slot: string; model: string; api: 'interactions' | 'generateContent' | 'predict' | 'openai'; ms: number; ok: boolean;
  bytes: number | null; outBytes: number | null; usdEstimate: number | null; error?: string;
}
export interface VisualsTrace {
  promptVersion: string;
  planOk: boolean; planMs: number; reviseMs: number | null; planError?: string;
  chartIssues: string[];
  images: ImageCallRecord[];
  imagesMs: number;
  imageUsd: number;
  /** 写真を予定したのに実画像が入らなかった枠 (SVG 等で代用しない)。 */
  missingPhotos?: string[];
}
/** 写真 1 枠の生成指示 (保存しておき、写真だけを後から作り直せるようにする)。 */
export interface PhotoPrompt { prompt: string; aspect: '4:3' | '1:1' | '16:9' }
export interface ReportVisuals {
  images: Partial<Record<ImageSlot, string>>;
  /** 枠ごとの画像生成指示 (IMAGE_STYLE を足す前の LLM の文)。写真だけの再生成に使う。 */
  prompts?: Partial<Record<ImageSlot, PhotoPrompt>>;
  charts: ChartSpec[];
  trace: VisualsTrace;
}

/** 画像を 1 枚作る口 (本番 = `geminiImageClient`、試験 = スタブ)。 */
export interface ImageClient {
  generate(prompt: string, aspect: '4:3' | '1:1' | '16:9'): Promise<{ bytes: Uint8Array; mime: string; model: string; api: ImageCallRecord['api']; usd?: number | null }>;
}

/** 公開価格表 (1K 画像 1 枚あたり USD・2026-05-20 版)。表に無いモデルは null (推定しない)。 */
const IMAGE_USD: Record<string, number> = {
  'gemini-3.1-flash-lite-image': 0.0336, 'gemini-nano-banana-2.1': 0.0336,
  'gemini-3.1-flash-image': 0.067, 'gemini-2.5-flash-image': 0.039,
};

const SYSTEM_PLAN = [
  'あなたは健康報告書のアートディレクター兼データビジュアライゼーション担当です。',
  '報告書原稿 (manuscript) と、グラフに載せられる事実の候補 (chart_candidates) から、紙面の写真・イラストとグラフを設計します。',
  '【写真】images には slot ごとに 1 件、英語の画像生成指示文 (prompt) を書く。slot は指定の一覧すべて。',
  '  - 原稿のその章の内容 (献立・運動・睡眠・飲酒・健康管理の行動) を具体的に表す、温かく清潔感のある写真風のイラスト。日本の50〜60代の生活の場面。',
  '  - 画像の中に文字・数字・ロゴ・グラフを入れない。特定の人物が分かる顔を描かない (後ろ姿・手元・物・風景)。病院・注射・薬・手術・病気の場面は描かない。',
  '  - 紙面全体で色調をそろえる (やわらかい自然光、ティールと温かいベージュ、余白の多い構図)。',
  '  - 指示文に検査値・病名・個人の情報を入れない。',
  '【グラフ】charts には chart_candidates にある slot ごとに設計を書く (候補が空の slot は書かない)。trend は系列ごとに 1 件 (最大 4 件)。',
  '  - type はその slot の allowed_types から選ぶ。items は候補から選んだ事実で、fact_id・label・value は候補の値を**一字一句そのまま**写す。',
  '  - ai と genetic は値の大きい順に上位 5 件まで、health_index は基準範囲から外れた項目を優先して最大 6 件、trend はその系列の全点を日付順。',
  '  - highlight_fact_ids は読者に特に見てほしい項目 (最大 2 件)。title は 24 字以内、caption は読み方を 1〜2 文 (80 字以内)。',
  '  - 各 slot の意味: ai = AI疾病予測の10年発症率 (secondary は5年発症率)、genetic = 遺伝子検査の相対リスク倍率 (1.0 が平均)、trend = 1 つの検査項目の過去からの推移、health_index = 今回の健診値が基準範囲のどこにあるか (推移ではない)。title はその意味に合う言葉にする。',
  '  - title・caption に数値を書くときは、その items の value か日付だけ。新しい数値・順位・評価を作らない。診断の断定・恐怖をあおる表現をしない。',
].join('\n');

const PLAN_SCHEMA = {
  type: 'object',
  properties: {
    images: { type: 'array', items: { type: 'object', properties: { slot: { type: 'string', enum: [...IMAGE_SLOTS] }, prompt: { type: 'string' } }, required: ['slot', 'prompt'] } },
    charts: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          slot: { type: 'string', enum: ['ai', 'genetic', 'trend', 'health_index'] },
          series: { type: 'string' },
          type: { type: 'string' },
          title: { type: 'string' },
          caption: { type: 'string' },
          items: { type: 'array', items: { type: 'object', properties: { fact_id: { type: 'string' }, label: { type: 'string' }, value: { type: 'number' } }, required: ['fact_id', 'label', 'value'] } },
          highlight_fact_ids: { type: 'array', items: { type: 'string' } },
        },
        required: ['slot', 'type', 'title', 'caption', 'items'],
      },
    },
  },
  required: ['images', 'charts'],
};

type Cand = { fact_id: string; label: string; value: number; unit: string; date: string | null; source?: string; ref_low: number | null; ref_high: number | null; secondary: number | null; attrs?: Record<string, string | number | null> };

const num = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.replace(/[^\d.\-]/g, '')) : NaN;
  return Number.isFinite(n) ? n : null;
};
const cand = (f: Fact, secondary: number | null = null): Cand | null => {
  const v = num(f.value);
  return v == null ? null : { fact_id: f.factId, label: f.name, value: v, unit: f.unit ?? '', date: f.testDate, source: sourceKind(f),
    ref_low: f.refLow ?? null, ref_high: f.refHigh ?? null, secondary, ...(f.attrs ? { attrs: f.attrs } : {}) };
};

/**
 * 推移として描ける系列の並び (2 点以上)。血液検査を先に、その中は重要所見と同じ項目・同じ系統を先に (`rankTrends`)。
 * 系列の中身は触らない。
 */
export function orderedTrendSeries(doc: ReportV2Document) {
  const ok = doc.trends.filter((t) => t.points.length >= 2);
  const br = doc.brief ? prioritizeBrief(doc.brief) : null;
  const blood = ok.filter((t) => t.kind === 'BloodTestData'), rest = ok.filter((t) => t.kind !== 'BloodTestData');
  return br ? [...rankTrends(br, blood), ...rankTrends(br, rest)] : [...blood, ...rest];
}

/** 推移 1 系列の既定のグラフ (事実だけで組む・題と説明は空)。LLM の設計が無い系列に使う。 */
export function programTrendChart(doc: ReportV2Document, series: string, kind: string): ChartSpec | null {
  const F = new Map(doc.facts.map((f) => [f.factId, f]));
  const t = doc.trends.find((x) => x.name === series && x.kind === kind && x.points.length >= 2);
  if (!t) return null;
  const cs = t.points.map((p) => { const f = F.get(p.factId); return f ? cand(f) : null; }).filter((c): c is Cand => !!c);
  return cs.length >= 2 ? programChart('trend', cs, []) : null;
}

/** グラフに載せてよい事実 (slot ごと)。ここに無い fact_id はグラフに載らない。 */
export function chartCandidates(doc: ReportV2Document) {
  const F = new Map(doc.facts.map((f) => [f.factId, f]));
  const pick = (ids: (string | null | undefined)[]) => ids.map((id) => (id ? F.get(id) : undefined)).filter((f): f is Fact => !!f);
  const ai = doc.aiPredictions.map((p) => { const f = F.get(p.tenYearFactId); return f ? cand(f, num(p.fiveYearFactId ? F.get(p.fiveYearFactId)?.value : f.attrs?.five_year)) : null; })
    .filter((c): c is Cand => !!c);
  const genetic = pick(doc.geneticRisks.map((g) => g.ratioFactId)).map((f) => cand(f)).filter((c): c is Cand => !!c);
  const trend = orderedTrendSeries(doc).slice(0, 4).map((t) => ({
    series: t.name, unit: t.unit,
    points: t.points.map((p) => { const f = F.get(p.factId); return f ? cand(f) : null; }).filter((c): c is Cand => !!c),
  }));
  const latest = doc.patientDisplay.checkupDate;
  const health_index = doc.facts.filter((f) => f.domain === 'lab' && num(f.value) != null && (f.refLow != null || f.refHigh != null)
    && (!latest || f.testDate === latest) && sourceKind(f) === 'HealthCheckupData').map((f) => cand(f)).filter((c): c is Cand => !!c);
  return { ai, genetic, trend, health_index };
}

const isOut = (c: Cand) => (c.ref_high != null && c.value > c.ref_high) || (c.ref_low != null && c.value < c.ref_low);

/** 事実から機械で組む既定のグラフ (LLM の設計が検証に通らなかったときだけ)。題・説明は空 (文章を作らない)。 */
function programChart(slot: ChartSlot, cs: Cand[], issues: string[]): ChartSpec {
  const sorted = slot === 'trend' ? [...cs].sort((a, b) => String(a.date).localeCompare(String(b.date)))
    : slot === 'health_index' ? [...cs].sort((a, b) => Number(isOut(b)) - Number(isOut(a))).slice(0, 6) : [...cs].sort((a, b) => b.value - a.value).slice(0, 5);
  return { slot, type: CHART_TYPES[slot][0], title: '', caption: '', items: sorted.map(toItem), highlight: [], origin: 'program', issues };
}
const toItem = (c: Cand): ChartItem => ({ factId: c.fact_id, label: c.label, value: c.value, date: c.date, unit: c.unit, source: c.source,
  refLow: c.ref_low, refHigh: c.ref_high, secondary: c.secondary, ...(c.attrs ? { attrs: c.attrs } : {}) });

type RawChart = { slot?: string; series?: string; type?: string; title?: string; caption?: string;
  items?: { fact_id?: string; label?: string; value?: number }[]; highlight_fact_ids?: string[] };

/** LLM のグラフ設計 1 件を事実と突き合わせる。問題の一覧を返す (空なら合格)。 */
export function checkChart(raw: RawChart, pool: Cand[]): { issues: string[]; spec: ChartSpec | null } {
  const issues: string[] = [];
  const slot = raw.slot as ChartSlot;
  if (!CHART_TYPES[slot]) return { issues: [`unknown slot ${raw.slot}`], spec: null };
  const type = raw.type as ChartType;
  if (!CHART_TYPES[slot].includes(type)) issues.push(`${slot}: type ${raw.type} is not in allowed_types`);
  const byId = new Map(pool.map((c) => [c.fact_id, c]));
  const items: ChartItem[] = [];
  for (const it of raw.items ?? []) {
    const c = it.fact_id ? byId.get(it.fact_id) : undefined;
    if (!c) { issues.push(`${slot}: fact_id ${it.fact_id} is not a chart candidate`); continue; }
    if (typeof it.value !== 'number' || Math.abs(it.value - c.value) > 1e-9) issues.push(`${slot}: value of ${c.fact_id} must be ${c.value} (got ${it.value})`);
    const lbl = (it.label ?? '').trim();
    const dateDigits = (x: string) => (x.normalize('NFKC').match(/\d+/g) ?? []).map(Number).join('-');
    const dateOk = slot === 'trend' && !!c.date && dateDigits(lbl).length > 0 && c.date.split('-').map(Number).join('-').startsWith(dateDigits(lbl));
    if (lbl !== c.label && !dateOk) issues.push(`${slot}: label of ${c.fact_id} must be "${c.label}"${slot === 'trend' ? ` or its date ${c.date}` : ''}`);
    items.push(toItem(c));
  }
  if (!items.length) issues.push(`${slot}: no items`);
  if (new Set(items.map((i) => i.factId)).size !== items.length) issues.push(`${slot}: duplicate items`);
  if (slot === 'ai' || slot === 'genetic') {
    if (items.length > 5) issues.push(`${slot}: at most 5 items`);
    for (let i = 1; i < items.length; i++) if (items[i].value > items[i - 1].value) { issues.push(`${slot}: items must be in descending order of value`); break; }
    const top = [...pool].sort((a, b) => b.value - a.value).slice(0, items.length).map((c) => c.value);
    if (items.length && items.some((it, i) => it.value !== top[i])) issues.push(`${slot}: items must be the top ${items.length} by value`);
  }
  if (slot === 'trend') {
    for (let i = 1; i < items.length; i++) if (String(items[i].date) < String(items[i - 1].date)) { issues.push('trend: points must be in date order'); break; }
    if (items.length !== pool.length) issues.push(`trend: all ${pool.length} points of the series are required`);
  }
  if (slot === 'health_index' && items.length > 6) issues.push('health_index: at most 6 items');
  const title = (raw.title ?? '').trim(); const caption = (raw.caption ?? '').trim();
  if (!title || title.length > 30) issues.push(`${slot}: title must be 1-30 chars`);
  if (caption.length > 120) issues.push(`${slot}: caption must be at most 120 chars`);
  // 題・説明に書いてよい数値 = items の値・補足値・日付の数字・件数だけ
  const okNums = new Set<string>();
  const addNum = (n: number | null) => { if (n == null) return; okNums.add(String(n)); okNums.add(String(Math.round(n * 10) / 10)); okNums.add(String(Math.round(n))); };
  items.forEach((it) => { addNum(it.value); addNum(it.secondary); addNum(it.refLow); addNum(it.refHigh);
    (it.date ?? '').split('-').forEach((p) => { okNums.add(p); okNums.add(String(Number(p))); }); });
  addNum(items.length); addNum(1);
  // AI 予測は 5 年・10 年の結果がある指標なので期間の数字は書いてよい (表示する値はその期間のもの)
  if (slot === 'ai') { addNum(10); if (items.some((i) => i.secondary != null)) addNum(5); }
  for (const n of `${title} ${caption}`.normalize('NFKC').match(/\d+(?:\.\d+)?/g) ?? []) {
    if (!okNums.has(n) && !okNums.has(String(Number(n)))) issues.push(`${slot}: number ${n} in title/caption is not in the chart facts`);
  }
  if (/[<>]|https?:/.test(title + caption)) issues.push(`${slot}: markup or URL in title/caption`);
  const highlight = (raw.highlight_fact_ids ?? []).filter((id) => items.some((i) => i.factId === id)).slice(0, 2);
  return { issues, spec: { slot, type: CHART_TYPES[slot].includes(type) ? type : CHART_TYPES[slot][0], title, caption, items, highlight, origin: 'llm', issues: [] } };
}

function manuscriptBrief(doc: ReportV2Document) {
  const m = doc.manuscript;
  const t = (x: { text: string } | null | undefined) => x?.text ?? '';
  return {
    actions: m.actions.map((a) => ({ theme: a.theme, title: t(a.title), description: t(a.description) })),
    diet: { lead: t(m.diet.lead), menus: m.diet.menus.map((x) => t(x.name)), food_choices: m.diet.foodChoices.map((x) => t(x.text)) },
    exercise: { lead: t(m.exercise.lead), activities: m.exercise.activities.map((a) => t(a.name)) },
    sleep: { lead: t(m.sleep.lead), keep: m.sleep.keep.map(t) },
    alcohol_smoking: { commentary: t(m.alcoholSmoking.commentary), actions: m.alcoholSmoking.actions.map(t) },
    health_management: { records: m.healthManagement.records.map(t), bring: m.healthManagement.bring.map(t) },
  };
}

export const PHOTO_ASPECT: Record<ImageSlot, '4:3' | '1:1' | '16:9'> = {
  act_diet: '1:1', act_exercise: '1:1', act_sleep: '1:1', act_alcohol: '1:1', act_checkup: '16:9',
  diet: '16:9', food: '16:9', exercise: '16:9', sleep: '16:9', alcohol: '16:9', checkup: '16:9',
};
const ASPECT = PHOTO_ASPECT;
const PX: Record<'4:3' | '1:1' | '16:9', [number, number]> = { '4:3': [640, 480], '1:1': [420, 420], '16:9': [800, 450] };
const IMAGE_STYLE = ' Style: soft natural-light lifestyle photograph, warm beige and calm teal palette, clean minimal composition, no text, no letters, no numbers, no logos, no identifiable faces.';

export interface VisualOptions { imageClient: ImageClient | null; concurrency?: number }

export async function generateVisuals(doc: ReportV2Document, llm: LlmTransport, opt: VisualOptions): Promise<ReportVisuals> {
  const trace: VisualsTrace = { promptVersion: VISUAL_PROMPT_VERSION, planOk: false, planMs: 0, reviseMs: null, chartIssues: [], images: [], imagesMs: 0, imageUsd: 0 };
  const C = chartCandidates(doc);
  const pools = new Map<string, Cand[]>();
  if (C.ai.length) pools.set('ai', C.ai);
  if (C.genetic.length) pools.set('genetic', C.genetic);
  if (C.health_index.length) pools.set('health_index', C.health_index);
  C.trend.forEach((s) => s.points.length >= 2 && pools.set(`trend:${s.series}`, s.points));
  const input = {
    manuscript: manuscriptBrief(doc),
    image_slots: IMAGE_SLOTS,
    chart_candidates: Object.fromEntries([...pools].map(([k, v]) => [k, { allowed_types: CHART_TYPES[k.split(':')[0] as ChartSlot], facts: v }])),
  };

  const call = async (task: string, extra: Record<string, unknown>) => {
    const raw = await llm.generate(SYSTEM_PLAN, JSON.stringify({ task, input, ...extra }), PLAN_SCHEMA);
    const j = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, '')) as { images?: { slot?: string; prompt?: string }[]; charts?: RawChart[] };
    return j;
  };
  const poolKey = (r: RawChart) => (r.slot === 'trend' ? `trend:${r.series ?? ''}` : String(r.slot));
  const evaluate = (plan: { charts?: RawChart[] }) => {
    const out = new Map<string, { issues: string[]; spec: ChartSpec | null; raw: RawChart }>();
    for (const r of plan.charts ?? []) {
      let key = poolKey(r);
      if (r.slot === 'trend' && !pools.has(key)) {
        // 系列名の書き方が違うときは、items の fact_id から系列を引く
        const hit = [...pools].find(([k, v]) => k.startsWith('trend:') && v.some((c) => c.fact_id === r.items?.[0]?.fact_id));
        if (hit) key = hit[0];
      }
      const pool = pools.get(key);
      if (!pool || out.has(key)) continue;
      out.set(key, { ...checkChart(r, pool), raw: r });
    }
    return out;
  };

  let plan: { images?: { slot?: string; prompt?: string }[]; charts?: RawChart[] } = { images: [], charts: [] };
  const t0 = Date.now();
  try { plan = await call('visual_plan', {}); trace.planOk = true; } catch (e) { trace.planError = String(e instanceof Error ? e.message : e).slice(0, 200); }
  trace.planMs = Date.now() - t0;

  let checked = evaluate(plan);
  const failing = () => [...pools.keys()].filter((k) => !checked.get(k) || checked.get(k)!.issues.length);
  if (trace.planOk && failing().length) {
    const t1 = Date.now();
    try {
      const issues = failing().map((k) => ({ chart: k, issues: checked.get(k)?.issues ?? ['missing chart for this candidate set'] }));
      const revised = await call('visual_revise', { previous_charts: plan.charts ?? [], chart_issues: issues,
        revision_rule: 'Return the complete charts array again. Fix every listed issue by copying fact_id, label and value exactly from chart_candidates. Keep images as before.' });
      const re = evaluate(revised);
      for (const [k, v] of re) if (!v.issues.length || !checked.get(k) || checked.get(k)!.issues.length) checked.set(k, v);
      if (!plan.images?.length) plan.images = revised.images;
    } catch (e) { trace.chartIssues.push(`revise_failed: ${String(e instanceof Error ? e.message : e).slice(0, 120)}`); }
    trace.reviseMs = Date.now() - t1;
  }
  checked = new Map(checked);
  const charts: ChartSpec[] = [];
  for (const [k, pool] of pools) {
    const v = checked.get(k);
    const slot = k.split(':')[0] as ChartSlot;
    if (v?.spec && !v.issues.length) charts.push(v.spec);
    else {
      const why = v?.issues.length ? v.issues : ['no chart designed'];
      trace.chartIssues.push(...why.map((i) => `${k}: ${i}`));
      charts.push(programChart(slot, pool, why));
    }
  }
  const order: ChartSlot[] = ['health_index', 'ai', 'genetic', 'trend'];
  charts.sort((a, b) => order.indexOf(a.slot) - order.indexOf(b.slot));

  // ── 写真 ──
  const prompts = new Map<ImageSlot, string>();
  for (const x of plan.images ?? []) if (x.slot && (IMAGE_SLOTS as readonly string[]).includes(x.slot) && x.prompt?.trim()) prompts.set(x.slot as ImageSlot, x.prompt.trim().slice(0, 900));
  const ti = Date.now();
  const { images, records } = opt.imageClient && prompts.size
    ? await generatePhotos(prompts, opt.imageClient, opt.concurrency ?? 4)
    : { images: {} as Partial<Record<ImageSlot, string>>, records: [] as ImageCallRecord[] };
  trace.images.push(...records);
  trace.imagesMs = Date.now() - ti;
  // 写真が作れなかった枠は空のまま返す。SVG イラスト等で代用しない (発注者指示 2026-12-06: 写真は必須)。
  // 欠けた枠は pipeline が `photos_missing` として未解決に積み、完成扱いにしない。
  trace.missingPhotos = [...prompts.keys()].filter((k) => !images[k]);
  trace.imageUsd = Math.round(trace.images.reduce((s, r) => s + (r.ok ? r.usdEstimate ?? 0 : 0), 0) * 10000) / 10000;
  const savedPrompts: Partial<Record<ImageSlot, PhotoPrompt>> = {};
  for (const [k, v] of prompts) savedPrompts[k] = { prompt: v, aspect: ASPECT[k] };
  return { images, prompts: savedPrompts, charts, trace };
}

/** 枠ごとの一般的な描写 (LLM の指示文が安全条件を満たさないときに代わりに送る。個人の情報を含まない)。 */
export const GENERIC_PHOTO: Record<ImageSlot, string> = {
  act_diet: 'A balanced Japanese home-cooked meal on a wooden table: grilled fish, vegetables, miso soup and rice.',
  act_exercise: 'A pair of walking shoes and a water bottle on a quiet park path in the morning.',
  act_sleep: 'A calm, tidy bedroom with soft bedding and warm evening light.',
  act_alcohol: 'A glass of sparkling water with lemon and a cup of green tea on a table.',
  act_checkup: 'A notebook, a pen and a home blood pressure monitor on a desk by a window.',
  diet: 'An overhead view of several healthy Japanese dishes with vegetables, fish and tofu.',
  food: 'Fresh vegetables, mushrooms, seaweed, tofu and fish arranged on a kitchen counter.',
  exercise: 'A middle-aged person seen from behind, walking briskly along a riverside path.',
  sleep: 'A bedside table with a reading lamp and a book in a quiet bedroom at night.',
  alcohol: 'A dinner table with tea and water in glasses instead of alcohol.',
  checkup: 'A personal health notebook and a calendar on a desk, morning light.',
};
const UNSAFE = /\d|[^\x00-\x7F]|patient|diagnos|disease|cholesterol|glucose|diabet|cancer|tumou?r|blood|lipid|liver|kidney|renal|hepat|uric|gene|genetic|risk|hospital|doctor|clinic|medic|pill|drug|syringe|inject|surgery|mg\/|mmol|name\b/i;
/** 画像 API へ送る文の安全条件: 英語の一般的な描写だけ (数字・日本語・病名・検査・医療の語を含まない)。満たさなければ枠の一般描写に置き換える。 */
export function safeImagePrompt(slot: ImageSlot, prompt: string): string {
  const p = prompt.trim();
  return p && !UNSAFE.test(p) ? p : GENERIC_PHOTO[slot];
}

/**
 * 指示文の決まった枠だけ写真を作る (文章・グラフには触れない)。
 * 最初の 1 枚で使えるモデル・API を確かめてから並行にする (全滅する組み合わせで並行に叩かない)。
 */
export async function generatePhotos(prompts: Map<ImageSlot, string>, client: ImageClient, concurrency = 4):
  Promise<{ images: Partial<Record<ImageSlot, string>>; records: ImageCallRecord[] }> {
  const images: Partial<Record<ImageSlot, string>> = {};
  const records: ImageCallRecord[] = [];
  const queue = [...prompts];
  const worker = async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const [slot, prompt] = job;
      const s = Date.now();
      try {
        const img = await client.generate(safeImagePrompt(slot, prompt) + IMAGE_STYLE, ASPECT[slot]);
        const uri = await toDataUri(img.bytes, img.mime, PX[ASPECT[slot]]);
        images[slot] = uri;
        records.push({ slot, model: img.model, api: img.api, ms: Date.now() - s, ok: true, bytes: img.bytes.length,
          outBytes: uri.length, usdEstimate: img.usd ?? IMAGE_USD[img.model] ?? null });
      } catch (e) {
        const err = e as Error & { model?: string; api?: ImageCallRecord['api'] };
        records.push({ slot, model: err.model ?? '', api: err.api ?? 'interactions', ms: Date.now() - s, ok: false, bytes: null, outBytes: null,
          usdEstimate: null, error: String(err.message ?? e).slice(0, 1600) });
      }
    }
  };
  const rest = queue.splice(1);
  await worker();
  if (records.some((r) => r.ok)) {
    queue.push(...rest);
    await Promise.all(Array.from({ length: Math.max(1, concurrency) }, () => worker()));
  } else {
    for (const [slot] of rest) records.push({ slot, model: '', api: 'interactions', ms: 0, ok: false, bytes: null, outBytes: null, usdEstimate: null, error: 'skipped: first image failed' });
  }
  return { images, records };
}

/**
 * 保存済みの原稿から写真の指示文だけを LLM に書かせる (指示文を保存していない旧い回の救済)。
 * 原稿の文章・グラフは作り直さない。
 */
export async function planImagePrompts(doc: ReportV2Document, llm: LlmTransport): Promise<Map<ImageSlot, string>> {
  const schema = { type: 'object', properties: { images: PLAN_SCHEMA.properties.images }, required: ['images'] };
  const raw = await llm.generate(SYSTEM_PLAN, JSON.stringify({ task: 'image_prompts_only', input: { manuscript: manuscriptBrief(doc), image_slots: IMAGE_SLOTS },
    rule: 'Return only the images array (one prompt per slot). Do not design charts.' }), schema);
  const j = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, '')) as { images?: { slot?: string; prompt?: string }[] };
  const out = new Map<ImageSlot, string>();
  for (const x of j.images ?? []) if (x.slot && (IMAGE_SLOTS as readonly string[]).includes(x.slot) && x.prompt?.trim()) out.set(x.slot as ImageSlot, x.prompt.trim().slice(0, 900));
  return out;
}

async function toDataUri(bytes: Uint8Array, mime: string, [w, h]: [number, number]): Promise<string> {
  try {
    const sharp = (await import('sharp')).default;
    const out = await sharp(Buffer.from(bytes)).resize({ width: w, height: h, fit: 'cover' }).jpeg({ quality: 72, mozjpeg: true }).toBuffer();
    return `data:image/jpeg;base64,${out.toString('base64')}`;
  } catch {
    return `data:${/^image\/(png|jpeg|webp)$/.test(mime) ? mime : 'image/png'};base64,${Buffer.from(bytes).toString('base64')}`;
  }
}

/** 画像モデルの応答から最初の画像 (base64) を探す (Interactions API / generateContent の両形式)。 */
export function findImage(v: unknown, depth = 0): { data: string; mime: string } | null {
  if (!v || typeof v !== 'object' || depth > 8) return null;
  const o = v as Record<string, unknown>;
  const mime = String(o.mime_type ?? o.mimeType ?? '');
  if (typeof o.bytesBase64Encoded === 'string' && o.bytesBase64Encoded.length > 200) return { data: o.bytesBase64Encoded, mime: mime || 'image/png' };
  if (typeof o.data === 'string' && o.data.length > 200 && (/^image\//.test(mime) || o.type === 'image')) return { data: o.data, mime: mime || 'image/png' };
  for (const x of Array.isArray(v) ? v : Object.values(o)) { const r = findImage(x, depth + 1); if (r) return r; }
  return null;
}

/** 画像 API の失敗 1 件の診断 (鍵・本文は含まない。プロジェクト番号は末尾 4 桁だけ)。 */
export interface ImageAttemptDiag {
  model: string; api: ImageCallRecord['api']; status: number | null; message: string;
  reason?: string; quotaMetric?: string; quotaId?: string; quotaValue?: string; consumer?: string; service?: string;
  /** 鍵が属する Google Cloud プロジェクト (`projects/<番号>`)。番号は識別子であって秘密ではない。課金先との照合に使う。 */
  consumerProject?: string;
  /** quotaId から読んだ適用 Tier (`FreeTier` を含めば free)。 */
  tier?: 'free' | 'paid' | 'unknown';
  quotaDimensions?: Record<string, string>;
}
const maskDigits = (s: string) => s.replace(/\d{5,}/g, (m) => `…${m.slice(-4)}`);
export function diagnoseError(status: number, text: string): Omit<ImageAttemptDiag, 'model' | 'api'> {
  const d: Omit<ImageAttemptDiag, 'model' | 'api'> = { status, message: '' };
  try {
    const j = JSON.parse(text) as { error?: { status?: string; message?: string; details?: Record<string, unknown>[] } };
    d.message = maskDigits(`${j.error?.status ?? ''}: ${j.error?.message ?? ''}`).slice(0, 300);
    for (const x of j.error?.details ?? []) {
      const meta = (x.metadata ?? {}) as Record<string, string>;
      if (typeof x.reason === 'string') d.reason = x.reason;
      if (meta.consumer) { d.consumer = maskDigits(String(meta.consumer)); if (/^projects\/\d+$/.test(String(meta.consumer))) d.consumerProject = String(meta.consumer); }
      if (meta.service) d.service = String(meta.service);
      for (const v of (x.violations ?? []) as Record<string, unknown>[]) {
        if (typeof v.quotaMetric === 'string') d.quotaMetric = v.quotaMetric;
        if (typeof v.quotaId === 'string') d.quotaId = v.quotaId;
        if (v.quotaValue != null) d.quotaValue = String(v.quotaValue);
        if (v.quotaDimensions && typeof v.quotaDimensions === 'object') d.quotaDimensions = Object.fromEntries(Object.entries(v.quotaDimensions as Record<string, unknown>).map(([k, x]) => [k, String(x).slice(0, 80)]));
      }
    }
  } catch { d.message = `HTTP ${status}`; }
  if (d.quotaId) d.tier = /FreeTier/i.test(d.quotaId) ? 'free' : 'paid';
  else if (status === 429) d.tier = 'unknown';
  return d;
}

export interface GeminiImageClient extends ImageClient { attempts: ImageAttemptDiag[] }

/**
 * 本番の画像生成 (既存の GEMINI_API_KEY)。
 * Gemini 画像モデルは Interactions API → generateContent、Imagen は :predict を試す。
 * 最初に通った組み合わせを以後も使う。失敗はすべて `attempts` に診断として残す。
 */
export function geminiImageClient(apiKey: string, models: string[], timeoutMs = 90_000): GeminiImageClient {
  const BASE = 'https://generativelanguage.googleapis.com/v1beta';
  let chosen: { model: string; api: ImageCallRecord['api'] } | null = null;
  /** 無料枠で断られた記録 (以後は呼ばない)。 */
  let freeTier = '';
  const attempts: ImageAttemptDiag[] = [];
  const post = async (url: string, body: unknown, extra: Record<string, string> = {}) => {
    const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const res = await fetch(url, { method: 'POST', signal: ac.signal,
        headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey, ...extra }, body: JSON.stringify(body) });
      const text = await res.text();
      if (!res.ok) {
        const d = diagnoseError(res.status, text);
        throw Object.assign(new Error(`HTTP ${res.status} ${d.message.slice(0, 200)}`), { diag: d });
      }
      return JSON.parse(text) as unknown;
    } finally { clearTimeout(timer); }
  };
  const once = async (model: string, api: ImageCallRecord['api'], prompt: string, aspect: string) => {
    const res = api === 'interactions'
      ? await post(`${BASE}/interactions`, { model, input: [{ type: 'text', text: prompt }],
          response_format: { type: 'image', mime_type: 'image/jpeg', aspect_ratio: aspect, image_size: '1K' } }, { 'Api-Revision': '2026-05-20' })
      : api === 'predict'
        ? await post(`${BASE}/models/${model}:predict`, { instances: [{ prompt }], parameters: { sampleCount: 1, aspectRatio: aspect } })
        : await post(`${BASE}/models/${model}:generateContent`, { contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: aspect } } });
    const img = findImage(res);
    if (!img) throw Object.assign(new Error('no image in response'), { diag: { status: 200, message: 'no image in response' } });
    return { bytes: Uint8Array.from(Buffer.from(img.data, 'base64')), mime: img.mime, model, api };
  };
  const apisFor = (m: string): ImageCallRecord['api'][] => (/^imagen/.test(m) ? ['predict'] : ['interactions', 'generateContent']);
  const record = (model: string, api: ImageCallRecord['api'], e: unknown) => {
    const d = (e as { diag?: Omit<ImageAttemptDiag, 'model' | 'api'> }).diag
      ?? { status: null, message: maskDigits(String((e as Error)?.message ?? e)).slice(0, 200) };
    if (attempts.length < 40) attempts.push({ model, api, ...d });
  };
  return {
    attempts,
    async generate(prompt, aspect) {
      if (chosen) {
        try { return await once(chosen.model, chosen.api, prompt, aspect); }
        catch (e) { record(chosen.model, chosen.api, e); throw Object.assign(e as Error, chosen); }
      }
      if (freeTier) throw Object.assign(new Error(`image_quota_free_tier: ${freeTier}`), { model: models.join(','), api: 'interactions' as const });
      const errors: string[] = [];
      for (const model of models) for (const api of apisFor(model)) {
        try { const r = await once(model, api, prompt, aspect); chosen = { model, api }; return r; }
        catch (e) {
          record(model, api, e); errors.push(`${model}/${api}: ${String((e as Error).message).slice(0, 160)}`);
          // 無料枠の割り当て (limit 0) で断られたら、課金が反映されていない鍵。他のモデルも同じ
          // プロジェクトの無料枠なので、総当たりや連続リトライをせずにここで止める (発注者指示 2026-12-06)。
          const d = (e as { diag?: { status?: number | null; quotaId?: string } }).diag;
          if (d?.status === 429 && /FreeTier/i.test(d.quotaId ?? '')) {
            freeTier = `${model}/${api} ${d.quotaId}`;
            throw Object.assign(new Error(`image_quota_free_tier: ${freeTier}`), { model, api });
          }
        }
      }
      throw Object.assign(new Error(errors.join(' || ').slice(0, 1600)), { model: models.join(','), api: 'interactions' as const });
    },
  };
}

/** この鍵で見える画像系モデル (名前と対応メソッドだけ)。取れなければ null。 */
export async function listImageModels(apiKey: string): Promise<{ name: string; methods: string[] }[] | { error: string }> {
  try {
    const out: { name: string; methods: string[] }[] = [];
    let token = '';
    for (let i = 0; i < 5; i++) {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000${token ? `&pageToken=${encodeURIComponent(token)}` : ''}`,
        { headers: { 'x-goog-api-key': apiKey } });
      const text = await res.text();
      if (!res.ok) return { error: diagnoseError(res.status, text).message };
      const j = JSON.parse(text) as { models?: { name?: string; supportedGenerationMethods?: string[] }[]; nextPageToken?: string };
      for (const m of j.models ?? []) {
        const name = String(m.name ?? '').replace(/^models\//, '');
        if (/image|imagen|banana/i.test(name)) out.push({ name, methods: m.supportedGenerationMethods ?? [] });
      }
      if (!j.nextPageToken) break; token = j.nextPageToken;
    }
    return out;
  } catch (e) { return { error: String((e as Error)?.message ?? e).slice(0, 200) }; }
}

/** 画像モデルの候補 (env `REPORT_V2_IMAGE_MODEL` が先頭、次にこの鍵で実際に見えるモデル)。 */
export function imageModels(visible: string[] = []): string[] {
  const env = (import.meta as { env?: Record<string, string | undefined> }).env?.REPORT_V2_IMAGE_MODEL ?? process.env.REPORT_V2_IMAGE_MODEL;
  const base = ['gemini-3.1-flash-lite-image', 'gemini-nano-banana-2.1', 'gemini-3.1-flash-image', 'gemini-2.5-flash-image'];
  return [...new Set([...(env ? [env] : []), ...base, ...visible])].slice(0, 10);
}

