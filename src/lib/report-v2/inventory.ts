/**
 * 全件台帳 (Stage A)。**取得した全オブジェクトを 1 件も落とさず 1 行ずつ記録する。**
 * 選定 (Stage B) はこの後で行い、ここでは何も捨てない。
 *
 * - フォルダ日付 (`date/<YYYY_MM_DD>/`) と JSON 内部の `test_date` は **別の欄**に持つ
 *   (遺伝子・問診はフォルダ日と医学的日付が一致しない実例がある)。
 * - JSON 以外のファイルも行を作る (kind = `non_json`)。
 */
import { createHash } from 'node:crypto';
import type { ReportSource } from './source';
import type { InventoryEntry } from './types';

const DATE_DIR_RE = /(?:^|\/)date\/(\d{4}_\d{2}_\d{2})\//;
const INPUT_NAME_RE = /^([A-Za-z]+)_date_\d{4}_\d{2}_\d{2}_user_[^/]+\.json$/;

export interface LoadedFile { entry: InventoryEntry; json: unknown | null }

export interface Inventory {
  sourceLabel: string;
  files: LoadedFile[];
}

function sha256(b: Uint8Array): string {
  return createHash('sha256').update(b).digest('hex');
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

export async function buildInventory(source: ReportSource): Promise<Inventory> {
  const objs = await source.list();
  const files: LoadedFile[] = [];
  for (const o of objs) {
    const bytes = await source.read(o.side, o.relativeKey);
    const folderDate = o.relativeKey.match(DATE_DIR_RE)?.[1] ?? null;
    const base = o.relativeKey.split('/').pop() ?? o.relativeKey;
    let json: unknown | null = null;
    let parseError: string | null = null;
    if (base.toLowerCase().endsWith('.json')) {
      try { json = JSON.parse(new TextDecoder('utf-8').decode(bytes)); }
      catch (e) { parseError = e instanceof Error ? e.message.slice(0, 120) : 'parse_error'; }
    }
    const obj = json && typeof json === 'object' && !Array.isArray(json) ? (json as Record<string, unknown>) : null;
    let kind: string;
    if (!base.toLowerCase().endsWith('.json')) kind = 'non_json';
    else if (o.side === 'output') kind = base.replace(/\.json$/i, '');
    else kind = str(obj?.format_id) ?? base.match(INPUT_NAME_RE)?.[1] ?? 'unknown';
    files.push({
      json,
      entry: {
        side: o.side,
        relativeKey: o.relativeKey,
        size: bytes.byteLength,
        sha256: sha256(bytes),
        folderDate,
        kind,
        internalTestDate: str(obj?.test_date),
        clientId: str(obj?.client_id),
        innerKind: str(obj?.kind),
        parseError,
      },
    });
  }
  return { sourceLabel: source.label, files };
}

/** 台帳だけ (生データを含まない) を取り出す。管理画面・ログにはこちらを使う。 */
export function inventoryEntries(inv: Inventory): InventoryEntry[] {
  return inv.files.map((f) => f.entry);
}
