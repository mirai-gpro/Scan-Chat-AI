/**
 * 章ごとの**重要情報の選定** (発注者指示 2026-12-06「重要情報の選定はプログラムで固定」)。
 *
 * LLM は「何を載せるか」を選ばない。ここで納品 JSON・受領 JSON の事実から
 *   - 今回の健診で基準範囲外の値 (逸脱の大きい順) と、同じ系統の関連値
 *   - 基準範囲内の良好な値
 *   - 同じ検査種別・同じ項目の推移 (最初と最後・増減)
 *   - AI 疾病予測・遺伝子の上位
 *   - 問診の回答 (テーマ別)
 *   - 検査値と問診の「一緒に見直すとよい組み合わせ」(因果ではない)
 * を決め、各項目に根拠 ID・検査日・出どころを付けて章ごとに渡す。LLM の役目はそれを**説明する**こと。
 *
 * - 文章は 1 文字も作らない。章の `purpose` は LLM への指示 (英語)・`mustCover` は網羅性検査の材料。
 * - 系統・テーマの対応表は**項目名の分類**だけで、医学的判断ではない (順位も医学的重要度ではない)。
 * - 紙面のタイル・所見カードの並びもここから取る (LLM の引用の偶然に任せない)。
 */
import { currentLabFacts, outOfRange, refLabel, sourceKind } from './compose';
import type { EvidenceBundle, Fact } from './types';

export interface BriefItem {
  factId: string; name: string; value: number | string; unit: string | null; reference: string;
  status: 'high' | 'low' | 'in' | null;
  /** 基準値からの外れ具合 (割合)。順位付けの最後の手掛かりだけに使う。 */
  deviation: number | null;
  date: string | null; source: string;
  /** 系統キー (systemOf)。 */
  system?: string;
  /** 優先度 (prioritizeBrief)。系統・生活習慣との結び付き・推移の有無から組む。医学的な判定ではない。 */
  priority?: number;
  /** 補足扱い (系統に属さない項目。例: 視力)。紙面では主要所見の後ろに小さく置く。 */
  supplementary?: boolean;
}
export interface BriefGroup {
  /** 系統キー (kidney / uric_acid / glucose / lipid / liver / blood_pressure / body / other)。 */
  system: string;
  outOfRange: BriefItem[];
  /** 同じ系統で今回の健診の基準範囲内の値 (説明の手掛かり)。 */
  related: BriefItem[];
  /** 同じ系統の別の検査 (血液検査など)。**今回の健診の値として書かない**。 */
  otherSource: BriefItem[];
}
export interface BriefTrend {
  name: string; unit: string; source: string;
  first: { date: string; value: number }; last: { date: string; value: number };
  delta: number; direction: 'up' | 'down' | 'flat'; points: number; factIds: string[];
}
export interface BriefAnswer { factId: string; theme: string; question: string; answer: string; date: string | null }
export interface BriefRelation { system: string; theme: string; labFactIds: string[]; answerFactIds: string[] }
export interface CoverRequirement { key: string; label: string; anyOf: string[] }
export interface ChapterBrief {
  chapter: string;
  purpose: string;
  /** この章で扱う事実 (根拠 ID)。 */
  items: string[];
  /** 必ず触れる項目 (どれか 1 つの根拠 ID をその章の文で引けば満たす)。 */
  mustCover: CoverRequirement[];
}
export interface ReportBrief {
  checkupDate: string | null;
  keyFindings: BriefItem[];
  findingGroups: BriefGroup[];
  goodItems: BriefItem[];
  trends: BriefTrend[];
  aiTop: BriefItem[];
  geneticTop: BriefItem[];
  lifestyle: BriefAnswer[];
  relations: BriefRelation[];
  chapters: ChapterBrief[];
}

