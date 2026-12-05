/**
 * V2 の **合成** 固定スナップショットをディスクへ書き出す (値はすべて作り物・実在の人物と無関係)。
 * 中身の正は `src/lib/report-v2/synthetic-fixture.ts` (サーバ側の実 Gemini 検証と同じものを使う)。
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildSyntheticFiles, SYN_UID } from '../../src/lib/report-v2/synthetic-fixture';

export { SYN_UID };

export function writeSyntheticSnapshot(root: string): string {
  const base = join(root, 'wellfort-download');
  for (const f of buildSyntheticFiles()) {
    const p = join(base, f.side, ...f.relativeKey.split('/'));
    mkdirSync(join(p, '..'), { recursive: true });
    writeFileSync(p, JSON.stringify(f.json, null, 2));
  }
  return base;
}
