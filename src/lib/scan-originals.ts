/**
 * 利用者のアプリ内スキャン (`/scan`) の **原本 (撮影画像・アップロードしたファイル)** を残す。
 *
 * 【方針転換 2026-12-05・発注者指示「案B」】
 * それまでユーザーのスキャンは**原本画像を保存しない**方針だった
 * (発注者判断 2026-09-04。`scan-uploads/` は 1 日で自動削除)。
 * これを改め、**人間ドック・検診も原本を保存して閲覧できるようにする**。
 * 置き場所は検査機関の原本と同じ原本バケット (`originals-storage.ts`・
 * 10 年保管・Object Lock) で、台帳は `diagnosis.test_artifact_files`。
 *
 * 【流れ】
 *   ブラウザ → S3 `scan-uploads/…` (既存・1 日で消える一時領域)
 *     → 保存が確定した時点で、このモジュールが**そのページの実体を読み**
 *     → 原本バケット `scan_originals/{uid}/{YYYY_MM_DD}/{artifactId}/{NNN}_{sha256}.{ext}` へ置き
 *     → `test_artifact_files` に `file_kind='raw_scan_page'` で 1 枚 1 行を書く。
 *   呼び出し元は 2 つだけ: 前景の `/api/scan/save` と、背景の `/api/cron/scan-worker`。
 *
 * 【守っていること】
 *   - **読む口は `fetchScanUploadBytes` 1 つ**。キーの形の完全一致検査をここで二重に書かない
 *     (片方だけ緩むと、同じバケットの Elith 納品 JSON を読ませる口になる)。
 *   - **保存キーに氏名・元ファイル名を入れない**。中身の SHA-256 とページ番号だけ。
 *   - **検査結果の保存を止めない**。原本の保存は読み取り結果より後ろの付随処理で、
 *     失敗しても例外を投げず件数で返す (呼び出し側がログと応答に出す)。
 *     ここで投げると、前景は「保存できませんでした」と出し、背景は**同じ紙をもう一度読む**
 *     (= 検査が二重に作られる)。
 *   - **同じ中身を同じ検査へ 2 回付けない** (再試行で行が増えないよう SHA で突き合わせる)。
 */
import { putOriginal, sha256Hex, type PutOriginalInput, type PutOriginalResult } from './originals-storage';
import { fetchScanUploadBytes, type FetchBytesResult } from './scan-upload-ticket';

import { SCAN_PAGE_FILE_KIND } from './scan-originals-kind';
export { SCAN_PAGE_FILE_KIND, INLINE_IMAGE_EXTS } from './scan-originals-kind';

/** 1 回の保存で受け付けるページ数の上限。異常に多い入力で関数を占有させない。 */
export const MAX_SCAN_ORIGINAL_PAGES = 60;

/** 同時に読み書きする枚数。1 枚あたり数 MB を関数のメモリへ載せるので控えめにする。 */
const CONCURRENCY = 3;

/** 拡張子 → Content-Type。`scan-upload-ticket.ts` の受け入れ形式と同じ集合。 */
const EXT_CONTENT_TYPE: Record<string, string> = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  heic: 'image/heic',
  heif: 'image/heif',
};


const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SHA_HEX_RE = /^[0-9a-f]{64}$/;

/** キー末尾の拡張子。受け入れ形式でなければ null。 */
export function scanKeyExt(key: string): string | null {
  const m = /\.([a-z0-9]{2,5})$/i.exec(key);
  if (!m) return null;
  const ext = m[1].toLowerCase();
  return EXT_CONTENT_TYPE[ext] ? ext : null;
}

/**
 * 原本バケット内の保存キー (プレフィックスを除いた相対キー)。
 * **氏名・元ファイル名を入れない**。形が崩れる入力には null を返す (= 保存しない)。
 */