/** 検査項目名 → 系統 (分類だけ。判定はしない)。 */
const SYSTEMS: [string, RegExp][] = [
  ['kidney', /eGFR|クレアチニン|尿素窒素|BUN|尿蛋白|シスタチン/i],
  ['uric_acid', /尿酸/],
  ['glucose', /血糖|HbA1c|ヘモグロビンA1c|グリコ/i],
  ['lipid', /コレステロール|中性脂肪|LDL|HDL|トリグリセ/i],
  ['liver', /AST|ALT|GOT|GPT|γ-?GT|ガンマ|ビリルビン|ALP|アルブミン/i],
  ['blood_pressure', /血圧/],
  ['body', /BMI|腹囲|体重|体脂肪/i],
];
export const systemOf = (name: string) => SYSTEMS.find(([, re]) => re.test(name))?.[0] ?? 'other';

/** 問診の設問 → テーマ。 */
const THEMES: [string, RegExp][] = [
  ['sleep', /睡眠|眠|寝/],
  ['alcohol', /飲酒|お酒|酒|アルコール/],
  ['smoking', /喫煙|たばこ|タバコ|煙草/],
  ['exercise', /運動|歩|ウォーキング|スポーツ|筋|座/],
  ['diet', /食|野菜|海藻|間食|主食|塩|果物|飲料|甘/],
  ['stress', /ストレス|気分|疲|心/],
];
export const themeOf = (q: string) => THEMES.find(([, re]) => re.test(q))?.[0] ?? 'other';

/** 系統 → 一緒に見直すとよい生活テーマ (説明の手掛かり。因果の主張ではない)。 */
const LINKS: Record<string, string[]> = {
  uric_acid: ['alcohol', 'diet', 'exercise'],
  glucose: ['diet', 'exercise', 'sleep'],
  kidney: ['diet', 'alcohol'],
  lipid: ['diet', 'exercise'],
  liver: ['alcohol', 'diet'],
  blood_pressure: ['alcohol', 'diet', 'smoking', 'sleep'],
  body: ['diet', 'exercise'],
};

function item(f: Fact): BriefItem {
  const r = f.domain === 'lab' ? outOfRange(f) : null;
  const v = typeof f.value === 'number' ? f.value : Number.NaN;
  const dev = r === 'high' && f.refHigh ? (v - f.refHigh) / Math.abs(f.refHigh)
    : r === 'low' && f.refLow ? (f.refLow - v) / Math.abs(f.refLow) : null;
  return {
    factId: f.factId, name: f.name, value: f.value, unit: f.unit ?? null, reference: f.domain === 'lab' ? refLabel(f) : '',
    status: r, deviation: dev != null && Number.isFinite(dev) ? Math.round(dev * 1000) / 1000 : null,
    date: f.testDate, source: sourceKind(f) || f.domain,
  };
}

