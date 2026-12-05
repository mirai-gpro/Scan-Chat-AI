/**
 * スキャン原本の**定数だけ**を持つ leaf モジュール。
 *
 * 表示側 (`result-queries.ts`) はこちらだけを読む。`scan-originals.ts` は
 * 一時領域の読み出し (`scan-upload-ticket.ts` → `s3.ts`) を静的に引くので、
 * 表示のためだけにそれを SSR のグラフへ入れない (`report-gate.ts` と同じ考え方)。
 */

/** 台帳上の種別。検査機関の原本 (`raw_pdf`) と分ける — こちらは利用者が撮った/選んだもの。 */
export const SCAN_PAGE_FILE_KIND = 'raw_scan_page';

/** ブラウザの `<img>` でそのまま表示できる形式 (HEIC/HEIF は Safari 以外で表示できない)。 */
export const INLINE_IMAGE_EXTS: ReadonlySet<string> = new Set(['jpg', 'png', 'webp']);
