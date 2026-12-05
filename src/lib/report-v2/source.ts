/**
 * V2 の入力元。**取得範囲は 2 プレフィックスの全体** (日付で絞らない)。
 *
 *   受領: output/user/<uid>/   (Elith → 当社)
 *   納品: user/<uid>/          (当社 → Elith)
 *
 * 実装は 2 つ:
 *   - `DirSource`  … 固定スナップショット (ZIP を **Git の外** に展開したもの) を読む
 *   - `S3Source`   … `s3-source.ts` (サーバ側ジョブ専用。鍵は Vercel にだけある)
 * どちらも同じ `ReportSource` を満たすので、後段は取得元を知らない。
 */
import type { SourceSide } from './types';

export interface SourceObject { side: SourceSide; relativeKey: string; size: number }

export interface ReportSource {
  readonly label: string;
  list(): Promise<SourceObject[]>;
  read(side: SourceSide, relativeKey: string): Promise<Uint8Array>;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function assertUid(uid: string): string {
  if (!UUID_RE.test(uid)) throw new Error('invalid uid');
  return uid.toLowerCase();
}

/** S3 上の 2 プレフィックス。**この 2 つ以外は組み立てられない。** */
export function prefixesFor(uid: string): Record<SourceSide, string> {
  const u = assertUid(uid);
  return { output: `output/user/${u}/`, input: `user/${u}/` };
}

/** 相対キーに `..` や絶対パスが混ざっていないか。 */
export function isSafeRelativeKey(k: string): boolean {
  return k.length > 0 && !k.startsWith('/') && !k.split('/').some((p) => p === '..' || p === '');
}