export function buildReportBrief(b: EvidenceBundle): ReportBrief {
  const labs = currentLabFacts(b);
  const checkupDate = labs[0]?.testDate ?? null;
  const all = labs.map(item);
  const keyFindings = all.filter((i) => i.status === 'high' || i.status === 'low')
    .sort((x, y) => (y.deviation ?? 0) - (x.deviation ?? 0));
  const goodItems = all.filter((i) => i.status === 'in');

  // 同じ系統の別検査の最新値 (健診と混ぜない。出どころ付きで別欄に置く)
  const otherLatest = new Map<string, Fact>();
  for (const f of b.facts) {
    if (f.domain !== 'lab' || labs.includes(f) || !f.testDate) continue;
    const k = `${sourceKind(f)}|${f.name}`;
    const cur = otherLatest.get(k);
    if (!cur || (cur.testDate ?? '') < f.testDate) otherLatest.set(k, f);
  }
  const groupsMap = new Map<string, BriefGroup>();
  for (const i of keyFindings) {
    const s = systemOf(i.name);
    const g = groupsMap.get(s) ?? groupsMap.set(s, { system: s, outOfRange: [], related: [], otherSource: [] }).get(s)!;
    g.outOfRange.push(i);
  }
  for (const g of groupsMap.values()) {
    if (g.system === 'other') continue;
    g.related = goodItems.filter((i) => systemOf(i.name) === g.system);
    g.otherSource = [...otherLatest.values()].filter((f) => systemOf(f.name) === g.system).map(item);
  }
  const findingGroups = [...groupsMap.values()];

  const trends: BriefTrend[] = b.trends.map((t) => {
    const first = t.points[0], last = t.points[t.points.length - 1];
    const delta = Math.round((last.value - first.value) * 1000) / 1000;
    return {
      name: t.name, unit: t.unit, source: t.kind, first: { date: first.date, value: first.value }, last: { date: last.date, value: last.value },
      delta, direction: delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat', points: t.points.length, factIds: t.points.map((p) => p.factId),
    };
  });
  // 紙面の推移章は血液検査 (年 3 回の系列)。健診の系列は要約の手掛かりとして残す。
  // (順位は下の prioritizeBrief で付け直す。ここでは仮の並び)
  let bloodTrends = trends.filter((t) => t.source === 'BloodTestData').slice(0, 4);

  const aiTop = b.facts.filter((f) => f.domain === 'ai_prediction').sort((x, y) => Number(y.value) - Number(x.value)).slice(0, 5).map(item);
  const geneticTop = b.facts.filter((f) => f.domain === 'genetic').sort((x, y) => Number(y.value) - Number(x.value)).slice(0, 5).map(item);
  const lifestyle: BriefAnswer[] = b.facts.filter((f) => f.domain === 'lifestyle')
    .map((f) => ({ factId: f.factId, theme: themeOf(f.name), question: f.name, answer: String(f.value), date: f.testDate }));

  const relations: BriefRelation[] = [];
  for (const g of findingGroups) {
    for (const th of LINKS[g.system] ?? []) {
      const ans = lifestyle.filter((a) => a.theme === th);
      if (ans.length) relations.push({ system: g.system, theme: th, labFactIds: g.outOfRange.map((i) => i.factId), answerFactIds: ans.map((a) => a.factId) });
    }
  }

  const pr = prioritizeBrief({ checkupDate, keyFindings, findingGroups, goodItems, trends, aiTop: [], geneticTop: [], lifestyle, relations, chapters: [] });
  keyFindings.splice(0, keyFindings.length, ...pr.keyFindings);
  findingGroups.splice(0, findingGroups.length, ...pr.findingGroups);
  bloodTrends = rankTrends(pr, trends.filter((t) => t.source === 'BloodTestData' && t.points >= 2)).slice(0, 4);

  const ids = (xs: { factId: string }[]) => xs.map((x) => x.factId);
  const ans = (th: string) => lifestyle.filter((a) => a.theme === th);
  const groupReq = (g: BriefGroup): CoverRequirement => ({ key: `finding:${g.system}`, label: g.outOfRange.map((i) => i.name).join('・'), anyOf: ids(g.outOfRange) });
  const ansReq = (a: BriefAnswer): CoverRequirement => ({ key: `answer:${a.factId}`, label: `${a.question}: ${a.answer}`, anyOf: [a.factId] });
  const relFor = (th: string) => relations.filter((r) => r.theme === th);
  // 生活テーマの章では「関連する検査値のどれか 1 つ」に結び付ければよい (全部を無理に結び付けさせない)
  const labsFor = (th: string): CoverRequirement[] => {
    const rs = relFor(th);
    if (!rs.length) return [];
    const names = rs.map((r) => findingGroups.find((g) => g.system === r.system)!.outOfRange.map((i) => i.name).join('・'));
    return [{ key: `relation:${th}`, label: names.join(' / '), anyOf: [...new Set(rs.flatMap((r) => r.labFactIds))] }];
  };

  const chapters: ChapterBrief[] = [
    { chapter: 'summary', purpose: 'Explain what this checkup shows overall: the out-of-range groups (largest first), what is good, and the single most important next step. Relate values to interview answers or trends where it helps understanding.',
      items: [...ids(keyFindings), ...ids(goodItems), ...bloodTrends.flatMap((t) => t.factIds)],
      mustCover: [...findingGroups.map(groupReq), ...(goodItems.length ? [{ key: 'good', label: goodItems.map((i) => i.name).join('・'), anyOf: ids(goodItems) }] : [])] },
    { chapter: 'findings', purpose: 'One finding card per group in findingGroups (same order). Explain what the value means in plain words, using related values of the same system as context, and give one concrete next action. Do not present otherSource values as this checkup.',
      items: findingGroups.flatMap((g) => [...ids(g.outOfRange), ...ids(g.related), ...ids(g.otherSource)]), mustCover: findingGroups.map(groupReq) },
    { chapter: 'trends', purpose: 'Describe how each blood-test series moved (first → last, direction) and how to read it next to this checkup. Same source and same item only.',
      items: bloodTrends.flatMap((t) => t.factIds),
      mustCover: bloodTrends.map((t) => ({ key: `trend:${t.name}`, label: `${t.name} (${t.first.date}→${t.last.date})`, anyOf: t.factIds })) },
    { chapter: 'diet', purpose: 'Diet advice built on the values that relate to diet and on the diet answers: say what to keep, what to change and why, in concrete foods and habits.',
      items: [...relFor('diet').flatMap((r) => r.labFactIds), ...ids(ans('diet'))], mustCover: [...labsFor('diet'), ...ans('diet').map(ansReq)] },
    { chapter: 'exercise', purpose: 'Exercise advice that builds on what the person already does (answers) and links it to the related values.',
      items: [...relFor('exercise').flatMap((r) => r.labFactIds), ...ids(ans('exercise'))], mustCover: [...labsFor('exercise'), ...ans('exercise').map(ansReq)] },
    { chapter: 'sleep', purpose: 'Sleep advice based on the sleep answers; relate to values only where relations list it.',
      items: [...ids(ans('sleep')), ...relFor('sleep').flatMap((r) => r.labFactIds)], mustCover: ans('sleep').map(ansReq) },
    { chapter: 'alcoholSmoking', purpose: 'Alcohol and smoking: reflect the answers and connect alcohol to the related values listed in relations.',
      items: [...ids(ans('alcohol')), ...ids(ans('smoking')), ...relFor('alcohol').flatMap((r) => r.labFactIds)],
      mustCover: [...ans('alcohol').map(ansReq), ...ans('smoking').map(ansReq), ...labsFor('alcohol')] },
  ];
  if (aiTop.length) chapters.push({ chapter: 'aiPrediction', purpose: 'Explain how to read the top predictions (10-year rate, 5-year rate, relative risk) and connect the top items to this checkup where a related value exists.',
    items: ids(aiTop), mustCover: [{ key: 'ai:top', label: aiTop[0].name, anyOf: [aiTop[0].factId] }] });
  if (geneticTop.length) chapters.push({ chapter: 'genetic', purpose: 'Explain the top genetic tendencies as tendencies (not diagnoses) and what the person can watch in daily life or checkups.',
    items: ids(geneticTop), mustCover: [{ key: 'genetic:top', label: geneticTop[0].name, anyOf: [geneticTop[0].factId] }] });

  return { checkupDate, keyFindings, findingGroups, goodItems, trends, aiTop, geneticTop, lifestyle, relations, chapters };
}

