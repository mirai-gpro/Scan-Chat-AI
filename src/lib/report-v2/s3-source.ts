/**
 * S3 の 2 プレフィックス全体を `ReportSource` として読む。**サーバ側ジョブ専用・読み取りのみ。**
 *
 * - 鍵は Vercel の環境変数 (`src/lib/s3.ts` の `getS3Config`) にだけある。作業 PC に置かない。
 * - 列挙は `ListObjectsV2` のページング全件 (`listObjects`)。**日付で絞らない。**
 * - 組み立てられるのは `prefixesFor(uid)` の 2 つだけ。`elith-intake.ts` の下り専用の制限は緩めない
 *   (あちらはこのモジュールを使わない)。
 * - 書き込み系 (put / delete / copy) は import もしない。
 */
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { listObjects, getS3Config, makeS3Client } from '../s3';
import type { ReportSource, SourceObject } from './source';
import { prefixesFor, isSafeRelativeKey } from './source';
import type { SourceSide } from './types';

export class S3Source implements ReportSource {
  readonly label: string;
  private prefixes: Record<SourceSide, string>;

  constructor(uid: string) {
    this.prefixes = prefixesFor(uid);
    this.label = `s3:${this.prefixes.output} + ${this.prefixes.input}`;
  }

  async list(): Promise<SourceObject[]> {
    const out: SourceObject[] = [];
    for (const side of ['output', 'input'] as SourceSide[]) {
      const prefix = this.prefixes[side];
      for (const o of await listObjects(prefix)) {
        if (!o.key.startsWith(prefix)) continue; // 念のため
        const rel = o.key.slice(prefix.length);
        if (!isSafeRelativeKey(rel)) continue;
        out.push({ side, relativeKey: rel, size: o.size });
      }
    }
    return out;
  }

  async read(side: SourceSide, relativeKey: string): Promise<Uint8Array> {
    if (!isSafeRelativeKey(relativeKey)) throw new Error('unsafe key');
    // バイト列のまま取る (台帳の SHA-256 を JSON 以外でも正しくするため)。
    const cfg = getS3Config();
    if (!cfg) throw new Error('S3 is not configured');
    const res = await makeS3Client(cfg).send(
      new GetObjectCommand({ Bucket: cfg.bucket, Key: this.prefixes[side] + relativeKey }),
    );
    const body = res.Body as { transformToByteArray?: () => Promise<Uint8Array> } | undefined;
    if (!body?.transformToByteArray) throw new Error('unexpected S3 body type');
    return body.transformToByteArray();
  }
}
