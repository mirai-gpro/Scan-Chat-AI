/**
 * 保存済みの V2 報告書を「組版だけ」作り直す (2026-12-06・発注者指示: 日本語書体の修正と参考資料の全件反映)。
 *
 * - **文章 (Gemini)・写真 (OpenAI)・グラフは作り直さない。** `document` に保存されたものをそのまま使う。
 * - 参考資料だけは、その行が選んだ世代の受領 `report_text.json` → `references.text` から
 *   `parseReferences` で取り直す (LLM は通さない・別の世代を混ぜない)。読めなければ保存済みのまま。
 * - `document.renderVersion` が `RENDER_VERSION` と違う行だけが対象。1 回の起動で数件ずつ。
 */
import { parseReferences } from './evidence';
import { extractElithSource, fullTextGate, type ElithSource } from './elith-fulltext';
import { renderReportV2, RENDER_VERSION } from './render';
import { usableSelection, type ElithSelection } from './elith-select';
import type { ElithTextSection } from './elith-fulltext';
import type { ReportSource } from './source';
import type { ReportV2Document, Reference } from './types';

type Db = { from: (t: string) => any };
type Row = { id: string; diagnostic_user_id: string; source_key: string; status: string; selected_generation: string | null;
  document: (ReportV2Document & { renderVersion?: string }) | null; generation: Record<string, unknown> | null; updated_at: string };

/** 受領 report_text.json (その世代の 1 ファイルだけ) から参考資料を取る。無ければ null。 */
export async function referencesFromSource(src: ReportSource, generation: string): Promise<Reference[] | null> {
  if (!/^\d{4}_\d{2}_\d{2}$/.test(generation)) return null;
  try {
    const raw = JSON.parse(new TextDecoder().decode(await src.read('output', `date/${generation}/report_text.json`))) as { references?: { text?: unknown } };
    const text = raw?.references?.text;
    return typeof text === 'string' && text.trim() ? parseReferences(text) : null;
  } catch { return null; }
}

/** 受領 report_text.json (その世代の 1 ファイルだけ) の顧客向け原稿。読めなければ null。 */
export async function elithSourceFromSource(src: ReportSource, generation: string): Promise<ElithSource | null> {
  if (!/^\d{4}_\d{2}_\d{2}$/.test(generation)) return null;
  try {
    const raw = JSON.parse(new TextDecoder().decode(await src.read('output', `date/${generation}/report_text.json`)));
    const s = extractElithSource(raw);
    return s.sections.length ? s : null;
  } catch { return null; }
}

/** 受領を読めなかった理由 (コードだけ。原稿の文は返さない): 世代なし・読み先なし・S3 の読み出し失敗・JSON でない・原稿の章なし */
async function unreadableReason(src: ReportSource | null, gen: string | null | undefined): Promise<string> {
  if (!gen) return 'no_generation';
  if (!/^\d{4}_\d{2}_\d{2}$/.test(gen)) return 'bad_generation';
  if (!src) return 'no_source';
  let bytes: Uint8Array;
  try { bytes = await src.read('output', `date/${gen}/report_text.json`); } catch (e) { return `read_error:${String((e as { name?: string })?.name ?? 'error').toLowerCase()}`; }
  let raw: unknown;
  try { raw = JSON.parse(new TextDecoder().decode(bytes)); } catch { return 'not_json'; }
  return extractElithSource(raw).sections.length ? 'unknown' : 'no_sections';
}

/** 試し始めの印を外した generation (作り直せた・失敗を記録した行には印を残さない) */
function withoutTry(g: Record<string, unknown> | null): Record<string, unknown> {
  const { rerenderTry: _t, ...rest } = g ?? {};
  return rest;
}

/** 作り直しの途中で止まった行を次に試すまでの間 */
export const RETRY_AFTER_MS = 30 * 60 * 1000;

export interface RerenderResult { id: string; sourceKey: string; status: 'rerendered' | 'failed' | 'lost' | 'source_unreadable' | 'select_pending'; references?: number; fullText?: Record<string, unknown>; refsFrom?: 'source' | 'kept'; error?: string }

/**
 * 保存済みの行の受領をどこから読むか。改訂版 (`revised:<版>:<元の source_key>`) は元の source_key で判断する
 * (2026-12-09 実障害: revised: を読めず、改訂済みの報告書が全文掲載へ作り直されなかった)。
 */
export function storedSourceKind(sourceKey: string): 'synthetic' | 's3' | null {
  let k = sourceKey;
  while (/^revised:[^:]+:/.test(k)) k = k.replace(/^revised:[^:]+:/, '');
  if (k.startsWith('synthetic:')) return 'synthetic';
  if (k.startsWith('output/user/') || k.startsWith('reproduce:')) return 's3';
  return null;
}