export function buildScanOriginalKey(input: {
  diagnosticUserId: string;
  testDate: string;
  artifactId: string;
  /** 0 始まりのページ位置。紙の順番を保つためキーの先頭に 3 桁で入れる。 */
  index: number;
  contentSha256: string;
  ext: string;
}): string | null {
  const { diagnosticUserId, testDate, artifactId, index, contentSha256, ext } = input;
  if (!UUID_RE.test(diagnosticUserId) || !UUID_RE.test(artifactId)) return null;
  if (!DATE_RE.test(testDate)) return null;
  if (!Number.isInteger(index) || index < 0 || index >= 1000) return null;
  if (!SHA_HEX_RE.test(contentSha256)) return null;
  if (!EXT_CONTENT_TYPE[ext]) return null;
  const nnn = String(index + 1).padStart(3, '0');
  return `scan_originals/${diagnosticUserId.toLowerCase()}/${testDate.replace(/-/g, '_')}/${artifactId.toLowerCase()}/${nnn}_${contentSha256}.${ext}`;
}

/**
 * 受け取ったキー配列を整える。文字列以外は「キーが無いページ」(null) として数え、
 * 同じキーの 2 回目以降は捨てる (同じ紙を 2 枚として保存しない)。
 */
export function normalizeScanOriginalKeys(raw: unknown): (string | null)[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: (string | null)[] = [];
  for (const v of raw.slice(0, MAX_SCAN_ORIGINAL_PAGES)) {
    if (typeof v === 'string' && v) {
      if (seen.has(v)) continue;
      seen.add(v);
      out.push(v);
    } else {
      out.push(null);
    }
  }
  return out;
}

export interface KeepScanOriginalsResult {
  /** 受け取ったページ数 (キーの無いページを含む)。 */
  total: number;
  /** 今回原本バケットへ置いて台帳に載せた枚数。 */
  stored: number;
  /** 既に同じ中身が台帳に在ったので置かなかった枚数。 */
  already: number;
  /** キーが無かった (= S3 へ上がらなかった) ページ。原本は残せない。 */
  missing: number;
  /** 読み出し・保存・台帳のどこかで失敗した枚数。 */
  failed: number;
  /** 締め切りまでに手が回らなかった枚数。 */
  timedOut: number;
  /** 失敗の理由 (キーそのものや中身は入れない)。 */
  errors: string[];
}

/** 台帳 (`test_artifact_files`) を読む・書くだけの最小のインターフェース。 */
type Db = {
  schema: (s: string) => {
    from: (t: string) => {
      select: (c: string) => {
        eq: (k: string, v: unknown) => {
          eq: (k: string, v: unknown) => PromiseLike<{ data: { sha256: string | null }[] | null; error: { message: string } | null }>;
        };
      };
      insert: (row: Record<string, unknown>) => PromiseLike<{ error: { message: string } | null }>;
    };
  };
};

export interface KeepScanOriginalsDeps {
  fetchBytes?: (key: string) => Promise<FetchBytesResult>;
  put?: (input: PutOriginalInput) => Promise<PutOriginalResult>;
  now?: () => number;
}

/**
 * スキャンのページを原本として残す。**例外を投げない**。
 *
 * @param keys 紙の順番どおりのキー配列。null は「S3 へ上がらなかったページ」。
 * @param deadline この時刻 (ms) を過ぎたら残りは手を付けずに `timedOut` へ数える。
 */
