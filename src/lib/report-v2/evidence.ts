/**
 * Evidence Bundle の組立。**事実はここで確定し、以降は参照されるだけ。**
 *
 * - 値は入力 JSON から取るだけ。補正・推定・丸め直しをしない。
 * - 同じ病名に別の値 (AI 予測・遺伝子) は **どちらも採らず** `needs_review` にし、その病名だけを
 *   ランキングから外す (他の項目は止めない)。
 * - 時系列は「同じ種別・同じ項目名・同じ単位・日付が 2 つ以上」の系列だけ。健診と血液は混ぜない。
 */
import { extractElithSource } from './elith-fulltext';
import type { Inventory, LoadedFile } from './inventory';
import type { Selection } from './selection';
import type {
  EvidenceBundle, Fact, ElithSection, Reference, ReviewFlag, TrendSeries, InventoryEntry,
} from './types';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const num = (v: unknown): number | null => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') {
    const m = v.replace(/,/g, '').match(/^\s*([-+]?\d+(?:\.\d+)?)\s*(?:%|倍)?\s*$/);
    if (m) return Number(m[1]);
  }
  return null;
};
const isoDate = (v: string | null): string | null => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
const folderToIso = (d: string | null) => (d ? d.replace(/_/g, '-') : null);

class FactStore {
  facts: Fact[] = [];
  private seq = new Map<string, number>();
  add(f: Omit<Fact, 'factId'>, prefix: string): Fact {
    const n = (this.seq.get(prefix) ?? 0) + 1;
    this.seq.set(prefix, n);
    const fact = { ...f, factId: `${prefix}-${String(n).padStart(3, '0')}` };
    this.facts.push(fact);
    return fact;
  }
}


/** ウェルネス年齢の事実の項目名 (事実の識別に使う)。 */
export const HEALTH_AGE_NAMES = { wellness: 'ウェルネス年齢', actual: '実年齢' } as const;

function base(file: LoadedFile, gen: string | null) {
  return { sourceSide: file.entry.side, sourceKey: file.entry.relativeKey, sha256: file.entry.sha256, sourceGeneration: gen };
}

function dataOf(file: LoadedFile | undefined): Obj | null {
  const j = file?.json;
  return isObj(j) && isObj(j.data) ? (j.data as Obj) : null;
}

function measurementFacts(store: FactStore, file: LoadedFile, prefix: string, gen: string | null) {
  const data = dataOf(file);
  const ms = Array.isArray(data?.measurements) ? (data!.measurements as unknown[]) : [];
  const testDate = isoDate(file.entry.internalTestDate);
  for (const m of ms) {
    if (!isObj(m)) continue;
    const name = str(m.name);
    if (!name) continue;
    const vNum = num(m.value_num) ?? num(m.value);
    const value = vNum ?? str(m.value);
    if (value === null) continue;
    store.add({
      domain: 'lab', name, value, unit: str(m.unit) ?? undefined,
      refLow: num(m.ref_low), refHigh: num(m.ref_high), flag: str(m.flag),
      testDate: testDate ?? folderToIso(file.entry.folderDate),
      dateOrigin: testDate ? 'internal_test_date' : 'folder_date',
      attrs: { format: file.entry.kind },
      ...base(file, gen),
    }, prefix);
  }
}

/** 同名・別値を検出。返り値 = 採ってよい名前の集合。 */
function conflictFree<T>(items: { name: string; key: string; v: T }[], flags: ReviewFlag[], scope: string, label: string) {
  const byName = new Map<string, Set<string>>();
  for (const it of items) (byName.get(it.name) ?? byName.set(it.name, new Set()).get(it.name)!).add(it.key);
  const ok = new Set<string>();
  for (const [name, keys] of byName) {
    if (keys.size > 1) {
      flags.push({
        code: `${scope}_duplicate_conflict`,
        message: `${label}「${name}」に異なる値が ${keys.size} 通りあります。採用規則が未確定のため掲載を保留します`,
        scope: `${scope}:${name}`,
      });
    } else ok.add(name);
  }
  return ok;
}

const GENETIC_NAME_KEYS = ['name', '項目名', '疾患名', '項目', 'disease'];
const GENETIC_RATIO_KEYS = ['倍率', 'リスク倍率', '相対リスク', '発症リスク倍率', 'score', 'ratio'];
const GENETIC_CAT_KEYS = ['category', 'カテゴリ', 'section'];
const GENETIC_INC_KEYS = ['発症率', 'incidence'];
const pick = (o: Obj, keys: string[]) => { for (const k of keys) if (o[k] !== undefined && o[k] !== null && o[k] !== '') return o[k]; return null; };

/**
 * `references` 本文から資料名と URL を取る。**作らない・補わない・並べ替えない。**
 * Elith の受領形式は 2 通りある:
 *   1. 厚生労働省「A」 https://…              (資料名と URL が同じ行)
 *   1. 参照した公的情報源：厚生労働省「A」     (資料名の行)
 *      公式参照URL：https://…                  (続く行の URL = 直前の番号付き資料の URL)
 * 内部の管理情報 (S3 のパス・納品/受領 JSON のファイル名) は顧客向けの一覧に入れない。
 */