/** 記録用の行の種類 (uid を含まない) */
export function traceKind(sourceKey: string): string {
  const k = sourceKey.startsWith('revised:') ? 'revised:' + sourceKey.split(':')[1] : sourceKey.startsWith('output/') ? 'normal' : sourceKey.split(':')[0];
  return k.slice(0, 60);
}

export async function rerenderStored(db: Db, opts: {
  sourceFor: (row: Row) => Promise<ReportSource | null>; limit?: number; budgetMs?: number;
  /** Elith 原文から LLM に文番号を選ばせる (2026-12-10)。原稿に合う選択が無い行だけ呼ぶ。無ければ選択なしで組む (検証用) */
  select?: (sections: ElithTextSection[]) => Promise<ElithSelection>;
  /** 進み具合の記録 (2026-12-10: 作り直しが止まった原因を外から見るため)。行の種類・段階・時間・エラーコードだけ (uid・本文は渡さない) */
  trace?: (e: { ev: string; kind?: string; ms?: number; n?: number; error?: string }) => Promise<void> | void;
}): Promise<RerenderResult[]> {
  const t0 = Date.now();
  const tr = async (e: { ev: string; kind?: string; n?: number; error?: string }) => { try { await opts.trace?.({ ...e, ms: Date.now() - t0 }); } catch { /* 記録の失敗で作り直しを止めない */ } };
  // 先に版だけを見る (document には写真が埋め込まれていて重いので、作り直す行だけを 1 件ずつ読む)
  const { data, error } = await db.from('report_v2_versions')
    .select('id,status,rv:document->>renderVersion,fv:generation->rerenderFail->>render_version,fc:generation->rerenderFail->>code,fx:generation->rerenderFail->>v,tv:generation->rerenderTry->>render_version,ta:generation->rerenderTry->>at')
    .in('status', ['ready', 'needs_review']).not('document', 'is', null)
    .not('source_key', 'like', 'image-probe:%') // 画像の疎通確認の記録 (報告書ではない)
    .order('updated_at', { ascending: false }).limit(1000);
  if (error || !Array.isArray(data)) { await tr({ ev: 'candidates_failed', error: String(error?.message ?? error ?? 'not_array').slice(0, 120) }); return []; }
  // 受領を読めない行・作り直せない行は版を上げないので次の起動でも先頭に残る。そこで止まると後ろの行が
  // 永久に作り直されない (2026-12-09 実障害 2 回目: 試行を limit の 4 倍・候補を最新 50 行に絞っていたため、
  // 作り直せない行が先頭を埋めると古い報告書へ届かなかった)。→ 候補は全行 (版だけの軽い問い合わせ)・
  // 試行の上限は件数でなく時間 (budgetMs) で切り、作り直せた件数が limit に達するまで後ろの候補へ進む。
  const limit = opts.limit ?? 3;
  const deadline = Date.now() + (opts.budgetMs ?? 120_000);
  // 同じ版で作り直せなかった行 (受領を読めない・組版が止まった) は記録済みなので繰り返さない (次の版の配備でまた試す)
  // (理由のコードが空の記録は理由を取り直すためにもう一度試す)
  // (記録の形が古い v<2 の行は、小見出し名を取り直すためにもう一度試す)
  // 作り直しの途中で止まった行 (起動ごと落ちて失敗の記録も残せなかった行) は、試し始めの印から RETRY_AFTER_MS の間は飛ばす
  // (2026-12-09 実障害 3 回目: 先頭の 1 行で毎回止まり、後ろの報告書へ永久に届かなかった)。時間が経てばまた試す。
  const now0 = Date.now();
  const ids = (data as { id: string; rv: string | null; fv?: string | null; fc?: string | null; fx?: string | null; tv?: string | null; ta?: string | null }[])
    .filter((r) => r.rv !== RENDER_VERSION && !(r.fv === RENDER_VERSION && r.fc && r.fx === '2'))
    .filter((r) => !(r.tv === RENDER_VERSION && r.ta && now0 - Date.parse(r.ta) < RETRY_AFTER_MS))
    .map((r) => r.id);
  await tr({ ev: 'candidates', n: ids.length });
  /** 作り直せなかった理由を行に記録する (document・html・status・updated_at は変えない)。理由はコードと章キーだけ (原稿の文は入れない) */
  const markFail = async (row: Row, status: string, error?: string) => {
    const code = error ? error.split(':').slice(0, 2).join(':').toLowerCase().replace(/[^a-z_:]/g, '').slice(0, 60) : '';
    // 対応表に無い小見出しで止まった回だけ、その小見出しの名前 (最大 40 字・本文ではない) を残す (2026-12-09 発注者承認: 対応表へ足すため)
    const heading = error && /^elith_(unknown_heading|heading_out_of_order):/.test(error) ? error.split(':').slice(2).join(':').slice(0, 40) : undefined;
    await db.from('report_v2_versions').update({ generation: { ...withoutTry(row.generation), rerenderFail: { v: '2', render_version: RENDER_VERSION, status, code, ...(heading ? { heading } : {}), at: new Date().toISOString() } } })
      .eq('id', row.id).eq('updated_at', row.updated_at).then(() => undefined, () => undefined);
  };
  const out: RerenderResult[] = [];
  for (const id of ids) {
    if (out.filter((r) => r.status === 'rerendered').length >= limit || Date.now() > deadline) { await tr({ ev: 'stop', n: out.length }); break; }
    const one = await db.from('report_v2_versions').select('id,diagnostic_user_id,source_key,status,selected_generation,document,generation,updated_at').eq('id', id).maybeSingle();
    if (!one.data?.document) { await tr({ ev: 'load_failed', error: String(one.error?.message ?? 'no_document').slice(0, 120) }); continue; }
    const row = one.data as Row;
    const kind = traceKind(row.source_key);
    await tr({ ev: 'loaded', kind });
    // 試し始めの印 (document・html・status・updated_at は変えない)。最後まで進めば下の更新で generation ごと置き換わって消える。
    await db.from('report_v2_versions').update({ generation: { ...(row.generation ?? {}), rerenderTry: { render_version: RENDER_VERSION, at: new Date().toISOString() } } })
      .eq('id', row.id).eq('updated_at', row.updated_at).then(() => undefined, () => undefined);
    try {
      const doc = row.document!;
      const gen = doc.selectedGeneration ?? row.selected_generation;
      const src = gen ? await opts.sourceFor(row).catch(() => null) : null;
      const refs = src && gen ? await referencesFromSource(src, gen) : null;
      if (refs) doc.references = refs;
      // Elith 受領原稿の全文 (2026-12-09 P0)。読めない回は書き換えない (版も上げない = 次の起動でやり直す)。
      const es = src && gen ? await elithSourceFromSource(src, gen) : null;
      if (!es && !doc.elithText?.length) {
        out.push({ id: row.id, sourceKey: row.source_key, status: 'source_unreadable' });
        await markFail(row, 'source_unreadable', await unreadableReason(src, gen));
        continue;
      }
      if (es) { doc.elithText = es.sections; doc.elithUndisplayedKeys = es.otherKeys; doc.elithHealthAge = es.healthAge; }
      // 選ぶ欄・強調・表紙のテーマ・次の行動の選択 (2026-12-10)。LLM が落ちた回は版を上げず、試し始めの印を残して
      // RETRY_AFTER_MS 後にやり直す (失敗として記録しない = Gemini の一時的な不調で永久に選択なしにしない)
      if (opts.select && !doc.legacyLlmLayout && doc.elithText?.length && !usableSelection(doc.elithSelection, doc.elithText)) {
        try { doc.elithSelection = await opts.select(doc.elithText); await tr({ ev: 'selected', kind }); }
        catch (e) {
          await tr({ ev: 'select_failed', kind, error: String(e instanceof Error ? e.message : e).slice(0, 120) });
          out.push({ id: row.id, sourceKey: row.source_key, status: 'select_pending', error: String(e instanceof Error ? e.message : e).slice(0, 120) });
          continue;
        }
      }
      doc.renderVersion = RENDER_VERSION;
      const html = renderReportV2(doc, { wellfortLogo: '/wellfort_logo.png', welltectLogo: '/welltect_logo.png' });
      const gate = fullTextGate(doc, html);
      const now = new Date().toISOString();
      const rr = [...(((row.generation as { rerenders?: unknown[] } | null)?.rerenders) ?? []),
        { at: now, render_version: RENDER_VERSION, references: doc.references.length, refs_from: refs ? 'source' : 'kept', elith_fulltext: gate.summary }].slice(-10);
      // 【2026-12-09 停止・発注者承認】全文照合の結果は記録だけ。公開状態 (status) は変えない。
      const status = row.status;
      const upd = await db.from('report_v2_versions').update({ html, document: doc, status, generation: { ...withoutTry(row.generation), rerenders: rr, elithFullText: gate.summary }, updated_at: now })
        .eq('id', row.id).eq('updated_at', row.updated_at).select('id').maybeSingle();
      if (upd.error) throw new Error(String(upd.error.message ?? upd.error).slice(0, 200));
      await tr({ ev: upd.data ? 'rerendered' : 'lost', kind });
      out.push(upd.data ? { id: row.id, sourceKey: row.source_key, status: 'rerendered', references: doc.references.length, refsFrom: refs ? 'source' : 'kept', fullText: gate.summary }
        : { id: row.id, sourceKey: row.source_key, status: 'lost' });
    } catch (e) {
      const msg = String(e instanceof Error ? e.message : e).slice(0, 200);
      out.push({ id: row.id, sourceKey: row.source_key, status: 'failed', error: msg });
      await tr({ ev: 'failed', kind, error: msg.slice(0, 120) });
      await markFail(row, 'failed', msg);
    }
  }
  return out;
}