/**
 * 重要所見の順位 (発注者指示 2026-12-06「外れ幅の大きさだけで並べない」)。
 *
 * 外れ幅 (割合) だけで並べると、基準範囲の狭い項目 (視力など) が腎機能・尿酸・血糖より上に来る。
 * 順位は次の手掛かりを足し合わせて決める。**病名・値・項目の並びを固定で書かない。**
 *   1. 系統に分類できる検査項目か (分類表 SYSTEMS。分類できない項目は補足扱い)
 *   2. 同じ系統に、問診の回答と一緒に見直す組み合わせ (relations) があるか = 生活習慣との結び付き
 *   3. 同じ項目・同じ系統の推移 (過去分) があるか = 経過を追える
 *   4. 同じ系統で基準範囲外の項目がいくつあるか
 *   5. 最後に外れ幅 (同点のときだけ)
 * 保存済みの brief にもそのまま掛けられる (冪等)。値・項目は 1 つも足さない・消さない。
 */
export function prioritizeBrief(br: ReportBrief): ReportBrief {
  const relSys = new Set(br.relations.map((r) => r.system));
  const trendNames = new Set(br.trends.map((t) => t.name));
  const trendSys = new Set(br.trends.map((t) => systemOf(t.name)));
  const outBySys = new Map<string, number>();
  for (const i of br.keyFindings) { const s = systemOf(i.name); outBySys.set(s, (outBySys.get(s) ?? 0) + 1); }
  const score = (i: BriefItem) => {
    const s = systemOf(i.name);
    if (s === 'other') return 0;
    return 4 + (relSys.has(s) ? 2 : 0) + (trendNames.has(i.name) ? 2 : trendSys.has(s) ? 1 : 0) + Math.min(2, (outBySys.get(s) ?? 1) - 1);
  };
  const tag = (i: BriefItem): BriefItem => { const s = systemOf(i.name); return { ...i, system: s, priority: score(i), supplementary: s === 'other' }; };
  const byPriority = (a: BriefItem, b: BriefItem) => (b.priority ?? 0) - (a.priority ?? 0) || (b.deviation ?? 0) - (a.deviation ?? 0);
  const keyFindings = br.keyFindings.map(tag).sort(byPriority);
  const findingGroups = br.findingGroups.map((g) => ({ ...g, outOfRange: g.outOfRange.map(tag).sort(byPriority) }))
    .sort((a, b) => (b.outOfRange[0]?.priority ?? 0) - (a.outOfRange[0]?.priority ?? 0)
      || (b.outOfRange[0]?.deviation ?? 0) - (a.outOfRange[0]?.deviation ?? 0));
  const goodItems = br.goodItems.map(tag);
  return { ...br, keyFindings, findingGroups, goodItems };
}

