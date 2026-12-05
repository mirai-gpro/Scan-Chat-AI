/**
 * 固定スナップショット (ZIP を Git の外に展開したもの) を `ReportSource` として読む。
 *
 * 受け付けるレイアウト (CloudShell の取得コマンドと同じ):
 *   <root>/output/...   … 受領 (output/user/<uid>/ の中身)
 *   <root>/input/...    … 納品 (user/<uid>/ の中身)
 * `wellfort-download/` が 1 段挟まっていても自動で降りる。
 *
 * **開発・管理者の隔離環境専用。** Vercel の関数からは使わない (サーバは `S3Source`)。
 */
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import type { ReportSource, SourceObject } from './source';
import { isSafeRelativeKey } from './source';
import type { SourceSide } from './types';

function walk(dir: string, out: string[]) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (st.isFile()) out.push(p);
  }
}

export class DirSource implements ReportSource {
  readonly label: string;
  private root: string;

  constructor(root: string) {
    let r = root;
    if (!existsSync(join(r, 'output')) && existsSync(join(r, 'wellfort-download'))) r = join(r, 'wellfort-download');
    if (!existsSync(join(r, 'output')) && !existsSync(join(r, 'input'))) {
      throw new Error(`snapshot root has neither output/ nor input/: ${root}`);
    }
    this.root = r;
    this.label = `snapshot:${r}`;
  }

  async list(): Promise<SourceObject[]> {
    const out: SourceObject[] = [];
    for (const side of ['output', 'input'] as SourceSide[]) {
      const base = join(this.root, side);
      if (!existsSync(base)) continue;
      const files: string[] = [];
      walk(base, files);
      for (const f of files) {
        const rel = relative(base, f).split(sep).join('/');
        if (rel.split('/').some((p) => p.startsWith('.'))) continue; // .DS_Store 等
        out.push({ side, relativeKey: rel, size: statSync(f).size });
      }
    }
    return out.sort((a, b) => (a.side + a.relativeKey).localeCompare(b.side + b.relativeKey));
  }

  async read(side: SourceSide, relativeKey: string): Promise<Uint8Array> {
    if (!isSafeRelativeKey(relativeKey)) throw new Error('unsafe key');
    return readFileSync(join(this.root, side, ...relativeKey.split('/')));
  }
}