export async function keepScanOriginals(
  sb: unknown,
  input: {
    artifactId: string;
    diagnosticUserId: string;
    testDate: string;
    keys: (string | null)[];
    deadline?: number;
  },
  deps: KeepScanOriginalsDeps = {},
): Promise<KeepScanOriginalsResult> {
  const fetchBytes = deps.fetchBytes ?? fetchScanUploadBytes;
  const put = deps.put ?? putOriginal;
  const now = deps.now ?? Date.now;

  const result: KeepScanOriginalsResult = {
    total: input.keys.length, stored: 0, already: 0, missing: 0, failed: 0, timedOut: 0, errors: [],
  };
  const fail = (msg: string) => {
    result.failed += 1;
    if (result.errors.length < 10) result.errors.push(msg);
  };

  if (input.keys.length === 0) return result;
  if (!UUID_RE.test(input.artifactId) || !UUID_RE.test(input.diagnosticUserId) || !DATE_RE.test(input.testDate)) {
    result.failed = input.keys.filter((k) => k).length;
    result.missing = input.keys.length - result.failed;
    result.errors.push('invalid_target');
    return result;
  }

  // **書くたびに from() を取り直す** (クエリビルダを並行の insert で共有しない)。
  const files = () => (sb as Db).schema('diagnosis').from('test_artifact_files');

  // 既に付いている中身 (再試行で同じページを 2 回付けないため)。
  const known = new Set<string>();
  try {
    const { data, error } = await files()
      .select('sha256')
      .eq('test_artifact_id', input.artifactId)
      .eq('file_kind', SCAN_PAGE_FILE_KIND);
    if (error) throw new Error(error.message);
    for (const r of data ?? []) if (r.sha256) known.add(r.sha256);
  } catch (e) {
    // 台帳を引けないなら書いても重複を見分けられない。全件を失敗として返す。
    result.failed = input.keys.filter((k) => k).length;
    result.missing = input.keys.length - result.failed;
    result.errors.push(`ledger_read_failed: ${e instanceof Error ? e.message : String(e)}`);
    return result;
  }

  const jobs = input.keys.map((key, index) => ({ key, index }));
  let cursor = 0;

  async function one(key: string | null, index: number): Promise<void> {
    if (!key) { result.missing += 1; return; }
    if (input.deadline != null && now() >= input.deadline) { result.timedOut += 1; return; }
    const ext = scanKeyExt(key);
    if (!ext) { fail('unsupported_type'); return; }

    const got = await fetchBytes(key);
    if (!got.ok) { fail(`read_failed:${got.error}`); return; }

    const sha = sha256Hex(got.body);
    if (known.has(sha)) { result.already += 1; return; }
    // 同じリクエスト内で同じ中身が 2 枚来ても 1 枚にする。
    known.add(sha);

    const relKey = buildScanOriginalKey({
      diagnosticUserId: input.diagnosticUserId,
      testDate: input.testDate,
      artifactId: input.artifactId,
      index,
      contentSha256: sha,
      ext,
    });
    if (!relKey) { known.delete(sha); fail('invalid_key_parts'); return; }

    let saved: PutOriginalResult;
    try {
      saved = await put({ key: relKey, contentType: EXT_CONTENT_TYPE[ext], body: got.body });
    } catch (e) {
      known.delete(sha);
      fail(`put_failed: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }

    const { error } = await files().insert({
      test_artifact_id: input.artifactId,
      file_kind: SCAN_PAGE_FILE_KIND,
      storage_url: saved.storageUrl,
      sha256: saved.sha256,
      size_bytes: saved.sizeBytes,
    });
    if (error) {
      // 実体は置けたが台帳に載らなかった = 画面に出ない。黙らせない。
      known.delete(sha);
      fail(`ledger_insert_failed: ${error.message}`);
      return;
    }
    result.stored += 1;
  }

  async function worker(): Promise<void> {
    while (cursor < jobs.length) {
      const { key, index } = jobs[cursor];
      cursor += 1;
      try {
        await one(key, index);
      } catch (e) {
        fail(`unexpected: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, jobs.length) }, () => worker()));
  return result;
}

/** ログ・応答用の 1 行。キーや中身は出さない。 */
export function describeScanOriginals(r: KeepScanOriginalsResult): string {
  return `total=${r.total} stored=${r.stored} already=${r.already} missing=${r.missing} failed=${r.failed} timedOut=${r.timedOut}`;
}
