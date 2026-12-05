-- 利用者スキャンの原本 (用紙の画像・PDF) を残すための種別を足す。
--
-- 背景 (2026-12-05・発注者指示「案B」):
--   アプリ内スキャン (`/scan`) は原本画像を保存しない方針だった (2026-09-04)。
--   これを改め、人間ドック・検診も原本を保存して閲覧できるようにする。
--   保存は `src/lib/scan-originals.ts` (原本バケット・1 ページ 1 行)。
--
-- なぜ別の種別か:
--   'raw_pdf' は**検査機関から受け取った原本**を表す。利用者が撮影・選択した用紙は
--   出どころが違い、形式も画像 (jpg/png/webp/heic) が主なので、同じ名前に混ぜると
--   「どこから来た原本か」を後から判定できなくなる (20260820000020 と同じ考え方)。
--
-- 後方互換: 許可値を 1 つ増やすだけ。既存行・既存の書き込みは何も変わらない。
--   **アプリより先に当てる** (当てる前にアプリが書くと check 制約違反で
--   原本の行だけが入らない。検査結果の保存は止まらない)。

alter table diagnosis.test_artifact_files
  drop constraint if exists test_artifact_files_file_kind_check;

alter table diagnosis.test_artifact_files
  add constraint test_artifact_files_file_kind_check
  check (file_kind in (
    'scan_md',
    'summary_md',
    'highlights_md',
    'raw_pdf',           -- 検査機関の原本 PDF (PII 除去なし)
    'raw_pdf_redacted',  -- 検査機関の原本 PDF (PII 除去済み)
    'raw_csv',
    'extracted_json',
    'elith_report_pdf',  -- Elith の AI 診断結果レポート (⑥ 下り)
    'raw_scan_page'      -- 利用者がアプリでスキャンした用紙 1 ページ (画像または PDF・PII 除去なし)
  ));

comment on column diagnosis.test_artifact_files.file_kind is
  'ファイル種別。raw_pdf/raw_pdf_redacted=検査機関の原本 (redaction の有無を実態と一致させる)。'
  ' elith_report_pdf=Elith の AI 診断結果レポート (パイプライン⑥・下り)。'
  ' raw_scan_page=利用者がアプリでスキャンした用紙 1 ページ (2026-12-05〜・1 ページ 1 行・storage_url の 3 桁の番号が紙の順)。';