const INTERNAL = /s3:\/\/|\boutput\/user\/|\buser\/[0-9a-f-]{8,}|\.json\b|amazonaws\.com|納品JSON|受領JSON/i;
export function parseReferences(text: string): Reference[] {
  const out: Reference[] = [];
  let cur: Reference | null = null;
  const urlOf = (s: string) => s.match(/https?:\/\/[^\s)）」』>"'、，,]+/)?.[0]?.replace(/[。.]+$/, '') ?? null;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const m = line.match(/^(?:[0-9０-９]+\s*[.)．、）]|[-*・])\s*(.+)$/);
    if (m) {
      let body = m[1];
      const url = urlOf(body);
      if (url) body = body.replace(url, '');
      body = body.replace(/^参照した公的情報源[：:]\s*/, '').replace(/公式参照URL[：:]?\s*$/i, '').replace(/[（(]\s*[)）]/g, '').replace(/[\s:：、,]+$/, '').trim();
      cur = null;
      if (!body || INTERNAL.test(body) || (url && INTERNAL.test(url))) continue;
      cur = { title: body, url };
      out.push(cur);
      continue;
    }
    // 番号の無い行: 直前の資料にまだ URL が無ければ、その行の URL をその資料の URL とする
    const url = urlOf(line);
    if (cur && !cur.url && url && !INTERNAL.test(url) && /^(?:公式)?(?:参照)?URL|^https?:\/\//i.test(line)) cur.url = url;
  }
  return out;
}

export interface BundleOptions { uid: string; mode: 'reproduce' | 'normal'; synthetic: boolean }

export function buildEvidenceBundle(inv: Inventory, sel: Selection, opt: BundleOptions): EvidenceBundle {
  const store = new FactStore();
  const flags: ReviewFlag[] = [...sel.flags];
  const gen = sel.generation;

  // ── 受領本文 ──
  const reportFile = sel.receivedFiles.find((f) => f.entry.kind === 'report_text');
  const report = isObj(reportFile?.json) ? (reportFile!.json as Obj) : null;
  const elithSections: ElithSection[] = [];
  let references: Reference[] = [];
  let elithHealthAge: number | null = null;
  if (report) {
    elithHealthAge = num(report.health_age);
    for (const [key, v] of Object.entries(report)) {
      if (!isObj(v)) continue;
      const text = str(v.text);
      if (!text) continue;
      elithSections.push({ key, sectionName: str(v.section_name) ?? key, text });
      if (key === 'references') references = parseReferences(text);
    }
  } else if (gen) {
    flags.push({ code: 'report_text_missing', message: '選定世代に本文がありません', scope: 'report' });
  }

  // ── 今回の健診・ウェルネス年齢 ──
  if (sel.current.HealthCheckupData) measurementFacts(store, sel.current.HealthCheckupData, 'hc', null);
  else flags.push({ code: 'checkup_missing', message: '今回の健診データがありません', scope: 'checkup' });

  const ha = dataOf(sel.current.HealthAgeData);
  if (ha && sel.current.HealthAgeData) {
    const f = sel.current.HealthAgeData;
    const td = isoDate(f.entry.internalTestDate);
    const common = { domain: 'health_age' as const, testDate: td, dateOrigin: 'internal_test_date' as const, ...base(f, null) };
    const wa = num(ha.health_age);
    const aa = num(ha.actual_age);
    if (wa !== null) store.add({ ...common, name: HEALTH_AGE_NAMES.wellness, value: wa, unit: '歳' }, 'ha');
    if (aa !== null) store.add({ ...common, name: HEALTH_AGE_NAMES.actual, value: aa, unit: '歳' }, 'ha');
    if (wa !== null && elithHealthAge !== null && Math.abs(wa - elithHealthAge) > 0.05) {
      flags.push({ code: 'wellness_age_mismatch', message: `ウェルネス年齢が納品 (${wa}) と受領 (${elithHealthAge}) で一致しません`, scope: 'cover' });
    }
  }

  // ── AI 疾病予測 ──
  const aiFile = sel.current.Other;
  const aiItems = Array.isArray(dataOf(aiFile)?.items) ? (dataOf(aiFile)!.items as unknown[]).filter(isObj) : [];
  if (aiFile && aiItems.length) {
    const parsed = aiItems.map((it) => ({
      name: str(it['項目名']) ?? '',
      five: str(it['5年発症率']) ?? (num(it['5年発症率']) !== null ? String(it['5年発症率']) : null),
      ten: num(it['10年発症率']),
      tenRaw: it['10年発症率'],
      rr: num(it['相対リスク比']),
    })).filter((p) => p.name && p.ten !== null);
    const ok = conflictFree(parsed.map((p) => ({ name: p.name, key: `${p.five}|${p.ten}|${p.rr}`, v: p })), flags, 'ai_prediction', 'AI疾病予測');
    const td = isoDate(aiFile.entry.internalTestDate);
    const seen = new Set<string>();
    for (const p of parsed) {
      if (!ok.has(p.name) || seen.has(p.name)) continue;
      seen.add(p.name);
      store.add({
        domain: 'ai_prediction', name: p.name, value: p.ten!, unit: '%',
        testDate: td, dateOrigin: td ? 'internal_test_date' : 'folder_date',
        attrs: { five_year: p.five, relative_risk: p.rr },
        ...base(aiFile, null),
      }, 'ai');
    }
  }

  // ── 遺伝子 ──
  const gFile = sel.current.GeneticTestResultData;
  const gItems = Array.isArray(dataOf(gFile)?.items) ? (dataOf(gFile)!.items as unknown[]).filter(isObj) : [];
  if (gFile && gItems.length) {
    const parsed = gItems.map((it) => ({
      name: str(pick(it, GENETIC_NAME_KEYS)) ?? '',
      ratio: num(pick(it, GENETIC_RATIO_KEYS)),
      category: str(pick(it, GENETIC_CAT_KEYS)),
      incidence: (() => { const v = pick(it, GENETIC_INC_KEYS); return v === null ? null : String(v); })(),
    })).filter((p) => p.name && p.ratio !== null);
    // Genoplan provides both risk summaries and a separate category-tagged
    // disease ranking. The approved report ranks ONLY category-tagged rows:
    // summary factors such as "遺伝的要因" must not enter the Top 5.
    // When the source has no categorized rows, retain the legacy format.
    const categorized = parsed.filter(p => p.category);
    const preferred = categorized.length ? categorized : parsed;
    const ok = conflictFree(preferred.map((p) => ({ name: p.name, key: String(p.ratio), v: p })), flags, 'genetic', '遺伝子検査');
    const td = isoDate(gFile.entry.internalTestDate);
    const seen = new Set<string>();
    for (const p of preferred) {
      if (!ok.has(p.name) || seen.has(p.name)) continue;
      seen.add(p.name);
      store.add({
        domain: 'genetic', name: p.name, value: p.ratio!, unit: '倍',
        testDate: td, dateOrigin: td ? 'internal_test_date' : 'folder_date',
        attrs: { category: p.category, incidence: p.incidence },
        ...base(gFile, null),
      }, 'gn');
    }
    if (gItems.length && !parsed.length) {
      flags.push({ code: 'genetic_unrecognized', message: '遺伝子検査の項目形式を認識できません (掲載保留)', scope: 'genetic' });
    }
  }

  // ── 問診 ──
  const lFile = sel.current.LifestyleQuestionnaireData;
  const answers = Array.isArray(dataOf(lFile)?.answers) ? (dataOf(lFile)!.answers as unknown[]).filter(isObj) : [];
  if (lFile) {
    const td = isoDate(lFile.entry.internalTestDate);
    for (const a of answers) {
      const q = str(a.question);
      const label = str(a.answer_label) ?? (Array.isArray(a.answer) ? a.answer.join('、') : str(a.answer));
      if (!q || !label) continue;
      store.add({
        domain: 'lifestyle', name: q, value: label,
        testDate: td, dateOrigin: td ? 'answer_date' : 'folder_date',
        attrs: { question_id: str(a.id), section: str(a.section_title) },
        ...base(lFile, null),
      }, 'ls');
    }
  }

  // ── 過去分 (時系列) ──
  for (const h of sel.history) {
    if (h.entry.kind === 'BloodTestData' || h.entry.kind === 'HealthCheckupData') measurementFacts(store, h, 'hx', null);
  }
  const trends = buildTrends(store.facts);

  return {
    uid: opt.uid, mode: opt.mode, selectedGeneration: gen,
    facts: store.facts, elithSections, elithSource: report ? extractElithSource(report) : undefined, elithHealthAge, references, trends,
    inventory: inv.files.map((f) => f.entry) as InventoryEntry[],
    manifest: sel.manifest, flags, synthetic: opt.synthetic,
  };
}

/** 同じ種別・項目名・単位で、日付違いの数値が 2 つ以上ある系列だけ。 */
export function buildTrends(facts: Fact[]): TrendSeries[] {
  const groups = new Map<string, TrendSeries>();
  for (const f of facts) {
    if (f.domain !== 'lab' || typeof f.value !== 'number' || !f.testDate) continue;
    const kind = String(f.attrs?.format ?? '');
    const key = `${kind}|${f.name}|${f.unit ?? ''}`;
    const g = groups.get(key) ?? groups.set(key, { name: f.name, unit: f.unit ?? '', kind, points: [] }).get(key)!;
    if (!g.points.some((p) => p.date === f.testDate)) g.points.push({ date: f.testDate, value: f.value, factId: f.factId });
  }
  return [...groups.values()]
    .filter((g) => g.points.length >= 2)
    .map((g) => ({ ...g, points: g.points.sort((a, b) => a.date.localeCompare(b.date)) }));
}
