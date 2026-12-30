-- AI疾病予防報告書 V2 のチェックシートのチェック状態 (発注者指示 2026-12-09)。
-- 画面の報告書でチェックした欄をサーバに残し、別の端末・PDF 作成でも同じ状態にする。
-- 1 人 × 1 受領 = 1 行。版 (改訂・組版の作り直し) が変わっても同じ受領なら引き継ぐ。
-- checked = チェックした欄のキー (画面のスクリプトが欄の位置と見出しから作る短いハッシュ)。
-- 報告書の本文・氏名は入れない。書き込みは /api/report-v2/checks (service_role) だけ。
create table if not exists diagnosis.report_v2_checks (
  diagnostic_user_id uuid not null,
  receipt_key text not null,
  checked text[] not null default '{}',
  updated_at timestamptz not null default now(),
  primary key (diagnostic_user_id, receipt_key),
  constraint rv2_checks_size check (cardinality(checked) <= 1000)
);
alter table diagnosis.report_v2_checks enable row level security;
revoke all on diagnosis.report_v2_checks from anon, authenticated, public;
grant select, insert, update, delete on diagnosis.report_v2_checks to service_role;