/**
 * 推移ページに載せる系列の並び。重要所見と同じ項目 → 同じ系統 → その他 の順 (同順位は元の順)。
 * 系列の中身 (日付・値) は触らない。検査種別・点数の絞り込みは呼び出し側。
 */
export function rankTrends<T extends { name: string }>(br: Pick<ReportBrief, 'keyFindings'>, list: T[]): T[] {
  const key = br.keyFindings.filter((i) => !i.supplementary && systemOf(i.name) !== 'other');
  const names = key.map((i) => i.name);
  const systems = key.map((i) => systemOf(i.name));
  const rank = (t: T) => {
    const a = names.indexOf(t.name);
    if (a >= 0) return a;
    const b = systems.indexOf(systemOf(t.name));
    return b >= 0 ? 100 + b : 1000;
  };
  return list.map((t, i) => ({ t, i })).sort((x, y) => rank(x.t) - rank(y.t) || x.i - y.i).map(({ t }) => t);
}

/** LLM へ渡す形 (章ごと)。 */
export function briefForLlm(br: ReportBrief) {
  return {
    checkup_date: br.checkupDate,
    key_findings: br.keyFindings,
    finding_groups: br.findingGroups,
    good_items: br.goodItems,
    trends: br.trends,
    ai_top: br.aiTop,
    genetic_top: br.geneticTop,
    lifestyle_by_theme: br.lifestyle,
    relations: br.relations,
    chapters: br.chapters.map((c) => ({ chapter: c.chapter, purpose: c.purpose, items: c.items, must_cover: c.mustCover.map((r) => ({ label: r.label, any_of: r.anyOf })) })),
  };
}
