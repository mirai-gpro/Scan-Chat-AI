# CLAUDE.md — このリポジトリで作業する前に必ず読む

この文書は **確定済みの決定事項と、その根拠ドキュメントの索引**。
作業前にここと該当ドキュメントを読み、**推測・再質問で確定事項を蒸し返さない**こと。

## 作業ルール (厳守)

1. **まず `docs/` を読む。** 質問する前に、関連ドキュメントを検索・精読する
   (`docs/`, `docs/operations/`, ルートの各 `*.md`)。答えは大抵書いてある。
2. **確定事項 (下記) を再質問しない。** 変更や矛盾があるときだけ確認する。
3. 決定が変わったら **この CLAUDE.md と該当ドキュメントを更新**してから進む。
4. 憶測で仕様を作らない。ドキュメントに無い場合のみ、明示して確認する。

## 調査・推測のアンチパターン (厳守・上記ルール1/4の具体化)

> 実障害 (2026-07): GMO決済のサブスク課金情報が渡らず、`gmo-return.ts:54-55` を読めば即分かる
> 真因 (`GMO_API_BASE_URL` テスト値残存が `gmoApiBase` を最優先で pt01 に固定) を、根拠の無い仮説
> (存在しない「本番/テスト Vercel」「結果通知URL」「GMO_LINK_BASE_URL 変数」「取引区分＝即時売上」
> 「戻り先URL=/products/complete」等) を**断言→撤回**で何本も繰り返し、泥沼化させた。全て以下違反。

- **R1. 断言には出典を付ける。** 外部システム/env/UI/変数名/仕様に触れる主張は必ず
  `file:line` か 公式ドキュメントの節・URL か 実際の値 を添える。**出典を出せない主張は
  「未確認の仮説」と明示ラベルを付け、断定文で書かない。**
- **R2. 「存在するか」を先に確認する (捏造ゼロ)。** env変数・設定項目・UIフィールド・変数名を
  名指しする前に、必ず grep (コード) か 公式ドキュメント該当箇所 を先に引く。
  「引けば無いと分かるもの」を口にしない。
- **R3. 外部システムは記憶でなく一次資料。** GMO-PG 等の外部仕様は学習知識を根拠にしない
  (信頼性が低い)。公式ドキュメントで確認してから述べる。不明なら「公式で要確認」と言う。
- **R4. 原因はコードのフローで特定。ユーザーに無駄確認をさせない。** 「ログを見て」等の外部確認を
  頼む前に、自分でできるコード/docs追跡を尽くす。順位付けは"勘の自信度"でなく
  **コードパスが実際に何で分岐するか**で行う。
- **R5. 反証が来たら即座に仮説を捨てる。** ユーザーが事実を示したら固執せず即撤回し次へ。
  粘って再主張しない。

## 確定事項 (Settled decisions)

### 設定値の置き場所 (env / app_config の切り分け・2026-08 確定・発注者判断)

**判断基準は「秘匿性」**。

| | 置き場所 | 対象 |
|---|---|---|
| **秘匿性が高い** | **env 継続** (Vercel 環境変数) | API キー・シークレット・接続情報 |
| **秘匿性が低く、切り替えが想定される** | **`diagnosis.app_config` (Supabase) → admin で管理** | 使用モデル・スキャン精度フラグ・画面文言 |

env は「現在値が見えない」「変えるたびに再デプロイが要る」ため運用パラメータに不適、というのが理由
(マイグレーション `supabase/migrations/20260815000010_app_config.sql` の冒頭コメントに記載)。

- **優先順位 = DB値 → コード既定** (`src/lib/app-config.ts` の `CONFIG_SPECS[].default`)。
  **env フォールバックは廃止済み**。旧 `SCAN_*` / `GEMINI_*_MODEL` env は**コードから参照されていない**
  (grep でヒット 0) ので、Vercel 側に残っていても無視される。撤去してよい。
- 反映は TTL 45 秒 (`app-config.ts` の `TTL_MS`)。各 API は処理前に `refreshConfig()` を呼ぶ。
- 変更 API = `src/pages/api/admin/config.ts` (Bearer `ADMIN_API_KEY`)。
  GET でカタログ+現在値、POST で upsert。**UI は wellfort-site admin 側** (この作業ツリーには
  未取得のため実装状況は未確認)。

**app_config の現行キー (41 件・`CONFIG_SPECS` の実測)**: `ui.support_contact` / `ui.health_age_followup` /
`demo.account_emails` / `demo.account_uids` / `demo.account_denied_uids` / `demo.seeded_from_admins` /
**`demo.display_uids`** (表示モード。**この uid のダッシュボードをデモ表示にする**。
2026-10-22 の発注者指示で、表示モードは**利用者が切り替えるものでなく admin が決める
アカウントの属性**になった。既定は空＝Dual は実データ / デモだけの枠はデモ。
**デモの資格が無い uid を書いても効かない**〔資格 → 表示 の順〕。
正本 `docs/specs/special_demo_integration_spec_20261022.md` §4.2.3) /
`special.account_emails` / `special.account_uids` / `special.account_denied_uids` / `special.account_dob` /
`ui.single_purchase_plan_name` /
`ui.save_steps` / `report.sections.order` / `report.sections.hidden` /
`report.sections.labels` / `report.sections.collapsed` /
`scan.model` / `live.model` / `scan.output_format` / `scan.boundary_recheck` / `scan.obs_dedup` /
`scan.scramble_fix` / `scan.eye_resolve` / `scan.lipid_fix` / `scan.canonicalize` /
`scan.perception_repair` / `scan.vqa_rowcrop` / `scan.ai_prediction_dedup` /
`fabgate.unperformed` / `fabgate.refbleed` / `fabgate.reftable` / `fabgate.adjacent` /
`ui.report_new_days` / `elith.plan_formats` /
**`labid.prevent_pattern` / `labid.demecal_pattern` / `labid.prevent_org_prefix` /
`labid.prevent_capture` / `labid.demecal_capture` / `labid.decode_skip_llm`**
(受取時・外部検査ID 撮影。**撮影の 2 つは既定 off**。`prevent_org_prefix` 既定 `704`。
**`decode_skip_llm` は既定 on** = 発注者指示 2026-10-22。決定論デコードで読めた回は Gemini を
呼ばない=待ち時間が消える。印字IDの OCR が無くなるので `single_source` が付くが、
**同日の裁定 (§12.4.2) で `single_source` は自動確定を妨げない**ので正常系は `confirmed` =
問診CSV のゲートも通る。**確かさを担保するのは 接頭辞 `704` と 桁パターンの 2 つだけ**に
なり、**バーコードと印字の突合は無くなる**。正本 §12.4 / §12.4.1 / §12.4.2)

**【重要】この文書の下の方に残っている `env SCAN_XXX` という表記は、すべて app_config キーの
読み替え**で理解すること (`SCAN_BOUNDARY_RECHECK` → `scan.boundary_recheck` のように
小文字ドット区切り。`SCAN_FABGATE_*` → `fabgate.*`)。**env として設定しても効かない。**

**env に残すもの (秘匿値・実測 grep)**: `GEMINI_API_KEY` / `ADMIN_API_KEY` /
`SUPABASE_SERVICE_ROLE_KEY` / `PUBLIC_SUPABASE_URL` / `PUBLIC_SUPABASE_ANON_KEY` /
`HP_BRIDGE_SUPABASE_URL` / `HP_BRIDGE_READONLY_KEY` / `HP_EDGE_BASE_URL` /
`RESOLVE_SHARED_SECRET` / `PUBLIC_GOOGLE_CLIENT_ID` / `PUBLIC_DEMO_FALLBACK` /
`AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` / `AWS_REGION` / `AWS_S3_BUCKET` /
`AWS_S3_PREFIX` / `AWS_S3_ENDPOINT` / `AWS_S3_ORIGINALS_BUCKET` / `AWS_S3_ORIGINALS_PREFIX`
(wellfort-site 側は `SCAN_CHAT_AI_API_KEY`)。

### 環境変数・キー管理
- **API キー (Gemini / AWS S3 など) は Vercel 本番環境の環境変数で一元管理**。
  **ローカル `.env`・operator PC・クライアントには置かない。**
  - 根拠: `docs/operations/Gemini_APIキー作成手順書_Wellfort_v1.0.md` L26 / L153
    「UNFIX が受領した API キーを Vercel 本番環境の環境変数 `GEMINI_API_KEY` に設定」。
  - キーローテーション: 3 か月に 1 回程度 (同 L155)。法人パスワードマネージャに保管 (L154)。
  - **キー形式変更 `AIza`→`AQ.`**: 新 `AQ.` キーで本アプリはそのまま動作 (ネイティブ endpoint に
    `x-goog-api-key` ヘッダ + 公式SDK 利用のため。コード変更不要)。
    **旧 `AIza` は 2026-09 に失効** → それまでに Vercel の `GEMINI_API_KEY` を `AQ.` キーへ差し替える
    (運用のみ)。詳細: `docs/operations/Gemini_APIキー作成手順書_Wellfort_v1.0.md` §7.1。
  - Gemini 呼び出しは `src/lib/gemini.ts` に集約。キーは `x-goog-api-key` ヘッダ送信 (URL に載せない)。
- **使用モデルは app_config (DB) で差替え可 (コード変更・再デプロイ不要・admin から即時)**。
  `src/lib/gemini.ts` の `MODELS` は getter で、`scan.model` / `live.model` を都度参照する。
  **旧 `GEMINI_SCAN_MODEL` / `GEMINI_LIVE_MODEL` env は廃止 (コードに存在しない)**。
  - スキャン (画像解析・全 REST 呼び出し): 既定 **`gemini-3.1-flash-lite`** (軽量・安定)。`scan.model` で上書き。
    精度を上げるなら `gemini-3.5-flash` (GA) だが、**混雑時に 503(model overloaded) が出やすくバッチ全滅の実績あり (2026-07)**
    ため常用の既定は 3.1-flash-lite に据え置き。Tier1 未開通/不具合時は `gemini-2.5-flash` (旧既定) へ。
    ※ 正式ID は Gemini API 公式 (ai.google.dev/gemini-api/docs/models/gemini-3.5-flash) で確認: Stable=`gemini-3.5-flash` /
      Preview=`gemini-3-flash-preview`。**末尾-preview無しの `gemini-3-flash` は Gemini API に存在しない** (設定すると全スキャン失敗)。
    - **前提**: 3.x 系は **Tier1 (課金有効化) + 当該キーでのモデルアクセス** が必要。未開通のまま 3.x を指すと
      全スキャン (検診/がん/血液image/遺伝子) が失敗する → その場合は env で 2.5 に戻す。
    - スキャン精度は **検診 numeric → ウェルネス年齢 (CABA)** に直結。モデル切替時は代表ページで再検証すること。
  - **Live (AI問診)**: 既定 `gemini-3.1-flash-live-preview` (REST 非対応の専用プレビュー)。`live.model` で追従。
    経路: `chat` 画面 (`live-controller.ts`) → `POST /api/live-token` → `MODELS.liveChat`
    → `getLiveModel()` → `cfg('live.model')`。**実際に何が使われているかは DB の値次第**なので、
    確認するときは `select value from diagnosis.app_config where key='live.model'` を見る
    (行が無ければコード既定)。
  - **スキャン出力形式 `SCAN_OUTPUT_FORMAT` (既定 `markdown`)**: `json` で **responseSchema 構造化出力** 経路に切替
    (Phase 2)。Markdown 表は列帰属が自由すぎ定性記号 `(-)` が run 毎に基準列へ吸われる (Semantic Tie) ため、
    value/ref_high をフィールドで固定して列ズレを構造的に断つ狙い。Gemini/ChatGPT 両者の一致見解 (2026-07)。
    **未検証のうちは既定 `markdown` のまま**。代表ページで 🎯ゴールデン照合の回帰ゼロを確認してから `json` へ寄せる。
    プロンプト/スキーマは `src/lib/scan-prompt.ts` の `ANALYZE_SYSTEM_JSON` / `SCAN_RESPONSE_SCHEMA`。読取ルール
    (今回のみ・推論値隔離・総合判定除外・疎ページ) は Markdown 版と同一。両経路とも `toMeasurements` 以降を共用。
    - **検証結果 (2026-07・🎯決定論比較)**: json は列は安定するが**補助欄が暴走**する (未実施項目の value に基準値を
      流し込む捏造=False-Value 8件・重複12・rows120 の実測)。値一致率は markdown と同点。**json は不安定で
      ゴール①(余剰/誤り排除)に不利** → **既定 `markdown` で確定運用**。json 経路はコード温存 (将来の補助欄抑制改良用)。
  - **境界定性の2パス再読 `SCAN_BOUNDARY_RECHECK` (既定 off・`on` で有効)**: numeric は安定だが定性/境界
    (尿蛋白/尿潜血/尿糖/免疫便潜血/K-W) が run 毎に入れ替わりで空返しされる (検出の揺れ=非決定)。一次パスで
    空だった該当項目**だけ**を、その画像へ軽量シングルタスクで再読しギャップ埋めする (`boundaryRecheck`・既存値は
    絶対に上書きしない=numeric不変・空返しは埋めない=捏造しない)。モード非依存。🎯回帰ゼロ確認後に常用する想定。
- **確定運用 (2026-08・人間ドック決定論スタック確定)**: 本番 env は **`SCAN_OUTPUT_FORMAT` 未設定(=markdown) +
  `SCAN_BOUNDARY_RECHECK=on` + `SCAN_OBS_DEDUP=on` + `SCAN_SCRAMBLE_FIX=on` + `SCAN_EYE_RESOLVE=on` + `SCAN_LIPID_FIX=on`**。
  すべて**捏造ゼロ(出力値は実読値のみ・新値を作らない)**・env off で挙動不変・🎯回帰ゼロで on 化。**Phase 2-2 決定論修正スタック** (hc-merge finalize 順):
  1. **推移グラフ非納品** (⑧-2「検査結果の推移」由来を詳細に同概念あれば除外・trend のみは残す=漏れ防止)。
  2. **dedup** (`observation-dedup`・同値統合/別値は競合記録=自動採用しない)。
  3. **肝鉄 scramble 再割当** (`scramble-detect.reassignScramble`・env `SCAN_SCRAMBLE_FIX`): 値がラベル基準に不適合 かつ
     別項目Bの基準に**唯一**適合 かつ B欠落 → B へラベル付け替え。**block内限定**(liver/iron。血清鉄40-188がALP/LDHと重複するため)。
     例 γ-GTP=157→LDH・ChE=78→ALP・TIBC=43→血清鉄。検知は再割当**前**に実行(偽陽性防止)。
  4. **眼科 collapsed-row** (`collapsed-row.resolveEyeCollapsed`・env `SCAN_EYE_RESOLVE`): `右眼`/`左眼` ちょうどの行を値域で
     種別へ (0.01-2.0→裸眼視力/5-30→眼圧/定性→眼底所見・左右別・付け替え先が既存なら作らない・範囲外は不触)。
  5. **脂質 LDL↔TG 物理制約修正** (`lipid-fix.fixLipidSwap`・env `SCAN_LIPID_FIX`): 不変量 **LDL+HDL≤TC**。現状 LDL+HDL が
     TC を MARGIN(15)超で超え(物理不能)、LDL↔TG 入替で解消するときだけ両行の値を交換(Friedewald絶食仮定不要=施設非依存)。
  - **受容する確率的残差 (決定論で取れない=確定運用で許容)**: **分画の同レンジ入替**(好酸球↔好塩基球・独立制約なし)、
    **系統脱落**(run依存で 好酸球/LDH/γ-GTP/血小板/身長 等が時々落ちる)。実務は**別 run 引き直し**で吸収。
    (b)完全性チェック+ターゲット再読は VQA 信頼性課題(実測で眼圧を19.0と誤読)のため保留。
  - **多数決(N-run)は撤回**: 名称が run 毎に揺れるため semanticKey で整合できず union 膨張(rows95→123・重複15・捏造5)=逆効果と実証。
    scramble は「run毎に別ブロック」だが、レンジ再割当(単一run・跨run整合不要)の方が安全で確実。
  - **wellfort-site admin 表示**: `🔧再割当`/`👁眼科`/`🧪脂質`/`⚠scramble疑い(残)` を監査表示(納品 data には含めない)。
- **(旧・検診の確定運用) 2026-07・🎯検証済**: 本番スキャンは **`SCAN_OUTPUT_FORMAT` 未設定(=markdown) + `SCAN_BOUNDARY_RECHECK=on`**。
  🎯決定論ゴールデンで numeric 全一致・False-Value 0・Shift/Wrong 0 を確認。名称ゆれ(血圧最高/最低・白血球数↔白血球)は
  `pickDeliveryName` 正規化と照合器 alt で吸収。定性(-)の列取り違えは `salvageQualitativeResult`
  (便潜血→尿定性へ allow-list 一般化・🎯検証待ち)で救済。照合器(`elith-batch.astro goldenCheck`)に
  **定性一致率 (numericと分離) と Semantic-Tie(残) 指標**を追加済 (定性の今回値が空で基準列に(-)がある残差を可視化)。
  - **残差 = 免疫便潜血の稀な純粋検出漏れ**: モデルが (-) を value にも ref にも読まない run では、salvage も再読(temp0)も
    埋められない。**ここで (-) を補完すると捏造になるため、空のままにする(捏造ゼロ)** のが確定挙動。多くの run では
    base/salvage/再読のいずれかで捕捉される。さらに追う場合の未実装オプション: 温度変動の多段再読 / 検便領域の
    クロップ拡大前処理 (コストと payoff を見て判断)。
  - **Gemini 3.x の生成設定差は `callGemini` が自動吸収**: 呼び出し側は 2.x 形式 (`thinkingBudget`・`temperature`) の
    まま書けばよい。3.x 指定時のみ `temperature/topP/topK` を除去 (既定推奨) し `thinkingBudget→thinkingLevel` へ変換。
- したがって **ローカル端末での CLI 直実行は不可** (キーを読めない)。
  スキャン/エクスポート等の鍵が要る処理は **Vercel サーバ側 (API/admin バッチ)** で実行する。

### アプリ構成 / 管理画面の所在 (重要・誤解しやすい)
- **Scan-Chat-AI は単独アプリではなく、`www.wellfort.co.jp`(wellfort-site) 配下の診断アプリ**。
  ユーザーは `www.wellfort.co.jp` マイページのリンクから Scan-Chat-AI に遷移する
  (`docs/architecture/wellfort_mypage_button_spec.md`: 本番 `https://scan-chat-ai.vercel.app/`、将来 `app.wellfort.co.jp`)。
- **管理者メニューも `www.wellfort.co.jp/admin`(wellfort-site) 側**。
  - **admin UI は wellfort-site に置く**。**Scan-Chat-AI は API 提供側**
    (`https://scan-chat-ai.vercel.app/api/admin/...`)。根拠: `docs/lab/wellfort_admin_lab_upload_spec.md`
    L5-6/§3「実装対象=Wellfort HP 管理画面 / Scan-Chat-AI=API提供側」。
  - **認証は 2 層**:
    1. **入口(admin判定)**: wellfort-site 側で管理者かを確認する。方式は既存 `admin/users.astro`
       (L543-551) と同じ = **ユーザー自身のアクセストークン + anon apikey で `admin_users` を照会**
       (`is_active=true`)。**service_role は使わない**。
    2. **上流(Scan-Chat-AI)**: **Bearer API Key** (`wellfort_admin_lab_upload_spec §6-1`)。
       wellfort-site 側 env `SCAN_CHAT_AI_API_KEY` = Scan-Chat-AI 側 env `ADMIN_API_KEY` (同値)。
       キーはブラウザに出さない・CORS不要。
  - **§6-2 の「Scan-Chat-AI 側で ID Token→admin_users 照合」は Phase 2.0 (将来)。Phase 1.0 では実装しない。**
  - → 新しい admin 機能を作るときは **UI=wellfort-site / 処理=Scan-Chat-AI API** で分ける。
    Scan-Chat-AI 側に admin 画面を作らない (キー・処理は Scan-Chat-AI、入口は wellfort-site)。

### AI問診 / Live API 制御 (絶対厳守)
- **Live API のターン制御（VAD・割り込み・復唱・エコー対策）は全て LLM/Live API に委ねる。
  プログラム側で制御しない。** マイクの半二重ゲート、AI発話中のマイク送信停止、
  「LLMが自発復唱するはずだから復唱依頼を出し分ける（silent 分岐）」等の**プログラム制御は禁止**。
  → 必ずドツボに嵌る（読み上げが途中で途切れる等の回帰を生む）。実績: 2026-07-05 に
    `f3d59e8`/`09af5ec` で silent 分岐・2パターンプロンプトを入れた結果、AI 読み上げが
    途中で切れる回帰が発生。`b67c15b`（単一依頼「①復唱 ②(切替時)導線 ③次質問」を送り
    ターン制御は LLM 任せ）へ戻して解消。
- **【2026-09-04 確定・発注者指示】AI は質問だけを読み上げる。復唱も確認の聞き返しもしない。**
  回答の確認は**画面の `✓ 回答` 表示**が担う。これにより
  ①**silent 分岐が消える**（音声・タップとも依頼文は「次の質問を読む」1 種類）
  ②**先行表示が構造的に消える**（AI が喋るのは次の質問だけなので、画面を同時に切り替えれば
  読み上げ対象と表示が必ず同一 Question ID になる）→ **状態機械も ID 照合も足さない**。
  `schedulePendingQuestion`（音声 1st chunk / 2 秒で次 Q を描画）は**廃止**。これが
  「音声が再生中なのに次の選択肢が出る」の直接原因だった。
  **音声/テキスト切替トグルは撤去**し、質問直下に「そのまま話して回答できます」を常設。
  **確認発話は実装しない**（聞き返しは engine に状態を足すことになりターン制御へ近づく）。
  詳細は `docs/interview/AI問診_仕様と設計原則.md` §4。
- 問診の進行（質問順・分岐・完了）は `InterviewEngine`（クライアント）が制御し、
  LLM は「渡された質問文の読み上げ＋回答の復唱」だけを担う。**LLM に問診順を決めさせない。**
- AI問診＝**5セクション（嗜好品・運動・食生活・睡眠・心身）**が仕様
  (`docs/interview/20260331_AI参考問診票.png` / `docs/funding_application/要件定義書.md` F-3)。
  **同意設問・実施検査確認などは問診に含めない**（同意は登録/オンボーディングで取得）。
- **【2026-09-17 確定・発話命令の送信経路】プログラムがモデルに喋らせる命令は
  `sendClientContent({ turns:[{role:'user',parts:[{text}]}], turnComplete: true })` に統一する。**
  正本 `docs/interview/AI問診_仕様と設計原則.md` §6.1〜§6.3。
  - 発端 = 実機報告 **④ 画面と音声のズレ / ⑤ 音声の途切れ**。真因は**送信経路が 2 種類**あったこと
    (1 問目 = `sendClientContent` / 2 問目以降 = `sendRealtimeInput({ text })`) と、
    **受信 PCM にジッタバッファが無い**こと。**モデルの問題ではない。**
  - **`sendRealtimeInput({ text })` は非対応ではない** (`BidiGenerateContentRealtimeInput.text` は正式に存在)。
    問題は **「順序が保証されない経路」を確定した発話命令に使っていた**こと
    (capabilities: "optimized for responsiveness at the expense of deterministic ordering")。
  - **これは「プログラムによるターン制御」に当たらない** — 禁じているのは独自の状態機械・マイクゲート・
    silent 分岐であって、**Live API 公式のターン境界 (`turnComplete`) を使うことは許容**。
    UI は従来どおり**音声を待たない**。
  - **3.1 のままでよい** (一次資料で確認・2026-09-17): `gemini-3.1-flash-live-preview` のモデルページに
    「`send_client_content` is supported throughout the entire session lifecycle」
    「Setting `turn_complete=true` unconditionally interrupts active model generation」。
  - **利用者が入力したテキストは発話命令に混ぜない** (`turnComplete:true` に載せると
    **入力しただけで読み上げが切れる**)。`sendToModel` の 5 用途のうち**発話命令の 3 件だけ**を移す。
  - **未確認**: `NO_INTERRUPTION` と `turnComplete:true` の優先順位を 1 か所で明記した資料は無い
    (別々の記述から「barge-in は抑止するが ClientContent の明示中断は抑止しない」と読める)。**実機確認が要る。**
- **【2026-09-18 確定・発注者指示】Gemini 3.8 へ上げるのは決定事項。先に上げる (下の段取りを上書き)。**
  - 発注者:「**3.8 へ上げるのは決定事項だよ？**」「逆に **3.1 でしか確認できない項目はあるの？**」
  - **答え = 無い。** ①発話の挙動 (自発発話・完了宣言・ト書きの読み上げ) は **3.8 で proactive audio が
    恒久 ON になり性質が根本から変わる**ので、3.1 での実証は捨てるモデルの挙動を測るだけ
    ②音声回答の選択肢推論は **`scan.model` (REST・別モデル)** なので 3.8 と無関係
    ③決定論の検査 (`verify:*`) はモデル非依存。
  - **切替はコード変更ゼロ**: `live-token.ts` も `live-controller.ts` も `getLiveModel()` 経由。
    **コード既定を `gemini-3.8-live` に変更済み**。ただし **DB 値が勝つ**ので、
    `diagnosis.app_config` に `live.model` の行があれば **admin で書き換えるか行を消す**こと。
  - **最大の Go/No-Go = 指定した質問を 100% 読み上げるか。** proactive audio は
    「関連しないと判断したら応答しない」機能なので、**質問の読み上げ自体をサボると問診が成立しない**。
  - **`proactivity` は渡さない** (`proactive_audio: false` はエラー)。現行コードは渡していない。
    `verify:interview-live-transport` が「渡していないこと」を見張る。
  - **未確認 (やれば 1 回で分かる)**: SDK **2.6.0** で 3.8 が通るか (最新 2.23.0) /
    **v1alpha** の ephemeral token で 3.8 が通るか (公式は v1beta)。
    **どちらも駄目なら接続エラーで即分かる**ので切り分けは失われない。駄目だったときだけ P1/P2 を行う。
  - 戻すのも即時 (`live.model` を `gemini-3.1-flash-live-preview` へ)。
- **【2026-09-17・上書きされた段取り】④⑤ の修正に Gemini 3.8 は不要。移行は最後に独立した PR で行う。**
  `P0-0 観測ログ → P0-1 ClientContent 統一 (3.1) → 実機④ → P0-2 bounded buffer (3.1) → 実機⑤
   → P1 SDK 更新 → P2 v1beta → P3 3.8`。各段のあいだに**実機確認を挟む**(何が効いたかを一意に判定するため)。
  - **3.8 は proactive audio が恒久 ON** (「Proactive audio is now permanently enabled.
    Setting `proactive_audio: false` returns an error.」)。**`false` を指定するとエラー**なので
    `proactivity` 自体を渡さない。proactive audio は**「関連しないと判断したら応答しない」**機能なので、
    **3.8 の合格条件に「指定した質問を 100% 読み上げる」を追加する** (最大の Go/No-Go)。
  - 3.1 は legacy preview だが **shutdown date は未発表** = 急ぐ理由は無い。
  - ephemeral token は公式が **v1beta**。現行の `v1alpha` は**実際に動いている**ので、P2 で切り替える。
- **【2026-09-17 確定・発注者指示】利用者が自分でマイクを切れるようにする。これは禁止に当たらない。**
  正本 `docs/interview/AI問診_仕様と設計原則.md` §3.1。
  - 発端 = 実機で**テレビの音をかなり拾う**。マイクは開始から中止まで送りっぱなしなので、
    周囲の音が「回答」として確定し得る。**静かな場所を想定し、それ以外は切ってもらう。**
  - 禁じているのは**プログラムが勝手に止めること** (半二重ゲート・VAD 誤検出よけ・独自の状態機械)。
    **利用者のタップは UI であってターン制御ではない。**
  - **境界は機械で固定** (`scripts/verify-interview-live-transport.mjs`): 切り替えの呼び出し元は
    **マイクボタンの click 1 か所だけ**。`handleServerMessage`・マイク送信のコールバック・
    AI の再生終了からは呼べない。`mic-gate.ts` はタイマーもイベント購読も持たない。
    **退行 5 種を注入して名指しで落ちることを確認済み。**
  - **止めるのは送信だけ** (発注者裁定 A・18%・「送るのをやめるだけ」)。端末のマイクは掴んだまま
    = 戻すときに許諾ダイアログが出ない。代わりに **iOS の録音インジケータは点いたまま**。
    **AI の読み上げは止めない。** 切っている間は「そのまま話して回答できます」を引っ込める。
    **前回の選択は持ち越さない** (問診を始めるたび既定へ戻す。**既定は下記のとおりオフ**)。
  - 見た目 = 質問の下の帯 (文言「周囲の音を拾う場合、マイクをオフに」＋右端に 44×44px)。
    **3 秒周期で点滅** (0.33Hz・WCAG 2.3.1 の 3Hz を大きく下回る・`prefers-reduced-motion` で停止)。
    **中止・スピーカーは 1px も触っていない。** 青は `.mic-gate` だけのトークンで
    `tailwind.config.mjs` の brand は変えない (`.report-sheet` と同じ流儀)。
  - **未解決 = 拾った音が回答として確定し得ること自体** (`interpretVoiceAnswer` は自由記述を逐語・
    スライダーを任意の数字で採る)。マイク OFF は利用者の自衛手段であって、こちらは**別途の判断待ち**。
- **【2026-10-28 確定・発注者指示】マイクの既定は「オフ」。音声入力を既定にしない。**
  正本 `docs/interview/AI問診_仕様と設計原則.md` §3.1.1 / §3.1.2。
  **2026-09-17 の「問診を始めるたびオン」を上書きする。**
  - 発注者:「**音声入力のデフォルトを止めて**」。
  - 理由 = 上の**未解決そのもの**。既定がオンだと、利用者が何もしなくても
    周囲の音が回答として確定し得る危険が全員に掛かる。既定をオフにすれば、
    音声を使うのは**自分でボタンを押した人だけ**になる。
  - **回答手段は減らしていない** — 帯のボタンはそのままで、押せば音声で答えられる。
    変わったのは**どちらが既定か**だけ。**禁止事項にも当たらない**
    (状態を動かすのは利用者のタップと問診の開始だけ・プログラムは開け閉めしない)。
  - 実装 = `mic-gate.ts` の `muted` 初期値 `true` と `resetToOff()`。
    **`resetToOff()` は状態が変わっていなくても `onChange` を呼ぶ** — 呼ばないと
    `LiveAudioManager` の `userMicMuted` が揃わず、2 回目の問診で
    **帯はオフなのに送信は生きている**という食い違いが出る。
    `chat.astro` の markup も**オフの姿**で書く (JS が走る前の一瞬だけ「録音中」に見せない)。
  - **冒頭のあいさつも変えた**:「こんにちは、ウェルフォートの AI 問診です。
    画面の質問に、タップでお答えください。音声入力で回答したい場合は、
    マイクボタンをオンにしてください。」**2 か所にある** (`SYSTEM_INSTRUCTION` の
    【セッション開始時】と、実際にモデルへ届く onopen の依頼文)。片方だけ直すと
    届く方が旧文のまま残るので `verify:interview-speech` ⑤ が両方を見る。
    絶対ルール B も**音声を勧めない**言い方へ (AI から「声でお答えください」と言わせない)。
  - 検証 = `verify:interview-live-transport` / `verify:interview-ui` / `verify:interview-speech`。
    **退行 4 種 (既定をオンへ / `reset` を変化時だけに / markup をオンの姿へ /
    あいさつを旧文へ) を注入して名指しで落ちることを確認済み。**
- **詳細仕様・設計原則・アンチパターン・二重話者問題の因果は `docs/interview/AI問診_仕様と設計原則.md` が正本。
  AI問診コードに触れる前に必読。** 責務分界（フロー/選択肢/データ=プログラム, 音声のターン/発話=LLM任せ）、
  silent 分岐・マイクゲート禁止、`f99f47e` が二重話者の起点である因果、案1(音声=LLM単独話者)への修正方針を記載。

### インフラ / 実行モデル
- **Vercel Serverless (iad1 / US East)**。Gemini API と地理的近接 (`docs/architecture/system_architecture_overview.md` L143/L273)。
- 関数タイムアウト ~60s。大型検査表はストリーミング/分割。
  **【2026-09-10 訂正】この 60s は プラットフォーム上限ではなく `astro.config.mjs` の
  `maxDuration: 60` で自分から絞っている値**。Vercel の実際の上限は fluid compute 有効時で
  **Hobby 300s / Pro・Ent 800s (既定はどちらも 300s)**
  (出典: vercel.com/docs/functions/limitations・2026-08-24 版)。
  → **「60s だから 1 画像 = 1 リクエスト」という根拠は現在は成り立たない**。
  変更するかは `docs/scan/スキャン非同期処理_仕様書.md` で扱う (**リクエスト本文 4.5MB の
  制限は別で、こちらは今も有効**)。
  → バッチは **1 画像 = 1 リクエスト**で処理し、クライアントが順に呼ぶ (`docs/architecture/system_architecture_overview.md` L316)。

### Elith 連携 (S3 データ受け渡し)
- 仕様は `docs/elith/elith_s3_data_handoff_spec.md` が正:
  - パス `/{prefix}user/{client_id}/date/{YYYY_MM_DD}/`
  - ファイル `{format_id}_date_{YYYY_MM_DD}_user_{client_id}.json`
  - format_id: `CancerRiskAssessmentData` / `HealthCheckupData` / `GeneticTestResultData` /
    `BloodTestData` / `LifestyleQuestionnaireData` / `Other`
  - `client_id` = `diagnostic_user_id` (PII 非含有)。必要データが揃った時点で一括書き出し。
- S3 既定: バケット `wellfort-ai-input` / prefix は用途による (`src/lib/s3.ts`)。

### 戦略正本: 検査票→標準フォーマット正準化 (2層・最優先で読む)
- **正本: `docs/scan/scan_canonicalization_standard_format_design.md`**。最終ゴール(正確=漏れなし/捏造なし/余剰なし なJSON→Elith→高精度診断)を
  最上位に置き、設計思想(native multimodal・OCRパターンマッチを使わない)は**手段=従属**とする(ゴールが勝つ)。
- **2層に分ける**: ①**読取(Perception)=native multimodal 維持**(レイアウト多様→テンプレOCR不可)。
  ②**正準化(Normalize)=業界標準「健診標準フォーマット(KMAT)」への決定論マッピング(新規)**。②は"1つの標準マスタ"が標的で
  レイアウト別テンプレではない(=汎化しない負債でない)。名寄せ/単位/判定/余剰・不足を②で得点する。
- **一次資料(R3)**: 健診標準フォーマット=日本医学健康管理評価協議会策定。維持運用=日本医学健康管理推進機構(HASTOS/hastos.jp)。
  KMAT ver5.0≒2000項目。**完全マスタは推進機構/HASTOS or クライアント/Elith 経由で入手(捏造しない)**。
- **受け皿は実装済**: `elith-necessity-check.ts` の `requiredItemsMaster`(現 null)にサブセットを与えれば起動。
  `elith_check_phase_spec §8` の「必要項目マスタ」の正体がこの標準。`pickDeliveryName` の当て推量はマスタ照合へ置換していく。
- **実装進捗 (テンプレート穴埋め方式)**: 計画=`docs/scan/基本設定書_実装修正プラン.md`、基本設定=`docs/scan/基本設定書.md §3.6`、
  機能別=`docs/修正仕様書_{標準マスタ,正準化エンジン,検証と確定運用}.md`。
  - **P1 完了**: starter 標準マスタ `src/lib/standard-master.ts` (41項目・ゴールデン実在項目のみ・捏造ゼロ・
    `findByAlias` 完全一致=危険同義語 総蛋白/便潜血 は非マッチ)。
  - **P2 実装済 (既定 off・🎯実画像は未)**: `src/lib/canonicalize.ts` (S1〜S3: 名寄せ/単位正準化/カバレッジ)。
    全書出し経路 (`buildElithScanBundle`/`elith-hc-merge`/`elith-assemble.sanitizeDelivery`) に結線。
    **env `SCAN_CANONICALIZE=on` のときだけ発火・既定 off=挙動不変**。numeric は変えない・非ヒットは元名のまま・
    監査(`mapped/unmapped/deficient`)は納品 data に混ぜない (hc-merge 応答 `canon`)。`pickDeliveryName` は前段維持。
  - **P3 実装済 (既定 off)**: API が canon 監査を返す (scan=`bundle.canon`→`elith-scan.ts`, merge=`elith-hc-merge` 応答 `canon`)。
    `checkNecessity` へ既定 starter マスタ供給 (surplus/カバレッジ可視化)。**starter は Elith 必須サブセットでないため deficient は非ブロック
    =情報提示。明示 `requiredItems` 指定時のみブロック**。admin 表示は wellfort-site `src/pages/admin/elith-batch.astro` (②正準化 写像/マスタ外/不足)。
  - **次 P4/P5**: 🎯実画像ゲート(Vercel で `SCAN_CANONICALIZE=on`→ゴールデン再RUN) → 確定運用。完全マスタ受領で starter 差替。**on 化は🎯回帰ゼロ確認後**。
- **P-perc: 画像証拠ベースの後段補修 (人間ドック課題A/B/C・①読取層・②とは直交)**。正本=`基本設定書 §3.4.1`/`実装修正プラン §3.1`。
  Gemini/ChatGPT 再レビュー収束(2026-08)。共通根=主パス出力に「画像のどの領域/セル由来か」の来歴が無いこと → **出力起点でなく画像証拠候補と主パス出力の双方向照合**で確定 (§3.6.1 S3 の①層への拡張)。主パス(プロンプト/入力画像)は不変。
  - **P-perc-1 実装済 (env `SCAN_OBS_DEDUP`・既定off)**: 課題C 決定論 dedup `src/lib/observation-dedup.ts`。概念ID(canonical_name)で同一性判定・**同一キー同値のみ統合**(別名重複除去)・**別値は競合記録で自動採用しない**(捏造ゼロ・課題B 検知)。table_id/row は意味キーに含めない。眼圧右/左・便潜血1/2日目 は別 canonical_name=統合しない。`buildElithScanBundle` の canonicalize 後に発火→監査 `bundle.dedup`。numeric 不変。astro check 0error・ロジック15ケース検証。**on 化は🎯後**。
  - **P-perc-2/3/4 実装済 (env `SCAN_PERCEPTION_REPAIR`・既定off・Vercel🎯前提)**: 決定論コア `src/lib/perception-repair.ts` (課題B リスク別ゲート evidenceVerdict/emitDecision: 高リスク=証拠必須/通常=weak保持/過去・グラフ一致=contradicted除外/推定不能=ambiguous非ドロップ・状態機械 ATTEMPT_1→2→3→EXHAUSTED_UNRESOLVED・双方向会計 buildAccounting。ロジック22ケース検証)。画像I/O `elith-export.ts` (`perceptionRepair`= A:Geminiインベントリ→照合→局所VQA充填[画像証拠に基づくpush=捏造ゼロ] / B:同名別値の領域判定→ゲートで除外)。`scanArtifacts` に結線・Gemini/sharp全try/catch=フォールバック・主パス不変。astro check 0error。
    **タイムバジェット必須(実測504対応・2026-08)**: 後段の直列Gemini呼び出しは60s関数タイムアウト=**504でスキャン全損**を起こす(実測 ⑧-1.JPG)。→ `scanArtifacts` の主パス開始 t0 から `PERCEPTION_DEADLINE_MS=45000` の deadline を rowcrop/perception に渡し、各Gemini呼び出し前に `Date.now()>=deadline` で打ち切り+呼び出し上限(MAX_INVENTORY_REPAIRS/MAX_REGION_CHECKS=8)。打ち切り分は `budget_stop`=left_unresolved(次リクエストで再試行=RETRY_PENDING)。関数は必ず60s内に主結果を返す。
    **実測回帰(2026-08・⑧検体 perception=on)→捏造ゲート追加**: `inventoryReread` が 好中球(画像は分葉核球)/LDH/右耳/受診コース(=日付) 等を**幻覚して push=捏造5**、かつ 視力右眼/眼圧右眼 等を別名で push=重複増(rows100→116)。**CLAUDE.md 確定ルール「VQA充填は新規pushしない」を P-perc で上書きしたのが誤り**(R5撤回)。→ `inventoryReread` の新規pushを **findByAlias ヒット(starter標準マスタ実在概念)のみ + 日付様value除外 + canonical_name で既存概念と重複回避** に厳格ゲート(幻覚名/メタデータ/日付を全弾き)。**結果: 課題Aの push はマスタ収録項目に限定=大半の真の欠落(FT3/内科診察等)は非対象**(捏造ゼロ優先)。**当面 SCAN_PERCEPTION_REPAIR は off 推奨**(baseline=perception off が 98%/誤読0/捏造0 で優位)。完全マスタ受領で push 対象が広がる。
    **課題B 単独値リークは未解決**: LDL=102/TG=129(前回値混入)は主パス由来だが regionGate は「同名別値の競合」しか見ず単独値を取り逃す(Gemini①指摘)。全値の領域照会は60s予算外→ dedup で 129 が復元され競合化した時のみ拾える。恒久策は要検討。
    **残る精密化はVercel🎯で調整**: 純CV occupied検出・残留証拠監査・current_column_confidence・跨リクエストの client リトライループ。VQA/CVの効き(漏れ検知率/誤ドロップ/503/60s)はローカル不可(キー無)=決定論部とastro checkのみ検証。**on化は人間ドックゴールデン(FT3欠落・推移グラフ)での🎯回帰ゼロ確認後** (`SCAN_VQA_ROWCROP` と同運用)。
  - **「必ず入れる」の実行形 (発注者裁定2026-08)**: 漏れなし(§1.1絶対)=**サイレント脱落ゼロ＋自動リトライラダーで読み切り(人手ゼロ)**。読めないインクに値を出す=捏造なので不可。終端は自動停止でなく**自動継続の状態機械** `ATTEMPT_1→2→3→EXHAUSTED_UNRESOLVED`(未解決+証拠を永続化し次リクエストへ・1画像=1reqは分割規則で再試行を禁じない)。EXHAUSTED_UNRESOLVED は通常納品しない・捏造しない・黙って消さない。**保証=サイレント脱落ゼロ / 非保証=常に完全JSON(確率モデル単体で数学的に不可)**。
- **却下再掲**: 様式別プロンプト/テンプレOCR=却下 / 主パス規則強化=numeric回帰で不採用 / モデル3.5格上げ=md段階で lite 超えず不採用。
  - **例外(確定 2026-08・発注者判断)= LAiF「AI疾病発症予測」は様式特化プロンプトを採用**。却下理由は「多機関=様式可変」だが
    **LAiF は単一ベンダー・固定様式**で当てはまらず、ゴール(正確)優先で採用。狙い=発症予測テーブル(密表)の行ズレ/空行捏造/
    入れ子ゆれ抑制(行単位読取・疾患名ある行のみ項目化・フラット固定キー・疾患名は印字どおり)。
    実装=`src/lib/elith-genetic.ts` `AI_PREDICTION_USER`。正本=`docs/elith/elith_assembly_wrapping_spec.md §5.6`。
    後段統合(`ai-prediction-consolidate.ts`・env `SCAN_AI_PREDICTION_DEDUP`)と直交併用。固定様式の改訂検知は今後の課題。

### 捏造ゲート (False-Value 抑制・決定論・仕様着手2026-08)
- **正本: `docs/scan/修正仕様書_捏造ゲート.md`**。人間ドックgolden(2025-02-17)で顕在化した False-Value 8件
  (尿定性/便潜血の未実施(-)充填・腹囲=基準吸い上げ・B3基準値表の男性/女性項目化) を決定論で抑制する仕様。
  4ゲート (G1未実施ブロック抑制[`fabgate.unperformed`・比重/pH アンカーで尿未実施判定]・
  G2基準吸い上げ[`fabgate.refbleed`・value==片側基準閾値をドロップ]・G3参考資料行[`fabgate.reftable`・
  レンジ値/男性女性名をドロップ]・G4隣接漏れ[`fabgate.adjacent`・監査のみ])。全て `sanitizeMeasurementsForDelivery`
  集約・off=挙動不変・捏造ゼロ・🎯(test_date=2025-02-17)回帰ゼロで on化。
  **実装済 (2026-08・`elith-export.ts:457` で 4 ゲートとも参照)・既定は 4 つとも off**。
  切替は app_config の `fabgate.*` (旧 `SCAN_FABGATE_*` env は廃止)。

### スキャン読取の共通ルール (検査票 → JSON)
- **時系列列は「今回」のみ採用**: 検査票に「今回/前回/前々回」や受診日付きの複数回分が
  並ぶ場合、**"今回"(最新回) の値だけを採用し、前回・前々回以前は捨てる**。今回が空欄なら
  その項目の今回値は空 (前回値を繰り上げない)。**検診・人間ドックに限らず血液・がん・遺伝子等
  全検査票で共通**。実装: `src/lib/scan-prompt.ts`【時系列列の扱い】。
- **納品整形は決定論プログラムに集約**: `src/lib/elith-export.ts` の
  `sanitizeMeasurementsForDelivery()` が唯一の正規化本体 (lean化 / ↑↓→flag・value_num数値化 /
  空白(未実施)行 除外 / 総合判定(A/B/C)欄 除外[血液型ABO/Rhは例外] / 妥当性ガード)。
  **scan(`buildElithScanBundle`) と hc-merge finalize の書き出し時点**、および assemble
  (`sanitizeDelivery`) の全経路で同関数を通す (二重管理しない)。LLM に判定・整形はさせない。
  - 理由: 方式Aバッチ/assemble未実行の経路では**生スキャン出力がそのまま Elith 納品**になり得るため、
    整形は「書き出し時点」に置く (assemble任せにしない)。監査は raw_markdown + 元画像(S3) に保持。
    **ここでいう scan は admin バッチ (`elith-scan`/`batch-scan-to-elith.mjs`) の経路**で、
    元画像を S3 へ書くのはこちら。**ユーザーのスキャン (`/scan`) は原本画像を保存しない**
    (下の「スキャンの画像の扱いと実行モデル」)。**2 つを混同しないこと。**
  - **定性結果の列サルベージ (Phase 0)**: `salvageQualitativeResult()` が `sanitizeMeasurementsForDelivery` 冒頭で、
    value 空時に括弧付き定性記号 `(-)`/`(+)`/`(±)`/陰性/陽性 を ref_high/ref_low/note から value へ移送する
    (結果 `(-)` が基準列(上限値)へ吸われ脱落する非決定バグ=Semantic Tie の保険)。
    **名称 allow-list に限定** (「基準=(-)」を結果と誤読して埋める False-Value を避ける):
    許可=`/便潜血|^(?:尿蛋白|尿潜血|尿糖|蛋白|潜血)$/`、除外(deny)=血清 RPR/TP抗体/HBs/HCV・尿沈渣 細菌/円柱/結晶・
    総蛋白/血糖 等 (「基準=(-)だが今回空=未実施」が正当な行を埋めない)。
    **2026-07: 便潜血限定→尿定性まで一般化 (Gemini/ChatGPT/実装の3者収束・🎯検証待ち)**。
    残リスク=検体未採取で尿ディップ全欄が空の run は基準(-)を誤救済し得る → 恒久対処は下記 VQA 再読。
    (旧恒久策の `SCAN_OUTPUT_FORMAT=json` は補助欄暴走=False-Value で不採用済み。)
  - **時系列軸リーク (今回の False-Value) = 定性(-)とは別系統**: 今回=空が正の行 (眼圧・血清 RPR/TP抗体・HBs/HCV 等)
    で、モデルが**前々回の孤立値を今回列に混入**する (実測: 眼圧=前々回16 / RPR・TP=前々回(-)。raw の「読み取った値」列に
    過去値が入る=主パス起因で**後段は過去列を持たず修正不能**)。
    - **対策A (プロンプト補強) = 試したが撤回 (2026-07・🎯回帰)**: `scan-prompt.ts`【時系列列の扱い】に「孤立した過去列値の
      混入禁止」を追記したところ、**False-Value は 0 になったが Missing が 9 に急増** (身長/体重/BMI/腹囲/血圧/視力=**今回/前回/
      前々回が3列とも埋まる行**を flash-lite が過剰にドロップ)。numeric 回帰のため即撤回 (`0c4b519`→revert)。
      **教訓: 主パス(プロンプト)への時系列規則の強化は flash-lite で numeric を壊す。定性の O/X 却下と同じ轍**。
    - **対策B (列追加=構造保持) も不採用**: O/X 却下と同じ numeric 回帰リスク。
    - **採用方針 = 対策C (後段/第2パス VQA でドロップ)**: 主パス不変のまま、今回=空が正の疑い行 (眼圧・血清等) だけを
      VQA で「今回セルは空か」確認し、空確認できた時だけ過去混入値を**後段でドロップ** (誤削除=Missing を避けるため
      高信頼の空確認時のみ)。定性の VQA (下記) と同一機構で扱う。未実装。
    - 照合器に RPR/TP抗体/HBs/HCV を today='' 番人として追加済 (従来 golden 未検出だった漏れを可視化。撤回後は
      眼圧/RPR/TP が再び False-Value として出るが、これは"検出できている"正しい状態。恒久対処は上記 C)。
  - **定性の恒久対処 = 第2パス VQA (Verify & Repair・Gemini/ChatGPT/実装3者収束)**: 主パス(10列Markdown)は不変のまま、
    `SCAN_BOUNDARY_RECHECK` 経路を「値抽出」から**局所VQA(監査役・列挙回答・グラウンディング)**へ格上げ。
    プロンプト/スキーマは `scan-prompt.ts` の `BOUNDARY_RECHECK_SYSTEM`/`BOUNDARY_RECHECK_SCHEMA`/`buildBoundaryRecheckUser`
    (「今回セルだけ・過去列/基準を混同しない・列でなく行で辿る」)。後段パッチは `elith-export.ts boundaryRecheck`。
    - **Phase 1 (実装済・🎯検証待ち)**: `missing_detection`(今回空→VQAの妥当トークンで充填) と
      `unexpected_token`(今回値が定性許可集合外=例 免疫便潜血"1" → VQAトークンで上書き)。項目別 allow 集合
      (`QUAL_URINE_ALLOW`/`KW_GRADE_ALLOW`)でトリガー/採用をガード。**fail-safe**: VQA が空/不能/集合外なら不変・
      **既に妥当な値と numeric は絶対に触らない**。
      **可視化**: `boundaryRecheck` が `VqaAuditEntry[]`(name/reason/before/vqa/action=filled|overwritten|left_unresolved|vqa_error)
      を返し、`scanImageToParsed`→hc-merge の per-part 応答 `vqa_audit`→admin(`elith-batch.astro`)で
      「VQA再読 充填/上書き/未解決/エラー」を表示 (Elith 納品 data には含めない)。「VQAが発火したか/残差か」を🎯とは別に判別可能。
    - **Phase 2 (実装済・🎯検証待ち)**: `timeline_leak` の**削除(値→空)**。眼圧・眼底その他・血清(RPR/TP)等
      「今回=空が正」の項目 (`TIMELINE_LEAK_ITEMS`) を値ありでも VQA でダブルチェックし、VQA に `past_seen`
      (過去列に見えた値) を報告させ、**③3条件 (VQAが今回空 & past_seen に値 & 現value==past_seen) を全て満たす時だけ**
      後段で削除 (`sameLoose` 一致必須)。本番は過去列を持たないので VQA の past_seen と突合する。誤削除=Missing を
      構造的に防ぐ。残リスク=今回値==過去値が偶然一致する検体で実施済を誤削除し得る → **眼圧/血清が"実施済"の
      第2検体ゴールデン**で「実施済を落とさない」を確認してから本番常用する。監査 action に `dropped` を追加。
    - **① 行クロップ独立VQA (実装済・env `SCAN_VQA_ROWCROP`・既定off・🎯Vercel検証前提)**: Phase2 の**相関失敗**
      (主パスも全画像VQAも今回に過去値を読む run。実測 2026-08: 眼圧右/左=16 を両方 today=16 と読み削除できず
      False-Value 残存) を救済。対象 timeline_leak 行を `sharp` で切り出した独立画像で今回セルを読み直し、
      ③3条件 (行クロップVQAが今回空 & 過去列に値 & 現value==過去値) 全満たしで削除。**全幅Y帯=今回/前回/前々回
      を保持し X 座標特定の泥沼を回避**。`sharp` は**遅延import+全try/catch**=失敗時フォールバック(本経路は不変)。
      実装 `elith-export.ts` `rowCropLeakRescue`/`cropRowStripBase64`。
      - **🎯初回(2026-08)で判明→改良**: 行のみクロップだと**列見出しが無く今回/前回を取り違える**(眼圧左=today空 正読・
        眼圧右=today16 誤読)。→ locate で **header_bbox(列見出し行) も取得し「ヘッダ帯＋行帯」を縦連結**して列を
        対応付け。confirm プロンプトで **past_seen(過去列値) の報告を強制**(3条件の past を安定取得)。今回空判定は
        **present:false か today値空**で成立(修正)。numeric値は削除しか行わない(充填しない)=捏造ゼロ。
      - **on化は🎯回帰ゼロ確認後**(ローカルはキー不可＝連結クロップの画像生成のみ検証済。VQA部は Vercel🎯 で検証)。
    - **VQA充填の別名dedup (実装済)**: `BOUNDARY_RECHECK_ITEMS` に `aliases` (蛋白≡尿蛋白/潜血≡尿潜血)。
      これが無いと充填が別名の重複行を push する (実測 2026-08 重複2)。既存の尿蛋白/尿潜血行を照合し重複を作らない。
      さらに **潜血 hint=`(?<!便)潜血`**: boundaryRecheck は画像1枚ごとに走るため hint=/潜血/ だと免疫便潜血のある
      検便ページ(③-4)へ誤マッチ→尿定性潜血の無いそのページに新規潜血を push→③-2 の本物とマージ後に重複(実測 2026-08)。
      (?<!便) で免疫便潜血を除外し**ページ跨ぎの重複push**を防ぐ。
    - **VQA充填は新規pushしない=既存空行のみ充填 (実装済・捏造ゼロ)**: 該当行が主パス結果に無い様式では、
      VQAが値を返しても **push しない**(実測 2026-08: K-W の無い様式で VQA が 0 を push=捏造4)。「主パスが行を
      作った=その様式に存在が確認済」の空行だけを埋める。免疫便潜血/K-W/尿定性はその様式に行があれば
      idx>=0 で fill in place。完全に行ごと欠落した項目は捏造回避のため空のまま(捏造ゼロ優先)。
    - 主パスへの O/X 列追加・時系列規則強化は numeric 回帰で不採用(実証済)。~~クロップ前処理は画像ライブラリ不在で保留~~
      → **上記① で `sharp` 導入し行クロップを実装 (既定off)**。VQA単機能の仮想クロップでは相関失敗を消せなかったため。

### スキャンのアップロード上限 (2026-09-04 確定・発注者指示「10M に変更」)

**受け付ける上限 = 10 MB / 実際に送れる元データ = 約 3.2 MB。この 2 つは別物**。
実装は `src/scripts/scan-upload.ts` に集約 (`scan.astro` は呼ぶだけ)。

- **理由 = Vercel Functions のリクエストボディ上限 4.5 MB** (出典: vercel.com/docs/functions/limitations
  「Request body size」・2026-08-24 版。超過は **413 `FUNCTION_PAYLOAD_TOO_LARGE`**)。
  `/api/scan` は data URL を JSON body で POST する (`camera-scan.ts` の `analyzeDataUrl`) ので、
  ファイルは base64 で **4/3 倍**に膨らむ。
- **【重要】旧「4 MB」は既に壊れていた**: 4 MiB → base64 5.33 MiB > 4.5 MB。
  つまり上限ぎりぎりのファイルは**関数に届く前に 413 で落ちていた** (アプリのログには何も残らない)。
  **数字だけ 10 MB に上げると、3.2 MB 超が全部この沈黙する失敗になる**ので、必ず縮小とセットで扱う。
- `WIRE_BUDGET_BYTES` は `VERCEL_BODY_LIMIT` と `BODY_OVERHEAD` からの**導出**
  (マジックナンバーを置かない)。上限が変われば追従する。
- **予算内は無変換で送る** (PDF・HEIC 含む) = 従来どおり無劣化。超えた画像だけ canvas で
  再エンコード / 縮小する。段階は 4096→2400→2000→1600 で、**2 段目はカメラ経路と同条件**
  (`camera-scan.ts` の `maxEdge: 2400, quality: 0.92`) なので**アップロードがカメラより粗くなることはない**。
  1 段目を無制限にしないのは iOS Safari の canvas 面積上限 (超えると `toDataURL` が空を返す)。
  透過 PNG は白で塗ってから JPEG 化する (透過部が黒くなるため)。
- **PDF はブラウザで縮小できない**ので、予算超えは送らずに理由を出す (黙って 413 にしない)。
  HEIC はデコーダを持つブラウザ (Safari) でだけ縮小できる。
- **サーバ側にサイズ検査は置かない** — Vercel が関数に到達する前に弾くので、置いても実行されない。

**【S3 直アップロードで上限を外した 2026-09-04・発注者指示「案B を #1 だけ」】**
Vercel の 4.5 MB は **関数を通るデータにだけ**かかる。**ファイル本体を関数に通さず
ブラウザから S3 へ直接置けば上限は外れる** (LAiF ポータルが 50MB を通せているのはこの方式。
`laif-portal.ts:5-6`)。同じ形をスキャンにも入れた。

- `src/lib/scan-upload-ticket.ts` (presigned PUT 発行 + 読み出し) /
  `POST /api/scan/upload-ticket` (数百バイトの JSON しか通らない) /
  `/api/scan` が **`image` に加えて `imageKey`** を受ける (サーバ→S3 の取得は上限の対象外)。
- **経路は 3 段のフォールバック**: ①予算内=従来どおり inline (往復が増えない・無劣化)
  → ②予算超え=S3 直 PUT (**無劣化・PDF もここで通る**) → ③S3 が使えない=画像だけ圧縮
  (`WIRE_BUDGET_BYTES` 以下へ)。**②が落ちても投げない** — S3 未設定・**バケットの CORS 未設定**・
  回線断を判別できないので `null` を返して③へ譲る。**PDF は③が無いので S3 が要る**。
- **【安全性・ここが本丸】`/api/scan` は受け取ったキーの中身を読んで Gemini に渡す**ので、
  **キーを自由に指定できると同じバケットの Elith 納品 JSON (全利用者ぶん) を読み出せる**。
  → ①キーは**サーバが採番** ②`isScanUploadKey` が
  `{prefix}scan-uploads/YYYY/MM/DD/<UUID>.<ext>` に**完全一致**するものだけ通す (部分一致にしない)
  ③UUID は推測不能 ④Content-Type と ContentLength を**署名に固定** ⑤期限 15 分。
  **`.json` を許可拡張子に入れない**のも納品 JSON を読ませないため。
- **`requestChecksumCalculation: 'WHEN_REQUIRED'` は必須** (`laif-portal.ts` で踏んだ罠)。
  既定だと SDK が署名時に空ボディの CRC32 を URL に載せ、実ファイルを PUT した瞬間に S3 が拒否する。
- **プレビューは別に作る**。S3 経由では原本の data URL を持たないので、画像は表示専用の縮小版
  (`previewDataUrl`) を作り、**解析には使わない**。PDF はプレビューを作れないので
  `AnalyzeResult.sourceKind` で分岐する (`fullImage` の文字列判定では S3 経由を拾えない)。
  `renderTrimmedImage` では **PDF 判定を「画像がありません」より前に置く** (後ろだと PDF で誤表示)。
- **検証** = `npm run verify:scan-upload` (`verify:scan-upload-key` 20 件 + ブラウザ 21 件)。
  **この失敗はアプリのログに出ない**ので目視では守れない。
  - key 側 = **納品 JSON・相対パス・二重拡張子・非 UUID を弾くこと**を固定 (サーバ不要)。
  - ブラウザ側 = チケットと PUT を差し替え、**8 MB の PDF で Vercel を通る body が 98 バイト**・
    8 MB の画像が**無劣化のまま** PUT される・S3 失敗時に圧縮へ落ちることを実測。
  - 退行注入で落ちることを確認済み (キー検証を prefix 一致だけに緩める → 20→11 /
    縮小を無効化 → body 10.26 MiB で FAIL)。
- **【AWS 側の作業 = 手順書あり】`docs/operations/スキャンS3直アップロード_バケット設定手順書.md`**
  (①CORS=必須 / ②ライフサイクル=推奨。JSON・コンソール手順・CLI・確認コマンド・切り分け表)。
  - **①②を 1 つの JSON にはできない** — S3 の別サブリソースで API もコンソールのタブも別
    (`PutBucketCors` / `PutBucketLifecycleConfiguration`)。**まとめられるのは「作業 1 回」まで**
    = `scripts/aws-scan-s3-setup.sh` (両方適用 + 検証)。CloudFormation なら 1 文書に書けるが、
    **データの入った既存バケットには resource import が要り置換の危険がある**ので採らない。
  - スクリプトが**手作業より安全**な点: プレフィックスを人に入力させない
    (**誤ると Elith 納品 JSON が削除対象**) / `scan-uploads/` で終わらなければ中止 /
    既存ルールを get→統合→put で消さない / バージョニングと Object Lock を先に見る /
    冪等 / 適用後に自分で検証。スタブで 5 経路を動作確認済み。
  - **本番の実測 (2026-09-04)**: バケット `wellfort-ai-input` / `ap-northeast-1` /
    プレフィックス **`scan-accuracy-test/scan-uploads/`** / チケット発行は **200 で動作** /
    **CORS は設定済み** (同日 06:56 は `CORS is not enabled` → 07:27 に手順書どおりの
    `Access-Control-Allow-Origin`/`Methods: PUT`/`Headers: content-type`/`Max-Age: 3000` を確認)。
    **推測せず `POST /api/scan/upload-ticket` の `key` でプレフィックスを確認する**
    (`AWS_S3_PREFIX` を変えると変わる。署名を出すだけでファイルは作られない)。
  - **CORS が無いと②が黙って失敗し③へ落ちる** = 画像は通るが **PDF は 3.2 MB のまま**。
    → **「画像は通るが PDF だけ落ちる」は CORS 未設定の症状**。判定は OPTIONS プリフライトが
    403 か 200 か (手順書 §3.1)。
  - **CORS はバケットを公開しない** (権限は presigned URL が持つ)。
    **バケットポリシー / パブリックアクセスブロックは触らない**。`GET` も足さない
    (サーバ側の読み出しは CORS を通らない)。
  - **ライフサイクルの prefix に `scan-uploads/` を必ず含める** —
    `scan-accuracy-test/` だけにすると **Elith 納品 JSON が消える**。
    バージョニング有効なら `Expiration` は削除マーカーを付けるだけなので
    `NoncurrentVersionExpiration` も要る (手順書 §2.2 で事前確認)。
  - **経路全体を本番で確認済み (2026-09-04)**: チケット発行 200 / presigned PUT 200
    (5,000,000 バイトの PDF・6,150 バイトの PNG) / **`/api/scan` が `imageKey` から
    S3 を読んで Gemini へ渡し、表の値を正しく転記** (AST 22・ALT 18・HbA1c 5.4)。
    署名 (Content-Type/ContentLength 固定) と `requestChecksumCalculation` の罠も問題なし。
    **キー検証も本番で発火**: 納品 JSON・prefix 内の別領域・相対パス・非 UUID・`.json` 付与の
    5 件とも `400 invalid_key`。確認用オブジェクトが 2 つ残っている (②を入れれば自動失効)。
  - **① ② とも 2026-09-04 に適用完了** (発注者が実施・読み戻しで確認)。
    **バケットはバージョニング有効**だったため、ライフサイクルは
    `Expiration{Days:1}` + **`NoncurrentVersionExpiration{NoncurrentDays:1}`**
    + `AbortIncompleteMultipartUpload{DaysAfterInitiation:1}` の形
    (`Expiration` だけだと削除マーカーが付くだけで実データが残る)。適用前の既存ルールは 0 件。
    → **AWS 側の作業は完了。残るはスマホ実機での通し確認だけ**。
- **#2〜#8 の他の口は手つかず** — `elith-report/upload`(40MB) / `lab-results/upload`(20MB) /
  `elith-output`(8MB) は名乗りが実際 (~4.5MB) を超えたまま、admin バッチスキャン
  (`elith-scan`/`elith-hc-merge`/`elith-genetic-merge`) は**上限の宣言もチェックも無い**。

### スキャンの追加フロー (2026-09-10 確定・発注者指示)

**アップロードは複数選択できる。選んだ全部を 1 つの一覧で見せ「送信 / 選び直す」の 2 択。
撮影だけは 1 枚ごとの確認を残す。** これは 2026-09-04 の「撮影・アップロードとも 1 枚ごとに確認」を
**アップロード側だけ置き換える**もの。実装は `src/pages/scan.astro` + `src/scripts/scan-pages.ts`。

- **発端のバグ 2 件 (実測・PC と iPhone 13 相当の実ブラウザ)**:
  ①`#scan-file` に `multiple` が無く、change ハンドラも `files[0]` しか見ていなかった
  ②「撮り直す」「次の用紙」「用紙を追加する」が**どう入れた 1 枚かに関係なく**
  無条件に `controller.start()` を呼んでいた → **PC・スマホとも `getUserMedia` が発火**
  (PC はカメラが無いので必ずエラー画面 / スマホは実際にカメラが開く = **同じバグ**)。
- **`ScanPage.origin` (`camera` | `file`) を持つ**。名前の有無から推測しない。
  「次の用紙」「撮り直す」は**入れたときと同じ手段で続ける**。
  **カメラ可否の判定は CSS `.touch-only` と同じ `(pointer: coarse)`** にそろえる
  (要件 F-A5「PC はカメラスキャン非対応」)。ずれると**画面に出ていないカメラが JS から起動する**。
- **一覧にはファイル名を必ず出す** — PDF はプレビューを作れないので名前が唯一の手がかり。
  撮影分は名前を持たないので「カメラ撮影」と書く (空欄にして黙らせない)。
- **「ファイルを選び直す」は押した時点で捨てない**。新しいファイルが届いてから入れ替える
  (ダイアログを閉じただけで選択を全部失わせない)。**ファイルだけの一覧のときにだけ出す**
  (撮影した紙まで巻き込まない)・出ている間は「最初からやり直す」を隠す (入口を 2 つ並べない)。
- **追加はカメラ / ファイルの 2 ボタンに分ける**。1 つだとどちらかを名乗ることになり、
  もう片方で入れた人が行き止まりになる。カメラ側は `touch-only` なので PC には出ない。
- **1 件でも読めなかったら名前と理由を一覧に出す** (`#review-skipped`)。
  残りは積む・**1 件も積めなかったときだけ**エラー画面へ (積めた分がある間は流れを止めない)。
- **検証 `npm run verify:scan-pages` 47/47** (PC・スマホ両方の実ブラウザ)。
  カメラ起動は **`getUserMedia` の呼び出し回数**で見る (唯一の決定的な指標)。
  **キャンセルの判定を `review-count` の文字だけで見ない** — 押した時点で捨てる実装でも
  再描画されず数字は古いままで、退行を見逃す (実測)。→ 1 件足して合計で見る。
  退行注入で落ちることを確認済み (`multiple` を外す / 経路判定を camera 固定 /
  先頭 1 件しか積まない / 一覧へでなく 1 枚ごとの確認へ戻す / 選び直しで即クリア /
  ファイル名を出さない)。
- **dev サーバの `astro-dev-toolbar` が画面下端のボタンへのクリックを横取りする** (実測)。
  ブラウザ検査では隠してから測る (**本番には無い要素**)。

### スキャンの画像の扱いと実行モデル

> **【2026-12-05 に再転換・発注者指示「案B」】利用者スキャンの原本 (用紙の画像・PDF) を保存し、
> 結果ページで閲覧できるようにした。** 下の「原本画像は保存しない」は**この日をもって無効**。
> - **流れ**: ブラウザ → `scan-uploads/` (既存・1 日で消える一時領域) → 保存が確定した時点で
>   `src/lib/scan-originals.ts` の `keepScanOriginals()` が**原本バケット** (`originals-storage.ts`・
>   10 年保管・Object Lock) の `scan_originals/{uid}/{YYYY_MM_DD}/{artifactId}/{NNN}_{sha256}.{ext}` へ写し、
>   `test_artifact_files` に **`file_kind='raw_scan_page'`** で 1 ページ 1 行を書く
>   (migration `20261205000010_scan_page_original_file_kind.sql`・**アプリより先に当てる**)。
> - **呼び出し元は 2 つだけ**: 前景 `/api/scan/save` (`originalKeys` を受ける・`maxDuration: 300`・
>   写しの締め切り 240 秒) と背景 `/api/cron/scan-worker` (**一時領域を消す前に**写す・
>   全部写せなかった回は消さない)。読み取れなかったページも利用者が出した紙なので残す。
> - **検査結果の保存を巻き込まない**: 原本の写しは保存の後ろで、失敗しても例外を投げず件数で返す
>   (前景は画面の書き出し状況に「N 枚は原本として保存できませんでした」を添える・背景はログ)。
>   ここで投げると背景は**同じ紙を読み直して検査が二重に作られる**。
> - **読む口は `fetchScanUploadBytes` 1 つ** (キーの完全一致検査を二重に書かない)。
>   **保存キーに氏名・元ファイル名を入れない**。同じ中身は同じ検査へ 2 回付けない (SHA で突き合わせ)。
> - **デモ表示では写さない** (`/api/scan/save` の `denyDemoWrite` が先に止める)。
> - **表示**: `result-queries.ts` の `scanPages` → `/result/[id]` の「スキャンした用紙（原本）」節
>   (画像はそのまま・PDF は埋め込み・HEIC 等は開くリンク・署名 URL 15 分)。表示側は定数だけの
>   leaf `scan-originals-kind.ts` を読む (一時領域の S3 処理を SSR へ入れない)。
> - **画面の文言**「画像はサーバに保存されません」は事実と違うので差し替えた
>   (「撮影・選択した用紙の画像は検査結果の原本として保存され、ご本人の検査結果ページから見られます」)。
>   **個人情報保護方針・利用規約の記述と合っているかは未確認** (Wellfort 側で要確認)。
> - **S3 へ上がらなかったページ** (S3 未設定・CORS・回線断で前景へ落ちた回) は原本を残せない。
>   **原本バケットは Object Lock で 10 年消せない** = 利用者のスキャン画像も同じ扱いになる。
> - **admin から後付けする口も足した**: `/admin/lab-results` に「人間ドック・健康診断」
>   (`health_checkup`)。**保存名は中身の SHA-256** (医療機関の結果票は氏名入りのファイル名が多いため。
>   他の 4 社は従来どおり元のファイル名)。`file_kind` は検査機関の原本と同じ `raw_pdf`。
>   旧 multipart の `lab-results/upload.ts` には足していない (元のファイル名をキーにするため)。
> - 検証 `npm run verify:scan-originals` 50 件 (CI の A 層)・`verify:originals-upload` ④-3・
>   `verify:write-audit` (デモでは原本を 1 度も写さない)。**退行注入 5 種**で名指しに落ちることを確認済み。
> - **本番での通し確認は未実施** (この環境に S3 も Supabase も無い)。

> **【2026-09-10 に方針転換・発注者指示】この節の「画像を残さない / バックグラウンド化は採らない」は
> **撤回**された。新方針 = **S3 に置いて定期的に削除し、送信後はバックグラウンドで処理する**。
> 正本は `docs/scan/スキャン非同期処理_仕様書.md`。**以下は転換前の現状 (= 現在の実装) の記録**として
> 残す — 実装はまだこの姿なので、読む価値がある。**「採らない」という判断だけが無効。**

**~~現状 (実装)~~ 2026-12-05 までの実装: ユーザーのスキャン (`/scan`) は原本画像を保存しない。** コード側にも明記がある
(`src/pages/scan.astro:789`「原本画像は保存しない方針」)。**admin バッチとは扱いが違うので
混同しないこと** (下記)。

| 経路 | 画像の行き先 | 残るか (実測) |
|---|---|---|
| カメラ撮影 | メモリ (`ScanPageList`) のみ | **残らない**。結果画面へ進む時に `pages.clear()`。`localStorage`/`sessionStorage`/`indexedDB` はスキャン画面に 0 件 |
| アップロード (予算内 ≒3.2MB 以下) | data URL を `/api/scan` へ POST → Gemini へ渡すだけ | **残らない**。`/api/scan` に書き込み系の呼び出しは 0 件 (`fetchScanUpload` で読むだけ) |
| アップロード (予算超え) | ブラウザ → S3 直 PUT `{prefix}scan-uploads/YYYY/MM/DD/<uuid>.<ext>` | **1 日で自動削除**。読んだ後に消す実装は無く (`scan-upload-ticket.ts` に delete 系 0 件)、バケットのライフサイクル任せ (`Expiration{Days:1}` + `NoncurrentVersionExpiration{NoncurrentDays:1}`) |

- **保存するのは結果テキストだけ**: `/api/scan/save` ← `{ markdownClean, pageCount }` /
  `/api/scan/export` ← `markdownClean` + ID + hint + ファイル名。**どちらも画像を受け取らない**。
- **10 年保管の `putOriginal()` はスキャン経路から呼ばれない** (呼び出しは admin の 3 経路
  `genoplan-fetch` / `elith-report/upload` / `lab-results/upload` だけ)。
- **【混同注意】上の「納品整形」節の「監査は raw_markdown + 元画像(S3) に保持」は
  admin バッチ (`elith-scan` / `batch-scan-to-elith.mjs`) の話**で、あちらは実際に
  元画像を S3 へ書く (`elith-scan.ts` の `image_key`)。**ユーザーのスキャンには当てはまらない。**

**【撤回済み】~~帰結: 送信後のバックグラウンド処理は採らない (発注者判断 2026-09-10)。~~**
~~バックグラウンド化するには全ページをサーバ側に置き、ジョブが終わるまで保持する必要があり、
上の「画像を残さない」と両立しない。画像を残さない方を採る。~~
→ **同日中に発注者が判断を変更**:「B は『検査票の画像 (PII) を一定期間サーバに置く』ことと
不可分 ⇒ **S3 に置いて、定期的に削除で進めて**」。**画像を S3 に置くことを許容し、
バックグラウンド化を採る**。設計・段階・未確認事項は `docs/scan/スキャン非同期処理_仕様書.md`。

**【2026-09-15 実装済み】P2〜P5 を入れた。以下の「前景処理のまま」はもう当てはまらない。**

- **送信を押したら終わり。** 全ページに S3 のキーが揃っていれば
  `POST /api/scan/jobs` にジョブを積み、「送信しました」で画面を閉じてよい。
  **進捗も完了通知も作らない** (発注者判断「送信完了＝完了」)。
- 読み取りは **`GET /api/cron/scan-worker` (Bearer・毎分 cron・maxDuration 800s)**。
  deadline まで 1 枚ずつ進め、**時間切れでも `done_count` / `result_markdown` から続きを拾う**。
  `locked_until` + `attempts` の条件付き更新で**二重起動よけ**。
  完了時は前景と**同じ関数** (`scan-markdown.ts` / `saveScanResult`) を通し、
  `artifact_id` を書いて S3 の画像を消す。
- **1 枚でもキーが無い回は従来の前景処理へ落ちる** (S3 未設定・CORS 未設定・回線断を
  判別できないため。待たせても**必ず読める**方へ倒す)。
- **失敗はユーザーに出さない**ので `scan_jobs` に残し、`GET /api/admin/scan-jobs` が
  失敗・滞留を数え、**GitHub Actions の日次ワークフローが非 0 で赤くなる**
  (通知基盤は作らない)。**「引けなかった」を 0 件と混同しない** (見張りが緑のままになるため)。
- 検証 `npm run verify:scan-async` 33 件 (CI の A 層)・**退行注入 8 種**。
- **残る宿題 = 案B の後追い修正画面と再納品** (仕様書 §8 が「P4 に入る前に決める」とした未決事項。
  **実装で答えを出していない**)。
- **発注者の操作が 2 つ必要**: ①`supabase/migrations/20260910000010_scan_jobs.sql` の適用
  ②Vercel に `CRON_SECRET` を設定 (未設定でも `ADMIN_API_KEY` で叩ける)。

**以下は転換前の記録。実装は上の姿に変わっている。**

- **送信は前景処理のまま**: `sendAll()` が 1 枚ずつ `await camera.analyzeToResult()`
  → `await fetch('/api/scan')` → サーバは `await callGemini()` の結果を同じ応答で返す。
  **キューもジョブも無い** (`waitUntil`/queue/jobId/polling・ジョブテーブルとも 0 件)。
- **利用者は画面を開いたまま待つ**。1 枚あたり **30〜50 秒**かかった記録がある
  (`astro.config.mjs:9-11` のコメント。gemini-2.5-flash 当時の値で、現行既定
  `gemini-3.1-flash-lite` での実測ではない) ので、複数枚では数分になり得る。
- **ページ列はメモリだけ**なので、**送信中にタブを閉じる / リロードすると全ページ失われ最初から**。
  この事実は画面の文言に反映されていない (「少し時間がかかります」だけ) = **未対応の申し送り**。
- 「バッチ」という語は本アプリでは**「撮影中は読まず、完了時に全ページを続けて処理する」**の意味
  (`src/scripts/scan-pages.ts:10-14`)。**バックグラウンド実行の意味ではない。**

### 検査種別ごとの本番処理 (役割分担)
根拠: `docs/elith/elith_batch_centralization_design.md`
- 検診・人間ドック (`HealthCheckupData`) … **ユーザーがアプリでAIスキャン**
- がんリスク (`CancerRiskAssessmentData`) / 遺伝子 (`GeneticTestResultData`) …
  **Wellfort が検査機関から手動取得 → admin バッチ (サーバ実行) で処理**
- 血液 (`BloodTestData`) … デメカル (dl.demecal.net) から取得。自動DLは
  `docs/lab/demecal_auto_download_overview_spec.md` (クライアント証明書 mTLS)
  - **【方式確定 2026-08-31・専用PC 実測】自動取得は PowerShell 方式。PAD は不要**
    (ライセンス不要・ブラウザ要素を指さないので画面変更に強い)。根拠=
    `docs/lab/demecal_powershell_probe_guide.md`「実測結果」: 証明書つき接続 **HTTP 200**
    (`CN=Q05-0010`・発行者 `demecal.net CA`・**期限 2028-12-12**)、証明書なしは 400、
    ログイン画面は `<form>`1/`<input>`4 の**通常の HTML フォーム**。
  - **証明書は `Cert:\CurrentUser\My` にしか無い (ユーザー `info`)。`LocalMachine` には無い。**
    → **SYSTEM/別ユーザーのタスク実行では証明書が見えず失敗・サービス化も不可**。
    証明書の選択は **発行者CN=`demecal.net CA` かつ 秘密鍵あり**で絞る (CN ベタ書きにしない=更新で変わる)。
  - **【運用形態 確定 2026-08-31・発注者判断】最初から無人で定期実行する。段階導入は採らない。**
    正本 = **`docs/lab/demecal_unattended_spec.md`**。
    **無人にしてよい根拠 = `last_to` の単調前進** (取り込み成功時だけ前進・
    `demecal-state.ts` POST)。**走らない日があっても次の成功回がまとめて回収=取り漏れゼロ**。
    → だから「ログオン中のみ実行」で足り、自動ログオンも LocalMachine 移設も要らない。
    **失敗時に `last_to` を前進させてはならない** (この性質が壊れたら無人運用も壊れる)。
    **最優先の未実装 = `LAB_INTAKE_API_KEY`** (設計文書に6か所あるが `grep src/` = 0)。
    無人だと**PCが鍵を持ち続ける**が、現状 2 API とも `ADMIN_API_KEY`(フル権限=config/elith-delete/
    demo-accounts 等が全部開く) を要求する。**専用PCに置いてよい鍵ではない**ので、
    intake 専用キーを `api-auth.ts` に実装し**3つの口だけ**に通す (+スコープ回帰チェック)。
    監視は**通知基盤を作らず GitHub Actions の日次ワークフローを見張りにする**
    (失敗すると購読者へ自動メール。既存 `charge-subscriptions-cron.yml` と同型)。
    - **【bat は 2 本立て 確定 2026-08-31・発注者指示】「何度も Wellfort に bat 実行を依頼するのは避けたい」**
      → **①偵察・初回テスト / ②本番の自動実行** の 2 本。**Wellfort の操作はダブルクリック 2 回で終わり**。
      **①で取り切るものを増やしてでも往復を増やさない**のが眼目。
      **① = `scripts/demecal-recon.ps1` (実装済)**。配布は既存口を流用 =
      `GET /api/ops/probe-bat?k=<PROBE_UPLOAD_TOKEN>&script=recon`、回収も既存 `probe-upload`
      (**サーバ側の新規実装なしで渡せる**)。中身= 保存先作成(OneDrive なら中止)/証明書選定/
      **ID・PWをDPAPI保存(②が再利用)**/ログイン/**DL画面の form 構造採取**/
      **その form をその場で実行**(日付欄に2000年・確認画面が挟まれば辿る)/報告。
      **PII を持ち出さない**: ページ本文は保存も送信もしない・hidden の値は出さない・
      CSV はヘッダ行と行数だけ (データ行が返っても捨てる)。
      **② は①の結果 (form の action/name) を見てから作る**。
  - **【上記2制約の潰し方 確定 2026-08-31】詳細は上記正本 §4.3/§4.4
    (旧 `demecal_rpa_operation_design.md §4.4` は取り込み済み)。
    どちらも Wellfort の作業を増やさずに潰す (非エンジニアなので「ダブルクリック1回」に収める)。**
    - **①: 証明書を動かさない。** タスクを **ユーザー`info` / 「ログオン中のみ実行」/
      トリガー=ログオン時＋毎日 / 「開始時刻を過ぎたらすぐ開始」ON** で組む
      → **自動ログオンもLocalMachine移設も不要**。設定は XML で流し込み**タスクスケジューラを開かせない**。
      **登録直後に1回実行して○/×を表示**する(黙って失敗すると数週間気づけない)。
      **【電源だけでは走らない・ログオンが要る】**(よく聞かれる) ログオン時に即実行され、
      画面ロック中は走る。サインアウト/再起動放置で止まり、次のログオンで再開。
      **`last_to` 単調前進があるので取り漏れにはならない**=運用条件は「普段ログオンしたまま」だけ。
      「電源だけ」にするには B:「ログオン有無に関わらず実行」(Windowsパスワードを保存・
      **CurrentUser 証明書が使えるか未確認**) か C:自動ログオン(セキュリティ判断) が要る。
      **B は"たぶん動く"で採らない**。必要になったら②に検証を仕込んで1回で判定する。
      **LocalMachine へのコピーはやらない** (管理者権限+秘密鍵入りpfx。**エクスポート可否も未確認**)。
    - **②: OneDrive は PII の話**(利便性でない)。原本CSVは**個人情報を含み取込後に削除**する運用
      (`demecal_attended_manual_guide.md:114,127`) だが、同期フォルダだと**MSクラウドへ同期され
      ごみ箱/版履歴に残る**。→ 保存先 **`C:\demecal\`** 固定・不可なら `%LOCALAPPDATA%\demecal`
      (OneDrive既知フォルダ移動の対象外)・**パスに `OneDrive` を含んだら書かず中止**・
      送信成功後に削除・**使ったパスを必ず表示**。**接続チェックがデスクトップに出すのは意図どおり**
      (メール返送用・PII非含有)。変えるのは本番CSV取得だけ。
    - **OneDrive 側の設定は変えない (相手PCの設定に触らない)**。公式挙動で**停止すると既存ファイルが
      デバイスのフォルダーから見えなくなる**(support.microsoft.com ja-jp/office/…d61a7930) ため
      非エンジニアには「デスクトップが全部消えた」に見え、影響がPC業務全体に及ぶ。ポリシー強制なら操作も不可。
      **書き先を変えれば済む。**
    - **手動運用(attended)にも同じ危険**: 担当者がCSVを**デスクトップに保存**するとPIIがクラウドへ。
      → `demecal_attended_manual_guide.md` ステップ②-6 に**保存先を `C:\demecal\` に固定**
      (ブラウザ設定で明示変更) を明記済み。
      **【確定 2026-09-02・操作の録画で実測】保存先は「ダウンロード」フォルダ**(ブラウザ既定)。
      しかも **2026-02 以降の CSV が 15 本前後そのまま残置**されている(取込後に削除されていない)。
      OneDrive は接続されているが**ダウンロードに雲アイコンは無い**=同期対象に見えない
      (アイコンだけでは決定的でないので断定はしない)。②へ移れば `C:\demecal\` に落として
      送信後に削除するので増えない。**既存の残置分の扱いは Wellfort の判断**。
      (以下は確定前の記述) 手順書は「PCに保存される」としか
      書いておらず**フォルダ未指定**=ブラウザ既定任せ。OneDrive のバックアップ対象は
      **デスクトップ/ドキュメント/ミュージック/画像/ビデオ の5つでダウンロードは含まれない**(同出典)
      が、**それは一般論でこのPCの保存先が変更されていない確認にはならない**
      (「たぶん既定だから安全」と一度書いて撤回・2026-08-31)。確認は**エクスプローラーで
      `Q05-0010` を検索し場所に `OneDrive` が含まれるか**。**削除済みでもOneDriveごみ箱/版履歴に
      残り得る**。
  - **【ログイン形式 確定 2026-08-31・`demecal_login_page.html` 実測】サーバは ASP.NET Core MVC**
    (`DSS.Demecal.Web`)。`POST /account/login` に `UserID` / `Password` ＋
    **hidden `__RequestVerificationToken` (antiforgery) が在る**
    → **「GET でトークン取得 → 同一セッションで POST」が必須** (POST 1 回では通らない)。
    antiforgery は **hidden と Cookie (`.AspNetCore.Antiforgery.*`) の対**で検証されるので
    `-SessionVariable`/`-WebSession` を使い、**証明書は GET・POST の両方に付ける**。
    **ログインを動かす JS は無い**(素の form POST)。プローブの「input 4/script 5」は
    コメントアウト込みの素の出現数で、実体は input 3 (UserID/Password/token) + script 3。
    失敗時も **200** が返る(`validation-summary-valid` にエラー)ので**302 かフォーム消失で判定**。
    **`page.html` をリポジトリに入れない**(有効な antiforgery トークンの実値が入る)。構造は
    `docs/lab/demecal_powershell_probe_guide.md`「ログインフォームの構造」が正。
  - **未確定**: **ログイン後**の CSV 一覧 URL とダウンロードリンクの形 (プローブはログインしない設計)。
    実装に要るのはこれだけ。**専用PCでの実行が要る**(証明書がその PC にしかない)。
- **遺伝子検査の年齢別発症予測グラフは形を固定する (2026-12-07・Elith 回答で確定)**。`items[]` は自由構造のままだが、
  このグラフだけは `年齢別発症予測: {年代: {あなた, 平均}}` か `年齢別発症予測グラフ: {年代: 値}` の 2 形式・値は単位付き文字列・
  null 不可。合わない回は納品前に 422 `genetic_age_graph_invalid` で止める (値は直さない)。正本 `docs/elith/elith_s3_data_handoff_spec.md` §7.2.1。
- 遺伝子 (`GeneticTestResultData`) … Genoplan。**【判定済み 2026-09-01・実測】RPA も PowerShell も専用PC も不要。
  サーバ側 (Vercel) から API 取得で確定。** 正本=`docs/lab/lab_data_reception_overview.md §4`。
  - **【ID 紐づけの確定 v2.1・2026-10-09】タカセ出荷時に「ヤマト運輸送り状番号 + ボックスナンバー」を
    既存の出荷指示CSV の同一行へ追記し、返送CSV を Wellfort が取り込む**。API が返すボックスナンバーで
    `lab_tests` を逆引きして結果PDF を割り当てる。**ボックスナンバー=`external_barcode` /
    認証キー(`serialNumber`)=`external_test_id`。業務上の主照合キーはボックスナンバー**。
    正本=`docs/lab/lab_data_pipeline_master_spec.md` §4-5.6。
    **Genoplan をユーザー撮影方式へ置き換えない** (撮影は**プリベントの P0 主経路**としてだけ採用)。
    **タカセ返送CSV の取込・顧客割当は未実装** (取得時は `external_test_id`/`external_barcode` を
    S3 の横の JSON に控えるだけ=`api/admin/genoplan-fetch.ts:274-275`・割当は意図的に未実施=同 `:281`)。
  - **画面は Vue SPA だが背後は素の PHP REST API** (`https://bizapi.genoplan.com`)。
    `POST /api/biz/login.php` (`lang`/`loginid`/`password`・form-urlencoded) → `accesskey`。
    **以降は `accesskey` + `partner_seq` を body に載せるだけ**で、**Cookie セッション無し・
    CSRF トークン無し・`Authorization` 無し・ログイン経路に MFA/CAPTCHA 無し**
    (`sendAuthNumber`/`checkAuthNumber` はパスワード再設定・新規登録・電話番号認証にしか出ない)。
    → **デメカル (ASP.NET Core antiforgery の GET→POST 往復) より簡単**。
  - **PDF は直リンクで取れる** (`window.open(url)` のみ。`saveAs`/`createObjectURL`/`a.download` は 0 件)。
    一覧=`POST /api/biz/getKitInfoList.php` → 本レポート=`GET {lambda}/gpj/{lang}/{serialnumber}` →
    `{pdfUrl}` (S3 署名付き・1h) → GET。PCR=`.../pdfMaker5/dtc_pdf/php/download.php?qq={base64}`。
  - **クライアント証明書が無い**ので血液の「専用PCが必須」の理由が成立しない。
    **現地実行 bat は作らない** (PowerShell は「不可」でなく「不要」)。
  - **着手前に潰す (§4.2)**: **(a) Genoplan の自動アクセス許諾が未取得** (血液は承認済だが
    Genoplan は docs に記録 0 件。API 直叩きは RPA と別種の合意が要る) / (b) `multi=="Y"` の
    partner 選択 / (c) `getKitInfoList` が **`signer_name`/`signer_mobile` を返す**=PII 分離の設計 /
    (d) アカウント単位の IP 制限。
  - **先方へ報告 (§4.3)**: **PDF の署名付き URL を返す Lambda が無認証**。実測でシリアル番号だけで
    署名付き URL が返る (存在しないシリアルで確認・実在シリアルは試していない)。Wellfort 経由で伝える。
- 生活習慣・問診 (`LifestyleQuestionnaireData`) … アプリの AI 問診
  - **【紙の問診票を管理者が入れる口 2026-12-05・発注者指示】`POST /api/admin/interview-import`**
    (Bearer `ADMIN_API_KEY`・UI は wellfort-site `/admin/interview-import`)。送り先の uid と
    **問診の実施日 (必須・今日へ落とさない)** を指定して、アプリの AI問診と同じ形で書き出す。
    本人経路 `/api/interview/export` は 2026-09-30 (§19.4) から**ログイン中の本人にしか書かない**ので、
    トランスコスモスのときの「中継から `clientId` を指定」は**もう効かない** — その代わりの口。
    - 回答の検査は `src/lib/interview-admin-import.ts` (engine を通らない分の代わり):
      知らない設問 ID・**分岐で出ない設問への回答** (`resolvePath` で判定)・型違い・matrix の形違いは止める。
      **選択肢に無い自由記述は原文のまま渡す** (トランスコスモス裁定 Q8/Q9 と同じ・「120g」等) が一覧に出す。
      **アプリでは単一選択の list に紙の複数回答があっても 1 件に落とさない** (例 E-TYPE) が一覧に出す。
    - 年齢・性別は body から受けず `resolveTargetSubject` (スペシャルは登録した生年月日・性別)。
      送り先はスペシャルアカウントか `app_users` に在る uid だけ。書けたら `interview_completions` も残す。
    - 検証 `npm run verify:interview-import` 32 件 (CI の A 層)・退行注入 3 種。

### 検査値と原本の保存 (2026-08-20 確定・発注者承認)
- **検査値 = 案A-3 (ハイブリッド)**。`diagnosis.test_artifacts.measurements` (jsonb・原本忠実の全記録) と
  `diagnosis.measurement_values` (正規化・時系列グラフ用) の 2 層に書く。
  マイグレーション `supabase/migrations/20260820000010_measurement_values.sql`。
  - **書き込み口は `src/lib/measurement-persist.ts` の `persistMeasurements()` だけ**。両層を同時に書く。
    入力は `sanitizeMeasurementsForDelivery()` を通した後の lean measurement (整形はここでしない)。
  - 一意制約は `(artifact_id, seq)`。`(artifact_id, item_name)` にしない —
    同名別値は `observation-dedup` が競合として残す仕様のため、名前で一意にすると取込時に
    **行が黙って落ちる** (「サイレント脱落ゼロ」に反する)。
  - `canonical_name` は `standard-master.findByAlias` のヒット時のみ。非ヒットは null のまま (当て推量で埋めない)。
  - 旧計画の `diagnosis.test_artifact_items` は**不採用**。
- **原本ファイル = 案C′**。DB とホット層は Supabase (US Central) 据え置き、**原本だけ S3 `ap-northeast-1`**。
  署名 URL でブラウザとストレージが直結するため Vercel(iad1) は配信経路に入らない = レイテンシ不変。
  - 実装 `src/lib/originals-storage.ts`。**env `AWS_S3_ORIGINALS_BUCKET` が切替スイッチ**で、
    未設定なら Supabase Storage にフォールバック。読み出しは `storage_url` が `s3://` かで自動振り分け。
  - **Elith 連携用の `AWS_S3_BUCKET` (`wellfort-ai-input`) とは別変数**。上書きしない。
  - 10 年保管・削除不可 (§6.1) は S3 の Versioning + Object Lock で担保。構築手順は
    `docs/operations/S3原本ストレージ_構築手順書.md`。
    **Compliance モードはルートでも削除不可 (AWS公式)。テスト中は GOVERNANCE にすること。**
  - **原本 1 件の上限 = 40 MB (2026-12-05・発注者指示「上限を40MBに」)**。`originals-upload-ticket.ts` の
    `MAX_ORIGINAL_BYTES` 1 か所 (`/admin/lab-results` と追加検査の両方が使う)。旧 20 MB では LAiF の
    AI疾病発症予測 PDF (34.5 MB) を付けられなかった。ブラウザ → S3 直 PUT なので Vercel の 4.5 MB は当たらない。
    トランスコスモス 10 名の口は自前の 25 MiB (`TRANSCOS_GENETICS_MAX_BYTES`) のまま。
  - **人間ドック・健康診断の原本 (2026-12-05・発注者指示「案B」)**: ①利用者スキャンの用紙を
    `raw_scan_page` で自動保存 ②`/admin/lab-results` の「人間ドック・健康診断」で医療機関の PDF を
    `raw_pdf` で後付け。詳細は上の「スキャンの画像の扱いと実行モデル」冒頭。
  - `file_kind` に `raw_pdf` を追加。**redaction は未実装**なので未処理の原本は `raw_pdf` を書く。
    `raw_pdf_redacted` は PII 除去を実装した経路でのみ使う (実態と名前を一致させる)。
- **Elith の AI 診断結果レポート (PDF) = パイプライン⑥・暫定実装 (2026-08-20)**。
  置き場所は **`diagnosis.diagnosis_results`** (`test_artifact_files` ではない —
  あちらは検査機関の原本。`diagnosis_results` が既に「Elith の診断結果 1 回分」を表す)。
  マイグレーション `supabase/migrations/20260820000040_diagnosis_report_pdf.sql` で
  `report_pdf_url` / `report_pdf_sha256` / `report_pdf_pages` / `report_pdf_received_at` を追加。
  - 取込 API = `src/pages/api/admin/elith-report/upload.ts` (Bearer `ADMIN_API_KEY`)。
    PDF を `putOriginal()` へ保存し、既存行を `status='superseded'` に落として新行を足す。
    **UI は wellfort-site 側**に作る (Scan-Chat-AI は API 提供側)。
  - 表示 = `src/lib/elith-report-queries.ts` `loadElithReport()` → `src/pages/report.astro`。
    実データが無い間は Elith 提供サンプル (`elith-report-sample.ts`・2026-08-06 Stage2 版) へ
    フォールバックする。3 モード (a サマリー / b 要注意抜粋 / c 全編 PDF) と `[pN]`→`#page=N`。
  - **要約はアプリが作らない**。a/b はレポート自身が持つ章 (アブストラクト / 医療受診の目安 /
    栄養素) と、本文に印字された `（判定区分：X）` の機械抽出だけ (`elith-report-highlights.ts`)。
  - 実データ経路の目視確認は `supabase/seed_elith_report.sql` (既定では読み込まない・手で流す)。
  - **受取仕様は未確定** (`docs/lab/lab_data_pipeline_master_spec.md:98`)。命名規則・出力トリガ・
    世代管理・ひも付け・受領確認が決まったら自動受信へ差し替える。
  - **【仕様変更 2026-08-28・発注者指示】報告書は「Elith の PDF を見せる」から
    「受領 JSON からアプリが生成する」へ変わる。正本 `docs/elith/AI疾病予防報告書_仕様書.md` ※ § 番号は旧版 `docs/旧版・ボツ/ai_prevention_report_generation_spec.md`。**
    目的は**フォーマット変換ではなく可読化** (Elith の出力は文章の羅列で一般ユーザーが読み通せない)。
    見本 PDF は**様式のお手本**であって埋める項目の一覧ではない。
    - **【前提】サービスの 2 本柱 = A 初期がんの早期発見 / B AI 診断による疾病予防アドバイス**
      (発注者確認 2026-08-28)。**年1回の人間ドックだけでは間隔が空くので、年3回の血液検査・
      がんリスク検査で隙間を埋めて年4回**にし、早期発見に繋げる。**その年4回の検査データを
      入力に AI 診断を回す**のが B。→ **A と B は別系統でなく、1つの検査サイクルからの2つの出力**
      (B の入力は A の検査結果)。**検査サイクル(第N回/全4回)は A の中でなく表紙に置く**
      (A・B 共通の枠なので)。**本報告書は B のみを担う** — 受領テキスト 20,080 字に「がん」「腫瘍」
      「マーカー」が **0 回**(腫瘍マーカーを5項目渡しているのに言及なし)。
      **【最重要】報告書は Elith の出力以上の表記・表現を一切しない (発注者指示 2026-08-28)**。
      役割は**可読化**。アプリのスキャン結果(腫瘍マーカー/ABC健診/画像所見)を報告書に並べ**ない**
      (一時その案を採ったが撤回)。**A の記述が無ければ仕様で決めた定型表現のみを出し、詳細は
      「がんリスク検査の結果を見る」リンクで別画面へ送る**。A の所見は Elith へ出力を依頼中
      (`status`付きフィールド)。**来なければカードごと非表示。記載が無いこと≠所見が無いこと。**
    - **氏名は報告書に表示する (発注者指示 2026-08-28)**。**PII 分離ルールは Elith・各検査機関など
      外部への受け渡しに適用されるものであって、本人への画面表示には適用されない**。
      Google 認証下の本人には個人情報保護方針に従って当然に表示する
      (アプリは既に `dashboard-queries.ts:416` で氏名表示済み)。
    - **ウェルネス年齢は Elith 出力の値のみ表示・併記しない**。**アプリが CABA で算出し
      `HealthAgeData` として Elith へ渡している** (`elith-assemble.ts:273`)。Elith は計算しないので
      **本来必ず一致する**。合成検体で不一致だったのはイレギュラー。**不一致は異常＝監査で検知**。
    - **サーバ側 PDF 生成は必要 (発注者判断 2026-08-28・前の「作らない」を撤回)**。
      ただし**都度でなく取込時に 1 回**生成して S3 へ保存する
      (表示経路に Chromium を入れない=60s回避 / 証跡が自動的に残る / 紙面の版と一致)。
      入力は `?print=1` の HTML なので**画面・印刷・PDF が同じレンダラ**から出る。
    - **報告書は 2 タイプある (発注者確認 2026-08-28)**。**どちらも正しい**。
      タイプ1 コースプラン=人間ドック+血液+**がんリスク検査**+AI問診 → Elith が がん について書く。
      タイプ2 単品購入=自分でスキャンした人間ドック+AI問診のみ。
      **タイプ判定はアプリが持つ (その回の入力にがんリスク検査があったか)。Elith 出力から推測しない。**
      実測: 2026-08-26検体(がんリスク検査なし)=「がん」0回 / 2026-08-06 Stage2(あり)=「がん」7回。
      **Stage2 では Elith 自身が「がんがないことを断定するものではない」と書いている** →
      タイプ1 で当社が但し書きを足さない (当社案「証明」より Elith の「断定」の方が弱く語彙も揃う)。
    - **タイプ2 の A 章も Elith に書いてもらう (発注者判断 2026-08-28)**。
      当社の定型文は構造上「範囲の説明」にしかならず、**「見た上で気になる点はなかった」と
      言えるのは Elith だけ**。単品購入者は 7,700 円を払いスキャンし問診に答えているので、
      「評価は含まれていません」だけでは**「見ていない」と読め不誠実**。依頼する文型=
      「今回お預かりした人間ドックの結果と問診の範囲では、がんに関して特に気になる点は
      見当たりませんでした。なお、がんリスク検査は今回の検査には含まれていません。」
      **当社の定型文はフォールバックに降格**し、味気なさは意図的に残す (妥協文言で埋めると
      Elith への依頼の必要性が見えなくなる)。**根拠: 腫瘍マーカー5項目を渡しているのに
      Elith は一言も触れていない** = 「見て問題なし」か「見ていない」かが判別できない。
    - **パイロット版 v0.1 の対象はタイプ2 (単品購入相当) のみ**。タイプ1 は
      **がんリスク検査ありの JSON 2 点を Elith から受領してから v0.2**。
      PDF から推測して作り込まない (入力の正は JSON)。
    - **報告書は年 4 回発行される** (①人間ドックのスキャン投稿後 ②③④ 血液/がんリスク検査時)。
      **回によって材料が違うので「材料が無い章は出さない」が第一級要件**(空カードを出さない)。
      **表示は常に最新版 1 件**・過去はアーカイブ閲覧レベル・**訂正版は考慮しない**
      (現行 `superseded`＋最新1件取得のままでよい)。紙面に「第 N 回」を印字。
    - **時系列はアプリで作らない (発注者判断)**。Elith が過去データを保持し最新診断時に常に参照
      した結果が報告書なので、**前回比・推移グラフをアプリで別途組むと二重の解釈になる**。
      ミッションは**最新版を正しく伝えること**。
    - **「要注意」という語を使わない**。がん早期発見が主軸のサービスで所見に赤い「要注意」を出すと
      **「がんの疑い」と読まれる**。→ 要注意項目=**まず確認すること** / 最優先=**医師に相談する項目** /
      判定は Elith 原文「基準範囲を上回っています」/ **赤は救急サインだけ**。
      「これはがんの話ではありません」とは書かない (A の章を隣に置けば伝わる。否定文は不安を生む)。
    - **生活習慣は【現状評価】→【行動提案】のペアで出す。維持/改善の自動分類はしない**
      (語尾判別は「続け**ながら**」を取りこぼす=脆い)。年4回で反復に見えやすいので
      **続けられている項目がそのまま出ること自体が価値**。
    - **検証に使った 2026-08-26 受領分は合成検体** (複数検査を1人分に組んだもの)。
      ゴールデン(humandock 20250217)と13項目一致し、**単位小文字 l=人間ドック/大文字 L=血液検査**で
      2検査が混在。→ **同名別値9組・日付統一・ヘマトクリット欠落は取り下げ**(Elith の不具合でない)。
      **残る指摘= 基準値が無い / `判定区分`・`[pN]` の消失 / 誤字「上上回っており」**。
    - **【設計方針・最重要】変更され続ける前提で作る (発注者指示 2026-08-28)**。本アプリの肝なので
      改善要望が絶えず出る。**「一度作って終わり」の画面にしない** (spec §1.2):
      ①**章立て(順序/表示可否/文言/開閉)は `app_config` に出しコードに埋めない** → 要望の大半が
      **デプロイ不要・admin から即時**になる (置き場所の判断=秘匿性。前例 `ui.support_contact`)
      ②**受領JSON → 表示モデル → レンダラ の 3 層**にし Elith の形式変更をアダプタ 1 枚で吸収
      (Stage2→3 で実際に `判定区分`/`[pN]` が消えた実績あり)
      ③変換規則は 1 モジュールに集約 (`sanitizeMeasurementsForDelivery` と同じ規律)
      ④**画面と `?print=1` は同じレンダラ**(章を足したら印刷にも自動で載る)
      ⑤fail-safe な抽出は**黙って空になる**ので admin に抽出監査を出す (`vqa_audit` と同流儀)
      ⑥fixture＋表示モデルのスナップショットで「文言を書き換えていない」ことを機械担保。
      **要望は (a)見せ方=設定 / (b)構造=コード追加 / (c)内容の創作=不可 に仕分ける**
      ((c) を (a)(b) のふりで受けない。断る根拠は spec §6)。
    - 受領は **1 件 = 3 ファイル** (`report_text.json` 10 セクション+`health_age` /
      `health_checkup.json` 40 項目 / 組版済み PDF)。**PDF は JSON の部分集合**で固有情報ゼロ
      (実測: JSON 19,870 字 / PDF 19,827 字)。しかも **PDF は箇条書き構造を潰す**ので
      **JSON のほうが素材として上位**。PDF は原本として保管し表示の主役から外す。
    - 出力は **HTML が正**。**サーバ側 PDF 生成はしない** (Vercel で Chromium=関数サイズと 60s に直撃・
      紙面が 2 系統になる)。証跡/外部配布の要件が固まったら Phase 2。
    - **印刷は `@media print` に依存させない (重要)**。iOS は 共有→**プリント**(印刷CSSが効く) と
      共有→**PDF**(効かない・こちらが見つけやすい) の 2 経路があり、後者では
      **折りたたんだ本文が PDF に載らない=中身が欠ける**。→ **印刷専用ビュー `/report?print=1`**
      (全展開・UI なしを**通常の画面 CSS**で出す) を用意し、`@media print` は上乗せに留める。
      どちらの経路でも同じ紙面になる。**`?print=1` では折りたたみを使わない**。
      iOS/Android の実機確認は未実施 (WebKit は手元で再現不可)。
    - **オフライン対応は「AI疾病予防報告書」だけ (発注者判断 2026-08-28)**。理由=他の検査報告書は
      **紙でユーザーの手元に届く**が、**これはアプリからしか入手できず**、かつ本アプリの肝だから。
      **アプリ全体のオフライン化は対象外。**
      - 手段は **A: 印刷専用ビュー → 共有 → PDF で「ファイル」アプリへ保存**。ブラウザのストレージの
        外に出るので **ITP のストレージ破棄で消えない**・アプリを開かずに見られる・追加インフラゼロ。
        画面に「iPhone に保存する」を独立導線で置き、端末別の手順を出す (50〜65 代に共有シートを
        自力で辿らせない)。
      - **Service Worker で報告書をキャッシュしない**: ①iOS のストレージ破棄の扱いが読めない
        (Apple 側の変更が続く領域・記憶を根拠にしない=R3) ②`/report` は SSR なのでオフライン表示は
        **認証を通さず HTML を返す**ことになり、端末のロックが解ければ他人の結果が読める
        ③実装量が大きい。**報告書 1 点を残すだけなら A で足りる。**
      - **ただし最小の SW は入れる**。現状 SW は無く (`grep` 0)、`manifest.webmanifest` が
        `display: standalone` なので**ホーム画面起動で「アプリの見た目の Safari エラー画面」**になる。
        オフライン案内を出すだけの SW に留める (報告書本体はキャッシュしない)。
      - **保存された控えは更新も回収もできない**。紙面に**作成日と版**を必ず印字し、新版受領時は
        アプリ側で「新しい報告書が届いています」を出す。消せると誤解させる UI を作らない。
    - **`elith-report-highlights.ts` は新形式で無言で空になる**。`（判定区分：X）` 依存 (L20) だが
      新データに **0 件**。検出を「基準範囲を上回っています」等の Elith 自身の判定文へ差し替える。
      `[pN]` も 0 件 → **原本 PDF へのページジャンプは廃止**。
    - **作れないもの (発注者判断: 受領に無いものは作らない)**: ①要注意/良好=Elith 判定文のある
      5 ブロックのみ ②原理/原因/疾患/予後/症状 = **原理のみ**取れる ③がんリスク = 全文に
      「がん」0 件で**不可** ④基準値比較 = 散文中の 8 件のみ (`health_checkup.json` に基準値が無い)。
      **これは欠損でなく方針の相違** — Elith は病名・原因・予後を意図的に書かない (ミッション④と一致)。
    - **受領データの既知不具合**: 同名別値 9 組 (総コレステロール 210/251 等・**自動採用しない**)、
      本文が使う**ヘマトクリットが JSON に無い** (2 ファイルは包含関係でない)、誤字「上上回っており」
      (**アプリで直さない**=原文改変)。
    - **表示名は「ウェルネス年齢」** (改称の確定事項どおり)。受領キーが `health_age` なのは
      **内部識別子だから据え置き**なのであって、画面に「健康年齢」と出す理由にはならない。
      当社 CABA と Elith `health_age` は**表示名が同じで算出主体が違い値も一致しない** →
      ①当社のみ ②Elith のみ ③両方(算出主体を併記) のどれかを決める必要がある (spec §1.2.8)。
    - **トピック抽出は決定論で足りる (2026-08-28 精査)**。`###`/`【】` 見出しから **39 トピック**
      抽出でき、冒頭1文が不適切なのは **39件中1件**。「詳しく見る」は同一HTML内アンカー
      (`[pN]` は新形式に無い)。**LLM は使わない** — 効果は実質1件、かつ LLM が得意な領域
      (要約/順位づけ/言い換え) は全て禁止事項と重なる。スキャン側の実績 (多数決撤回・
      inventoryReread の幻覚5件・VQA の捏造4件→「新規pushしない」) がそのまま効く。
      将来入れるなら **選択のみ/verbatim機械検証/取り込み時1回でDB保存/監査/既定off** が条件 (spec §5.5)。
    - **【実装済み 2026-08-29・パイロット版 v0.1】正本 `docs/elith/AI疾病予防報告書_仕様書.md` ※ § 番号は旧版 `docs/旧版・ボツ/ai_prevention_report_generation_spec.md` §9.3。**
      対象は**タイプ2 (単品購入相当) のみ** (§0.0)。タイプ1 はがんリスク検査ありの JSON 2 点を
      Elith から受領してから v0.2。
      - **構成 = 3 層** (spec §1.3.3)。`report-model.ts` (型・画面はこれしか知らない) /
        `report-sections.ts` (2本柱 `REPORT_AXES` は常設・章レジストリ・app_config 上書き・アンカー) /
        `report-adapter.ts` (**変換規則を所有する唯一のモジュール**) /
        `elith-report-queries.ts` (DB→アダプタ) / `report.astro` (画面と `?print=1` が同じレンダラ) /
        `api/admin/elith-report/upload.ts` (3ファイル対応・PDF は任意) /
        `api/admin/elith-report/audit.ts` (抽出監査) / `scripts/verify-report-model.ts` (回帰)。
      - **可読化の実体 = ダイジェストと全編を分けたこと**。**出す文を選んで構造に置き**、
        選ばれなかった文は全編に**畳んで**置く。実測: 受領本文 20,046 字 →
        **ダイジェスト 1,478 字 (削減率 92.6%)** / 画面の可視テキスト実測 1,985 字。
        1 回目のリバート理由が削減率 1% だったので、**回帰チェックで 80% 未満を落とす**。
        **全編は既定で全章を畳む** — 開くとダイジェストと同じ内容が二重に流れて 1 回目に戻る。
      - **「選択」であって「圧縮」ではない**。回帰チェックが、紙面に出る全文が受領 JSON の
        **部分文字列**であることを機械で確認する (唯一の例外 = 下記パイロット暫定文)。
      - **唯一の当社文 = `PILOT_CANCER_FINDING_TEXT`** (`report-adapter.ts`)。タイプ2 の主軸 A
        「今回の所見」に出す 2 文で、**Elith へ依頼中の文型そのもの** (spec §10.1 E-1)。
        発注者指示でパイロット版はこのまま出し、Wellfort/Elith の回答後に
        ① Elith の `cancer_screening.text` ② `ui.cancer_screening_not_included` のどちらかへ置き換える。
      - **踏んだ実装バグ 3 件 (すべて回帰チェックが検出)**:
        ①**単位の大小文字を潰すと 2 検体が混ざる** — 突き合わせキーを `toLowerCase()` していたため
        `mg/dL`(血液検査)と`mg/dl`(人間ドック)が同一視され、**Elith が判定していない行に判定が付いた**。
        ②**単位の切り出しが数字を食う** — `/^[\d.,\s]+/` は `585 10^4/ul` の単位側 `10` まで消していた。
        ③**`split('。')` して `。` を付け直すと原文に無い句点が生える**=原文改変。
        `match(/[^。]+。|[^。]+$/g)` に修正。
      - **判定は Elith が名指しした項目にだけ当てる**。「クレアチニンについても基準値との関係において…」
        のように判定句を伴わない言及には付けない (実測でクレアチニンの判定は空のまま)。
      - **app_config に 5 キー追加 → 当時 23 件** (現行 24 件・上記): `ui.cancer_screening_not_included` /
        `report.sections.{order,hidden,labels,collapsed}`。**既定は全て空**=コード既定。
        **未知キー・空白だけの値でコード既定へ落ちる** (打ち間違いで報告書を真っ白にしない)。
      - **【v0.1.1 で修正 2026-08-29】主軸 B が実データで白紙になった** (正本 spec §9.3.1)。
        原因は**受領形式の世代差を認識できていないこと 3 件**で、内容の不足ではない
        (本番 HTML から実測): ①`検査値フィードバック` の節が `【】` でなく `###`
        (`【`0件 / `###`8件) なのに `buildMeasurements` が `splitByBracket` 決め打ち
        ②基準値のコロンが**半角** (`基準値:`12件 / `基準値：`0件) なのに `VALUE_RE` が全角のみ
        ③`医療受診の目安`/`必要とする栄養素` に見出しが 0 件で `splitTopics` が空を返す。
        **ダイジェストの抽出は fail-safe なので誤った要点を出さない代わりに黙って空になる**
        (spec §1.3.6 が予告していた failure mode)。検証をサンプル 1 検体だけで行い、
        **本番 DB の別世代の検体を通していなかった**のが見落としの原因。
        → 対処はすべて**認識の拡張**で中身は作っていない: `基準値[：:]` 両対応 /
        `splitTopics` 経由へ変更 + 見出しの無い章は章まるごと 1 ブロック (`topicsOrWhole`) /
        `medical_visit`・`nutrients` は見出しの無い世代で**章の冒頭 2 文**。
        **`lifestyle` は直さない** — 【現状評価】【行動提案】が無い世代でペアを組むのは解釈
        (ミッション④) なので空のままにする。加えて**軸が空でも黙らない** —
        ダイジェスト 0 枚の軸に全編への案内文を出す (当社が代わりの要点は書かない)。
        回帰に**本番検体と同じ形の fixture** を追加。
      - **【モックの再現性チェック 2026-08-29・発注者指摘】正本 spec §1.3.10。**
        「モックを作っても再現性を検査していないなら作る意味が無い」という指摘。実際そのとおりで、
        v0.1 はモックと照合されないまま本番へ出て**検査値の並びがモックと違って**いたし、
        主軸 B の白紙化も「モックには 7 枚あるカードが実装では 1 枚」に気づけなかったのが本質。
        → **モックをリポジトリに置き、そこから「紙面契約」を機械抽出して実装と突き合わせる**。
        - `docs/elith/mock/ai_prevention_report_type2.html` … モック本体 (Artifact と同じ中身)。
          抽出が見るのは `data-card="<章キー>"` / `data-axis` / `data-note` の**3 つだけ**で、
          **CSS は一切見ない**。
        - `docs/elith/mock/sheet_contract_type2.json` … 生成物。**コミットする** —
          PR の差分に「紙面がどう変わるか」が文の単位で出る。
        - `npm run verify:sheet-contract` … 契約 ↔ 表示モデル (サーバ不要)。
          `-- --write` で契約を再生成。**契約 JSON を手で書き換えて通すのは禁止。**
        - `npm run verify:screen` … 契約 ↔ **実際の画面** ＋ 幅・行長の実測 (要 `npm run dev`)。
          表示モデルが正しくてもレンダラが描き落とせば画面は空になるので、ここで閉じる。
        - `npm run verify:report` … report-model + sheet-contract をまとめて。
        - **契約に入れるのは紙面の中身だけ** (どのカードが/どの見出しで/どの文を/どの順で)。
          色・余白・影・出典表記・リンクは入れない (見た目まで縛ると微調整で落ちて誰も直さなくなる)。
          幅は `verify:screen` が**実測値**で見る。
        - **紙面を変える手順は モック → 契約再生成 → 実装 の順だけ**。差分が出たら
          「モックが正」か「モックが古い」かで、**どちらであれ両方を突き合わせて直す**。
        - **導入即日で 5 件の差分が出た** (spec §1.3.10 の表)。うち①並び順=モックが正
          (Elith 本文の言及順と完全一致していた) → 実装を修正。②栄養素の節・③判定欄の長さ=
          実装が正 → モックを補正 (補正の内訳はモック HTML の冒頭コメントにも残す)。
          ④主軸 A のリンクは**遷移先が無く 404 だった** (`/result` は存在しないページ) →
          がんリスク検査がある回だけ `/result/{id}` へ送るよう修正。
        - **限界**: 契約は**この 1 検体の紙面**を固定するだけ。別世代の受領データで壊れることは
          防げない (それは §9.3.1 の fixture の仕事)。タイプ 1 はモックが v0.2 待ちで契約が無い。
      - **検証**: `npm run verify:report-model` 74/74 ・ `npm run verify:sheet-contract` 一致 ・
        `npm run verify:screen` 全ブレークポイント一致 ・ `astro check` 0 errors ・
        `astro build` 成功 ・ dev で `/report` `?print=1` `?save=1` とも 200。
      - **パイロット版で実装しないもの**: サーバ側 PDF 生成 (**決裁台帳 S-3 = 未裁定**。
        CLAUDE.md 内でも「必要」と「しない」が併存しているので、**実装で答えを出さない**) /
        iOS・Android 実機確認 (WebKit は手元で再現不可) / タイプ1 の紙面 (JSON 未受領)。
      - **【最小 SW とダッシュボードのタイル 2026-08-30・実装済み】正本 spec §4.4。**
        - **最小の SW を入れた** (発注者判断 2026-08-28 のとおり)。`public/sw.js` /
          `public/offline.html` / 登録は `BaseLayout.astro`。**報告書はキャッシュしない** —
          `/report` は SSR なので、キャッシュすると**認証を通さず HTML を返す**ことになる。
          - **ナビゲーション要求だけを見る**。API・CSS・JS・画像は `respondWith` を呼ばない=挙動不変。
          - **必ずネットワークが先**。失敗したときだけ案内を返す (古い結果・他人の結果を出さない)。
          - **キャッシュに入るのは `offline.html` 1 枚だけ**。だからそのページに個人のデータを
            1 文字も置かない (CSS もインライン。ビルドのハッシュ名 CSS は取れないため)。
          - **`?sw=off` で登録解除できる** — 実機で SW が悪さをしたときの逃げ道。
          - **実測 (Playwright)**: 登録=active / キャッシュ=`/offline.html` 1 件のみ /
            オフライン遷移→案内が出て**検査データの語 0 件** / オンライン復帰→本物の紙面
            (キャッシュを返し続けない) / 非ナビゲーション要求は素通し / `?sw=off` で 1→0。
        - **ダッシュボードのタイルから「サマリー ／ 要注意の抜粋 ／ 全編PDF」の 1 行を撤去した**
          (`ReportLinkCard.astro`)。理由 3 つ: ①`/report` にその 3 モードは無い (a/b/c は廃止)
          ②**「要注意」は使わない語** ③受領 PDF は表示の主役から外したので「全編PDF」も実態と違う。
          **代わりの説明文は置かない** — タイルが中身を先に名乗ると、名乗りに合わせて紙面を作る
          ことになる (紙面の正はモック)。
        - **【要裁定・実測 2026-08-30】3 モード (a/b/c) は `/result/[id]` に生きている。**
          `result-queries.ts:162` が `display_mode === 'three_mode'` を読み、
          `result/[id].astro:153,261,289` が a/b/c を描く。**そこには「要注意」の語も出る**
          (`:169`/`:253`/`:266`/`:274`)。決裁台帳 D-19 の対象なので**こちらの判断で消していない**
          (spec §6「ここに載っている項目に、実装で答えを出してはいけない」)。
        - **コード内の `spec §3.x` 参照は現行 §4.4 へ直した**。旧番号は
          `docs/旧版・ボツ/ai_prevention_report_generation_spec.md` のもので、
          **現行 正本には存在しない節を指していた** (参照先が 旧版・ボツ になっていた)。
      - **【デザイン見本のトレース 2026-08-30・発注者指示】正本 spec §4.3。**
        Wellfort 提示の `docs/elith/フォーマット見本_AI疾病予防レポート.pdf` (A4 18 ページ・画像のみ) を
        **画面と `?print=1` の両方で踏襲する**。**踏襲するのはデザインと様式だけで、項目と内容は踏襲しない**
        (見本の検査項目・文章・章立ては一切使わない。中身は Elith の出力だけ)。
        **見本は「様式のお手本」であって「埋める項目の一覧」ではない** — 過去に見本の 5 行テーブルを
        「埋めるべき項目」と読んで Elith が書いていない行を作ろうとした経緯がある。**枠は借りる。中身は借りない。**
        - **トークンは `global.css` の `.report-sheet` ブロックに閉じる**。**`tailwind.config.mjs` の
          `brand` は変えない** — 報告書の主色は見本の `#3BB6AE` (裁定 D-C1) だが、アプリの他画面は
          ブランド確定色 `#287F86` のままなので、**報告書だけのトークンを別に持つ**。
          値は見本 PDF を 150dpi で描画して**採色・採寸した実測値** (目分量ではない)。
        - **発注者裁定 3 件 (2026-08-29)**: **D-C1** 主色 = 見本の `#3BB6AE` を採る /
          **D-C2** 表紙のウェルネス年齢 = 当初「画面版には出さない・PDF 版は出す」→
          **2026-09-01 に見直し (D-C2′)。画面にも出す** (画面と PDF で表示が違う違和感の方が大きい) /
          **D-C3** 見本 p1 の「要注意項目 / 良好な項目」の語は**使わない**。
          **Elith の出力 JSON に無い文言・表現は一切使わない** (逐語ルールを見本にも適用)。
          この裁定により、軸が空のときに出していた当社の散文 (「今回の受領分からは要点を…」) も撤去した。
          **黙って空になることの検知は紙面ではなく抽出監査で行う。**
        - **採った要素とクラス**: `.rp-cover`/`.rp-brandline` (表紙) / `.rp-nums`/`.rp-num` (2 連大数字・
          **print のみ**) / `.rp-axis`/`.rp-badge` (章扉) / `.rp-h3` (`■` + 左 teal 縦バー) /
          `.rp-table` (teal ヘッダ・白抜き・**ゼブラなし**) / `.rp-lrow`/`.rp-lkey`/`.rp-lval` (左ラベル型) /
          `.rp-wrow` (週プラン) / `.rp-er` (**淡赤はここだけ**) / 走りフッター (`@page` のマージンボックス・印刷時のみ)。
        - **採らなかった要素**: 見本の 注記 / 2 カラム対比ボックス / 番号つき小見出し /
          teal ヘアライン見出し / 連絡先ボックス。**受領 JSON にその型で出す中身が無いため** —
          **型を先に置くと、埋めるために中身を作ることになる**。受領側に材料が出たら足す。
        - ~~**フッターにページ番号を入れない**。CSS だけでは採番できず、書けば捏造になる。~~
          → **撤回 (2026-09-03)**。`@page` のマージンボックスで `counter(page)`/`counter(pages)` が
          使えることを実測で確認 (Chrome/Edge 131+)。**ブラウザが数えた実際のページ数**なので捏造でない。
          走りフッター＋ページ番号を入れた (下記・spec §4.10)。
        - **契約は無変更で通った**: モックを見本のトークンで作り直しても `sheet_contract_type{1,2}.json` は
          **バイト単位で不変** = **中身は 1 文字も動かしていない**ことの機械的な証拠 (契約は紙面の中身だけを
          見て CSS を一切見ないため。spec §1.3.10)。
        - **【紙面が無かった 2026-08-30・発注者指摘「モックと全く違う」】正本 spec §4.3.5。**
          色・見出し・表の型・バッジ = **要素**は見本どおり入っていたのに、**それを載せる「紙」が
          無かった** (実測: モック 紙面 704px / 実装 1280px・表 588px→1248px・地の色が出ない)。
          アプリの画面に要素が並んでいるだけで、紙面として読めていなかった。
          - **見落とした理由**: 紙面契約は**中身しか見ない**(設計どおり)。`verify:screen` は
            「器の幅がダッシュボードと一致するか」を見るもので、**紙が在るかは誰も見ていなかった**。
            → `verify:screen` に **④紙面が在るか**を追加 (紙と地が別色か・表紙と本文枠が在るか。
            色の細部・余白・影は見ない)。**外して落ちることも確認済み**。
          - **【幅の裁定 2026-09-05・発注者・上書き】紙面 1000px + 行長 45em。** 正本 spec §4.3.5。
            発端は「PC の HTML 表示の改行が、枠に合わせて直したはずなのに直っていない」。
            **実測すると行長 38em は全幅で効いており (40em 超で折り返す要素 0 件) 直っていた** —
            合っていなかったのは**紙面の幅**。器いっぱい (1280px) だと本文 608px が紙面の
            **48%** しか使わず、表 1079px と食い違って「枠に合っていない」と読めた。
            → **器はダッシュボードと同じまま据え置き、`.rp-sheet` だけ `max-width:62.5rem`**。
            **これは下の 2026-08-30 の「`.rp-sheet` に max-width を置かない」を置き換える。**
            - **紙面と行長はセット**。紙面 1000px + 38em のままだと本文が紙面の **61%** =
              「白い紙が大きくなっただけ」(実測)。紙面 1280px + 行長だけ拡大だと 1 行 67 字で
              2026-08 の是正に逆行。**片方だけ動かすと静かに元へ戻るので `verify:screen` が対で見張る**
              (紙面が上限のとき本文はちょうど 45em であること)。退行 3 種で落ちることを確認済み。
            - **A4 相当 768px は不採用** (4 案を実撮して提示・①)。画面/印刷/モックが完全一致する
              唯一の案だが**PC で狭すぎるという発注者判断**。帰結として**画面 45 字 / 紙 38 字**。
            - ~~**印刷は `.rp-plain` で 38em に据え置く**~~ → **撤回 (発注者指示 2026-10-07・spec §4.3.7)**。
              **目的は読みやすさ。ページ数は目安 (「20 ページは目標の目安」)。**
              2026-09-05 の据え置きと禁止事項「12px 以下を作らない」を発注者が明示的に上書き。
              **印刷だけ** ①行長 38em → **44rem** (A4 の本文領域 704px いっぱい)
              ②左右余白 8.1% → 5% ③**全編 (巻末の全文) だけ 14px / 行送り 1.65**
              ④表 13px ⑤出典 13px → 11px ⑥段落の余白と章の隙間を詰める。
              → **タイプ1 21 ページ / タイプ2 22 ページ** (変更前 29/30)・使用率 97.3%。
              - **【要点】読む部分 (ダイジェスト) は紙でも 16px / 行送り 1.7 に据え置く。**
                長さの正体は**紙面の高さの 87% を占める「全編」= Elith の全文 20,000 字**で、
                ダイジェストは 1,478 字しかない。**長いのは読む部分ではなく巻末の全文**なので、
                そこだけ付録の級数へ落とす。**一律 14px/1.55 で 20 ページにする案は却下**
                (発注者:「文字が小さく行間が詰まっていても読みにくいでしょ？」)。
              - **横幅だけでは効かない** (実測: 行長 +17% で 29 → 28 ページ = 1 ページ)。
                効く順は **全編の級数 → 行送り → 行長 → 段落の余白**。
                構造的な詰め (段落 200 個 × 6px = 2.4 ページぶん) は**読みやすさを損なわない**。
              - **`em` で行長を書かない** — 級数を下げると行長も一緒に縮んで横幅拡大が
                打ち消される (14px × 45em = 630px)。**`rem`** で書く。`none` にもしない
                (`?print=1` を画面で開くと 1 行 82 字になる)。
              - **横幅の実体は `report.astro` の `PRINT_SIDE_PAD` 1 か所**で、
                `.rp-plain .rp-inner` / `.rp-cover` と `@page` の走りフッターの両方をそこから出す
                (別々に書くと帯だけが本文とずれる)。
              - **`@media print` に載せないのは不変** (iOS の 共有→PDF は印刷 CSS を通らない)。
              - 見張りは **`verify:screen` の 6 件** (CI の A 層。`verify:print` は poppler と
                和文フォントの都合で CI に入れていない) — **最重要は「紙のダイジェストが 16px」**
                (ページ数のために一律で下げる退行を捕まえる) と**「画面が 16px のまま」**
                (漏れても画面は小さくなるだけでエラーにならない)。
                `verify:print` の**ページ数上限は 22** (実測 21 + 余裕 1。**余裕 2 では
                行送りを戻すだけでちょうど 22 になり退行注入が素通りした**)。
                **退行注入 7 種**で名指しに落ちることを確認済み。
            - **中央寄せにしない** — `.rp-inner` は縦 flex なので `margin-inline:auto` だと
              **短い段落だけ縮んで中央へ寄り見出しと頭が揃わない** (モックで実測・2026-09-05)。左揃えが正。
            - **スマホは 1px も動かない**。**タブレット (768/834) だけ本文 608→642px (38→40 字)**
              (器の中身 643px で 45em が当たらず器で止まる)。実測 8 幅で横スクロールなし。
            - 全編は `.rp-sheet .md-region p/li` で**紙面の中だけ** 45em。`.md-region` の既定 38em は
              `/result` 等 他ページのものなので触らない。
            - モックも同段に揃えた。**紙面契約 JSON はバイト単位で不変**=中身は 1 文字も動いていない証拠。
          - **【幅の裁定 2026-08-30・発注者・上記で上書き済み】確定事項が衝突していた** —
            ①「`/report` はダッシュボードと同じ幅 (`width="app"`)」 ⇔ ②「見本=A4 紙面をトレース」
            (モックは 44rem 固定)。**裁定 = 幅は① / 紙面の器は②**
            (「幅は、モックと同じ固定にしないで、ダッシュボードと一緒にして」)。
            → `.rp-sheet` に **`max-width` を置かない**。白地・上部 teal ルール・本文左右 8.1%・
            地 `#F2F2F2` に浮く見え方は見本どおり。行長は器でなく本文側で 38em に止める。
            **紙面の幅だけがモックと違う。これは裁定であってずれではない** (契約は中身しか見ないので落ちない)。
          - 実測: 器=紙面=1280px (ダッシュボードと一致) / 紙 `rgb(255,255,255)` /
            地 `rgb(242,242,242)` / 本文 608px / 表 1248px→**1079px**。
          - **【モックの幅も揃えた 2026-08-30・発注者指示】** 以前はモックだけ 44rem 固定で、
            実装と並べると**紙面の幅だけ食い違って**いた。モックにも BaseLayout `WIDTH.app` の段
            (base28/sm42/md48/lg64/xl80/2xl88 rem) を写し、**行長は本文側で 38em** も入れた。
            実測: 390/768/834/1280/1440/1600 の全幅で ダッシュボード=実装=モック1・2 が同幅。
      - **【②の下に数直線を移植 2026-08-30・発注者指示】正本 spec §4.3.6 (裁定 D-C4)。**
        「見本の横並びは尊重しつつ、その下にダッシュボードのバーグラフ表示のレイアウトを移植」。
        **見本 p1 の 2 連大数字は変えず**、その下に `HealthAgeCard.astro` の数直線を移した
        (`?print=1` のみ = 裁定 D-C2 の範囲内)。**当社アプリに既にある型の移植**なので
        「見本にない型を発明しない」(§4.3.2) には当たらない。
        - **出すのは 2 値と目盛りだけ**。ゾーン塗り分けをしない・**差の解釈文を添えない**
          (ダッシュボード側の「実年齢より N 歳 低い」バッジと出典 details は移植しない = §4.1 逐語)。
        - **値は紙面と同じ回のもの**。ウェルネス年齢 = **Elith 受領値** / 実年齢 = 当社
          `health_age_scores`。**2 値が揃わない回は描かない** (片方だけで位置を作らない)。
        - **点に主色 `#3BB6AE` を使わない** — 白地に 2.5:1 で WCAG 1.4.11 (3:1) 未達。
          ダッシュボードと同じ brand-600 (#287F86 = 4.7:1)。帯は `--rp-teal-circle`
          (`--rp-teal-bg` はトラック上でほぼ見えなかった=実測)。
        - **`.rp-gauge` に `print-color-adjust: exact` が要る**。背景色だけで成立する図なので、
          無いと「共有 → プリント」経路で地色が落ち**点も帯も消えて空白の帯になる**。
        - 実測: 390・768・1280 の全幅で左右端が `.rp-nums` と一致・目盛りのはみ出しと重なり無し。
        - **【裁定 D-C2′ 2026-09-01・発注者指示】画面にも出す。** 当初は `?print=1` のみ
          (ダッシュボードで表示済みだから) としていたが、**画面と PDF で表示が違う違和感**の方が
          大きい、という判断。②の 2 連大数字と数直線は**画面・PDF 共通**になった。
      - **【ダイジェストから全編へ送る導線 2026-09-01・発注者裁定】正本 spec §4.9。**
        5 案をモックで比較し **案 03「カード下端の淡色バー」**を採用。カード末尾に出典と操作を
        1 つにまとめた**幅いっぱいの押せる面**を置く (文言=「詳しい説明を読む」+ 小さく出典)。
        - **色は見本にあるものだけ** — 地 `--rp-teal-panel` / 枠 `--rp-teal-circle`。
          **淡赤は救急サイン専用**なので使わない (裁定 D-C3 の波及)。タップ領域 44px 以上 (実測 71px)。
        - **`?print=1` には出さない** (紙に押せないボタンが印字されるため)。
        - **押しても何も起きないリンクを置かない** — 飛び先は `ChapterSpec.detailKeys` を順に見て
          **最初に紙面へ出ている章**。`report.sections.hidden` で隠した回は導線ごと消える。
        - **畳んだ章は先に開く** — クリック / `hashchange` / 直接ハッシュ の 3 経路すべて。
          `hashchange` を最初に取りこぼした (同一ページ内のハッシュ変更では script が再実行されない)。
        - あわせて**出典行 11px → 13px** (禁止事項「12px 以下を作らない」に触れていた)。
          **印刷だけは 2026-10-07 に 11px へ戻した** (spec §4.3.7・発注者指示)。
          級数は `global.css` の **`.rp-src` 1 か所**が持つ (画面 13px / 印刷 11px)。
          **画面は 13px のまま** — `verify:screen` がそれを見張る。
          **ページ数への寄与はほぼ 0** (1 カード 1 行)。効いているのは全編の級数と行送り。
        - **紙面契約はこの変更を検証しない** (本文の文字しか見ない) ので `verify:screen` 側で見る。
          印刷ガードを外すと落ちることを実測で確認済み。
      - **【冒頭の総括 = アブストラクトを見本どおりに 2026-09-03・発注者指示】正本 spec §4.11。**
        「アブストラクトの表示セクションをウェルネス年齢のセクションの次に」「**そのまま、見本通りに**」。
        **見本 p1 の並びをそのまま採る** = 表紙 → 2 連大数字 → **総括の散文**。
        - 置き場所 = ウェルネス年齢 (2 連大数字＋数直線) の**直後・主軸 A の帯の前**。
        - 中身 = 受領 `abstract` の**全文そのまま** (要点の抜き出しをしない=「そのまま」)。
          **見出しも枠も付けない** (見本 p1 に見出しは無い = 当社が見出しを作らない)。
          段落割りは表示の規則 (`paragraphizeJa` 2 文ごと) をそのまま使い**文字は増減しない**。
        - **全編からは外す** (同じ文が 2 度出ない)。トピック 39 → **38 件**・文は 1 つも捨てていない。
          導線も付けない (飛び先の章が無い = 押しても何も起きないリンクを置かない)。
        - 実装 = `DigestCardVM.lead`。軸の繰り返しからは外れるが**紙面契約には通常のカードとして入る**
          (文が変われば契約 JSON の差分に出る)。`report.sections.hidden` に `abstract` を入れれば消える。
        - **既知の重なり**: 主軸 A「今回の所見」はがんリスク検査の項目名を含む文を
          アブストラクト/総評から選ぶので**冒頭の総括と 1 文重なる回がある**。
          **当社の判断で A から落とさない** (A の中身は §4.0.1 の裁定事項)。
        - 契約はモックから再生成 (タイプ2 7→**8** カード / タイプ1 6→**7** カード)。
      - **【改ページ・余白・ページ番号 2026-09-03・発注者指摘】正本 spec §4.10。**
        印刷した PDF を見て「改ページ、ヘッダー・フッターの余白が美しくない。ページ番号はあった方が良い」。
        **真因は印刷 CSS が カード・表・章 を丸ごと `break-inside: avoid` にしていたこと** —
        1 ページに入りきらない塊が丸ごと次ページへ送られ、**手前に巨大な空白**が残っていた。
        加えて `@page` の余白指定が無く、本文が紙の上下端に触れていた。
        - **実測 (preview=1 を PDF に焼いて比較)**: 32 ページ → **30 ページ** /
          本文領域の平均使用率 81.2% → **96.5%** / 使用率 50% 未満のページ **5 枚 (最悪 1.7%) → 0 枚** /
          上下の余白 無し → 上 16mm・下 14mm / ページ番号 無し → **N / M**。
        - **割ってよいものは割り、割ってはいけない最小単位だけを守る**: `break-inside: auto` =
          `.rp-card`/`details`/`table`/`.card` ・ `break-inside: avoid` = `.rp-nums`/`.rp-gauge`/
          `.rp-lrow`/`.rp-wrow`/`.rp-er`/`.rp-axis`/`tr`/`li` ・ `break-after: avoid` = 見出し
          (「全編」だけのページが出ていた) ・ `thead` は `table-header-group` で teal ヘッダを繰り返す。
        - **余白とページ番号は `@page`**。`margin: 16mm 0 14mm` (左右は `.rp-inner` の 8.1% が持つ)・
          `@page :first { margin-top: 0 }` で表紙の teal 帯は紙の端まで。
          **走りフッターは 2 本目の `@page` に分ける** — マージンボックス未対応のブラウザでは
          その塊だけが捨てられ、**余白指定は生き残る**。氏名と作成日は SSR で CSS に埋めるため
          `<style is:inline>` で出す (Astro の通常の `<style>` は静的な値しか持てない)。
        - **`.rp-sheet-foot` は撤去**。紙面の最後に 1 回しか出ず、見本の「全ページ下の帯」に
          なっていなかった。作成日と版は表紙に印字済みなので欠けない。
        - **検証 `npm run verify:print`** (新設・要 dev と poppler-utils)。`?preview=1&print=1` を
          **実際に PDF へ焼いて**、①表紙に番号が無い ②2 ページ目以降の全ページに連番
          ③使用率 50% 未満のページが無い ④紙の端にインクが触れていない を測る。
          **3 つとも壊して落ちることを確認済み。**
        - **未確認**: マージンボックスの対応は Chrome/Edge 131+ (出典 developer.chrome.com/blog/print-margins)。
          **Safari・Firefox は未確認**。**印刷ダイアログで余白「なし」を選ぶと `@page` は上書きされる**
          (余白も帯も消える) — 発注者の PDF はこの状態と一致していた。
      - **【「手元に残す」を端末別に作り直した 2026-09-02・発注者裁定】正本 spec §4.4。**
        テストユーザーから「分かり難い」。**iPhone 1 機種ぶんの手順しか無く**、Windows・Mac・
        Android にも同じ文が出ていた (**PC に「共有ボタン」は無い**ので読んでも実行できない)。
        5 案をモックで比較し **案 1 (端末を見分けて 1 本だけ) ＋ 案 3 (ボタンを 1 つにして PC は
        押すだけ)** を採用。実装 = `src/lib/save-steps.ts` + `report.astro`。
        - **押すものは 1 つ**「PDF にして保存する」。以前は 2 つ並び、しかも
          **「端末に保存する」を押しても保存されなかった** (手順が出るだけ)。
          **PC は押すと `?print=1&autoprint=1` へ送られ印刷ダイアログが直接開く**ので、
          読む手順は「PDF に保存」を選ぶ 1〜2 行だけ。**スマホには付けない**
          (Apple/Google の公式経路はブラウザのメニュー側で印刷ダイアログを通らない)。
        - **手順は公式の一次資料から起こす (R3)**。旧手順の「**指 2 本で広げる**」は公式に無い。
          Apple は 共有 →「マークアップ」→「完了」→「ファイルを保存」= **旧より 1 手少なく
          ジェスチャも不要**。4 端末の出典 URL は `save-steps.ts` の各 `source` と spec §4.4 の表。
        - **fail-safe が要件**: **サーバは 4 端末ぶんを全部描く** (端末はブラウザでしか判定できない
          = サーバ側で判定しない)。JS が動かなければ 4 つとも見えている・ボタンの既定の飛び先も
          `?print=1`。**判定できなかった回だけ 4 択を出す** (当てずっぽうで 1 つ選ばない)。
        - **iPadOS 13+ は Mac の UA を名乗る**。閾値は **`maxTouchPoints > 0`** —
          `> 1` だと実測で Mac 判定に落ちた (デスクトップの Mac にタッチ画面は無い)。
          取り違えると**手順そのものが的外れになる**ので `verify:screen` が UA 別に見張る。
        - **文言は app_config `ui.save_steps` で差し替え可** (OS 更新でメニュー名が変わるため)。
          書式 `端末キー=手順1｜手順2｜手順3` をカンマ区切り。**上書きは素の文**になる。
          解釈できないキー・空の手順は無視 = **手順が 1 行も無い状態を作らない**。
          → **app_config 現行 32 件**。
        - **検証**: `verify:screen` に ①端末 4 種が描かれ判定不能なら 4 つとも見える
          ②**印刷ビューに保存手順が出ていない** ③UA 別 (Windows/Mac/iPhone/**iPad**/Android) の
          分岐と `autoprint` の有無 を追加。**3 つとも壊して落ちることを確認済み**。
        - **`?save=1` の開閉は廃止** (手順が 3 行になったので常時表示)。
        - **実機確認は未実施のまま**。マークアップ経由の PDF が `?print=1` の紙面をそのまま写すかは
          手元の Chromium で再現できない。**iPhone・Android の実機で 1 回ずつ通す**のが完了条件。
      - **【紙面の色を印刷でも必ず出す 2026-08-30・発注者指示】正本 spec §4.4。**
        ブラウザの印刷ダイアログの**「背景のグラフィック」は既定がオフ**で、そのままだと
        `background` の色が全部落ちる。実測 (Chromium `printBackground:false` で同じ
        `?print=1` を PDF 化して比較): **表紙の淡 teal パネル・円モチーフ・章扉の帯・
        丸バッジ・表の teal ヘッダが白く抜け**、見本トレースが文字と罫線だけになった。
        → **`.report-sheet` に `print-color-adjust: exact`** (紙面の中だけ。他の画面に広げない)。
        実測: 対処前 表紙パネル `rgb(255,255,255)` → 対処後 `rgb(240,250,251)`=`#F0FAFB`。
        **未確認**: iOS Safari の既定値と設定項目の有無 (§4.4 の実機未確認に含む)。
      - **【モックを画面から見せる 2026-08-30・発注者指示】正本 spec §4.7。**
        タイプ1 を関係者に先に見せるため、`docs/elith/mock/*.html` を**1 バイトも
        書き換えずに**返す口 `GET /report-mock/{1,2}` を足し、`/dashboard` の
        「デバッグ (テストフェーズ確認用)」にリンクを置いた。**実装ではなくモックそのもの**
        なので「タイプ1 を PDF から推測して作り込まない」(§2.1) は破っていない。
        個人情報は無い (「（ご本人氏名）様」/ 合成検体・DB を引かない)。
        **デバッグ欄を遮蔽するときにこの口も一緒に閉じる。**
        - **【撤去済み 2026-09-01・発注者指示】**「モックは元々**本番画面で見せるものでもない**」。
          タイプ1 の実装ができたので口の役目は終わり、`/report-mock/[type]` とリンクを削除した。
          **モックは紙面の正のまま**リポジトリに在り、突き合わせは `verify:sheet-contract` が機械で行う。
          デバッグ欄に残るのは `?preview=1|2` (受領 JSON から本番のレンダラで生成した紙面) だけ。
        - **【重要な発見】リポジトリのモックは CSS が落ちていた** (spec §4.7.1)。
          `.anno`(解説の破線箱)・`.cyclab`/`.cycle`/`.now`(検査サイクル)・`.filled`・
          `.j-o`/`.j-w`/`.j-x`(判定の色。**タイプ2 も**)・`--alt` ほか 5 トークンが**未定義**で、
          **解説ブロックが紙面の本文と同じ見た目で流れていた** (モック自身の banner は
          「破線のブロック」と書いているのに)。原因は 2026-08-30 の見本トークンでの作り直しで
          新トークン表に無いルールが落ちたこと。値は**オーサライズ済の公開 Artifact
          (`d633fc3f…`) から取って復元**した (こちらで作った色ではない)。
        - **紙面契約はこれを検出できない**。契約は `data-card`/`data-axis`/`data-note` と
          **本文の文字だけ**を見て CSS を一切見ない → **「契約が緑=モックが正しく描けている」
          ではない**。実際この復元でも契約 JSON はバイト単位で不変だった。
      - **【「中身が空」の真因 = seed の旧デモ行 2026-08-30・実測確定】正本 spec §4.5.1。**
        **2 時間 admin ゲートを追ったが、ゲートは原因ではなかった。** 本番の自己診断
        (`GET /api/debug/viewer`) 実測: `is_admin=true` / `demo_fallback_enabled=true` /
        **`received.rows=4` 最新 `2026-01-24`**。
        - **実データが在るのでサンプル (2026-08-26 受領 JSON・20,046 字) は使われない**。
          紙面になっていたのは `supabase/seed.sql` の旧デモ行 = `アブストラクト`(120字) +
          `医療受診の目安`(80字) の **2 セクション・計 200 字** (`elith-v1.0` 配列)。
          ローカル再現: ダイジェスト 2 枚 / 全編 2 章。**紙面は正しく動いていた。**
        - **admin は全員こうなる**: `seed_admin_users.sql` が `d0000001` の
          `diagnosis_results` を各 admin uid へコピーするため。`loadReportVM` は
          「実データ → サンプル」の順なので**サンプルには永久に落ちない**。
        - **直し方 (実装済み)**: 当初「サンプル優先に変えない」と書いたが、**それでは admin が
          手作業で取り込むまで紙面を確認できない** (しかも admin 全員が同じ状態)。運用でなく
          コードで閉じた → `loadReportVM` が**旧形式 (`elith-v1.0` 配列) の行を admin の
          デモ表示のときだけ飛ばし**、現行形式のサンプルを出す。
          **実顧客への影響は無い** (デモ表示が無効なのでこの分岐に入らない) /
          **現行形式の実データが入れば本物が勝つ** / **旧行は消さない**(監査のため)。
          実測: ダイジェスト 2→**7 枚** / 主軸 B **1→6 枚** / 全編 2→**10 章**。
          `verify:demo-gate` が**この分岐が `demoFallbackEnabled` の内側にある**ことを機械で見る
          (外に出ると実顧客の実データを隠すため)。
          受領 JSON を**本物として**入れるなら従来どおり `scripts/ingest-elith-report.mjs`。
        - **再発防止**: `/api/debug/viewer` の `received` に `schema_version` /
          `latest_sections` / `latest_chars` を出し、2,000 字未満なら
          「紙面が薄いのは実装ではなく行の中身」と明示する。
          **行の有無だけを見て「データは在る」と判断しない。**
      - **【本番の報告書が空だった 2026-08-30・発注者指摘「モックと全然ちがう」】正本 spec §4.5。**
        **紙面の作りは壊れていない。材料が 1 件も無かった。**
        `buildReportVM({reportText:null,checkup:null,issuedOn:''})` を通すと**画面と完全一致**
        (作成日 空 / ダイジェスト 1 枚=`a:今回の所見` / 全編 0 章 / `isSample:false`) = `emptyVM`。
        - **原因は仕様どおりの動作**。本番は `13a8a95` で「本番相当」へ切替済みで、
          `demo-data.ts:50-54` が **①env `PUBLIC_DEMO_FALLBACK` が `'false'` でない かつ
          ②uid が admin (`admin-auth.ts:44-51` のハードコード 7 件)** の AND。
          実顧客に他人名義のサンプルを見せないための保護 (同 `:40-42` に明記)。
        - **サンプルのゲートは緩めない。材料を実データとして入れる**。本番と同じ経路を通るので
          表示も本番と同じ「実データの紙面」になる (「サンプル表示」バッジも出ない)。
        - 入れ方 = `node scripts/ingest-elith-report.mjs --uid <diagnostic_user_id> --key <ADMIN_API_KEY>`。
          **uid は `/dashboard` の「デバッグ」に出ている**。キーは **Vercel の環境変数が正**で
          スクリプトは保存しない。経路は既存の `POST /api/admin/elith-report/upload`
          (**admin 取込画面は作らない** = 発注者指示)。世代管理があるので何度流しても最新 1 件。
        - **`admin_users` と `ADMIN_UIDS` の二重管理は既知の穴**: `ADMIN_EMAILS` には
          `hamada@eentry.co.jp` が「開発用バックアップ」で入っている (`admin-auth.ts:21`) が、
          `ADMIN_UIDS` に対応する行が無い = **email で admin・uid で非 admin** になり得る。
          総合テストで `admin_users` 照会へ寄せるときに併せて潰す。
        - **検証 (実測)**: `.rp-badge`/`.rp-table th` の地 = `rgb(59,182,174)`=`#3BB6AE` ・
          表紙パネル = `rgb(240,250,251)`=`#F0FAFB` ・`.rp-nums` は `?print=1` にのみ存在 ・
          `.rp-sheet-foot` は画面で `display:none` (**2026-09-03 に撤去**) ・`verify:report-model` 74/74 ・
          `verify:sheet-contract` 一致 ・`verify:screen` 全ブレークポイント一致 ・`astro check` 0 errors ・
          `astro build` 成功 ・dev で `/report` `?print=1` `?save=1` とも 200。
    - **【1 回目はリバート済み 2026-08-29】上記の前に入れた実装 (P0〜P4) は全て取り消した。**
      理由は可読化 (spec §1.1) を満たしていないこと (画面本文 20,297 字 / 受領本文 20,490 字 =
      **削減率 1%**) と、設計ポリシー (spec §1.0 = サービスの 2 本柱) に従っていないこと。
      **本機能は未実装。** 着手する人は `docs/旧版・ボツ/ai_prevention_report_HANDOVER.md` を先に読む。
      仕様の正本は `docs/旧版・ボツ/ai_prevention_report_generation_spec.md`。
      リバート内容の記録は `docs/旧版・ボツ/ai_prevention_report_REVERT_LIST.md`。
      - **リバートで戻したもの**: `report.astro` (旧 3 モード a/b/c) / `elith-report-highlights.ts` /
        `elith-report-queries.ts` / `elith-report-sample.ts` / `report-view.ts` /
        `api/admin/elith-report/upload.ts` (PDF 必須へ戻る) / `app-config.ts` / `package.json`。
      - **削除したもの**: `report-adapter.ts` / `report-model.ts` / `report-sections.ts` /
        `api/admin/elith-report/audit.ts` / `scripts/verify-report-model.ts`。
        app_config の 5 キー (`ui.cancer_screening_not_included` / `report.sections.*` 4 本) も消えた
        (**2 回目の実装で同じキーを入れ直した** → 当時 23 件)。
      - **残したもの**: `src/data/elith/report_text_20260826.json` /
        `health_checkup_20260826.json` (2026-08-26 受領分・合成検体)。**参照コードは無くなったが、
        HANDOVER §2.3 が素材の在処として名指ししているデータなので消さない。**
      - **戻した `elith-report-highlights.ts` は実データで無言で空になる**。実測: 受領 JSON
        (2026-08-26) は `（判定区分：）` **0 件** / `[pN]` **0 件**。旧サンプルにある `[pN]` 10 件は
        **アプリが PDF 抽出時に付けたページマーカー**で Elith 由来ではない (Stage2 PDF 原本も 0 件)。
        **サンプルでは動き実データで何も出ない**状態なので、作り直しでは Elith 自身の判定文
        (`基準範囲を上…` = 受領 JSON に実測 5 件) から検出し直す。`report.astro` と結合しており
        (`report.astro:7` が import)、切り離すとビルドが通らないため一体で戻してある。
      - **`checkup_values` 列のマイグレーションは残した (発注者確認 2026-08-29「適用済み」)**。
        `supabase/migrations/20260829000010_diagnosis_report_checkup.sql`。
        **一度は消したが、Supabase へ適用済みと分かったので復元した** (ファイルを消すと
        DB に列だけが残りマイグレーション履歴と食い違うため)。**`drop column` はしない** —
        受け皿は作り直しでも要る (spec §8.2「2 ファイルは包含関係でない」)。
        - **現状は読み書きするコードが無い**。`elith-report-queries.ts` は `checkup_values` を
          select しないし、`upload.ts` は `health_checkup` を受け付けない (どちらもリバート済み)。
          **列は存在するが常に null** = 無害だが、作り直しまで使われない。
        - **コメントの食い違いは前進マイグレーションで解消した**
          (`20260829000020_diagnosis_report_checkup_comment.sql`・**要 `db push`**)。
          `20260829000010` のコメントは同日の実装 (P0〜P4) を前提に書かれており、
          「`schema_version=elith-v2.0` は dict 形式」と書いてあるが**リバート後は
          `elith-v2.0` を書くコードが無い** (`schema_version` の既定は `20260601000010` の
          `'elith-v1.0'`)。`checkup_values` も「受け皿」とだけ書かれ、読み書きが無いことに
          触れていなかった。→ 両方のコメントを現状に書き換えた。**COMMENT 文のみで DDL なし**。
        - **【重要】適用済みのマイグレーションを編集して当て直さないこと。** 適用は
          `supabase db push` (未適用ぶんのみ反映・`schema_migrations` で状態管理。
          `docs/hp_ec/連携_DB適用プロセス課題と対策.md`) なので、**編集は push でスキップされ
          新環境 (`db reset`) にしか届かず、同じファイル名で中身の違う DB が並ぶ**。
          直すときは必ず前進マイグレーションを足す。

- **【管理者承認ゲートを後段に足した 2026-10-07・発注者指示】正本
  `docs/elith/AI疾病予防報告書_承認と再作成_仕様書.md`。触る前に必読。**
  Elith 受領 JSON から生成した報告書を、**ダッシュボードへ出す前に管理者が確認・承認する**。
  あわせて、生成処理の不具合を直したあとに**過去の報告書を 1 件ずつ最新版生成処理で再作成**できる。
  - **【最重要】紙面は保存されていない。** DB にあるのは受領 JSON で、紙面は表示のたびに
    `buildReportVM()` が組む。**だから生成を直してデプロイした時点で過去分の紙面も新しくなる**。
    「再作成」の実体は ①受領 JSON を取り直す ②本番と同じ生成に通して成功を確かめる
    ③上書きして `pending` へ戻し**再承認を要求する**、の 3 つ。**再作成専用の生成処理は作らない。**
  - **【承認した紙面の指紋で照合する 2026-10-07・発注者指示】** 紙面が保存されていないので
    `publish_status='approved'` だけでは足りない — **一度承認したあとに生成ロジックを直して
    デプロイすると、状態は approved のまま紙面だけが変わる**。
    → 承認時に **`ReportVM` の指紋 (SHA-256) を `approved_report_hash` へ控え、
    表示時に一致しなければ公開しない** (migration `20261007000020`)。
    報告書そのものは保存しない・版も持たない (**控えるのは 64 文字 1 本だけ**)。
    実装は `src/lib/report-fingerprint.ts` 1 本で、**承認・一覧・表示が同じ関数を呼ぶ**。
    - **ユーザー向けの判定 (`isApprovedRow` / `isPubliclyVisibleRow`) は leaf の
      `src/lib/report-gate.ts` が持つ。`report-approval.ts` に置かない** — あちらは
      再作成のため `elith-intake` → `s3` → `@aws-sdk/client-s3` を**静的に**引くので、
      ユーザー経路が import すると **`/report` と `/dashboard` の SSR グラフに AWS SDK が
      入る** (2026-10-07 に実測して是正。入れる前は 3 経路とも届いていなかった)。
      関数のサイズとコールドスタートに効くのに**画面は正常に見える**ので、
      `verify:report-approval` が import を辿って見張る。
    - **指紋の対象 = 生成ロジックが作る部分だけ**。受領 JSON・app_config
      (`report.sections.*`)・コードの定数・`cover.testedOn`/`issuedOn` は**含む**。
      **閲覧者ごとに注入される値は除外** (`cover.name` / `cycleSeq` /
      `chronologicalAge` / `wellnessAge` / `reportType` / `isSample` / `audit`)。
    - **これが要点**: 除外した値は入力をそのまま写しているだけなので**指紋は文脈に
      依存しない** → 承認側 (中立の文脈) と表示側 (本人の文脈) の指紋が必ず一致する。
      **VM 丸ごとを対象にしてはいけない** — 承認 API が閲覧者の文脈を再現することになり、
      少しでも食い違えば**指紋が永久に一致せず承認済みの報告書が全件消える**。
      利用者が 1 歳年を取る・サイクルが進む・がんリスク検査が 1 件増えるだけで落ちる。
    - **保証するのは「紙面の完全一致」ではなく「受領 JSON・生成ロジック・app_config から
      生成される承認対象部分の一致」** (仕様書 §3.3.2)。**表紙の 2 値 (ウェルネス年齢・
      実年齢) と数直線は対象外** — `health_age: null` の回の `ourWellnessAge`
      フォールバック (**意図された現行仕様**・発注者指示 2026-09-01・仕様書 §3.3.3) と
      実年齢は閲覧者側の値なので、変わっても指紋は動かない。本文・章・検査値表は全部対象。
    - **指紋が無い行 (NULL / 列なし) は照合せず公開する** — migration が `approved` へ
      移行した既存行を落とさないため。**ゲートは新しい承認 API で承認した回から効く。**
    - **`app_config` の `report.sections.*` を変えると全件が再承認待ちになる**
      (紙面の構成が変わるため・発注者了承)。管理一覧に
      **「紙面が変わった（非公開）」**を出すので admin は原因を辿れる。
    - **`/api/report-route` (トランスコスモス 10 名の PDF) は指紋を見ない** —
      紙面が S3 の組版済み PDF で生成ロジックを通らない＝照合する対象が無い。
  - **既存の `status` を使わない** (`received|extracted|published|superseded` は世代管理を兼ね、
    差し替えで承認の記録が消える。`status='published'` を読む 4 経路の挙動も黙って変わる)。
    専用列 `publish_status` / `approved_at` / `approved_by` / `publish_rev` /
    `approved_report_hash` を足した (migration `20261007000010` / `20261007000020`)。
    **`status` は 1 文字も触っていない。**
  - **既存の公開中の報告書を導入時に消さない** — migration は
    ①既定なしで列を足す → ②既存行を `approved` で埋める → ③以後の既定を `pending`、の 3 段。
    `add column ... default 'pending'` と書くと**既存全件が未承認になり全部消える**。
    **migration で報告書を一括再生成しない。**
  - **ユーザー側は 6 経路ともサーバで `approved` 限定** (`loadReportVM` / `loadDashboard` の
    `latestResult` / `/api/report-route` の署名発行前 / coach / chat / `result-queries`)。
    **CSS・JS で隠す実装は作らない。** 未承認が見えるのは `viewer.isAdmin` のときだけで、
    既定は fail-closed (外部共有リンクには見えない)。
    **列が無い環境は「全行 approved 相当」** = migration を当てる前にアプリが出ても公開中の
    報告書は消えない (列が無ければ `pending` の行も無いので未承認は漏れない)。
  - **承認されるまで利用者には何も出ない**のが仕様。取り込みは既存行を `superseded` に
    落とすので 1 つ前の承認済は世代落ちしている。**古い紙面へ遡らない。**
  - **再作成しない行が 2 種類ある**: 完成済み PDF の行 (`manual-pdf-v1` /
    `manual:transcosmos:`) と材料が無い行。**走らせるとトランスコスモス 10 名の公開中 PDF が
    `pending` に落ちて消える。** 判定は `report` の中身でなく `schema_version`/`source_key` で行う
    (「`report` が空だから止まった」に頼ると将来穴が開く。退行注入で実証)。
  - **失敗したら 1 バイトも変えない。** 順序は 材料取得 → 生成 → **成功を確認** →
    **1 本の update で**上書き + `pending` + **`approved_report_hash` も null へ**。
    生成結果が空 (章 0 件 かつ 検査値 0 件) なら `generated_empty` で上書きしない。
  - **一括再作成の API は作らない** (1 リクエスト = 1 件)。複数選択は管理画面が
    1 件用 API を**順番に**叩き、一部失敗しても残りを続けて成功/失敗/理由を出す。
  - **承認と再作成の競合**は `publish_rev` (履歴ではなくカウンタ) で止める。
    承認は `where publish_status='pending' and publish_rev=<一覧で見た値>` なので、
    確認したあとに再作成が入った回は **409** になる。
  - **`approved_by` は `adminIdentity()` の HMAC digest だけ** (base64url 43 文字の allow-list)。
    中継が送るのはサーバ検証済みの `triggeredByEmail` で、**digest は Scan-Chat-AI 側が作る**。
  - UI = wellfort-site `/admin/report-approval` (**1 画面**・未承認/承認済 の切替。
    専用の承認済ページを作らない) / 処理 = Scan-Chat-AI
    `/api/admin/report-approval/{list,approve,recreate}`。
    **「確認」は既存の代理表示 (handoff) で本番の `/report` をそのまま開く** —
    管理画面に報告書の表示処理を複製しない (「管理画面では正常でも本番では違う」を作らない)。
  - **【代理表示から抜けるリンクが 11 か所あった 2026-10-07・発注者指摘「PDF ボタンで
    氏名が異なる PDF が作成される」】正本
    `docs/specs/secure_shared_access_and_admin_impersonation_spec_20260930.md` §13.0.1。**
    承認画面の「確認」で A さんの紙面を HTML で確認したタブで
    「PDF にして保存する」を押すと、**admin 本人の、しかも未承認の報告書が PDF になっていた**
    (氏名だけでなく中身ごと別人)。
    - **真因 = `report.astro` の `q()` が `linkPrefix` を使っていなかった**。代理表示は
      URL path の `/admin-view/<ctx>` だけが対象者を持ち (`?u=` は 2026-09-30 に撤去)、
      `middleware.ts` は `/admin-view/` 以外に 1 バイトも触らないので、素のパスを書くと
      **そのタブだけ代理表示から抜けて admin 本人へ戻る**。仕様書 §13.0 が
      「admin が『A さんの画面のつもりで自分の画面を見る』のが最悪の事故」と
      名指ししている形そのもの。
    - **承認そのものは汚染されていない** — `approveReport` は `resultId` で引いた行から
      閲覧者に依らない `FINGERPRINT_CONTEXT` で VM を組んで指紋を取る
      (`report-approval.ts:283`)。**誤った報告書を承認した、ということは起きていない。**
    - **同じ付け忘れが 11 か所**: `report.astro` (`q()` ×2 導線 / client script の既定値 /
      がんリスク結果) / `result/[id].astro` ×2 / `scan.astro` ×5 / `notices.astro` /
      `coach.astro` ×2 / `chat.astro`+`live-controller.ts` (`dashboardLinkPrefix` を対で渡す)。
      **一般利用者の出力は 1 文字も変わらない** (`linkPrefix` が `''`・実測で確認)。
    - **なぜ検査をすり抜けたか**: L-7 / L-8 は `viewerPathPrefix()` という**関数の戻り値**
      しか見ておらず、**各ページが実際に使っているかを見る検査が 1 本も無かった**。
      → `verify:admin-handoff` に **⑬ L-12〜L-21** を追加 (コメントを落として
      文字列リテラルの先頭が内部ルートのものを拾う・**ALLOW は理由つき**・
      ALLOW した行の安全を別の検査で裏打ちする)。**退行注入 11 種**とも名指しで落ちる。
  - 検証 `npm run verify:report-approval` (A 層)・**退行注入 15 種**とも名指しで落ちることを確認済み
    (うち 2 件はこの注入で検査の穴が見つかり直した)。
  - **【本番反映の順序は必須・仕様書 §13.1】手順書
    `docs/operations/AI疾病予防報告書_承認機能_本番反映手順.md`。**
    **① DB migration (2 本) → ② Scan-Chat-AI → ③ wellfort-site** の順で入れる。
    アプリは列が無い環境を **fail-open** (既存の公開中の報告書を落とさないための保険) で
    扱うので、**migration 適用前に新規の Elith 取込が発生すると、その報告書は承認ゲートを
    通らずユーザーへ公開され得る**。取り込みは **2 分ごと**の cron (`/api/cron/elith-intake`・
    `*/2 * * * *`・旧: 毎日 9:00 JST) で自動で走るので、**migration はアプリより先に当て、間を空けない**。②→③ の順は、画面が先に出ると API が 404 になるため。
  - **発注者の操作が 1 つ必要**: migration **2 本**
    (`20261007000010_diagnosis_report_approval.sql` /
    `20261007000020_diagnosis_report_approval_hash.sql`) の適用 (アプリより先に当てる)。
    本番での通し確認も未実施 (この環境に Supabase も S3 も鍵も無い)。

### AI疾病予防報告書 V2 (2026-12-05 着手・発注者指示・**V1 とは別経路**)
- **V1 (`report-adapter.ts` 系・`/report`) の「逐語・LLM 禁止・前回比をアプリで組まない」は V1 の現行仕様として 1 行も変えない。**
  V2 は**事業目的が違う別仕様**として `src/lib/report-v2/` に新設し、**V2 の経路にだけ**例外を置く
  (正本 `docs/elith/AI疾病予防報告書V2_設計差分報告_20261205.md`)。V1 のファイルを import して書き換えない。
- **【2026-12-09 最終仕様確定・発注者指示・下の「LLM 専任」(2026-12-05) を Elith 配置の紙面について上書き】
  ミッション =「Elith が作成・納品した完成済みの原稿を、Wellfort が了承したデザイン (Tect様 A4 見本 20261205・21 ページ) で、
  欠落なく読みやすい PDF にする」。** Elith = 医学的評価と顧客向け原稿 / アプリ = 取得・構造化・全文配置・組版・PDF・欠落検査 /
  Wellfort = デザイン承認と最終医学確認。**問診・検査値は客観的な事実 (値・日付・グラフ) の表示にだけ使う。**
  - **Elith 原稿がある紙面では LLM に顧客向け文章を書かせない (呼びもしない)**。`pipeline.ts` は `legacyLlmLayout` を明示したときだけ
    `generateManuscript` を呼び、通常は `emptyManuscript()` (`manuscript.ts`)。既存報告書の章改訂 (`chapter-revise.ts`) は
    `CHAPTER_REVISION_ENABLED = false` で停止。**写真の生成 (`fillVisualsOnce`) と既存の承認済み機能は残す。**
  - **見本の枠は消さない・代わりの文を作らない**: 表紙の 5 つの行動 = Elith 原文 (足りない分は該当章の原文を `data-elc` で再掲) /
    「すでに良い習慣」「既にできていること」「改善したいこと」「継続」「確認・改善」= 空欄の記入欄 (`blankFrame`) /
    チェック欄 = 空欄 (`blankChecks`) / 行動チェックシート 3 枚 = 行は Elith の見出しの再掲 (食事=【主食】等・運動=種目名・
    生活管理=睡眠/生活習慣の小見出し。無ければ空欄 6 行) / 振り返り = 記入欄 + 各データの出どころと日付だけ /
    AI予測・遺伝子・推移 = 数値とグラフだけ (LLM の解説カードは出さない)。表紙の LLM「記録：」行も出さない。
  - **検証の範囲は 8 つに限る**: 全文表示 / 欠落・間引き・改変 0 / メニュー名と説明の完全性 / 章・カード配置 /
    数値・日付・出典 / URL / はみ出し・切れ・ページ番号 / 承認デザインの維持。**原稿の医学的意味・提案の適切性・
    問診回答と助言の意味的な一致をアプリで審査しない** (Elith の領分)。Elith 原稿の内容に疑問があれば Elith へ別途報告し、アプリで直さない。
  - **【2026-12-09 追加指示・上の「空欄の記入欄」を上書き】情報表示欄と利用者記入欄を分ける。** 「すでに良い習慣」「既にできていること」
    「改善したいこと」「継続」「確認・改善」は**情報表示欄**で、記入欄にしない。中身は Elith 原文の文単位の再掲 (`info-slots.ts` の
    `INFO_SLOT_RULES` = 章・小見出しと文の条件を明示した表・`data-elc`) だけ。該当文が無ければ**新しい助言を作らず**枠に
    `data-unfilled` を付けて未充足として報告する。チェック欄・行動チェックシートは**見本の承認済み固定項目** (`approved-fixed.ts` の
    `APPROVED`) と Elith 見出しの再掲で組む (単語だけの行にしない)。表紙の記録行・AI/遺伝子ページの汎用説明・各ページの説明行も
    見本の承認済み固定文を残す。**紙面の文は 3 種に分類する**: Elith原稿 (`data-elk`/`data-elc`) / 検査データ (値・日付と
    `tpl*` の定型) / Wellfort承認済み固定文 (`APPROVED`・`NOTICES`・labels)。**見本との未解決の相違が残る間は完成と判定しない・本番へ入れない。**
  - 検証: `verify:report-v2-fulltext` 101 (Elith 配置で LLM 呼び出し 0・チェックシートの行は再掲か空欄・`data-elc` は参照行の部分文字列) /
    `verify:report-v2` 267 (原稿があっても Elith 配置の紙面に LLM の文が 0 件)。LLM 原稿の機構の検査は `legacyLlmLayout: true` で残す。
- **【2026-12-05・Elith 配置の紙面については上の 2026-12-09 最終仕様が上書き】V2 の顧客向け文章は LLM 専任。** 評価・改善点・理由・助言・
  メニュー/運動の説明・5 つの行動・4 週間プラン・振り返りまで**すべて LLM が書く**。プログラムの役割は
  データ取得・JSON 解析・数値/日付/出典の管理・**整合性検証 (文章は 1 文字も直さない)**・グラフ・組版だけ。
  正本 `docs/elith/AI疾病予防報告書V2_設計差分報告_20261205.md` §8。
  - **禁止 (撤去済み)**: `templateTextPlan()` / `catalog.ts` の固定の献立・運動・助言 / LLM 失敗時の固定文フォールバック /
    不合格文を黙って落として完成扱い / プログラムによる短縮・補完・修正・言い換え。**戻さないこと。**
  - 流れ = `generate.ts`: LLM 生成 → `validate.ts` (構造・根拠 ID・数値・日付・基準範囲との矛盾・禁止表現を
    **問題として列挙するだけ**) → 問題を LLM へ返して再編集 (最大 2 回) → LLM 監査 (矛盾・過度な解釈・根拠不一致・
    意味の不一致・具体性) → 状態 `complete_pending_approval` / `needs_review` (原稿は無改変・公開不可・未解決を記録) /
    `generation_failed` (不応答・JSON でない・LLM 無し・実データ未承認 → **紙面を作らない**)。
  - 各文 `EvidenceText` に `origin='llm'`・モデル・プロンプト版 (`PROMPT_VERSION`)・生成時刻・回・根拠 ID。
  - LLM 入力は**間引かない** (全事実・正常値・AI 予測・遺伝子・問診・過去分・Elith 全章 `el:<key>`)。
    上限超過は切り詰めずに `input_exceeds_limit` で失敗 (分割は未実装)。
  - プログラムが出してよい文は `labels.ts` (見出し・欄名。「。」なし 32 字以内) と `notices.ts`
    (全顧客共通の注意書き・**`pending_approval`**) だけ。**助言の代わりに使わない**。`render.ts` に日本語リテラルを置かない。
  - 試験用スタブは `scripts/report-v2/stub-llm.ts` だけ (src から import しない・紙面に「検証用スタブ原稿」の帯)。
- **事実はプログラムが確定**。数値・検査日・病名・順位・参考資料 URL は `Fact` から出し、原稿からは取らない。
  同名別値 (遺伝子・AI 予測) は**どちらも採らず局所保留**。
- **取得範囲 = `output/user/<uid>/` と `user/<uid>/` の全体** (日付で絞らない)。取得と選定は別処理で、
  `selection_manifest` に全ファイルの使用/除外理由を残す。S3 は `s3-source.ts` (サーバ側・読み取りのみ・
  鍵は Vercel だけ)、固定スナップショットは `dir-source.ts` (**Git の外**に展開)。
- **実患者データの外部 LLM 送信は未承認** → `synthetic=false` は `generation_failed` (**固定文でも組まない**)。
  実データでの LLM 生成は**未実施**。実 LLM (Gemini) の接続も未実施 (キーは Vercel のみ)。
- **数値検証 (2026-12-05 修正)**: 検査日の年月日の数字は数値の根拠にしない / AI 予測の「5 年」「10 年」は
  その期間の結果が事実に在るときだけ / 件数は推移系列の全点を引いたときの点数だけ (根拠 ID の個数を件数にしない)。
- **実 Gemini の検証口 = `POST /api/admin/report-v2/synthetic-run`** (Bearer `ADMIN_API_KEY`・合成データ専用・
  メモリ上だけで S3/DB に触れない・保存も公開もしない)。キーは Vercel にしか無いのでここで生成する。
  正本 `docs/elith/AI疾病予防報告書V2_設計差分報告_20261205.md` §8.6。
- 検証 `npm run verify:report-v2` (合成データ・108 件・退行注入 6 種)。試作 PDF は
  `npm run report-v2:render -- … --stub-llm` (**出力先はリポジトリ外のみ**・LLM 指定なしは紙面を出さない)。
- **【2026-12-06 本番 Gemini で実測】合成データの検証生成は report-v2-worker の末尾** (`src/lib/report-v2/synthetic-run.ts`)。
  実受領の処理待ちが無いときだけ、**コミット×モデルごとに 1 回** 本番の `GEMINI_API_KEY` で生成し
  `report_v2_versions` に `source_key=synthetic:<commit>:<model>` で残す。結果は
  `GET /api/report-v2/synthetic-latest` (`?format=html`) で読める (**合成行だけ**・鍵の入力不要)。
  実測 (gemini-3.1-flash-lite・PROMPT 1.1): 生成→再編集×2→監査 = **60 秒・入力 76k/出力 23k トークン・約 $0.054**・
  `complete_pending_approval`・**A4 20 ページ**。見本との差を埋めるため `validate.ts` に **`too_thin`**
  (献立 35・運動 50・4 週間 90 字・食材 5 件の下限) を足したが、**公開は止めない** (`generate.ts` の
  `ADVISORY_CODES`。再編集を 1 回だけ頼み、新たな問題が出たら前の原稿で進む)。**止めると実報告書が V1 表示へ落ちる。**
- **【2026-12-06 ①〜④ 一括設計】正本 設計差分報告 §10。** 重要情報の選定は `brief.ts` (プログラム・章ごとの必須項目) / LLM は説明だけ /
  検証は **正確性・網羅性 (`checkCoverage`)・品質レビュー (LLM 採点・major だけ再編集)** の 3 つに分ける /
  **「全文に数値を入れる」型の硬直ルールや字数制限で品質を上げようとしない** (発注者指示) / モデル比較は `COMPARE_MODELS` /
  参考資料を含む 21 ページ / 画像は FreeTier の 429 で即停止。
- **【2026-12-06 モデル採用】V2 は `gemini-3.5-flash` (品質優先・`REPORT_V2_DEFAULT_MODEL`)。** 比較と費用は設計差分報告 §10.5。
  flash-lite は eGFR の推移を逆向きに書いた (`checkTrendDirection` が検出)。写真は Free Tier の 429 で 0/11 = 未完成。
- **【2026-12-06 画像は文章と切り離す・発注者指示】** `src/lib/report-v2/image-probe.ts`。
  worker は ①画像 1 枚だけの probe (成功=モデル・API・時間・費用 / 429=quotaId・Tier・**鍵の属するプロジェクト番号**を記録・
  失敗後 60 分空ける・配備か鍵が変われば即) → ②probe 成功後に**保存済み合成報告書の欠けた写真だけ**を生成して HTML を組み直す。
  **文章の生成・再編集・監査はやり直さない**。写真の指示文は `document.visuals.prompts` に保存 (旧い回は指示文だけ 1 回 LLM に書かせる)。
  **コミットごとの全面再生成は中止** (生成済みの合成報告書があれば再利用)。画像の鍵は `GEMINI_IMAGE_API_KEY` があればそれ、無ければ
  `GEMINI_API_KEY` (文章用は変えない)。読み出し `GET /api/report-v2/synthetic-latest?probe=1` (`&format=html` で成功した 1 枚)。
- **【2026-12-06 画像は OpenAI・文章は Gemini・発注者指示】** Google の画像は鍵のプロジェクトが無料枠扱い (quotaId `…-FreeTier`) で 429 のため、
  画像は `OPENAI_API_KEY` の `POST /v1/images/generations` (`openai-image.ts`・`gpt-image-2` → `gpt-image-1.5` → `gpt-image-1-mini`・medium・jpeg) を先に使い、
  通らない回だけ Gemini (`reportImageClient()`・合成/実受領/写真だけの再生成とも同じ口)。**送る文は `safeImagePrompt` を通す** (数字・日本語・検査/病名/医療の語を
  含めば枠ごとの一般描写へ置き換え = 氏名・検査値・病歴・UID を送らない)。認証・残高は 1 回で止める。費用は usage のトークンから ($5/$8/$30 per 1M)。
- **【2026-12-06 書体と参考資料・発注者指示 P0】** 書体は見本と同じ Noto Sans CJK JP / Noto Serif CJK JP Bold を `/fonts/report-v2/` から自前配信
  (`build-fonts.py` で CFF→TrueType 変換 = PDF に CID フォントで埋まる)。改ページは書体の読み込み後に計算し、PDF 化は `__reportReady` と
  `data-fonts=ready` を確かめてから。参考資料は選定世代の `references.text` をプログラムだけで全件 (別行の「公式参照URL」も)。
  保存済みの報告書は `rerender.ts` が組版だけ作り直す (文章・写真・グラフは再生成しない)。設計差分報告 §10.8。
- **【2026-12-06 実データの見本再現・発注者指示】** `reproduce-run.ts` が worker から**コミットごとに 1 回**、
  固定した 1 人・受領世代 2026_11_29 を `mode:'reproduce'` で生成し `source_key=reproduce:<commit>:output/user/<uid>/date/<gen>/` に保存
  (既存行・旧報告書は触らない)。**pins はフォルダ日付の一致で決めない** = S3 LastModified (受領より前)・受領値との中身一致・納品台帳の 3 つを残し、
  時刻と中身が一致しない format は `input_link_unproven`、受領後の納品が過去分に入れば `post_receipt_input_used` (どちらも要確認・外さない)。
  A (Elith 原文)/B (Gemini 原稿)/C (紙面) の突き合わせは `reproduce-compare.ts` (決定論・直さず列挙・分類 `elith_source`/`llm_added`/`layout`/`review`)。
  抜粋つきの結果は**管理者だけ** `/report-v2?run=reproduce&view=compare`、紙面は `/report-v2?run=reproduce`。
  公開の `GET /api/report-v2/synthetic-latest?reproduce=1` は**件数とコードだけ** (uid・本文・抜粋・日付を返さない)。
  **実データを作業端末へ持ち出す口 (暗号化しても) は作らない** (2026-12-06 に作りかけて差し止め)。
- **【2026-12-06 V1 廃止・発注者指示「既存V1報告書は新V2へ置き換える」「廃止」】報告書は V2 だけ。**
  `/report` はサインイン済みを**全員** `/report-v2` へ送る (代理表示の prefix 付き)。**V1 へ戻す口を作らない**
  (公開スイッチ `REPORT_V2_PUBLIC_ENABLED`・`?legacy=1` は撤去)。版選びは `src/lib/report-v2/pick-version.ts` 1 か所:
  最新の受領から作った版 (通常 `<受領>` / 見本再現 `reproduce:%:<受領>`) のうち新しいもの。利用者は ready・管理者は ready/needs_review。
  デモ表示は合成データの V2 (`synthetic:%`)。V2 が無い回は「準備中」(V1 へは落とさない)。
  **「PDF にして保存する」は V2 にも置く** (`src/lib/report-v2/save-bar.ts` を配信時に差し込む・印刷には出さない・手順は `save-steps.ts`/`ui.save_steps`)。
  動きは `public/report-v2-print.js`: PC (判定不能でもタッチでなければ) は印刷ダイアログ・スマホは端末の手順。
  **紙面の改ページ調整スクリプトは CSP のハッシュで許可** (以前は script-src 'self' で止まっていた)。
- **【2026-12-07 P0＋P1 見本準拠・発注者指示】** ①表紙は見本の位置に合わせた (`render.ts`・題 18pt・ロゴ/題/宛名/帯/5つの行動の詰め・5 枚目は全幅写真) ②宛名は**表示だけ**敬称を 1 つに (「Tect」「Tect様」→「Tect様」・保存値は変えない) ③**ブラウザ印刷の日付・題名ヘッダーを出さない** = `@page :first { margin: 0 }` (Chromium print preview の `isHeaderFooterAvailable_` は**最初のページの上下余白が両方 0 のとき**自動ヘッダー/フッターを無効にする)・表紙のフッターは紙面の中に置き、ページ数は全ページが 1 枚に収まったときだけ `01 / NN` ④重要所見の順位は外れ幅でなく `brief.prioritizeBrief` (系統・生活習慣との結び付き・推移の有無・同系統の件数・最後に外れ幅。**病名・値・並びを固定で書かない**)・系統外 (視力など) は補足 ⑤推移の系列は重要所見と同じ項目・同じ系統を先に (`rankTrends`・同じ検査種別だけ) ⑥所見ページは `fit3` でグラフまで 1 ページに収める ⑦4 週間の文が「第N週」で始まるときは見出しを重ねない (文は無改変)。
  **内容 (4 週間・運動・推移の解説・表紙の導入・表記の誤り) は `chapter-revise.ts` が LLM で「必要な章だけ」改訂する** (worker・1 起動 1 件・Gemini 事前確認が 200 のときだけ)。原稿全体・写真は作り直さない・**元の行は変えず新しい行 `revised:<版>:<元の source_key>`** に保存・`pick-version.ts` が同じ受領の版として選ぶ。差し替えるのは LLM が返した文だけで、存在しない位置・書き直し対象外の章への直しは採らない。結果は `GET /api/report-v2/synthetic-latest?revised=1` (件数とコードだけ)。新規生成のプロンプトも同じ規則へ (`PROMPT_VERSION` 3.1・`actionsIntro` 追加)。
- **【2026-12-08 Wellfort レビュー (黄様)】食事の「今回、特に見直したいこと」(`diet.focus`) は今後の行動なので「〜ましょう」の呼びかけ、
  「すでに良い習慣」(`diet.good`) は問診で確認できる習慣を何のことか分かるように (「バランスを整える意識が大切です」のような対象不明の一般論にしない)。**
  新規生成はプロンプト (`llm.ts` PROMPT_VERSION 3.3)、既存の報告書は `chapter-revise.ts` の改訂計画 `PLAN_DIET_WORDING_2026_12_08` で
  **この 2 か所だけ** LLM が書き直す (他の章・表記直し・写真はやり直さない・新しい行 `revised:diet-wording-2026-12-08a:…`)。
  改訂は計画 (`RevisionPlan` = 版・対象箇所・表記直しの有無) ごとに対象を決める。
- **【2026-12-09 P0・発注者指示「Elith受領JSONの完全反映」】Elith 受領 `report_text.json` の顧客向け原稿 (`text` を持つ全キー) を
  1 文字も削らず変えず、受領の順で紙面に全文掲載する** (`src/lib/report-v2/elith-fulltext.ts`・紙面の「AI解析レポート 全文」と
  最後の「参考資料」= 受領の `references` を URL ごとそのまま)。それまでの V2 は Elith 原文を紙面に出さず LLM の文だけを載せていた
  (メニュー説明「出汁の風味を活かす。」は LLM の文) のが不具合の正体。参考資料は資料名だけの一覧で URL が抜けていた。
  - 変換してよいのは Markdown の記号だけ (`#`/`- `/`* `/`> `/`**`/区切り線)。取り除いた文字が記号だけかを 1 行ずつ機械で確かめる。
  - ページ数は固定しない (紙面の流れで増える)。高さを固定した枠に入れない。
  - **生成・組版のたびに全文照合** (`fullTextGate`): 欠落・改変・順序・重複・URL 件数・章見出し・表示していないキーが 1 件でもあれば
    **needs_review (公開しない)**。保存済みの報告書は `rerender.ts` が受領 JSON を読み直して全文を入れ直す (RENDER_VERSION `render-2026-12-09a`)。
    受領 JSON が読めない回は書き換えない。結果は `GET /api/report-v2/synthetic-latest?fulltext=1` (件数だけ)。
  - 検証 `npm run verify:report-v2-fulltext` (CI の A 層・合成 3 通り＋退行注入 7 種) / `-- --pdf <outdir>` で PDF を作って PDF の文字と照合し、
    行ごとのページ番号・はみ出しを JSON と Markdown で出す (出力はリポジトリの外)。
  - **LLM が書く章 (メニュー・運動など) は 2026-12-05 の「LLM 専任」のまま残してある**。Elith 原文と別に LLM の短い説明が並ぶ点を
    どう扱うかは発注者判断待ち。
  - **【2026-12-09 発注者指示「レイアウトは絶対に変更するな！」】紙面のページ構成を変えない。** 同日に LLM の生活習慣ページ 10 枚を
    外して全文をその位置へ移した変更 (`render-2026-12-09b`) はレイアウトを変えたので取り消し、元の構成 (全文は末尾) に戻した
    (`render-2026-12-09c`)。**ページを外す・並べ替える変更はしないこと。**
  - **作り直し (rerender) の不具合 2 件 (2026-12-09 実障害)**: ①改訂版 (`revised:<版>:<元>`) の受領を読めず全文が入らなかった →
    `storedSourceKind()` で元の source_key から読み先を決める ②読めない行が先頭に残って後ろの行が永久に作り直されず、
    しかも改訂・見本再現が続く間は作り直し自体が走らなかった → 作り直せた件数が上限に達するまで後ろへ進む・worker で改訂より先に毎回走らせる。
- **【2026-12-09 停止・発注者承認】既存報告書の自動作り直し (`rerenderStored`) と、全文照合 FAIL を理由にした自動非公開化は止めた** (PR #429)。
  照合結果は記録だけ。再開は発注者の別途判断。件数は `GET /api/report-v2/synthetic-latest?fulltext=1` (版別・作り直し済み・照合で非公開化された件数)。
  **【2026-12-09 自動作り直しを再開・発注者指示「既存の報告書も新しい紙面で作り直して」】** worker が毎回、LLM の事前確認より先に
  `rerenderStored` を 3 件ずつ回す (文章・写真・グラフは再生成しない・受領 JSON を読み直して組版だけ)。**自動非公開化の停止はそのまま**
  (照合結果は記録だけ・status は変えない)。受領を読めない行・作り直しに失敗した行は版を上げず書き換えない。
- **【2026-12-09 発注者指示】Elith 受領原稿を見本 21 ページ (Tect様 A4 見本 20261205) の各カードへ配置する** (`render-2026-12-09e`・未本番)。
  対応表は `src/lib/report-v2/elith-layout.ts` (章キー → ページ・食事/運動/生活習慣は小見出しで振り分け・章の中は受領順)。
  受領原稿がある文書では、その章の LLM の言い換えを並べない (末尾の全文ページも作らない)。**対応表に無い章キーは例外** (紙面を作らない)。
  入りきらない分はブラウザが実寸を測って同じ見出しの続きページへ段ごと移す (`FIT_JS` の split・級数は変えない)。
  1 行まるごとの【…】は小見出しの記号として括弧だけ外す。`- **名前**：説明` は名前と説明に分けて出すが「：」は残す (文字は変えない)。
  検証 = `verify:report-v2-fulltext` の配置検査 (`checkElithPlacement`) と全文照合。**本番反映は発注者が PDF を確認して承認してから。**
  - **【2026-12-09 追加修正・判定 NO-GO のまま】** ①小見出しの振り分けは**明示の対応表** (`SECTION_RULES`) だけ。表に無い章・小見出し・見本の順序に逆行する並びは
    **LLM を呼ばずに `generation_failed`**。②Elith 受領原稿が無い/読めない正式生成は LLM の紙面へ切り替えず `generation_failed` (`elith_source_missing`)。
    LLM だけの旧紙面は `legacyLlmLayout: true` を明示したときだけ。③見本の要素を戻した: 表紙の 5 つの行動 (足りない飲酒・検査結果は受領原稿の
    該当章の最初の文を `data-elc` で再掲。件数を減らさない・文を作らない)、p6 の「確認」バッジ (基準外のみ)・値・出典と検査日・基準範囲・次の行動枠
    (受領「医療受診の目安」が名指しした系統だけ)、p2/p3/p11/p12/p14/p15/p16 の要約・チェック欄。表紙が溢れたら余白を詰め、それでも溢れれば
    行動カードを同じ見出しの続きページへ送る。④検証 `verify:report-v2-fulltext` に実書式の小見出しを写した `realshape` と、見本の章立てから手で
    書いた期待値 `SAMPLE_SPEC` (対応表から作らない) を追加。**残り**: 表紙の記録行・すでに良い習慣・運動の 2 枠・睡眠タイル・腎機能以外の次の行動・
    チェック欄の文を Wellfort 承認の固定文にするか・実データ検証。
  - **【2026-12-09 残課題の一括解消・render-2026-12-09f・判定 NO-GO のまま】** ①表紙の行動カードに「記録：」(原稿 `actions[].tracking`・ある行動だけ)
    ②「すでに良い習慣」・運動の「既にできていること／改善したいこと」・睡眠の「継続／確認・改善」は**枠を常設**し中身は問診 (LLM・出典「○年○月○日の問診」)。
    回答が無い回は `L.noInput`「回答データがありません」で**枠は消さない・埋める文は作らない** ③睡眠タイルは値がある項目を必ず出す
    ④p6 の次の行動は受領「医療受診の目安」のうち**その系統の基準外項目を名指しした文だけを原文で再掲** (`data-elc`)・無い系統には出さない・
    基準範囲の無い項目にバッジを付けない ⑤`FIT_JS`: 続きページの送り先が注記だけなら直前の段を一緒に送る (削除・縮小しない) /
    流れるページにも fit1〜3 (余白だけ) を当てる = 2px の超過で表紙の総ページ数が消えていた不具合の修正。
    **検証データは目的ごとに分ける**: 原稿の完全性=Elith 実 JSON / レイアウト=整合した合成 / 医学的整合=同一人物の実入力一式 (未入手)。
    スタブ原稿の PASS を実 LLM の PASS と混同しない。`verify:report-v2-fulltext` 95・`verify:report-v2` 266。
  - **【2026-12-09 問診の睡眠・ストレス・閉鎖】** 睡眠ページのタイルは問診の設問文をテーマ判定 (`brief.ts` THEMES) で拾い、
    アプリの実書き出し (`buildElithInterviewJson`) を通すと 3 つとも出ることを `verify:report-v2-fulltext` ⑤ で固定。
    検証 PDF で欠けたのは検証入力の不足でコードの欠落ではなかった。**選定ロジック・問診の統合・意味照合は変えない (発注者により閉鎖)。**
  - **【2026-12-09 最終仕上げ・残り 8 項目・render-2026-12-09i】** 情報表示欄は `info-slots.ts` の `INFO_SLOT_RULES` =
    **章キー＋小見出し (＋段落番号) の明示表だけ**で決める (キーワード・正規表現で分類しない=検査で固定)。表に無い/見つからない構造は
    `unsupported`/`unmapped` として `data-unfilled` で報告し、**文を作らない・LLM 監査を足さない**。
    表の小見出しはその枠に**主配置** (`data-elk`) し、ほかの枠は**再掲** (`data-elc`)。結果のポイントは DOM を受領順のまま
    CSS `.g2.swap` で見本の左右に並べ替える (全文照合の順序を崩さない)。AI予測・遺伝子は予測データから 5年/10年・倍率の
    一覧表 (`kv2`) と見本どおりの注記 (`APPROVED.aiPositionTail`/`geneticRanking`)・推移は「数字を比較するときの注意」を
    見本の行の骨＋事実の条件だけで組む (`tplSameSeries`/`tplSeparateCheckup`/`tplUnitDiffers`)・医療相談は「健康管理の記録」=lifestyle の
    健康管理習慣・「栄養・水分の確認」=nutrients。**承認済み固定文は見本に在る文だけ** (見本に無い文を足さない)。
    **未充足のまま報告する枠**: 食事「すでに良い習慣」・食材「問診でできていること」「改善候補」・睡眠「継続」= Elith に対応する小見出しが無い。
    実年齢は `HealthAgeData.actual_age` があるときだけ表紙に出す。次の行動は Elith が名指しした系統だけ (新しく作らない)。
    `verify:report-v2-fulltext` 120・`verify:report-v2` 272。**本番反映は発注者承認まで禁止。**
  - **【2026-12-09 最終確認・発注者指示】空欄の情報枠は「小見出しが無い」だけで諦めず、原稿全体を人が読んで明確に対応する文を
    対応表へ書く** (段落内の文の位置 `sentence` で 1 文だけ再掲・語の一致で拾わない・意味解析や LLM 判定は作らない)。
    確定: 食事「すでに良い習慣」= アブストラクト第 1 段落第 1 文 / 食材「改善候補」= 食事 §1 第 4 文 /
    睡眠「継続したい習慣」= 総評 §2 第 2 文。食材「問診でできていること」は原稿に該当文が無く空欄のまま (確定)。
    食材の枠を埋めた分で食材ページが 2 ページになり全体は 35 ページ。注意書き 3 件 (`notices.ts` の disclaimer /
    lifestyleSelfReport / geneticHeld) は PR #362 で入り `pending_approval`。disclaimer だけは 2026-10-28 承認文言と同一。
  - **【2026-12-09 重要文の強調・空欄の非表示・render-2026-12-09j】** ①強調は `src/lib/report-v2/emphasis.ts` の
    `EMPHASIS_RULES` = **章キー・小見出し・段落・文の位置の表だけ**で選ぶ (語の一致・LLM・検査値の評価で決めない)。
    組み上げた紙面 HTML の原稿要素 (`data-elk`/`data-elc`) の中で、その文を `<mark class="em">` で囲むだけ
    (**文字は変えない**・タグを外すと元と同一・太字やリンクをまたぐ文は囲まない・当たらない規則は何もしない)。
    色はティール (重要文) と、医療受診の目安「最優先の所見とその理由」だけゴールド。**色で危険度を判定しない。**
    CSS の左右の余白は `box-shadow` で付ける (padding だと折り返し位置で 3px はみ出す=実測)。
    ②中身の無い情報カード (`infoCard`/`slotCard`/今月の優先行動) は**見出し・枠ごと出さず** `<!--unfilled:<slot>:<status>-->` の印だけ残す。
    印だけになった 2 列の並び・段は器ごと外し、残った 1 枚は `.g2 > :only-child` で全幅。記入欄 (罫線)・チェック欄・
    承認済み固定文・Elith 全文は対象外。実原稿で隠れたのは食材「問診でできていること」1 枚 (35→34 ページ)。
    検証 `verify:report-v2-fulltext` 125 (強調は位置表の文だけ・ゴールドは医療受診の目安だけ・外すと元と同一・空の並びが残らない)。
- **【2026-12-10 タイトルの重複をなくす・Welltect 指摘・発注者承認】** 章が 1 ページに収まらないとき、続きのページに
  大見出し (h1・表紙の「今月から始める N つの行動」) を写さない (`FIT_JS`。英字の小見出しは残す)。章の最初のページの
  大見出しの下に「この章の内容」= その章の Elith 小見出しの再掲 (`data-elc`・2 つ以上のときだけ・メニューと参考資料は除く)。
  見本デザインからの承認済みの変更。小見出し一覧の分だけページが増える回がある (検証データで +1〜2)。
  **あわせて 2026-12-10**: 情報欄のうち文の位置で決めていた 3 つ (食事「すでに良い習慣」・食材「改善候補」・睡眠「継続したい習慣」)
  を出さない (別の原稿で注意点の文が「良い習慣」に出た)。**位置・語の一致で文の意味を決める処理は、LLM が Elith 原文の文番号を
  選ぶだけの方式へ移す** (発注者承認: Elith 配置の紙面でも「選ぶだけ」の LLM 呼び出しは可・実患者の Elith 原稿の Gemini 送信も可。
  書き換え・要約はしない・該当なしは出さない・取り込み時に 1 回だけ判定して保存)。対象 = info-slots.ts / emphasis.ts /
  表紙 5 つの行動のテーマ判定 / 気になる数値の「次の行動」。**→ 2026-12-10 実装済み (下)**。
- **【2026-12-10 実装・位置と語の一致をやめ LLM の「選ぶだけ」へ】** `src/lib/report-v2/elith-select.ts`。
  Elith 原稿の本文の各文に番号 (`<章キー>:<行番号>:<文番号>`) を振って Gemini (`task='select_elith'`・responseSchema 強制) に渡し、
  **番号だけ**を返させる: 選ぶ欄 7 つ (dietGood/foodHave/foodTry/exGood/exImprove/sleepKeep/sleepImprove・各 0〜3 件) /
  強調する文 (全体 40・1 小見出し 2 件まで。ゴールドは小見出し「最優先の所見とその理由」の文だけ) /
  表紙の各塊のテーマ (diet/exercise/sleep/alcohol/checkup/null) / 気になる数値の各カードの次の行動 (医療受診の目安の 1 文か null)。
  - **返った番号はプログラムが全部照合**して外れは捨てて数える (`dropped`)。**文は 1 文字も書かせない・直さない** (原文の文をそのまま再掲)。
  - 判定は受領ごとに 1 回だけ。`document.elithSelection` に保存し、**原稿の指紋 (`textHash`) が一致するときだけ使う**。
  - **選択が無い回は fail-closed**: 選ぶ欄・強調・表紙のテーマ写真と見出し・飲酒/検査結果の再掲枠・次の行動を出さない (全文掲載は変わらない)。
  - 位置表 `EMPHASIS_RULES` と info-slots の位置参照は廃止。見出しで決まる欄 (summaryKeep/Check/Priority・hmRecords/Nutrition) は表のまま。
  - 呼び出し口は 2 つ: 新規生成 (`pipeline.ts`・失敗は `elith_selection_failed` を記録して紙面は作る) と
    保存済みの作り直し (`rerender.ts` の `select`・worker が Gemini を渡す。**落ちた行は版を上げず 30 分後にやり直す**=失敗として固定しない)。
  - 運動の「既にできていること／改善したいこと」は、段落を移す主配置から**原文の文の再掲**に変わった (段落は本文の流れに残る)。
  - 検証 `verify:report-v2-fulltext` 171・`verify:report-v2` 282 (スタブの選択・照合・指紋違い・選択なし・作り直しの再試行)。退行注入 6 種。
  - **【2026-12-10 追加・発注者指摘「結果のポイントの内容が変」】** 「今回の結果のポイント」の「できていること — 継続」「改善・確認が必要」も
    LLM の選択欄 (`summaryKeep`/`summaryCheck`) にした。旧は総評の小見出し (§2 / §1) を丸ごと入れていたため、「改善・確認が必要」に
    良好の文が入り、左右の入れ替え (`.g2.swap`) で 2→1→3 の順・見出しが 2 段に見えた。**選べるのは総評の章の文だけ** (`SLOT_CHAPTERS`)・
    **良い点と注意点の両方を含む文は選ばない** (文は書き換えられないため)。総評の小見出しの全文は 2 枠の下に原稿の順 (1→2→3→優先行動 4) で載せる。
    `SELECT_VERSION` は `elith-select/2` (旧い選択は作り直しで選び直す)・`RENDER_VERSION` `render-2026-12-10f`。
    **選び間違いは機械で止められない** (意味の判断なので語の一致で検査しない方針) — 最後の網は公開前の承認。発注者は推奨案として了承。
    検証 `verify:report-v2-fulltext` 177 (2 枠は総評の文だけ・小見出しを丸ごと入れない・総評の全見出しが原稿順)。退行注入 2 種。
- **【2026-12-16 組版の基本原則の改訂・Wellfort レビュー①〜⑥・発注者承認のうえ同日本番反映 (`RENDER_VERSION` `render-2026-12-16a`)】正本 設計差分報告 §11。**
  ①Elith JSON が唯一の原稿 (全文・無改変) ②**見本の見出しは必須ではない**: 内容依存の見出し (`info-slots.ts` の `CONTENT_HEADINGS`) は
  一致する中身 (LLM の選択・検査値の事実) があるときだけ出し、無ければ枠ごと出さない。一致しない Elith の文は章・小見出しの文脈のまま全文載せる。
  「今月の優先行動」「健康管理の記録」「栄養・水分の確認」「検査値と対応する行動」「食材の選び方」「1か月の食事改善プラン」は出さず Elith の小見出し・章名を見出しに
  ③将来必要な項目は Elith の JSON 仕様に足してもらう ④必須原稿の欠落は検証エラー (隠さない)。
  あわせて 写真は題の右の小さなアクセント (21×14mm・3:2 のまま) / ロゴは左 Welltect (大)・右 Wellfort (小) (**濃色の Welltect 画像は無い**) /
  フッター文言を撤去しページ番号だけ / 4 項目は 2 列カードに統一。承認後に版を上げ、保存済みの報告書は worker が自動で作り直す。
- **【2026-12-16 受領 JSON を画面から上げて 1 回だけ試作する口・発注者指示「S3 にも Git にも置かずに本番の処理で」】**
  `/admin/report-v2-try` (管理者 session のみ) で `report_text.json` (と任意で `blood_test.json`) を選ぶと、
  `POST /api/admin/report-v2/try` が worker の本番生成 (`live-run.ts`) と同じ処理 (本番 Gemini の文選び・写真・同じ組版・全文照合) を
  **メモリ上の `MemorySource`** で 1 回回して紙面を返す。**S3・DB・Git に保存しない**・uid は使い捨て・`ADMIN_API_KEY` は使わない。
  本文だけの回は受領世代が 2 ファイル未満になるので受領日を明示して選ぶ (reproduce)。
  あわせて見出し対応表に `運動アドバイス` を追加 (血液検査のみの受領で運動の章の先頭に章名と同じ見出しが付く)。
- **【2026-12-09 チェック欄を画面で押せるようにし状態をサーバに残す・発注者指示】** 紙面 (保存済み HTML) には手を入れず、
  `/report-v2` の配信時に `src/lib/report-v2/checks-inject.ts` (`withChecks`) が見た目と `/report-v2-checks.js` を差し込む
  (**紙面の改ページ調整 FIT より前**に置く = 欄が続きのページへ移る前に見出しを読む)。欄のキー = ページの題 + 直近の小見出し +
  行の文 + 出てきた順 のハッシュ (14 桁) + 列番号。状態は `diagnosis.report_v2_checks` (1 人 × 1 受領 = 1 行・**受領はサーバが決める**・
  版や組版の作り直しを越えて引き継ぐ・migration `20261209000010`・**要 db push**) に `POST /api/report-v2/checks` で保存
  (送るのはキーだけ・本文と氏名は送らない)。代理表示・共有・デモは保存しない (分類 B・画面の中だけで切り替わり理由を出す)。
  **PDF は同じ画面を印刷して作るので、読み込んだ最新の状態が載る** (`report-v2-print.js` は `__checksReady` を待つ・
  チェック印は `print-color-adjust: exact`)。表が無い環境では読み込みだけ空で返し報告書は開ける。
  検証 `npm run verify:report-v2-checks` 27 (実ブラウザ・CI の browser-extended)・`verify:write-audit` の分類 B に追加。
- **未実装**: 実 LLM での品質・費用・時間の実測 / ジョブ/DB 永続化/管理プレビュー/承認・公開・V1 切替
  (V2 はまだどこにも公開されない)・見本 HTML の CSS/写真の取り込み・本番 PDF 方式 (S-3)・注意書きの承認。

### ウェルネス年齢 (旧称: 健康年齢・2026-08 確定・発注者指示)
- **名称は「ウェルネス年齢」**。画面・帳票・ドキュメントの表示名は全部これ。
  **内部識別子は据え置き** (`HealthAgeData` / `data.health_age` / `diagnosis.health_age_scores` /
  `ui.health_age_followup` / `src/lib/health-age*.ts` 等)。`HealthAgeData` は **Elith との受け渡し
  format_id なので勝手に変えない** (変更には Elith 合意が要る)。納品 JSON の `source.note` にだけ
  「ウェルネス年齢 (旧称: 健康年齢 / CABA)」と両名を書いて先方が気づけるようにしてある。
  ※ wellfort-site の企業サイト側スローガン「定年は『健康年齢』で決める」は**アプリの機能名ではない**
    ので今回の改称対象外 (`HealthManagement.astro` / `InvestmentRisk.astro`)。
- **算出は 3 段階フォールバック**。入口は `src/lib/wellness-age.ts` の `computeWellnessAge` **だけ**
  (`computeHealthAge` を直接呼ばない)。
  1. **①正規版 CABA v5.4** (`health-age.ts`)。不足項目は合理的に補填してから算出 (MCV=赤血球+Ht /
     RDW=13.0 / CRP=NLR推定→0.15 / WBC 桁正規化 / BMI=身長体重)。正本 `docs/scan/health_age_caba_v5.4_spec.md`。
  2. **②簡易版 CABA v7.0** (`health-age-simple.ts`)。血球分画・ALP・WBC・hs-CRP を持たない簡易書式向け。
     必須= 実年齢・アルブミン・クレアチニン ＋ (血糖 **または** HbA1c。血糖欠測時は eAG=28.7×HbA1c−46.7 で代用)。
     正本 `docs/scan/health_age_simple_v7.0_spec.md` (係数表・移植の復元手順・実ブラウザとの数値照合9件全一致)。
  3. **③算出不能** → 値を作らず定型文 `WELLNESS_AGE_UNAVAILABLE_MESSAGE`
     =「算出に必要なデータが不足しています。詳細は事務局へお問合せ下さい。」を提示。**文言を変えない**。
     API は 422・**保存しない** (`health_age_scores` に null 行を作らない=捏造ゼロ)。
- **実年齢は人間ドック・検診の検査日時点の年齢 (2026-12-10 確定・発注者指示)**。生年月日 × 検査日で算出する現行仕様のまま
  (`elith-delivery.ts` の `ageAt`)。表示には注記 (2026-12-10 改訂・両方の基準日を示す)「ウェルネス年齢と実年齢は、いずれも人間ドック・検診の検査日時点のものです。」を
  **1 文字も変えずに**添える = 報告書 V2 の表紙 (`notices.ts` の `realAge`) とダッシュボード (`HealthAgeCard.astro`)。
- **どの版で出したかを必ず残す**: API 応答 `method` / `inputs.method` / `model_version`
  (`CABA-v5.4` or `CABA-SIMPLE-v7.0`) / ダッシュボード見出し右。**簡易版は係数が暫定・血糖が eAG 推定に
  なり得る**ため、版を伏せて数値だけ比較しない (①②で同じ検体でも値は一致しない=②だけ tanh 圧縮がある)。

### UI / デザイン (2026-08 刷新)
- **ブランド**: 顧客向け主ブランド = **Welltect** / 運営 = Wellfort。主な利用者は 50〜65 代の経営者・役員。
- **トークンは `tailwind.config.mjs` に集約**。既存クラス名は変えず**パレットの解決先だけ差し替える**方針
  (brand-/slate- は数百箇所で使用中。改名すると差分が全ファイルに広がる)。
  brand = Precision Teal `#287F86` (操作の色) / slate = Warm Ivory〜Graphite / navy・mist・bronze・status.* を追加。
  装飾の cyan/sky/blue/indigo/violet は navy へ寄せて中立化済み。
  - **Quiet Bronze `#A98558` はヘアラインと小面積のみ**。ボタン・カード背景に使わない。
  - **ステータス色は `status.*`** でブランド色と分離。表示は必ず アイコン + テキスト + 色 の 3 点セット。
  - 配色変更時は **WCAG AA を数値で検証**すること (過去に 2 ペアが不足し調整した実績あり)。
- **禁止事項 (発注者指定)**: フルダークモード / グラスモーフィズム / ネオン・発光 / 過度な影 /
  **絵文字を本番素材にする** / 小さく薄いグレー文字 (12px 以下を作らない)。
- **アイコンは Lucide 一本 (`@lucide/astro`, ISC)**。入口は `src/components/AppIcon.astro` の**静的マッピングのみ**
  (動的な文字列ロードをしない)。JS から HTML を組む箇所は `src/lib/icon-svg.ts`。
  - **絵文字を戻さないこと**。`live-controller.ts` の Live プロンプト・`scan-prompt.ts`・`elith-samples.ts` は対象外。
- **ロゴは `src/lib/brand.ts` が解決**。`public/welltect_logo.svg` 等を置けば自動的に切り替わる。
  ブランド資産を目視トレースした代替 SVG は作らない。
- **和文の組版 (2026-08 確定・長文が読めない指摘を受けて)**
  - **【`font-mono` の和文が中国語フォントに落ちていた 2026-09-03・発注者指摘】正本 spec §4.12。**
    「漢字が変 (中国語漢字のように見える)」。**本文は正しく BIZ UDGothic** で出ており、
    落ちていたのは **`font-mono` を当てた和文** (出典行「アブストラクト」
    「医療受診の目安 §1〜§4」・走りフッターの氏名)。
    - **Tailwind 既定の `mono` には和文フォントが 1 つも無い** → 和文だけがブラウザ既定の
      フォールバックへ。実測 (PDF に埋め込まれたフォント名): 発注者の Windows/Chrome =
      Consolas + **YuGothicUI** + BIZ-UDGothic / この環境の Linux = **WenQuanYi Zen Hei (中国語)**。
    - 対処 = `fontFamily.mono` に和文の受け皿を追加 (欧文・数字は等幅フェイスのまま=
      Consolas 等は漢字を持たない・`tabular-nums` に影響なし)。`.rp-kbd` と
      **`@page` の走りフッター**にも明示。`fontFamily.sans` 末尾にも `Yu Gothic UI`/`Yu Gothic`/
      `Meiryo`/`Noto Sans CJK JP` を保険で追加 (**手前が先に当たるので既存環境の挙動は不変**)。
    - **検証 `verify:print` の ⓪** = PDF に埋め込まれたフォント名を見て中国語・韓国語向けが
      混ざったら落とす。**壊して落ちることを確認済み** (mono から和文を外すと WenQuanYiZenHei で落ちる)。
    - **この作業環境には和文が IPAGothic しか無い** (既定 sans-serif = WenQuanYi Zen Hei) ので、
      控えの PDF が中国字形になる。**和文フォントを入れてから確認する**。
      入れるのは**既存のスタックが既に名指ししているもの**だけ (新しい書体を足すと
      「この環境でだけ直る」ことになり本番の見え方を測れない) = `fonts-noto-cjk`
      (`"Noto Sans CJK JP"` は `sans`/`mono` の最後の受け皿)。**BIZ UDGothic は取得できない**
      (`github.com/google/fonts/raw/…` がプロキシに 403・2026-10-07 実測) ので、
      **控えの PDF の字形は発注者の Windows と同じではない** — 見るのは組版だけ。
  - **【走りフッターだけ受け皿が欠けていた 2026-10-07・発注者指摘「日本語が一部、中国語になっている」】
    正本 spec §4.12.1。** 2026-09-03 の対処で「`.rp-kbd` と走りフッターにも明示」と書いたが、
    **実際の並びが `sans`/`mono` と同じになっていなかった**: `FOOT_FONT` が
    **`"Noto Sans CJK JP"` を欠いて `sans-serif` で閉じて**おり、`.rp-kbd` は
    **`"Yu Gothic UI"`/`"Noto Sans CJK JP"` を欠いて**いた。
    - **「一部」の正体 = 走りフッターの帯だけ**。`@page :first` は帯を出さないので
      **表紙だけ無事**で 2 ページ目以降が中国字形になる (実測: 21 ページのうち 2〜21 に
      WenQuanYiZenHei・1 ページ目には無い。受け皿を足すと埋め込みから完全に消える)。
    - **発注者の Windows では BIZ UDGothic が当たるので帯は正しく出ていた**。中国字形が出たのは
      **こちらが送った控えの PDF**。**ただし穴は穴**で、BIZ UDGothic も游ゴシックも無い環境
      (Android・Linux・古い Windows) では帯が落ちる。
    - **`.rp-kbd` は `verify:print` の ⓪ では守れない** — 保存手順は印刷ビューに出さない仕様
      なので PDF に現れない。並びを揃えたのは規律の一貫性のためで**機械の見張りは無い**。
    - **和文フォントが無い状態で ⓪ の失敗を「環境のせい」と流さない** — ⓪ が落ちていると
      **本当の指定漏れがその陰に隠れる**。この穴は ⓪ が通る状態にして初めて見えた。
  - **`font-feature-settings: 'palt'` は使わない**。和文を詰めるので句読点・カギカッコの
    アキまで削られ、長文で文の切れ目が見えなくなる (実機 Windows で顕在化)。詰め組みが
    要るのは大きな見出しだけで、本文には不要。`global.css` の body から撤去済み。
  - **和文フォントは `BIZ UDGothic` (モリサワ UD フォント) を優先**。`tailwind.config.mjs`
    の `fontFamily.sans` で 欧文/数字 = system-ui、和文 = BIZ UDGothic → Hiragino Sans →
    Noto Sans JP の順に落とす (フォールバックは 1 文字ずつ効く)。
    - **Windows 10 October 2018 Update 以降に OS 標準搭載**なので主要利用者には
      追加ダウンロード無しで届く (出典: モリサワ ニュースリリース morisawa.co.jp/about/news/4010)。
    - **等幅版 (UDGothic) を使う。プロポーショナル版 (UDPGothic) は句読点を詰める**ため、
      今回の指摘に逆行する。欧文・数字は system-ui 側が出すので等幅の影響を受けない。
    - **Web フォントは入れない**。Google Fonts の和文は実測で 400+700 のサブセットが
      約 700KB (BIZ UDGothic 693KB / Noto Sans JP 988KB・本文 603 字で使われる分)。
      統一感のために入れるかは費用対効果で別途判断する。
  - **長文の行長は 38em (≒和文 38 字) で止める**。ワイド画面ではカード幅いっぱいに伸びて
    1 行 90 字超になり目線が戻れない。`.md-region p / li` に `max-width` を掛ける
    (表・画像は対象外)。
  - **行間は詰め気味に (2026-08 見直し)**。「文字が大きすぎる / 1 画面に入る量が少ない」の
    実体は**文字サイズではなく行間**だった。**本文 16px は据え置き** (iOS/Web の標準的な
    本文サイズで、これ以下にすると別の読みづらさが出る)。代わりに
    `fontSize.base` の行間 1.85 → **1.75**、`.md-summary p` は 2.0 → **1.75**、
    `.card` の内側余白はスマホで `p-4` (sm 以上は `p-5`) にした。
    実測 (iPhone 15 Pro 相当 393pt): 1 画面あたり 330 字 → **377 字** / サマリー全体
    5.0 画面 → **4.7 画面**。**高齢者向けに大きくする発想は採らない** (発注者指定
    2026-08:「老人向けサービスでもらくらくホンでもない。30 代でも違和感のないサイズに」)。
    老眼対応は OS/ブラウザの文字拡大に委ねる。
  - **段落化は `report-view.ts` の `paragraphizeJa()`**。Elith のレポートは 1 章が
    まるごと 1 段落 (改行なし・600 字超) で届くため、「。」2 文ごとに空行を入れて段落に割る。
    **内容には触れない** (要約・言い換え・並べ替えをしない = ミッション④)。見出し/箇条書き/
    表/引用など Markdown の構造行は対象外。
  - **文頭の主題を太字にする `emphasizeTopicJa()`** (同ファイル)。均一な灰色の塊で
    「何の話か目に入ってこない」を避ける。**どこが重要かは判断しない** — 日本語の
    主題提示部 (「〜について(は)」「〜に関して(は)」「〜としては」「〜では」「〜は」) を
    文法的に拾うだけで、マーカーが無い文は何もしない。指示語 (これは/その…) は除外。
    **1 段落 1 箇所まで** (全文が太字だと強調の意味が消える)。文字は増減させず `**` を
    挿すだけ = ミッション④ の範囲内。
  - **`**小見出し**` だけの行は `headingizeBoldLines()` で h4 に変換する**。
    以前は CSS の `p:has(> strong:first-child:last-child)` で「太字だけの段落」を
    小見出し扱いにしていたが、**`:first-child`/`:last-child` は text ノードを数えない**ため
    文中に 1 箇所強調を入れた段落まで一致し、**段落全体が太字になる**回帰を出した
    (実測 2026-08)。構造は CSS で推測せず、変換して h4 として出す。
  - **`/report` の紙面は 1000px・行長 45em (裁定 2026-09-05)**。器は下記のとおり
    `width="app"` (ダッシュボードと同じ) のままで、**紙面 `.rp-sheet` だけ 1000px で止める**。
    印刷 (`?print=1`) は A4 なので**行長 38em に据え置き**。詳細は上の【幅の裁定 2026-09-05】。
  - **`/report` (AI疾病予防報告書) は `BaseLayout width="app"`** = ダッシュボードと同じ幅
    (2026-08-29 発注者指示。旧: `flow`)。ダッシュボードのタイルから来るので、`flow`
    (lg 以上で 672px 止まり) だと PC・タブレットで**直前の画面より急に狭くなる**。
    **行長は器ではなく本文側で止める** (`global.css` の `.report-prose`)。
    表 (検査値) には付けないので広い幅をそのまま使える。
    ~~実測: 1440px で `/dashboard` `/report` とも器 1280px・ダイジェスト本文 608px。~~
    → **2026-09-05 に更新**: 1440px で 器 1280px / **紙面 1000px** / **本文 720px (45em)**。
    他の読み物ページ (`/coach` 等) は `flow` のまま。
  - **未対応 (発注者判断 2026-08「とりあえず現状のまま」)**: `/notices` と `/coach` は
    今回の刷新の対象外で、本文が `text-xs` (13px) 中心 + `leading-relaxed` の個別指定なので
    **行間トークンの見直しが届いていない** (実測で他ページが -4〜-11% のところ ±0%)。
    他ページと文字サイズの基準が揃っていない。揃えるなら別途作業。
- **ダッシュボード v1.0 (2026-08 発注者承認・モック → 実装)**。モック=Artifact
  「Welltect UI v1.0 モックアップ」(PC/スマホ、ウェルネス年齢の表示案、ボタンの色の表示案)。
  並び順は **ウェルネス年齢＋AI疾病予防報告書 → 検査結果 → 検査キットの進捗 → AIスキャン/AI問診 →
  医師との面談** の 1 カラム。旧 2 カラム (左=閲覧 / 右=状況) は廃止。
  - **名称 (2026-08 発注者指示・企業サイトの表記に合わせる)**:
    健康年齢 → **ウェルネス年齢** / AI 診断結果・AI疾病予防レポート → **AI疾病予防報告書** /
    AI疾病予測 → **AI疾病予測報告書** / オンライン相談 → **医師との面談（オプション）**。
    **表示名の正本は `src/lib/display-names.ts`** (`AI_PREVENTION_REPORT_LABEL` /
    `AI_PREDICTION_REPORT_LABEL`。ウェルネス年齢だけは算出と一体なので
    `wellness-age.ts` の `WELLNESS_AGE_LABEL`)。**改称するときはここだけを直す** —
    同じものが画面ごとに違う名前で出ていて置き換え漏れが出た実績がある。
    **内部識別子は変えない** (`health_age_scores` / `ui.health_age_followup` /
    `HealthAgeLatest` / 検査種別コード `ai_prediction` / format_id はそのまま)。
    検査機関との呼称「AI疾病発症予測」(LAiF の正式名称) も先方との契約語なので変えない。
  - **ウェルネス年齢は数直線で実年齢と比較する** (`HealthAgeCard.astro`)。目盛りは 30〜80 歳固定で、
    値が外に出る検体だけ 10 歳単位で**外側にだけ**広げる (狭めない = 回によって物差しが伸縮しない)。
    出すのは CABA の 2 値と差だけ。**判定のゾーン塗り分けはしない** (ミッション④)。
  - **検査結果は検査 5 種を 1 種 1 枚** (`TestResultsSection.astro`)。
    データ = `/result/{id}` / グラフ = `/trend?type=…`。**遺伝子検査はグラフを置かない**
    (判定のみで経時変化する測定値を持たない)。**推移は 2 回目の検査から** (1 回では線が引けない)。
    旧「直近の検査結果 (項目カード)」「検査値の推移」「検査履歴」はここに統合して廃止
    (`MetricCard` / `TestHistoryList` / `HealthCoachPreview` は**未参照のまま残置**。戻す判断のため削除しない)。
  - **「過去データ」はダッシュボードに置かない**。「データ」を押した先の結果ページ
    (`/result/[id]`) に置く (発注者指示)。同一種別の全回分を `ResultData.siblings` で引く。
  - **キット進捗は 1 件 = 全幅 1 行**。2 列にすると 1 列 ≒ 610px で発送日と伝票番号が入りきらず
    省略される (実測 1440px)。スマホは 1行目=アイコン/検査名/状態、2行目=バーと日付、3行目=操作 に折る。
  - **あいさつ帯は 1 行** (PC)。3 行積むと本題が下へ押し出されるため。スマホは 390px に入らないので 2 行。
  - **【自己申告ボタンの本来の置き場は `/kit` 2026-09-04・発注者指示「A」】**
    「受取確認 / 返送しました のボタンが実装されていない」という指摘の切り分け結果:
    **ボタンは実装済み**だった (`KitProgressCard.astro` + `api/kit/[id]/self-report.ts`)。
    見えなかった理由は **`KitProgressCard.astro` が `.slice(0, 2)` で先頭 2 件しか描かない**こと。
    デモでは 1 件目=出荷準備 (仕様上ボタン無し `kit_progress_ui_spec.md:72`) /
    2 件目=発送済 (受取ボタン) なので、**「返送しました」が出る 3 件目が構造的に届かなかった**。
    本番 (bridge) は `adaptShipment` が `lab_completed_at: null` 固定 (`bridge-queries.ts:91`) で
    完了済も 2 枠を食うため、さらに出にくい。
    → **全件が出る `/kit` にボタンを足した** (仕様のモック `kit_progress_management.md:83-86` が
    元々ステップ直下に置いている形)。ダッシュボードのサマリはそのまま (絞り込みは変えていない)。
    - **処理は `src/scripts/kit-self-report.ts` に集約**。2 画面から使うので二重管理しない。
      `define:vars` のインライン script をやめ、**ID は `data-diagnostic-user-id` 属性で渡す**
      (インラインだと import できず複製になるため)。多重 init は module 内フラグで防ぐ。
    - 表示条件は 2 画面で同一 (3 受取済 = 発送済かつ未受取 / 4 返送済 = 受取済かつ未返送)。
    - **仕様に対して未実装のまま残るもの**: `kit_progress_ui_spec.md` のゾーンA (年間予定表) /
      ゾーンC (AI問診の促し) / CTA のカード最上位化、受取希望日の変更 (§6)、通知 N1〜N7。
  - **推移グラフの「表示項目の設定」= 実装済 (2026-08)**。`/trend` の右上ボタン →
    `TrendItemsDialog.astro`。**候補はマスタでなく実データ由来** —
    `measurement-queries.getTrendCandidates()` が「この人の `measurement_values` に実在し、
    **日付違いの点が 2 つ以上ある**(線が引ける) `canonical_name`」だけを返す。
    モックの「20 項目 / 18 項目」というマスタは**こちらで作らない** (選定基準が未確定・
    捏造ゼロ)。完全マスタを受領したら候補の供給元を差し替える。
    - 既定は `DEFAULT_TREND_ITEMS` のうち実在するもの (従来の表示と同じ)、上限 8 件。
    - **サーバは候補を全部描き、クライアントが出し分ける** (リロードしない)。カードに
      `data-trend-item` を付け、選択に応じて `hidden` を切り替える。
    - **拡大モーダルには `data-trend-item` を付けない**。モーダルは既定で `hidden` なので、
      出し分け処理が拾うと全部開いてしまう。対象は `[data-trend-open][data-trend-item]` だけ。
    - **初期適用は DOM の準備を待つ**。このスクリプトはヘッダ内にありカードより先に走るので、
      待たずに当てると初期表示も保存済みの選択も効かない (実測 2026-08)。
    - 選択は **localStorage `welltect.trend.items.<検査種別>`**。表示の好みであって診断データ
      ではないので DB に入れない。PII も持たない。
    - **【テストフェーズの暫定措置 2026-08・発注者指示】系列のキーは
      `canonical_name`、無ければ `item_name`** (`measurement-queries.ts` の `seriesKey`)。
      標準マスタは健診標準フォーマット(KMAT) の starter なので、がんリスク検査の
      「尿中ポルフィリン量」「インデックス値」等は canonical_name が null になり、
      グラフの候補に一切乗らなかったため。**恒久策ではない** — item_name は run ごとに
      表記が揺れうるので同じ項目が別系列に割れる (canonical_name はそれを吸収するために在る)。
      完全マスタ受領で canonical_name が全項目に付いたら `seriesKey` を
      `r.canonical_name` だけに戻す。
    - 全部外したときは「表示する項目が選ばれていません」を出す (行き止まりにしない)。
    - **【「既定に戻す」が反応しない 2026-11-02・発注者報告・修正済み】ハンドラは生きていた。**
      実ブラウザで実測すると、**開いた直後はつねに「既定 (か保存済み)」そのもの**なので、
      何も触らずに押すと**戻す先が今の状態と同じ**で 1 件も変わらない = 利用者には
      「反応しない」としか見えなかった。とくに **AI疾病予測・がんリスクは候補 = 既定**
      (`DEFAULT_TREND_ITEMS` に 1 つも載っていないので `preferred` が空 →
      `defaults = candidates`) なので、**保存済みの選択が無い限りこの操作に意味が出る瞬間が無い**。
      → ①**戻す先と同じなら押せなくする** ②件数の横に「**既定のまま**」と出す
      (なぜ押せないかが分かる) ③`title` に理由を入れる。**押したときの挙動は 1 行も変えていない**
      (チェックを戻すだけ・反映は従来どおり「この内容で表示」)。
      検証 `npm run verify:trend-items` **23 件** (実ブラウザ・要 dev・CI の browser-extended)。
      **ハンドラが死んでいないことも見る** — 「無効になっているから押しても何も起きない」で
      本当の故障を隠さないため。**退行注入 4 種** (無効化をやめる／「既定のまま」を消す／
      ハンドラを殺す／判定を件数で代用する) とも名指しで落ちることを確認済み。
  - **医師との面談に説明文を置いていない**のは、サービス内容 (相手・時間・料金・予約方法) を
    こちらで確認できていないため (ミッション④)。出しているのは「押すと ishachoku.com が開く」
    という、リンク先から確認できる事実だけ。**文面は Wellfort から受け取って載せる**。
  - **デモ層に 2 回目の検査を足した** (`demo-data.ts` の `demo-art-001x`)。テストフェーズで
    「グラフ」(推移は 2 回目から) と「過去データ」(切替先が要る) をクライアントに見せるため。
  - **【デモの人間ドック / 健康診断に読み取り結果を入れた 2026-09-05・発注者依頼】**
    デモの `health_checkup` は `SAMPLE_PDF_MAP` (`result-queries.ts:53`) に**エントリが無く**、
    `scan_md` も持たなかったので、`/result/demo-art-0004` は
    「スキャン処理中、または LLM 解析待ちです」だけの画面だった (5 種のうちここだけ空)。
    → `demo-data.ts` の `DEMO_SCAN_MD_LATEST` / `DEMO_SCAN_MD_PREV` を `scan_md` に入れた。
    - **`docs/scan/golden/` の md は使えない**。**実名と患者 ID が入っている**
      (`scan_golden_humandock_20250217.md` の見出し = 「… / ID 0000004089 / 相川 佳之 / 54歳男」)。
      **デモ用アカウントは記者・パートナーへ渡る**ので社外に出る。**golden をデモに転用しない。**
    - `src/data/elith/health_checkup_20260826.json` (合成検体) も**基準値を持たず**、
      単位の大小 (`mg/dL`/`mg/dl`) で 2 検査が混ざっているので、読み取り結果の表には起こせない。
    - → **合成して作った**。形式は**本番のスキャンが書くものと同じ** (`markdownClean` =
      `stripColumnFromTables` で推論値列を落とした 9 列。`camera-scan.ts:232`)。
      値は既存の `DEMO_REPORT` と**突き合わせてある** (尿酸 7.8 / 血圧 128・82 / 空腹時血糖 108)
      — ここが食い違うと AI 報告書が画面のどこにも無い値を語る。基準外も報告書が名指しする
      2 項目だけ。前回分は同じ項目で値だけ動かし、推移が読めるようにしてある。
    - **【グラフも出るようにした 2026-09-05・発注者依頼「デモなので何か入れて」】**
      `/trend?type=health_checkup` が**常に空**だった。原因は `getMeasurementTrend` /
      `getTrendCandidates` が **`testType` 付きのときデモへフォールバックしない**設計
      (「別種別のサンプルを『この検査の推移』として見せない」ため=理由は正しい)。
      → **ガードを緩めるのでなく `demoMetricTrend(testType)` を種別ごとに分けた**。
      `health_checkup` は専用の系列を返し、**知らない種別は `[]`** なので約束は同じまま。
      - **系列はデモの md から機械で起こす** (`parseDemoScanMd`)。数値を手で書き写すと
        「読み取り結果の表」と「グラフ」が食い違う (AI 報告書で踏んだのと同じ罠)。
        実測で一致を確認: 前回 2025-04-18 γ-GTP 48 / LDL 126 / 尿酸 7.2 / eGFR 68.2 →
        今回 2026-03-29 62 / 138 / 7.8 / 64.6 = グラフの「前回比 +14 / +12 / +0.6 / -3.6」。
      - **受診日は `HC_DAYS_PREV` / `HC_DAYS_LATEST` の 1 か所**。artifacts の `test_date` と
        グラフの点を同じ定数から出す。**ちょうど 365 日差にしない** — 1 年ちょうどだと
        軸のラベルが両方 `3/29` になり 2 点が同じ日に見える (実測)。
      - **既定の 6 項目 (`DEFAULT_TREND_ITEMS`) は全部値を動かす**。前回と同値だと
        横一直線 +「前回比 0」になり推移を見せるデモにならない (実測で 3 件がそうなった)。
        `γ-GTP` は md の「検査項目詳細」を `γ-GTP` にして既定項目名と揃えてある。
      - 実測: 候補 28 件 / 既定表示 6 件 (γ-GTP・LDL・空腹時血糖・HbA1c・eGFR・尿酸)。
    - ~~**血液・がんリスク・AI疾病予測のグラフは空のまま**~~ → **2026-09-05 に追加済み**
      (上記「実データの有無は条件ではない」参照)。**遺伝子だけは作らない**。
    - **【重要・同日に判明】この 2 件 (読み取り結果・グラフ) は入れただけでは画面に出なかった。**
      デモ用アカウントは真鍋の DB 行を借りる経路で止まり、`demo-data.ts` へ到達していなかった。
      **デモ層に何かを足したら、`demoFallbackEnabled` の内側で本当に到達するかを確かめる**
      (`/api/debug/viewer` の `using_demo_data` を見る)。
  - **`.md-region table` に `w-full` を当てない (2026-09-05)**。幅 100% で固定すると
    狭い端末で列が潰れ、**和文が 1 文字ずつ縦に折れる** (実測 390px で「検/査/項/目」)。
    和文はどこでも折れるので、列の多い表 (スキャンの読み取り結果 = 9 列) では必ずこうなる。
    → `w-max min-w-full` + セルに `whitespace-nowrap`、はみ出しは `.md-region` 側の
    `overflow-x: auto` に流す。**最終列だけは折り返す** (備考が長いと表が際限なく伸びるため)。
    実測 390px: 表 404px(潰れ) → **587px**(1 行 1 項目・カード内で横スクロール) /
    1280px では 1198px で全列が収まる。

- **ボタンの色 = 同格の淡色ペア (2026-08 発注者指示)**。「データ」と「グラフ」は同格で、
  どちらかを目立たせる意図は無い → **塗り(brand)と白の主従をやめ、色相だけで分ける**。
  定義は `global.css` の `.btn-pair` / `.btn-data` / `.btn-graph` / `.btn-pair-off`。
  - **brand 塗りは 1 画面 1 つ = AI疾病予防報告書のタイル**だけ (Welltect の売りなので
    他の検査セクションより優先する・発注者指示)。**大きさは検査カードと同寸のまま面の色で優先度を出す**。
    塗りが複数あると主役が消えてタイルが検査カードに埋もれる。
  - **AI スキャン / AI 問診 は同格の淡色ペア** (「データ」ボタンと同じ brand-50 面 + brand 枠)。
    AI スキャンの brand 塗りは外した。
  - **白ボタンの枠は navy-400 以上**。`slate-300` は白地に **1.72:1** で非文字コントラスト
    WCAG 1.4.11 (3:1) に届かない (中止ボタンで受けた指摘と同型)。
    実測: データ 文字 6.48:1 / 枠 4.70:1、グラフ 文字 12.10:1 / 枠 4.22:1、
    白文字 on brand-600 4.70:1、白ボタンの brand-700 文字 7.09:1。
  - **和文はどこでも折れる**ので `.btn-pair` に `white-space: nowrap` が要る。無いと 5 列に
    並べたとき「デー／タ」と割れる (実測 1440px)。

- **未サインイン画面は `src/components/SignInPanel.astro`** (2026-08)。以前はロゴと
  スピナーだけで、One Tap が自動で出るのを待つ作りだった。**One Tap は iOS Safari の ITP や
  Google 未サインインの環境では出ない**ため、その場合に文言もボタンも無い行き止まりになっていた。
  → 見出し+説明+**Google 公式ボタン**(`#gsi-button` に `renderButton`)+読み込み失敗時の
  再読み込み導線、の 4 状態を持たせた。**ロゴ+スピナーだけの実装に戻さないこと。**
  - 責務分界: 表示=`SignInPanel.astro` / 認証処理=`GoogleOneTap.astro`。両者は
    `#gsi-button` と `welltect:signin` イベント (`state: ready|unavailable`, `text`, `tone`) で繋ぐ。
  - 認証失敗は `alert()` をやめ、画面内の `#signin-status` (aria-live) に出す。
    パネルが無いページでは alert にフォールバックする。
  - 使用箇所は `dashboard` / `kit` / `notices`。gate の markup を各ページに複製しない。

- **ホーム画面追加の案内は `src/components/AddToHomeCard.astro`** (2026-08)。開くたびに
  モーダルで出し、閉じたらページ下部のカードとして残す (発注者指示)。中身は 1 つだけ持ち、
  モーダルの器と `#a2hs-slot` の間で要素を移動させる (markup を 2 つ置かない)。
  - **「出さない」判断は 3 つだけ**: ①`display-mode: standalone`/`navigator.standalone`
    (いまホーム画面から起動中) ②`appinstalled` (その場で閉じるだけ)
    ③localStorage `welltect.a2hs.dismissed` (**「このガイドを今後表示しない」を押したときだけ**)。
  - **`appinstalled` と ✕ で ③ を書かないこと**。以前は `appinstalled` で恒久フラグを
    書いていたが、**ホーム画面から削除しても localStorage は消えない**ため、一度追加した
    端末では二度と案内が出せなくなった (実機で発覚 2026-08)。実機の解除は `?a2hs=reset`。
  - **Android は `beforeinstallprompt` を待たない**。Chrome は「タップ 1 回以上 + 30 秒以上の
    滞在」を満たすまで発火しない (web.dev: Installability criteria) ので、発火前は
    ブラウザメニューからの手順を出し、発火したらボタンへ差し替える。
  - ホーム画面アイコンは `scripts/build-pwa-icons.mjs` で生成。**ロゴは無加工**で、
    地の色は **白 `#FFFFFF`**。「薄い」の指摘を受けて一度 Executive Navy `#102B3A` にしたが
    (コントラストはロゴ色 rgb(71,191,200) に対し 2.20:1 → 6.69:1)、**実機ではかえって
    視認性が落ちたため白へ差し戻した (発注者判断 2026-08)**。数値上のコントラストと、
    壁紙や並んだ他アイコンの中での見え方は別物、という実例。地の色は引数で変えられる
    (`node scripts/build-pwa-icons.mjs "#102B3A"`)。
  - **絵柄はロゴの「マーク」部分だけ**を使う (2026-08・視認性の指摘を受けて)。原本の実測で
    マーク(円+W)=100x78px / ワードマーク"welltect"=198x35px、線幅は マーク 4-6px / 文字 3-4px。
    **ロゴ全体を 60px のアイコンに収めると縮小率 0.246 倍 = 線幅が 1px を切って潰れる**
    (実測: マーク 0.98px / 文字 0.86px)。マークだけなら同じ 60px で縮小率 0.444 倍 =
    **線幅 1.8px** が残る。ホーム画面ではアイコンの下に「Welltect」の名前が別途出るので、
    絵柄に文字は要らない。**切り出すだけで色も形も変えない** (再描画・トレースはしない)。
    - マークの切り出しは実行時に自動判定 (インクのある行の帯が 2 本なら上を採る)。
      構成の違う画像に差し替わったら判定を諦めて全体を使う = 壊さない。
    - 大きさ: 通常アイコン ratio 0.74 / maskable 0.60 (マークの対角 = 幅×1.268 ≦ 0.8 →
      幅 ≦ 0.63。実測 対角 0.760)。ロゴ全体に戻すなら
      `node scripts/build-pwa-icons.mjs "#FFFFFF" full`。
    - **タブの favicon も同じマークを使う** (発注者指示 2026-08「ファビコンも小さいので
      文字を削除してマークだけに」)。`public/favicon-mark.png` (64px・**背景は透過**) を
      同じスクリプトが生成し、`BaseLayout.astro` の `rel="icon"` が指す。
      **ロゴ全体 (`full`) を指定したときも favicon はマークだけ**にする — 16px では
      ワードマークの線幅が 1px を切って潰れ、何のアイコンか分からなくなるため
      (実測: 旧=かすれた染み / 新=円+W が判別できる)。透過にするのは、白で塗ると
      ダークテーマのタブに白い四角が出るから。
    - **ヘッダのロゴは高さ 66px** (`AppNav.astro`)。「小さい」の指摘で 44px から 50% 拡大
      (発注者指示 2026-08)。実測 89x66px・ナビ高 83px でメニュー/お知らせと干渉しない。
    - **アイコンを作り直したら URL の `?v=` を必ず上げる** (manifest の icons と
      `apple-touch-icon`、`favicon-mark.png`。両リポジトリ)。**Chrome は manifest の `icons` が同じなら
      アイコン URL を immutable 扱いして再ダウンロードしない**ので、中身だけ差し替えても
      インストール済みのホーム画面アイコンは永久に古いままになる (実機で発覚 2026-08)。
      URL を変えると WebAPK の更新がキューされる。ただし反映は即時ではない
      (Chrome の確認は約 1 日毎・アプリの全ウィンドウを閉じ、充電中かつ Wi-Fi 接続時に適用)
      ので、確認作業では**削除して追加し直す**のが確実。
      出典: web.dev/articles/manifest-updates。

- **AI問診の選択肢 UI = リスト方式 (2026-08 デザインチーム案・発注者承認)。ホイールは廃止**。
  実装 `src/scripts/chat/choice-picker.ts` (`openListPicker`)。旧 `wheel-picker.ts` は削除。
  - **選択式は chip / multi / list の 3 種とも同じ選択画面を使う** (2026-08 追加)。
    以前は chip だけインラインのカード、multi だけ別のボトムシートで、デザイン案と揃っていなかった。
    旧 `#ui-chip` / `#ui-multi` / `#multi-modal` と `renderChips` / `renderMulti` は削除済み。
    `answer_kind` は「単一か複数か・選択肢の置き場所」を表すデータとして残す
    (`mapKind` が 3 つとも `list` widget へ寄せる)。
  - **件数で 3 段階に自動切替** (呼び出し側は指定しない): 〜7件=ボトムシート / 8〜12件=全画面リスト /
    13件〜=全画面+検索+分類見出し。**さらに、ボトムシートに入りきらなければ全画面へ昇格する**
    (`promoteIfNeeded`)。ラベルが 2 行になる設問は小さい端末で収まらないため
    (実測: D-FREQ 7件は 393x852 ではシート、375x667 と 360x640 では全画面)。
    昇格を `data-layout` の差し替えだけで行えるよう、**ヘッダはシート用と全画面用の両方を描いて
    CSS で出し分ける**。
  - **「はみ出し」の判定には 12px の許容値を置く** (`OVERFLOW_TOLERANCE`)。リスト下端の padding だけで
    2〜8px 溢れるため、許容値が無いと**全部見えているのに全画面へ昇格し、見切れも付く**
    (実測: 360x640 で 2px 差)。
  - **廃止理由 (実測)**: CSS に `perspective` が無く `rotateX` がただの縦潰しだった (ホイールに見えない)。
    さらに中央のハイライト帯が `98cf87b` で不透明 `#DCECEF` になり、**選択中の項目を塗りつぶして隠していた**
    (「デフォルト位置が空欄」の正体)。中央の項目が選択済みでもなく、何もタップせず決定を押すと空配列が返り
    **何も起きずに閉じる**行き止まりもあった。
  - **スクロールが「ある」と分かるための 3 点セット**: ①見切れ (最下部の行を 45% だけ見せる) ②分類見出しの
    sticky ③「↓ あと N 件」。**スクロールバーの見た目強化は採らない** (モバイルのバーは触っている間しか
    出ず、常時表示にすると細くて掴めない飾りになる = ①②③ の代わりにならない)。
  - **①の計算は行ピッチから逆算しない**。分類見出しが挟まると行間が一定でなくなり狂う (実測 0.89=ほぼ
    切れない)。**下端をまたぐ行を実際に見つけ、その行が 45% 見える高さに合わせる**。
    さらに **1 フレーム目はレイアウトが確定しておらず外す**ので、2 フレーム待ってもう一度当てる。
  - **`.lp-scroll` の `position: relative` は必須**。無いと `.lp-item` の offsetParent が `.lp-panel`(fixed) に
    なり offsetTop にヘッダ高が乗って ①③ が壊れる (実測: 7 件なのに「あと2件」)。
    **`padding-top` を置かない**こと (sticky の吸着位置が padding 辺なので隙間から中身が見える)。
  - **フッター被りは構造で防ぐ**: パネル= flex column / リスト= `flex:1` + `min-height:0` + `overflow-y:auto` /
    フッター= `flex-shrink:0`。padding で逃がさない。block レイアウトに戻すと最後の 1〜2 件が選べなくなる。
  - **「なし」は排他** (`ChoiceOpt.exclusive`)。選ぶと他が全解除、他を選ぶと「なし」が外れる。
    以前は排他処理が無く「なし」と「高血圧」を同時に選べた。補足は `note` に出す
    (アイコンは付けない。`icon-svg` の `'none'` は実体が circle-check で、未選択なのに選択済みに見える)。
  - **単一選択はタップで即確定** (決定ボタンを挟まない)。複数選択のみ「この内容で回答」。
    設問表示から 150ms で自動展開するので、インラインのカードだった頃と**タップ数は変わらない**。
  - **1 つでもアイコンを持つ選択肢があれば全行にアイコン枠を確保する**。一部だけアイコンがあると
    その行だけラベルの頭が右へずれる (実測: 睡眠時間 5 件のうち 2 件だけアイコン)。
  - **既往歴 27 件の label は上流との契約**。`questionnaire_to_lab_csv_spec.md §4` の「既往・現病歴」経由で
    4 社の上りフォームへ流れる (リージャー 行25 / LAiF 行4 / プリベント 行13-23 / Genoplan 行5-34)。
    **文字列を変えると CSV 生成が壊れる**。「高脂血症→脂質異常症」「脳卒中と脳梗塞/脳出血の重複」
    「肺気腫と COPD の重複」は既知の論点だが、**各社フォームの実物で写像を確認するまで手を付けない**。
    `group`/`kana` は表示と検索専用に足したもので、label は 1 文字も変えていない。
- **進捗の数字は「問診完了まであと N%」** (2026-08 発注者指示)。**N は残り**なので
  `100 - currentPercent()`。バーの塗り (= 済み) と数字 (= 残り) で役割が分かれる。
  100% 到達時は「あと 0%」が不自然なので「問診完了」に切り替える。実装は
  `live-controller.ts` の `renderProgress()`。文言はここが正で、markup 側は初期値だけ持つ。
  - 併せて色を `slate-500` → `brand-700` に変更。**旧色はヘッダ地 (mist #DCECEF) に対し
    4.08:1 で AA 未達だった** (新 5.84:1)。

- **選択画面は問診ヘッダを覆わない (2026-08 発注者判断・最終形)**。全画面の選択画面が
  `inset: 0` で画面トップの進捗バーごと隠していたのが発端。**これは仕様上の制約ではなく
  こちらのレイアウトの選択**なので、ヘッダの下から開いて実物の進捗バーを見せる。
  - `<header id="chat-header">` を `sticky top-0 z-30` にし、`choice-picker.ts` の
    `applyTopAnchor()` がその下端を実測して CSS 変数 `--lp-top` に入れる。
    全画面パネルは `top: var(--lp-top)`、**スクリムにも同じ offset** を掛けるので
    ヘッダは暗くもならない。アンカーが無いページでは 0 = 従来どおり全面。
  - **モーダル側に進捗バーを複製する案は撤回**。回答選択肢の上にもう 1 本進捗が出て
    紛らわしい、という指摘 (発注者 2026-08)。`PickerProgress` / `progressHtml` は削除済み。
  - **半透明にして裏を透かす案も不採用**。①10% 透過では裏の進捗バーは 90% 隠れたままで
    問題が解決しない ②会話ログの文字が選択肢の文字に重なって読みにくくなる
    ③白地前提で数値検証した WCAG AA が成立しなくなる ④禁止事項の
    グラスモーフィズムに寄る。
  - 実測 (393x852): ヘッダ下端 108px = パネル上端 = スクリム上端。5 モーダル
    (シート/全画面/検索/中止/マトリクス) すべてで、**ヘッダ領域の画素がモーダル無しの
    状態と完全一致** (= 一切覆われず暗くもなっていない)。600px スクロール後も同じ。

- **AI問診の「中止」= 3 択 (2026-08 発注者指示)**。旧「中断」から改称。実装は
  `live-controller.ts` の `confirmAbort()` と `choice-picker.ts` の `openActionSheet()`。
  - 選択肢は **①回答済の問診を記憶して中止する ②回答を全てクリアして中止する ③問診に戻る**。
    **背景タップ・Esc は ③ 扱い** (誤操作で回答を失わせない)。
  - **選択画面を開いている間も中止できる**。選択画面は画面を覆って右上の中止ボタンを隠すので、
    `openListPicker({ onAbort })` でヘッダ右端にも中止ボタンを出す (シート/全画面の両方)。
    ③ を選ぶと選択画面を開き直す。
  - **途中経過は DB に入れない**。localStorage の `scan-chat-ai:progress:<id>`
    (`session-store.ts` の `InterviewProgress`) に「設問 id → 回答値 / seeded / currentId」
    だけを持つ。**PII は入れない**。
  - **1 問答えるごとに保存する** (`persistProgress()`)。中止ボタンを押さずにタブを閉じる・
    リロード・通信断で離脱しても続きから戻れるようにするため。完走したら削除する
    (次回は最初から。結果は `InterviewResult` 側に残る)。
  - **再開は `InterviewEngine.resume()`**。`currentId` が定義から消えていたら
    **未回答の最初の設問**へ寄せる (設問を入れ替えても行き止まりにしない)。実測で
    3 問回答 → 中止 → 別インスタンスで `H-SYMPTOMS` から再開・回答 3 件復元を確認。
  - **`setConnected()` で mic ボタンの textContent を書き換えないこと**。以前は
    `'⏸'` を代入していたため、markup 側の Lucide アイコンが消えて絵文字に戻っていた。
    ラベルとアイコンは `chat.astro` の markup が正で、JS は `active` クラスと aria-label だけ触る。
  - **アクションシートの色は `.as-item.as-primary` のように 2 クラスで書く**。`.lp-item` と同じ
    1 クラス同士だと Tailwind の生成順で負けて背景が白のままになる (実測 2026-08)。
  - **中止ボタンの枠は `slate-500`**。`slate-300` は白地に 1.72:1 で WCAG 1.4.11 (3:1) に届かない。

- **AI問診の自由入力は改行キーで確定する** (2026-08)。身長・体重のような 1 行入力で「送信」まで
  指を運ばせないため、`#text-input` は **Enter=確定 / Shift+Enter=改行** (従来は Cmd/Ctrl+Enter のみ)。
  IME 変換確定の Enter は `isComposing` / `keyCode 229` で除外する
  (これが無いと変換確定でそのまま送信されてしまう)。`#fallback-input` にも同じガードを入れた。
  - `numeric` の設問は `inputmode="decimal"` / `rows=1` / `enterkeyhint="done"`。
  - **text 設問は表示と同時に入力欄へフォーカスする** (発注者指示 2026-08。身長・体重で
    入力欄をタップする一手間を無くす)。`showWidget` で `hidden` を外した直後はフォーカスが
    乗らないので `requestAnimationFrame` を 1 回待つ。会話ログが飛ばないよう
    `focus({ preventScroll: true })`。**iOS はユーザー操作を伴わない focus でキーボードが
    出ないことがある**ため、実機で要確認 (未確認の仮説)。
  - **iOS の数字キーパッドには改行キーが無い**ため、その環境では「送信」ボタンが確定手段になる。
    だから送信ボタンは残す。**実機で要確認 (未確認の仮説)**。

- **表示の原則 (ミッション④)**: 各診断結果を整理して伝える。**独自に分析・解釈しない**。
  - 判定レベルを値と基準値から算出しない。助言文・受診勧告文を生成しない。
  - 表示してよいのは 検査票の値・単位・基準値 と、**検査機関が付けた** `flag` / `assessment`。
    `flag` が null は「印が無い」であって「基準値内」ではない → **判定を表示しない**。

- **【AI疾病予防報告書に受領 JSON に無い文言を出していた 2026-09-18・発注者指摘・修正済み】
  正本 `docs/elith/AI疾病予防報告書_仕様書.md` §4.1 / §4.14。**
  発注者:「**そもそも、Elith からの受領 JSON に無い文言で報告書をつくるのは、絶対に NG でしょ？**」
  - **出ていたもの (実測)**: 表の列見出し **「基準値」「判定」** / 空欄の **「—」** /
    カード見出し **「今回の所見」**(受領 JSON に 0 件) / **「N 通り」「本文」** バッジ /
    **「すぐ受診」**(死蔵コード) / `ui.cancer_screening_not_included`(admin が入力した当社の文)。
  - **受領ファイルの各エントリは `date` と `value` だけ**で、**基準値・判定のフィールドは無い**。
    しかも Elith 自身が本文で「**結果票の判定をご確認ください**」と書いている
    (タイプ2 `blood_analysis` の「判定」4 件は**全部が原票への誘導**・タイプ1 は **0 件**)
    = **Elith は検査値の判定を出さない**。それを当社が欄にして「—」を置いていた。
  - **直した形**: 表は **項目名と値の 2 列だけ**(受領ファイルの写しに徹する) /
    **ダイジェストの表は廃止**(57 行から 7 行を当社が選んで見せていた) /
    「今回の所見」は **Elith が `cancer_screening` を書いた回だけ・Elith の `section_name` を見出しに** /
    バッジとプレースホルダは**撤去し監査へ** / 救急カードは**コードごと削除** /
    **表紙の実年齢も値が無い回は枠ごと出さない**(`—` を置かない)。
  - **なぜ緑のまま通っていたか**: CLAUDE.md は「紙面に出る全文が受領 JSON の部分文字列である
    ことを機械で確認する」と書いていたが、**`verify:sheet-contract` は本文の文しか見ておらず、
    列見出し・ラベル・プレースホルダを 1 つも見ていなかった**。しかも spec §4.1 自身が
    「構造ラベルは例外」と**抜け穴を用意していた**。→ 例外を全面改訂して閉じた。
  - **再発防止 = `npm run verify:report-verbatim` (新設・CI の A 層)**。紙面を作るファイルから
    日本語リテラルとプレースホルダを全部抜き、①受領 JSON の逐語(**12 字以上**) ②Elith の見出し
    マーカー(`【…】`/`### …`) ③`ALLOW` に**理由つき**で登録、のどれでもなければ落とす。
    **禁止語 (判定/所見/基準値/要注意/すぐ受診/通り) とプレースホルダ (`—` 等) は `ALLOW` でも許可できない。**
    - **短い語に部分文字列一致を使わないのが要点**。最初「受領 JSON の部分文字列なら OK」で書いたら
      **退行注入 (判定/基準値の列を戻す) が通った** — どちらも Elith の散文に語として在るため。
      **語が本文に在ることと、その語を当社が見出しに使ってよいことは別。**
    - **退行注入 6 種**で名指しに落ちることを確認済み。`verify:screen` にも**実際の画面**で
      「表の列 = 項目名 / 値」「空欄の `—` が 0 件」を追加した。
  - **未処理 = トランスコスモス 10 名の PDF の差し替え** (発注者判断済み)。本番へ入れてから
    同じ受領 JSON で作り直す。**基準値を表で見せたいなら Elith に `reference`/`judgement` を
    フィールドで返してもらうのが唯一の筋** (値から当社が判定を計算するのは捏造)。
- **【医療免責を紙面に足した 2026-10-28・発注者指示・実装済み】正本
  `docs/elith/AI疾病予防報告書_仕様書.md` §4.15。**
  文言 =「本アドバイスは一般的な健康情報の提供を目的としたものであり、医師による診断・治療に
  代わるものではありません。」**1 文字も変えない。**
  - **出す場所が画面と紙で違う** (指示どおり): 画面 `/report` = **「全編」の最後・
    「手元に残す」の前** / 紙 `?print=1` = **本文の最後・「リファレンス」の章の前**
    (参照元の一覧が紙面の最後に残る)。**リファレンスの章が無い回・全編が 1 章も無い回でも出す**
    (条件を 1 つにすると、その回だけ免責が黙って消える)。
  - **§4.1 の逐語ルールの例外で、当社の文としては 2 本目。** 許してよいと判断した根拠 =
    **報告書の中身ではなく報告書全体の位置づけ**を述べた文で「診断ではない」と**否定している**
    こと (この規律が止めたい「当社が診断の中身を名乗ること」とは向きが逆)。
    `verify:report-verbatim` の `ALLOW` に理由つきで登録してある。
    **Elith が書いていない所見・判定・助言をここへ足さないこと。**
  - **文言は `src/components/ReportDisclaimer.astro` が唯一の定義** (画面と紙で書き写さない)。
  - **表示モデル (`ReportVM`) へ入れない。** 入れると**指紋が変わり承認済みの全件が
    「紙面が変わった（非公開）」になる**。実測で指紋は前後とも `dbd0213d…` で不変。
    `verify:report-approval` が「正規化に医療免責が入っていない」を見張る。
  - **モックにも足した**が `data-card` を付けていないので**紙面契約 JSON はバイト単位で不変**
    = 紙面の中身は 1 文字も動いていないことの機械的な証拠。
  - 検証 = `verify:report-verbatim` / `verify:screen` ⑧ / `verify:report-approval` /
    `verify:sheet-contract`。**退行注入 6 種**とも名指しで落ちることを確認済み。
    **うち 1 件は注入して初めて検査の穴が見つかり直した** = **部品へ切り出して
    読み込みリストから外すだけで検査をすり抜けられた** → `report.astro` が読み込む
    `.astro` 部品を数え、読み込みリストにも「紙面を作らない」宣言にも無ければ落とす。
- **【トランスコスモス10名の完成済み報告書 PDF 2026-10-05・P0・実装済み】
  正本 `docs/operations/トランスコスモス10名_完成済み報告書PDF_手順書.md`。**
  既に完成している **AI疾病予防報告書 PDF 10 本**を、**Elith 再処理・JSON 再生成・OCR を
  一切行わず**本人のダッシュボードから開けるようにする。
  - **【取り違え厳禁】これは AI疾病予防報告書で、`ai_prediction` / 「AI疾病発症予測」/ LAiF ではない。**
    `test_artifacts` に 1 行も書かない (`test_type='ai_prediction'` として登録しない)。
    Elith JSON へ逆変換しない。置き場所は `diagnosis.diagnosis_results` で、
    受領 JSON の代わりに **PDF だけ**を持つ行 (`schema_version='manual-pdf-v1'`)。
  - **操作は ZIP 1 個を選んで押すだけ** = `/admin/transcosmos-reports` (Scan 側・admin 限定)。
    **認可は管理者 session** (`resolveViewer` → `viewer.isAdmin`)。**`ADMIN_API_KEY` は使わない** —
    鍵認可にすると鍵を持つ誰か (専用 PC・スクリプト) が 10 名の枠へ書ける。
  - **PDF 本体を Vercel Functions へ通さない**。最大 15MB 超 × 10 本で ZIP は 91MB、
    本文上限は 4.5MB なので中継すると**関数に届く前に 413**。
    ZIP は**ブラウザ内で展開** (`fflate`・新規依存はこれだけ) し、
    **署名つき upload URL でブラウザ → Supabase Storage へ直送** (2 並列)。
    API が受けるのは `slot` / `sizeBytes` / `sha256` / 保存キーだけ。
  - **保存先は Supabase Storage `lab-results`** (S3 は使わない)。DB には**相対キー**
    `manual/transcosmos/20260928/<uid>/<randomUUID>.pdf` を入れる —
    `getOriginalSignedUrl()` は相対キーなら `lab-results` の署名 URL を作る
    (`originals-storage.ts:200-206`)。公開 URL を保存しない・`public/` に置かない・
    **PDF を GitHub へ commit しない**。
  - **氏名をどこにも残さない**。固定するのは**先頭 2 桁 (01〜10) と uid の対応だけ**
    (`src/lib/transcosmos-reports.ts`)。氏名・メールをコード / DB / ログ / 保存キーに入れない。
    **ブラウザはファイル名をサーバへ送らない** (画面に出すだけ)。
  - **`app_users` の placeholder を作る**。`diagnosis_results.diagnostic_user_id` は
    `app_users` への FK (`20260601000010:231`) で、10 名はまだ誰もログインしていない。
    入れるのは **`diagnostic_user_id` 1 列だけ**で、`auth_user_id` / `google_sub` /
    `hp_customer_user_id` / `display_name_cache` は**書かない** (全部 NULL)。
    **Supabase Auth user も password も作らない。** `ignoreDuplicates: true` なので
    既存行は 1 列も上書きしない = 本人の Sign up / Sign in は従来どおり
    **この同じ行**へ紐付く (別 uid を発行しない)。
  - **冪等**: `diagnostic_user_id + source_key`
    (`manual:transcosmos:20260928:<uid>`) で先に引いて update / insert を明示的に分ける。
    `diagnostic_id` は維持し**行を増やさない**。`source_key` には部分 UNIQUE 索引がある
    (`20260917000010`) が、それに頼らず自分で保証する。
  - **Storage に object が在ることを確かめてから DB を書く**。応答を信じるだけだと
    upload が失敗した回に DB だけ出来上がり、**ボタンは押せるのに開くと 503** になる
    (利用者から見ていちばん悪い形)。PDF 本体は関数へ落とさず **存在と size > 0** だけ見る。
  - **通常利用者の行き先は変えない**。判定は **`dashboard.astro` の 1 か所**で
    ①`report_pdf_url` が在る ②`source_key` が `manual:transcosmos:` で始まる の AND。
    受領 JSON の人もデモも `source_key` が null なので従来どおり `/report`
    (`demoLatestResult` の 5 列は null にしてある)。
    **`ReportLinkCard` で全員を resolver へ通さない** (器は `href` をそのまま使う)。
  - **【本番で壊れていた 2 件をこの作業で直した】**
    - **`/api/report-route` が全リクエストで 500** (実測 `curl` → `500`)。
      `noStore(ctx.response)` を呼んでいたが、**`Astro.response` が在るのは `.astro`
      ページだけで API route の `APIContext` に `response` は無い**。
      `noStore(undefined)` が TypeError になり、`ReportLinkCard` が全利用者を
      この口へ通していたので**ダッシュボードの「報告書を読む」が誰も開けなかった**。
      → 呼び出しを外し、`Response.redirect()` (headers が immutable で `cache-control` を
      付けられない) も自前の `redirect()` へ置き換え **`private, no-store`** を付けた。
    - **`astro check` が 6 errors で CI が赤**。`src/types/supabase-diagnosis.ts` が
      生成し直しの取りこぼしで migration の 5 列を欠いていた (`report_pdf_*` 4 件 +
      `source_key`)。**型だけ**を実 DDL に合わせた — **DB は 1 文字も変えていない**
      (migration を足さない)。
  - **検証 `npm run verify:transcosmos-reports` 140 件** (CI の A 層) ＋
    `verify:url-uid-privacy` に **T-11c / T-11d** を追加 (report-route の `?u=` 引き継ぎは
    `viewer.isAdmin` で閉じていること。**ただの許可リストにしない**)。
    **退行注入 13 種**とも名指しで落ちることを確認済み。
    **H は本物の ZIP を組んで**画面と同じ `fflate` + `crypto.subtle` 経路を通す。
  - **この環境で確認できていないもの**: **admin 画面の実ブラウザ操作**
    (`?u=` 入場は**admin を与えない**仕様 `viewer.ts:388-391` なので、Supabase / HP Edge が
    無いコンテナでは管理者になれない)。実 PDF の upload・署名 URL の実挙動・
    `lab-results` の書き込み権限も未確認。**本番で 1 回通すのが完了条件。**
  - **やっていないこと**: Elith 再処理 / JSON 生成 / AI問診 / OCR / Genoplan /
    `test_artifacts` / `measurement_values` / `ai_prediction` / LAiF / S3 / wellfort-site /
    **DB migration** / 新規 schema / 報告書 HTML renderer / PDF→JSON 変換 /
    Supabase Auth ユーザー作成。

- **【誰にダミーを出すか 2026-08-30 確定・発注者指示】正本 `docs/operations/デモ用アカウント_仕様書.md`。**
  **アプリ全体にかかる仕組み**なので特定機能の仕様書には書かない (報告書 spec §4.6 はここを指すだけ)。
  - **デモ用アカウントと管理者アカウントは別物。混ぜない。**
    デモの目的は **UI デザイン確認 / 機能確認 / ビジネスパートナーへのお披露目・PR** で、
    **PR 用のアカウントは社外に渡る**ため管理者と同じ枠に置けない。
  - **判定 = `demo-accounts.ts` の `isDemoAccount(uid)`。uid が一覧にあるか、それだけ。**
    `demoFallbackEnabled(uid)` は**引数 uid 1 つ**でこれに委譲する。
    ①env `PUBLIC_DEMO_FALLBACK=false` で全停止 → ②uid が一覧にあれば出す。**admin は見ない。**
  - **【実データの有無は条件ではない 2026-09-05 修正・仕様書 §2/§3】デモ用アカウントには
    DB を見ずにダミーを出す。** 仕様書 §2 の表で「デモ用アカウント … ダミー=出す / 実データ=**—**」。
    - **実障害**: `dashboard-queries` が ①真鍋(`d0000001`)の DB 行を借りる → ②組込みダミー の
      2 段フォールバックで、**`d0000001` に 13 行あるので①で必ず止まり②へ来なかった**
      (本番実測 `/api/debug/viewer` = `using_demo_data:false`)。借り物は歯抜け
      (`scan_md` 無し・測定値が 1 日ぶん) なので**読み取り結果もグラフも空**。
      `demo-data.ts` にいくら材料を足しても画面に出ない状態だった。
      根は **`demo-data.ts` 冒頭の「実データが空のときだけダミーへ」** という
      仕様書 (2026-08-30) より前の記述に実装が沿っていたこと。
    - **直した入口 5 か所**: `loadDashboard` / `getMetricTrend` / `getMeasurementTrend`・
      `getTrendCandidates`・`getMeasurementLatest` / `loadNotices`・`countUnreadImportant`
      (**Supabase 未設定でもダミーを出す**= ダッシュボードにあった救済がここだけ無かった) /
      `getResultData` (`demo-art-*` は従来どおり)。
    - **`/report` は別扱いのまま**。「現行形式の実データが入れば本物が勝つ」という既存の決定
      (spec §4.5.1) があり、旧形式 seed 行を飛ばす形で解決済み。一律ダミー優先にすると衝突する。
    - **`verify:demo-gate` が「デモの判定に件数が AND されていないこと」を見る**。条件は
      **括弧を数えて**取り出す — `[^)]*` だと `(importantRaw?.length ?? 0) === 0` の入れ子で
      切れ**退行を注入しても通る** (一度そうなった)。退行 2 種を注入して落ちることを確認済み。
    - デモの推移グラフは **血液 / がんリスク / AI疾病予測**も追加 (2 点・`demoArtifacts` の
      `test_date` と同じ日付)。**遺伝子は作らない** (判定のみ=経時変化する測定値が無い)。
      実測: health_checkup 15 系列 / blood 7 / cancer_urine 2 / ai_prediction 3 / genetics 0。
  - **admin であることは資格にならない**。管理者を増やしてもダミーの閲覧者は増えない。
    admin がダミーを見たいなら**その人を登録する**(唯一の道)。
  - **【登録は Google アカウント (メール)・判定は uid】発注者指摘 2026-08-30**:
    「**diagnostic_user_id をキーにしてたら、管理できないだろ！** マスコミ対応で、記者にデモ画面を
    見てもらう場合、どうするの？」→ **uid を人が入力する設計が誤り**。記者やパートナーに
    「サインインしてデバッグ欄の UUID を送ってください」とは言えない (人は自分の uid を知らない)。
    - **登録**(人が年数回) = メールアドレス / **判定**(全リクエスト) = uid。**判定にメールを持ち込まない** —
      ハッシュ計算が async なので「同期関数のまま」が崩れ ~30 箇所が await になり、DB 依存も増える。
    - 橋渡し = `linkDemoEmail()` を **`api/auth/resolve.ts` で 1 回だけ**。サーバ検証済み email と
      解決済み uid が同時にあるのはここだけ。**クライアント申告の email で登録できてはいけない**
      (誰でもデモを有効化できてしまう)。突き合わせ成立で uid を `demo.account_uids` へ写す。
    - **メールの現物は保存しない**。`demo.account_emails` に **sha256 / マスク(`r***@example.com`) /
      uid / メモ** の 4 つだけ (1 行 = `<sha256> <マスク> <uid|-> # メモ`)。現物が通るのは
      wellfort-site の中継→Scan-Chat-AI の受け口までで、**中継でもログに出さない**。
    - **`demo.account_emails` は供給元でなく「予約」**。サインインするまで判定に効かない
      (画面では「サインイン待ち」と出す。**これを異常に見せない**)。
    - **メール登録由来の uid は uid 側から外せない** (外しても次のサインインで復活＝黙って効かない操作)。
      **逆にメール行を外すときは uid も一緒に外す** (メールだけ外すと本人にデモが出続ける)。
    - **サインイン済みかは記録した uid で判定**。ラベル一致で推測しない (ラベルは admin が
      書き換えられるので黙って誤判定する。実装時に一度そうなっていた)。
  - **責務分界**: `demo-accounts.ts`=**誰に見せるか** / `demo-data.ts`=**何を見せるか**。
    混ぜていたために「admin なら見せる」という権限の話がデータ層に紛れ込んだ (2026-08-30)。
  - **一覧は 3 供給元の「和」**: `BUILTIN_DEMO_UIDS`(コード・消えない下限・現 4 件) ∪ env `DEMO_ALLOWED_UIDS`
    ∪ **app_config `demo.account_uids`(admin から即時・再デプロイ不要)**。**組み込みを名簿として育てない**。
    各ページは `refreshConfig()` を**データ取得より前**に呼ぶ。
  - **【引き算が 1 段ある = 除外リスト】発注者指示 2026-08-30「削除のできるようにして」**:
    `出す uid = (組み込み ∪ env ∪ app_config) − app_config demo.account_denied_uids`。
    組み込み/env は供給元を画面から書き換えられない(コード/Vercel env)ので、**消すのでなく引き算で止める**
    → **どの行でも画面から外せる / 「戻す」で元に戻る**(供給元は残っている)。
    **引き算は和のあと**(逆にすると除外した uid を config 側で足し直せてしまう)。
    §4「足せるが消せない方が事故が軽い」は供給元どうしが上書きし合わない意味であって、
    **operator が意図して外すことを禁じるものではない**(除外は画面に「除外中」と出る=黙って消えない)。
  - **【初期値は管理者リストから 1 度だけ】発注者指示 2026-08-30**: 一覧が空だと「誰も見られない」ので、
    admin 画面の初回表示で `admin_users`(is_active) のメンバーをメールとして自動登録し、
    目印 `demo.seeded_from_admins` を立てる。手動の「管理者リストから登録」ボタンもある。
    **2 回目以降は自動で走らせない** — 走らせると**外した人が次のアクセスで黙って戻り「外す」が効かなくなる**
    (「一覧が空なら」を条件にしないのも同じ理由)。登録後は普通の行=**1 件ずつ外せる**・メモは
    固定文言(**氏名を入れない**=PII)。**admin であることが資格になる訳ではない** — 名簿を一度写して
    初期値にする操作であって継続同期ではない(以後 admin を増やしても閲覧者は増えない)。
    名簿を引くのは wellfort-site 側。**Scan-Chat-AI に名簿を渡さない**(渡すのはメール→即ハッシュ)。
  - **増減は admin の専用メニュー** = wellfort-site `/admin/demo-accounts` (サイドバー「設定」)。
    **管理者管理 (`/admin/users`) とは別メニュー** (同じ枠に置くと「デモを見せる」と
    「管理権限を渡す」が区別できなくなる)。UI=wellfort-site / 処理=Scan-Chat-AI
    `/api/admin/demo-accounts` (Bearer `ADMIN_API_KEY`)。組み込み/env は画面から外せない。
    **上段=Google アカウントで登録 (人が使う入口) / 下段=uid を直接 (`<details>` で畳む)**。
  - **【案内する URL】`https://scan-chat-ai.vercel.app/`** (→ `/dashboard` へ転送)。**マイページ経由不要**。
    マイページのリンクは `?u=<uid>` を付けるが **`?u=` は admin 専用**なので**デモ用には付けない**
    (素の URL でよい。サインイン後は HttpOnly Cookie で本人が決まる)。将来 `app.wellfort.co.jp`。
  - **【EC の顧客でない人を通す 2026-08-31】記者・パートナーは顧客ではない**ので
    `resolve-customer` で引けず、`api/auth/resolve.ts` の未連携 early return に落ちて
    **「お客様情報が見つかりませんでした」で入口で弾かれる**(デモ登録が無意味になる)。
    → `resolveDemoUidByEmail` で**デモ登録済みの人にだけ**デモ専用 uid を与えて通す。
    **early return より前に置く**(後ろだと到達しない=検査で固定)。**登録の無い人は素通り**・
    **1 度決めた uid は変えない**(毎回変わると `app_users` に行が増え履歴も繋がらない)・
    **顧客レコードは作らない**(診断側の識別子だけ=PII は生まれない)。
  - **代理表示 (`?u=`) は「表示中の uid」で判定**。相手が登録済みなら出る / 一般顧客なら相手の実データ。
    `?u=` は admin 限定 (`viewer.ts:229`) なので**社外に渡すデモ用アカウントは他人を覗けない**。
    実測: 本人(登録済) `rp-h3`=45 / `?u=`登録済 45 / `?u=`未登録 **3**(emptyVM)。
  - **検証 `npm run verify:demo-gate`** (14 ケース + メール登録/除外リスト/記者の導線の実挙動 32 件)。
    **デモの経路に admin が現れたら落とす**・引数が uid 1 つであること・`?u=` が admin 限定であること
    も見る。**ここは静かに壊れる**。メール登録だけは**テキスト検査でなく実際に動かす**
    (`demo-accounts.ts` を transpile し app_config を差し替え = DB 不要)。とくに
    **保存物のどこにも現物のアドレスが出ないこと**を固定 (目視では抜けるし、抜けても画面は正常に見える)。
    退行を注入して落ちることも確認済み (`hashEmail` が現物を返すよう壊すと 12 件・
    除外を和の前に動かすと 4 件・記者の導線を early return の後ろへ動かすと 1 件 落ちる)。
  - **admin 判定は完全に別件** (用途=管理画面 2 枚)。正は Wellfort 側 `admin_users`、経路は
    HP Edge `resolve-customer` の top-level `is_admin`。**このリポジトリに管理者名簿を持たない**。
    **未解決**: 本番で `edge.is_admin:false` (原因未特定)。**デモに影響しないのでブロッカーではない**。
  - **切り分け** = `GET /api/debug/viewer?k=<PROBE_UPLOAD_TOKEN>`。**`?u=` が付いていないか必ず確認する**。
  - **経緯 (ボツ・根拠にしない)**: `docs/旧版・ボツ/2026-08-30_admin判定とデモゲートの試行錯誤.md`。

- **【スペシャルアカウントの追加検査登録 (遺伝子/血液/がんリスク/AI疾病予測) 2026-09-30 実装済み】
  正本 `docs/specs/special_account_additional_tests_spec_20260930.md`。触る前に必読。**
  **【2026-10-01・改訂予定】「登録 → その場で Elith 本番納品」(§9/§24/§28) と「対象 4 種」(§4) は
  `docs/specs/special_account_management_spec_20261001.md` §11/§12 が置き換える (仕様のみ・未実装)。
  それ以外 (解析・artifact・原本・サニタイズ・冪等) は本書がそのまま正本。**
  目的 = **`/admin/elith-batch` へ上げて、同じ PDF を `/admin/lab-results` へもう一度上げる
  二重運用の廃止**。原本選択 1 回で 原本S3 / `test_artifacts` / `measurement_values` /
  `test_artifact_files` / Elith source JSON / Elith 本番納品 / 読戻し検証 まで通す。
  新画面 = wellfort-site `/admin/special-additional-tests` (既存 `/admin/elith-batch` は
  技術管理画面として残す)。
  - **既存パイプラインを組み合わせるだけ。専用の別解析を作らない。**
    1 つの解析結果から Dashboard 用と Elith 納品 JSON の両方を作る (別々に解析しない)。
  - **重複防止が核心。DB は守ってくれない** — `test_artifacts` の UNIQUE は
    `(uid, source, test_type, test_date, external_test_id)` で **`source` を含み、
    `external_test_id` が NULL のとき効かない** (`20260601000010:208`)。さらに
    `persistAdminBatchArtifact()` は **`source='admin_batch'` の行しか置き換えない**
    (`scan-persist.ts:306`) ので、既存 `wellfort_lab` 行がある人に呼ぶと行が増える
    (= 本田さんの重複事故)。→ **検索は `source` を条件に入れない**・1 件なら
    `persistIntoExistingArtifact()` で更新・**2 件以上は 409 で停止 (自動判断禁止)**。
  - **受診日は必須入力。today へ落とさない** (`persistAdminBatchArtifact` は不正な日付を
    `jstToday()` にする・`scan-persist.ts:295` → **渡す前に検証して 400 で止める**)。
  - **原本キーに氏名・元ファイル名を入れない**。
    `additional_results/{uid}/{test_type}/{YYYY_MM_DD}/{sha256}.pdf`。
    署名は既存 `originals-upload-ticket.ts` を共用 (Object Lock の checksum ＋
    `unhoistableHeaders` の罠を再現しない)。
  - **`manifest.json` は作らない**。`elith_s3_data_handoff_spec.md` に Draft が残っているが
    現行 `elith-assemble.ts:543-546` が正 (規約外ファイルを納品先へ置かない)。
  - **`elith-delivery-promote` を自動で呼ばない** (uid 配下の全 JSON をコピーするため)。
    納品履歴は **新表 `diagnosis.elith_delivery_items`** に持つ
    (`elith_deliveries` は `(uid, bundle_date, delivery_prefix)` で 1 行 + `format_ids` 上書きなので流用不可)。
  - **migration 番号は `20260930000060` 以降** (`…000010`〜`…000050` は使用済み)。
  - **着手前に Production (`6abc310`) を作業ブランチへ取り込む** (仕様書 §0.4.1)。
    履歴は diverge しているが**コードのファイル差分は 0** なので設計変更は無い。
    取り込んだら `astro check` / `build` / A 層 28 本が緑であることを先に確認する。
  - **原本競合の共通化で既存 `/admin/lab-results/register` の契約を壊さない** (§0.4.2)。
    共通ライブラリは **`'same_sha' / 'different_sha' / 'none'` の判定だけ**を返し、
    **`error` 文字列と HTTP ステータスは各 API が決める** —
    既存は **409 `file_exists`** のまま、追加検査だけ **409 `original_conflict`**。
    **`replace` は新 API に付けない** (原本を置換できる口は既存の 1 つだけに保つ)。
  - **【実装の地図 2026-09-30】**
    - Scan-Chat-AI: `src/lib/additional-originals.ts` (キー・検証器・原本判定) /
      `src/lib/elith-delivery-json.ts` (source JSON・納品・**読戻し検証**・納品履歴) /
      `src/lib/special-additional-tests.ts` (対象者・artifact 確定・原本紐付け) /
      `src/pages/api/admin/special-additional-tests/{scan-part,original-ticket,finalize}.ts` /
      `supabase/migrations/20260930000060_elith_delivery_items.sql`。
    - wellfort-site: `src/pages/admin/special-additional-tests.astro` /
      `src/pages/api/admin/special-additional-tests/[action].ts` (3 口を 1 ファイル・allow-list) /
      **`public/admin/pdf-pages.js`** (PDF のページ展開。`elith-batch.astro` もここへ委譲した＝実装を 2 つ持たない)。
    - **既存ファイルへの変更は `export` を足しただけ**: `elith-assemble.ts`
      (`sanitizeDelivery` / `rewriteClientId`) と `elith-delivery.ts` (`makeSubjectResolver`)。
      **中身は 1 行も変えていない** (そのことを `verify:special-additional-tests` が見張る)。
  - **検証 `npm run verify:special-additional-tests` (142 件・退行注入 7 種・CI の A 層)**。
    **K-7 だけ仕様書 §44 K の表と落ちる検査が違う** — 表は「25 (既存 register の 409)」だが、
    `register.ts` は判定をそのまま転送していないので 25 は通る。実際に落ちるのは
    **E28 (共通ライブラリが API のエラー名と HTTP ステータスを持たない)**。
  - **【読み取り結果から行を外す 2026-12-05・発注者指示】** `/admin/special-additional-tests` の
    読み取り結果に「除外」列。所見欄の**前回の所見が今回として読まれる**誤り (実例: 上腹部超音波の
    「胆のうポリープ単発 / 2mm」は前回欄にしか無いのに 2 回読み直して 2 回とも今回として出た) を
    人が外す口。**外すだけ** (値の書き換え・行の追加は作らない)。`finalize` が `exclude`
    (`page`/`name`/`value`) を受け、`src/lib/additional-row-exclusion.ts` が
    **`measurements` と Markdown の両方から外す** — Elith への検診納品は保存した `scan_md` から
    `measurementsFromMarkdown()` で組み直すので、`measurements` だけ外すと**画面からは消えるのに
    Elith へは渡る**。外した後に本物のパーサで組み直して消えたことを確かめ、特定できなければ
    **何も書かずに 400 `exclusion_not_found`** (DB 保存・原本の読み出しより前)。
    検証 `npm run verify:row-exclusion` 23 件 (CI の A 層)・wellfort `verify:additional-tests-exclude`
    14 件 (実ブラウザ)・退行注入 6 種。
  - **発注者の操作が 2 つ必要**: ① migration `20260930000060_elith_delivery_items.sql` の適用
    ② 本番での通し確認 (この環境には鍵も S3 も無いので、**Gemini 解析・S3 署名 PUT・
    本番納品の実挙動は未確認**。検証はすべて決定論部とスタブでの実行)。

- **【EC 購入を伴わない招待に実データで使わせる = スペシャルアカウント 2026-09-15 実装】
  正本 `docs/operations/スペシャルアカウント_仕様書.md`。上位 = `docs/lab/スペシャルアカウント_複数年スキャン_仕様書.md`。
  追加検査の登録は上の `docs/specs/special_account_additional_tests_spec_20260930.md`。**
  **管理画面と Elith 納品の起動は `docs/specs/special_account_management_spec_20261001.md`
  (2026-10-01・**P1〜P8 実装済み**。実装の地図は §27.1 / 実装で分かったことは §27.1.1)。**
  スペシャルを 23:00 JST の cron から外し、
  `/admin/special-accounts` の行の［Elith納品］ボタンだけで本番納品する改訂。
  **AI問診は必須ではない** / 追加検査登録は「登録」だけにする / 検診・人間ドックの Admin 登録を足す。
  **§6.5 / §13.4 に承認画面案の補正事項**がある — **現 API が氏名・会社名を保持も返却もしないので一覧の表示前提にしない**・
  **共有URLにパスワードを足さない**（既存の「共通ID・パスワードを採らない」原則）・
  **「ダウンロード可」権限は存在しない**（scope は `view` 固定＋`interview`/`scan`）。**画面案の画像だけで実装しない。**
  **裁定済み (D-1〜D-8・§25.1)**: 納品の書き込みは**共通 Verified PUT/readback helper に一本化** (D-1) /
  対象 uid の受け渡しは **`sessionStorage`** (D-2) / `finalize` の**サーバ既定は非納品** (D-3) /
  **migration 1 本** `elith_delivery_runs` で**前回 run の PII なし snapshot** を控え差分に使う (D-4/D-7) /
  **中間 source は恒久的に残す** (D-5) / 一括ボタンは `/admin/elith-batch` へ移設 (D-6) /
  検索は**メモ・マスク・UID の部分一致＋状態フィルタ**まで (D-8)。
  **cron 自体は残す** (契約者・単品の自動納品は従来どおり)。
  **【v1.3 で精査・2026-10-01】** ①`putVerified` の追加 GET は**新規/変更で最大 2 回**
  (事前比較＋readback)・**既存同一なら 1 回** (PUT 0 回)。**V-1 は最悪ケース (全ファイル新規/変更) で実測** /
  ②run snapshot は集計値だけでなく**納品ファイル 1 件ごとの明細** (`format_id`/`delivered_date`/
  `destination_key`/`sha256`) を持つ → **同日・同件数で中身だけ変わった回を「更新」として検知** /
  ③**確認モーダルの正本は `getAccountProgress` の DB 件数ではなく、実際の assemble 結果
  (delivery preview = `plan`)**。**DB 件数と不一致なら警告** (ブロックしない)・**確定後は同じ `plan` を
  `putVerified`** (作り直さない)・**snapshot は verified 結果から** /
  ④**`elith_delivery_runs` はスペシャルの手動納品 run だけを対象**とし、**通常 cron の run snapshot へは
  広げない** (`source` は `manual` 固定・cron の履歴は既存 2 表のまま)。
  **発注者裁定事項 U-1〜U-8 は全て確定。ただし未確認は残っている** —
  **Elith 確認事項 E-1〜E-6** と**V-1 の本番実測**は確定事項として扱わない
  (V-2 は migration 作成済み・適用は発注者 / V-3・V-4 は検査で固定済み)。
  **【実装済み 2026-10-01・P1〜P8】** 新しいファイル =
  `s3-verified-put.ts` (共通 Verified PUT/readback・A と B の両方が呼ぶ) /
  `elith-manual-delivery.ts` (1 uid 手動納品。plan は S3 を変えない・7 種・複数年) /
  `elith-delivery-runs.ts` (run の控えと差分) /
  `api/admin/special-accounts/deliver-one.ts` (preview → confirm の 2 段) /
  `supabase/migrations/20261001000010_elith_delivery_runs.sql` /
  wellfort-site `public/admin/admin-target.js` (一覧→別画面へ対象 1 人を渡す・sessionStorage)。
  **実装で分かったこと (§27.1.1)**: 納品 JSON は毎回 `exported_at`/`diagnostic_id` が変わるので
  **指紋からこの 2 つだけを外す** (データは外さない) / HTTP 2 往復では plan を持ち越せないので
  **2 回目も組み直して指紋が一致したときだけ書く** (中身をクライアントから送り返させない) /
  その帰結で `putVerified` の冪等は検診・ウェルネス年齢には効かない = **V-1 は最悪ケースで正しい**。
  **検証** = `npm run verify:special-account-management` (198 件・CI の A 層) /
  wellfort-site `verify:special-accounts-ui` (62 件) と `verify:admin-target` (34 件)。
  **退行注入 31 種 (既存 16 + P0 7 + 第 2 巡 8) とも名指しで落ちることを確認済み。**
  **【実装レビューの是正 2026-10-01・仕様書 §27.1.2】発注者がコードを読んで出した
  blocker 4 件 + hardening 2 件を直した。設計は 1 つも変えていない。**
  - **P0-1 delivery preview は read-only ではなかった。** `materializeHealthCheckups()` →
    `elith-delivery.ts:231` が**中間 source へ PUT** し、`computeWellnessFromMeasurements()` →
    `:288` が **`health_age_scores` を upsert** する。要件 (= 確認前に Elith 本番受取領域へ
    書かない) は満たしているので**挙動は変えず**、仕様書・コード・API の `note`・モーダルの
    文言を実装へ合わせた。**文言の正** =「この確認では Elith 本番受取領域には書き込みません。
    確認用データを組み立てるため、中間 source とウェルネス年齢の算出結果は更新される場合が
    あります」。**「S3 へ 1 バイトも書かない」と書かないこと** (検査が落とす)。
  - **P0-2 run 差分の SHA が volatile metadata を含んでいた。** `PlannedFile` を
    **`contentSha256`** (`stableBody()` = 生成メタを除いた指紋・**preview→confirm と run 差分は
    こちら**) と **`deliverySha256`** (実 body・`putVerified` の読戻し検証と監査) へ分離。
    snapshot は両方を持つ。**退行検査「同じ実データから 2 回 plan を組んでも diff.updated=0」が必須。**
  - **P0-3 原本 SHA の衝突判定が DB mutation の後だった** (409 で止めても DB は戻らないので
    **原本 A / ダッシュボード値 B** の不整合が起こり得た)。`preflightAdditionalOriginal()`
    (read しかしない) を S3 原本の読み出し直後・`saveAdditionalArtifact()` の**前**へ。
    `scan_md` / `measurements` / `measurement_values` / `test_artifact_files` が
    **4 つとも unchanged** であることを検査で固定 (既存 E22 は原本しか見ていなかった)。
  - **P0-4 `.order('created_at')` を削除。** `diagnosis.test_artifacts` に `created_at` は無く
    (`20260601000010:203` は `imported_at`)、0/1/2 件以上の判定に順序は要らない。
    **本番 DB に偶然その列が在ることを前提にしない。**
  - **H-1 `safeTriggeredBy()` は `/^[0-9a-f]{64}$/i` の digest だけ受ける** (allow-list)。
    「`@` が無い」は生 email を弾く条件であって PII を弾く条件ではない
    (氏名・社員番号・`admin%40example.com` が素通りしていた)。控えは 10 年残る。
  - **H-2 実在暦日の判定を `additional-originals.ts` の `isRealDate` 1 か所へ集約**し、
    **署名の段 (`createAdditionalOriginalTicket`) にも適用**した。以前は署名が形式だけを見て
    いたので、`2026-02-31` の原本が S3 へ上がったあとに DB 保存が 400 で落ち、
    **削除不可のバケットに孤児ファイルが残り得た**。**複製を置かない** (段ごとに判定が
    食い違うと孤児が出る)。
  **【実装レビューの是正 第 2 巡 2026-10-01・仕様書 §27.1.2′=§27.1.3】さらに 3 点。**
  - **R-1 `triggered_by` に素の `SHA256(email)` を使っていた。** `admin-identity.ts:93` が
    **「素の `sha256(email)` にしない。メールアドレスは列挙可能なので辞書で戻せる」**と
    明示しており、控えは 10 年残る。→ **secure share と同じ形**
    (`api/admin/share-links.ts:138` の `created_by_email`) に寄せた。**中継 (wellfort-site) は
    サーバ検証済み email をサーバ間で渡すだけ** (`triggeredByEmail`)、**digest は
    Scan-Chat-AI 側が `adminIdentity()` (鍵つき HMAC + domain separation) で作る**。
    **中継に digest を作らせない** — 鍵が無いので作れるのは素の sha256 だけになる。
    `safeTriggeredBy()` は **base64url 43 文字**だけ通す。**ブラウザ申告の email は禁止のまま**・
    **生 email は受けた直後に digest へ落とし、応答にもログにも DB にも載せない。**
  - **R-2 `stableBody()` が `HealthAgeData` の `data.computed_date` を落としていなかった。**
    `elith-assemble.ts:291` ← `elith-delivery.ts:281` の `new Date()` = **算出を回した日**で、
    preview のたび更新される。**`exported_at` / `diagnostic_id` と違い `data` の中にいる**ので
    top-level だけ削る実装では取り逃し、**同じ検査データでも翌日は必ず「更新」**になっていた。
    → `VOLATILE_DATA_META = ['computed_date']` を追加 (`data` が素のオブジェクトのときだけ触る)。
    **`health_age` / `actual_age` / `delta` / `model_version` は 1 つも落とさない。**
    検査は**時計を 1 日進めて plan を組み直す**実走も含む (`diff.updated=0`)。
  - **R-3 `finalize` が `originalKey` を uid / 検査種別 / 受診日と binding 確認していなかった。**
    `isAdditionalOriginalKey()` は**形**しか見ないので、**別の人・別の検査・別の受診日の
    原本キーを添えて送れた** (通ると UID-A の PDF が UID-B の artifact へ紐付く・原本は
    10 年保管・削除不可)。→ S3 から読み戻した**実 SHA**で
    `buildAdditionalOriginalKey()` を組み直し、**完全一致しなければ DB mutation の前に
    409 `invalid_original_binding`**。自己申告の SHA は使わない。
  - あわせて migration `20261001000010` の `snapshot` / `triggered_by` コメントを現実装へ同期
    (**DDL は 1 行も変えていない**ので未適用のまま編集してよい)。
  **発注者の操作が 2 つ必要**: ① migration `20261001000010_elith_delivery_runs.sql` の適用
  ② 本番での通し確認 (この環境には鍵も S3 も無いので、Gemini 解析・S3 署名 PUT・
  本番納品の実挙動と V-1 の所要時間は未確認)。
  **【2026-10-22 訂正・発注者指示】「デモ枠とは目的が逆」と書かない。** どちらも
  **EC で購入していない招待相手 (マスコミ・有力な大口クライアント等) の枠**で、違うのは
  **見せるもの**だけ (デモ=ダミー / スペシャル=本人の実データ)。**同じ相手に対して admin が
  状況に応じて切り替える**ので、1 行にスイッチが要る (§4.2.3)。**「目的が逆」と書くと
  スイッチの存在理由が消える。**
  **ただし実装は混ぜない** (ここが元の記述の正しい部分)。仕組みが似ているので、
  判定・供給元・app_config キーを分けてある。**共有するのは純粋関数の import だけ**
  (`hashEmail` / `maskEmail` / `parseEntries` / `parseEmailEntries` /
  `serializeEmailEntries` / `isUuid`)。**デモ枠を共通基盤へリファクタしない**
  (稼働中の機能に波及する)。**admin 画面は PR-E で 1 枚へ統合済み**
  (`/admin/experience-accounts`)。
  - **判定 = `special-accounts.ts` の `isSpecialAccount(uid)`。uid が一覧にあるか、それだけ。**
    admin は見ない (デモ枠で踏んだ誤りをそのまま持ち込まない)。
  - **登録は Google アカウント (メール) / 判定は uid**。保存するのは sha256 / マスク / uid / メモ の
    4 つだけで、**メールの現物は保存しない**。
  - **【uid はメール登録のその場で発行する 2026-10-05 確定・発注者指示】仕様書 §4.1.1 / §4.2.1 / §4.2.2。**
    **本人の初回ログインを `diagnostic_user_id` の発行条件にしない** —
    admin 画面の［追加検査データ］［共有URL設定］［Elith納品］は uid が無いと押せないので、
    旧仕様では**本人が来るまでデータを入れられなかった** (用途=トランスコスモス 10 名の事前準備)。
    - **ここで作るのは `diagnostic_user_id` だけ。** Supabase Auth user / password /
      Google identity / `auth_user_id` / `google_sub` は**作らない**。Auth アカウントは
      本人が Web アプリで Sign up / Sign in したときに従来どおり作られる。
      **admin が Auth ユーザーを代理作成する・仮パスワードを置くのは絶対にしない。**
    - **冪等**: メール行に uid があれば**そのまま維持** (label / DOB / sex の更新でも変えない) /
      uid 空の legacy 行は**再登録したときに 1 度だけ**発行 (一括 migration はしない) /
      行が無ければ発行して作る。**一度割り当てた uid は変えない。**
    - **両方へ書く**: `special.account_emails` と `special.account_uids` を
      **同じリクエストの 1 回の `setConfig(updates, …)`** にまとめる (片方だけ保存される形を作らない)。
      既存 uid を上書きしないよう `mintSpecialUid(taken)` に既存 uid の集合を渡す。
      **採番は fail-closed** (2026-10-05 hardening): 最大 8 回引き直し、全部外したら
      **衝突 uid を返さず `null`**。以前は最後の候補 (= 既存 uid) をそのまま返しており、
      返した瞬間に**別人の uid へ相乗りした行**ができる。admin API は
      **`503 uid_generation_failed`** で中止し、**`setConfig()` を呼ばない**
      (2 キーとも 1 文字も変えない・legacy 行の救済経路も同じ)。
    - **【最重要】事前発行 uid と `linkedUid` の競合は何も書かずに 409** (仕様書 §4.2.1)。
      `/api/auth/resolve` の「既存 uid へ寄せる」分岐は、スペシャルが
      `uidIsAuthoritative=false` なので**黙って張り替えていた**。新仕様では
      **UID-A に実データを投入済み**なので、それをやると**本人の健康データと認証が分離する**。
      → `specialPreassignedUidByEmail(email)` で**事前発行済みかを直接引いて**
      (戻り値から逆算しない) 突き合わせ、食い違ったら
      **detach / upsert / `linkDemoEmail` / `linkSpecialEmail` / viewer Cookie の
      いずれにも到達する前に 409**。自動移行はしない (どちらが本物かを機械が決めてよい場面ではない)。
      **デモ枠は従来どおり**・解決順序 (実顧客 → staging → special → demo) も変えない。
      - **ガードは `issueAdminCred()` より前** (2026-10-05 hardening)。以前は張り替え分岐の中
        = `issueAdminCred()` の**後ろ**にあり、本線の書き込みには届かないまま
        **admin credential だけ set / delete されて**いた。前へ移して **adminCred も 0 回**に。
      - **照会の失敗を「事前発行なし」と同一視しない** (同 hardening)。
        `specialPreassignedUidByEmail()` は **`{ ok: true, uid }` / `{ ok: false }`** を返す。
        失敗を `null` で返していたときは app_config の取得が落ちた回が「登録なし」と
        見分けが付かず、**ガードが素通りしてちょうど守りたかった張り替えが起きた**。
        引けなければ**何も書かずに 503**。`uid: null` (登録なし / legacy `uid=''`) は従来どおり救済へ。
    - **`uid` が在る = 本人サインイン済み、ではない** (仕様書 §4.2.2)。
      `listSpecialAccounts()` の **`uidAllocated`** は「uid が発行されて資格一覧にも載っているか」で、
      登録直後から true。旧名 `linked` は**deprecated な別名**として残すが
      **「サインイン済み」の意味では使わない** (consumer 実測 0 件)。
      認証状況を知りたいなら `diagnosis.app_users.auth_user_id` を根拠にする。
      admin 画面の「サインイン待ち」は**撤去**し「ID が未発行」へ。
    - **削除**: メールを Delete すると事前発行 uid も資格一覧から外れる (従来どおり)。
      **検査データは自動削除しない** (実データ削除は別の重大操作)。
    - **氏名・会社名は保存しない** (既存 PII 方針を維持)。DOB / sex も
      `special.account_dob` と email hash の紐付けのまま変えない
      (登録時に uid があっても **DOB のキーを uid へ移行しない**)。
    - **検証**: `npm run verify:special-accounts` の **⑨ (API を実際に動かす) / ⑨' (採番の
      fail-closed・`crypto.randomUUID` を差し替えて 8 回とも衝突させ「保存 0 件」を固定) /
      ⑩ (ガードの位置 = `issueAdminCred` / 張り替え / detach / upsert / 名簿 / Cookie より前)** と
      `verify:email-auth` の **⑫ (P-09〜P-16・resolve を動かす。競合・照会失敗の両方で
      書き込み 0 / Cookie 0 / **adminCred 0**)**。
      **退行注入 16 種**で名指しに落ちることを確認済み。
  - **一覧 = 組み込み ∪ env `SPECIAL_ALLOWED_UIDS` ∪ app_config `special.account_uids`
    − `special.account_denied_uids`** (除外は和のあと)。
    **組み込み (`BUILTIN_SPECIAL_UIDS`) は空のままにする** — 実データが紐づくので焼き込まない。
  - **全停止スイッチは持たない**。デモの `PUBLIC_DEMO_FALLBACK=false` は「ダミー表示を止める」ものだが、
    本枠を止めると**その人がログインできなくなる** (EC 顧客ではないため)。緊急停止は除外リスト 1 件。
  - **`demoFallbackEnabled()` に 1 行だけ入れてある** (`demo-data.ts`・live コードへの唯一の変更)。
    両方に誤って登録されたとき、**実データの利用者に他人名義のダミー検査結果が出る**のを止める。
  - **サインインの橋渡しは `api/auth/resolve.ts` の未連携 early return より前・デモ枠より先**。
    後ろだと到達せず入口で弾かれる。先に置くのは実データ側を優先するため。
  - **管理者リストからの初回登録は実装しない** (デモ枠だけの仕組み。実データが紐づく枠では危険)。
  - **【生年月日・性別を登録項目に追加 2026-09-24・発注者指示「生年月日の表示はブラインドに」】**
    スペシャルアカウントは EC 購入が無く `customer_profiles` に生年月日を持たないため、
    **ウェルネス年齢 (実年齢が必須) が算出できない** (実測「算出不能(不足: 年齢)」)。登録フォームに
    生年月日 (date) + 性別 (select) を足し、年齢ソースにする。
    - **専用キー `special.account_dob` に隔離** (1 行 = `<メール sha256> <YYYY-MM-DD> <male|female>`)。
      メール本体 (`special.account_emails`) と混ぜない — あちらは admin へ生テキスト (emailsRaw) を
      返して編集させるので、生年月日を載せると**ブラインド表示が崩れる**。登録時は uid がまだ無い
      (サインイン前) ので**メールの sha256 で控える**。uid からの参照は email 行 (uid↔hash) を辿る
      (`specialSubjectByUid(uid)`)。
    - **生年月日はブラウザへ生で返さない**。API GET/POST は `present()` を通し、生テキスト (dobRaw) を
      落として **`has_dob` + `dob_masked=****-**-**` + `sex`** だけを添える。一覧では `****-**-**`。
    - **ウェルネス年齢の年齢は customer → 登録DOB → age_at_test → scan_md の順**
      (`elith-delivery.ts` の subject resolver が customer 欠落時に `specialSubjectByUid` で補う。
      customer が正・欠けた項目だけ補う)。これで DOB 登録済みの回は「算出不能(不足: 年齢)」が解消する。
    - **共有の純粋関数には手を入れていない** (仕様書 §9.1)。DOB は special 専用の追加
      (`parseDobEntries` / `serializeDobEntries` / `specialSubjectByUid` / `normSexToken`)。
    - **任意項目**。空なら送らない (既存を空で上書きしない)。同じメールで登録し直すと上書き。
      **uid 直接追加の経路には DOB 欄を付けない** (メール登録が主経路)。
  - **【メール＋パスワード認証を足した 2026-10-05・発注者指示】仕様書 §6.1。**
    Google アカウントを持たない / 使いたくない招待相手にも渡せるようにする。**Google 認証は残す。**
    - **使うのは Scan-Chat-AI 自身の Supabase Auth**。**HP/EC のパスワードは共有しない**
      (別プロジェクト・Auth 連携もしない)。利用者は**このアプリでパスワードを登録する**。
    - **本人解決の口は増やさない** — `POST /api/auth/resolve` が Google / メールの共通合流点。
      解決順序 (実顧客 → local/linked → staging → スペシャル → デモ → 未連携) は **1 つも動かしていない**。
      `findLinkedUid` / `resolveSpecialUidByEmail` / `linkSpecialEmail` のロジックとシグネチャも不変。
      本人判定は **`getUser()` が返したサーバ検証済み `user.email`** だけ (クライアント申告は使わない)。
    - **【最重要】「持っている Identity」と「今回の認証方式」は別物**。混同すると下の拒否が効かない。
      `hasGoogleIdentity` = `app_metadata.provider`/`providers`/`identities` (**その人が Google Identity を
      持っているか**) / `currentAuthMethod` = アクセストークンの **`amr`** (**今回何で認証されたか**)。
      `app_metadata.provider` は公式に「**最初にサインアップに使った** provider」なので「今回」を表さない。
      → **`amr` で判定する**: `oauth`/`oauth_provider/*`/`sso/*`→oauth ・ `password`/`email/signup`→password ・
      `magiclink`/`otp`/`totp`/`mfa/*`→other ・ **`token_refresh` は無視**(元の方式を表さない) ・
      取れない/両方立つ→`unknown`。取得は **`sb.auth.getClaims(accessToken)` を優先**
      (`@supabase/auth-js` 2.106.1 に在る)。無い環境では **`getUser()` の検証が通った後に限り**
      payload を復号して `amr` だけ読む (`sub`/`email` が一致することを確認。**未検証 JWT を先に信用しない**)。
      **新しい依存は足していない。**
    - **禁じる切り替えは一方向だけ** = 「**Google 利用済みのユーザーが、後から同じメールアドレスで
      メール＋パスワード認証を使う**」。**逆 (メール → 後から Google) は禁じない**ので、双方向を見張る
      `auth_provider` のような仕組みは作らない。拒否は **2 つの条件だけ** (①`diagnosticUserId` が
      決まっている ＋ 今回が `password` と**確定** ②その uid の `app_users.google_sub` が**存在する**)
      → **409**。このとき `auth_user_id`/`google_sub`/`diagnostic_user_id`/スペシャル枠の email↔uid を
      **1 つも書き換えず Cookie も 0 枚** (detach/upsert/`linkSpecialEmail` に到達しない)。
      **照会が落ちたら通さない (fail-closed) = 何も書かずに 503**。この照会は **password セッションの
      ときだけ**走るので既存の Google ログインに影響しない。**`unknown` では何も止めない。**
    - **【重要・2026-10-05 是正】`auth_user_id` が同じか違うかは拒否条件にしない。**
      禁じているのは「**Google 利用済みの人がメール＋パスワード認証を使うこと自体**」であって、
      「**認証 ID が張り替わること**」ではない。混同すると取り逃す:
      **本番 `diagnosis.app_users` 実測** = `google_sub` あり **24 件**・うち `auth_user_id` あり 11 件 /
      **`auth_user_id` NULL が 13 件** → `auth_user_id` を条件に入れると**この 13 件を拒否できない**。
      同じ auth user に後からパスワードを付けた回も一致するので素通りする。
      → 判定は **`row?.google_sub` の有無だけ**。実装前は 3 条件 (旧 ③`auth_user_id !== authId`) だった。
      退行注入で旧 3 条件へ戻すと **B-04/B-05 の 10 件が名指しで落ち**、`upsert 1`/`Cookie 1`/
      `admin cred 1`/`linkSpecialEmail 1` まで到達することを実測で確認済み。
    - **なぜ書き込みの前で止めるか**: `findLinkedUid` は `auth_user_id`/`google_sub` でしか引けないので、
      **別の auth user で来た password セッションは `linkedUid` に当たらない** → 張り替え分岐を素通りし
      `upsert` が既存行の `auth_user_id`/`google_sub` を**無言で書き換える**。
    - **`google_sub` は「今回 Google で認証した」ときだけ書く**。`password` 確定時は書かない。
      `unknown` の回は**従来どおり**に倒す (Google Identity があれば書く) ので既存ユーザーの動作は不変。
      **書く値の式は変えていない。**
      ⚠️ **`user_metadata.sub` が利用者書き換え可能** (`updateUser({data})`→`raw_user_meta_data`) である
      既存の課題は**別件**。今回は**悪化させないだけ**で `google_sub` の意味も移行も変えない。
      **修正候補** = `identities[].id` (Admin API でしか書けない) へ寄せる。**影響** = 既存行の由来が
      変わるので移行を伴う。**今回の方式判定には使っていない**ので、ここで直す必要は無い。
    - **DB 変更なし**。migration を 1 本も足さない・`auth_provider` 列を作らない・
      `diagnostic_user_id`/`auth_user_id`/`google_sub` のスキーマは不変。
      **パスワードはアプリ側 DB に保存しない・ログにも残さない。**
    - **User Enumeration を起こさない**。未認証の利用者に**アカウントの在/不在も方式も教えない**。
      新規登録の文言は**これに固定**:「確認メールを送信しました。メールが届かない場合は、
      以前利用したログイン方法もお試しください。」(在/不在と方式を漏らさず、かつ Google で登録済みの人を
      行き止まりにしない)。Supabase の `error.message` を**そのまま出さない**。
      **Confirm Email の ON/OFF どちらでも壊れない**ようにする (本番設定は変えない)。
      **`updateUser({ password })` は実装しない** (Google アカウントへのパスワード追加を作らない)。
    - **UI は表示と処理を分ける**: `SignInPanel.astro` (表示) / `EmailPasswordAuth.astro` (処理)。
      **メールの入口は `#signin-ready` の外**に置く — 中に入れると **Google の読み込み失敗で一緒に消え、
      メール認証まで行き止まりになる**。要素が無いページでは何もしない (`BaseLayout` に 1 回置くだけ)。
    - **検証 `npm run verify:email-auth` 151 件** (CI の A 層。うち ⑪ 33 件は下の HP マイページ導線・
      ⑫ 19 件は事前発行 uid の保護)。`resolve.ts` を transpile し Supabase を
      スタブに差し替えて**実物を動かす**。**最重要 = テスト L**: **Google Identity を持つ** +
      `amr.method='password'` → `password` と正しく判定し、Google 利用済みなら **409・書き込み 0 件・
      Cookie 0 枚**。**B-04/B-05** = `google_sub` ありで `auth_user_id` が**今回と同じ回**と
      **NULL の回 (本番 13 件の形)** のどちらも 409・書き込み 0・Cookie 0・admin cred 0・
      `linkSpecialEmail` 0。**B-06** = `google_sub` が無ければ拒否しない。
      **退行注入 11 種** (identity で方式を代用・`token_refresh` を方式として採る・
      409 を upsert の後ろへ動かす・fail-closed を通す に倒す・文言を変える・
      **拒否条件へ `auth_user_id !== authId` を足す** 等) で名指しに落ちることを確認済み。
      `verify:screen` の ⑥ も同じ markup を見るが、**`PUBLIC_GOOGLE_CLIENT_ID` が無い環境では
      パネルが描かれない**ので明示して skip する (`dashboard.astro` の `authEnabled`)。
      **markup の契約は `verify:email-auth` が常に見ている。**
    - **発注者の操作が要る**: 本番 Supabase の **Email provider / Confirm Email / Site URL /
      Redirect URLs**。**こちらから本番設定は変更しない。**
  - **【HP マイページから来た初回利用者の導線 2026-10-05 確定・発注者指示】**
    正本 `docs/operations/スペシャルアカウント_仕様書.md` §6.2 /
    `docs/architecture/wellfort_mypage_button_spec.md` §2・§5-3。
    - **HP マイページ → Web アプリのリンクには `?entry=wellfort-mypage` を付ける**
      (wellfort-site `src/pages/mypage.astro`)。HP と Web アプリは**別の Supabase Auth
      プロジェクト**なので、HP で認証済みでもこちらには認証ユーザーが居ない。それを伝えないと
      初回利用者が HP のメール＋パスワードを入れて `Invalid login credentials` になる (実測)。
    - **`entry` は UI 分岐専用。認証・本人確認には一切使わない。** 誰でも付けられるので、
      「`entry` が在る → 本人確認済み → `resolve` を省略」は**絶対にやらない**。
    - **PII をクエリに載せない** (`?email=` / `?u=` / `?customer_id=` / auth user id 等)。
      URL 履歴・アクセスログ・Referer に出る。**渡すのは入口種別 1 つだけ。**
      `?u=<diagnostic_user_id>` を外した 2026-09-29 の判断と同じ理由。
    - **HP マイページ経由 = 新規登録 (Sign up) が主導線** / **通常アクセス = 従来どおり
      サインイン (Sign in) が主導線**。初回=新規登録 / 登録済み=ログイン の 2 語で通し、
      **「新規サインイン」という概念は作らない**。登録済みの人の出口 (ログインへ戻る導線) は
      **常に残す** (片道にしない)。
    - **認証後は従来どおり Supabase Auth → access_token → `POST /api/auth/resolve`** を必ず通す。
      `resolve.ts` も認証部品も `entry` を 1 文字も読まない。
    - **メール存在の事前照会 API は作らない** (未認証で「このメールは登録済みか」を聞けると
      User Enumeration)。初回かどうかは**利用者に 2 つの入口から選ばせる**。
    - 実装は **`src/components/SignInPanel.astro` だけ** (表示の器)。初期表示は
      **SSR の `hidden` 属性で決める** (`hidden={fromMypage}` / `hidden={!fromMypage}`) ——
      JS で切り替えると JS が落ちた環境で従来の順序に戻る。判定は**完全一致**
      (`=== 'wellfort-mypage'`) なので、想定外の値では画面が変わらない。
      **Google (One Tap / 公式ボタン / `/api/auth/resolve`) は 1 行も変えていない。**
    - **検証**: Scan `npm run verify:email-auth` の **⑪ (M-01〜M-32)** と
      `verify:screen` の **⑦** (実画面で初期表示・切替・URL のクエリ)。
      wellfort-site は **`npm run verify:webapp-entry`** (`entry` が在り PII が無いこと)。
      **退行注入 20 種**で名指しに落ちることを確認済み。
    - **パスワード再設定は別タスク** (`resetPasswordForEmail` は未実装)。間違ったパスワードで
      登録した人は復旧できないので、本導線とは別に判断が要る。
  - 増減は wellfort-site `/admin/special-accounts` (サイドバー「設定」・**デモ用アカウントとは別メニュー**)。
    UI=wellfort-site / 処理=Scan-Chat-AI `/api/admin/special-accounts` (Bearer `ADMIN_API_KEY`)。
  - **検証 `npm run verify:special-accounts` 140 件** (CI の A 層)。`demoFallbackEnabled` の本体を
    切り出して実際に動かし、`demo-accounts.ts` / `special-accounts.ts` は app_config だけスタブに
    差し替えて実物を呼ぶ。**退行注入 10 種**で名指しに落ちることを確認済み。
    ⑦生年月日=DOB のラウンドトリップ/暦日検証/uid↔hash 突き合わせ・⑧API のブラインド化 (present で
    dobRaw を落としマスクだけ返す) を含む。
  - 切り分け = `GET /api/debug/viewer` の **`is_special`** と `using_demo_data`。
    **両方 true なら 1 行の止めが効いていない** (即座に調べる)。
  - **【ダッシュボードは「単品購入」の形にする 2026-09-15・発注者指示】仕様書 §14。**
    スペシャルアカウントは EC 購入が無い＝**サブスク契約も検査キットも構造的に存在しない**ので、
    コースプラン用の枠をそのまま出すと**永久に埋まらない枠が 5 つ居座る**。
    - 切替は **`isSpecialAccount(uid)` か、EC で報告書の単品だけを購入した人**
      (`reportOnlyPurchase`・配送なしの注文が在ることで判定・2026-12-29)。**件数で判定しない**
      (「キットが 0 件なら」にすると実顧客でも連携前は 0 件で、コースプランの人の画面が黙って変わる)。
    - **【進捗は 1 つに統合 2026-09-15・発注者指示】**「検査キットだけの進捗管理ではなく、
      スキャンや AI 問診も含めた進捗管理に」。**コースプランでも最初にこの 2 つが要る**ので、
      `ProgressSection.astro` (見出し「進捗」) に統合した。**入口で中身が変わる**:
      course = ① AI問診 → ② スキャン → **③ 検査キット** → ④ 報告書 /
      single = ① AI問診 → ② スキャン → ③ 報告書。**検査結果より上**に置く。
      **キットの行は `KitProgressRows.astro` に一本化** (自己申告ボタンは `kit-self-report.ts` と
      組なので写して増やさない。`KitProgressCard.astro` は見出し+rows の薄い器として残置)。
    - **状態は「未実行」「完了済」の 2 語**で、未実行は**実行を促す**
      (`status-action` + `action` アイコン / `status-ok` + `ok` アイコン。色だけで表さない)。
    - **単品購入でもプラン名バッジを出す** — EC 購入が無く契約から引けないので
      app_config `ui.single_purchase_plan_name` (既定「AI疾病予防報告書（単品）」)。
      `/kit` への「進捗の詳細を見る」は単品では出さない (押した先に自分の物が 1 つも無い)。
    - 検査結果は **人間ドック / 健康診断 の 1 種だけ** (他 4 種は構造的に来ない)。
      主要導線 (AIスキャン / AI問診 の帯) は**出さない** (進捗の中のボタンと行き先が同じ)。
      **コースプランの検査カードの並びは 1 px も変えない** (5 枚のときの grid 文字列を据え置き)。
    - **報告書が無い回はタイルをグレーアウト**し `<a>` にしない (開いても `emptyVM` = 帯だけの紙面)。
      **受領日の有無で決めない** — デモは行が無くてもサンプルを開けるので
      `!!latestResult || demoShown` で判定する。`/report` の直接アクセスは塞がない。
    - **AI問診の完了をサーバに残した (migration 1 本)**。実測: `/api/interview/export` は S3 へ
      書くだけで Supabase 書き込み 0 件・完了は localStorage のみ = **スマホで問診 → PC で「未回答」**。
      `diagnosis.interview_completions` (`20260915000010`) に **完了日時と設問数だけ**を書く
      (`interview-completion.ts`)。**保存先は Cookie の uid** (body の申告は使わない)・
      **回答の中身は保存しない** (`M-NAME` 等の医療情報。中身は S3 の納品 JSON 1 か所のまま)・
      **S3 の成否と独立**・**例外を投げない**・未来/桁違いの申告は受信時刻へ倒す・
      **`test_artifacts` の CHECK は触らない** (問診は検査ではない)。
    - **【複数年アップロード 2026-09-15・発注者指示】**`docs/lab/スペシャルアカウント_複数年スキャン_仕様書.md` §3。
      **1 回の送信 = 1 回分 (1 年分)。1 回の検査は 4〜10 枚の紙になるので、何枚まとめて送っても
      `test_artifacts` が 1 件になるのは正しい** (発注者確認)。足りなかったのは**回の区切り**だけ。
      送信前に「この 1 回分（1 年分）はこれで完了ですか？」、送信後に「別の年度を続けて登録する /
      AI 問診へ進む」を出す (`scan.astro` の `panel-done`)。**上限 5 年分**。
      **回数はサーバの事実 (`test_artifacts` の health_checkup 件数) から数える**
      (端末のカウンタだと別の端末で 1 に戻る)。次の回は**ページを開き直す**
      (保存が失敗した回まで数えない)。**残り年数は言い切らない**。
      **通常の利用者の画面は変えない** — `scan-verification.ts` の `onSubmitted` を
      渡さなければ従来どおり送信後 `/chat` へ遷移する。`verify:scan-pages` 47/47 で回帰なし。
      - **【Elith 納品も年ごと 2026-09-25・発注者指示「A」】** 複数年アップした人は
        **年ごとに 1 つずつ HealthCheckupData JSON** を作る（5 年分→5 つ）。`elith-delivery.ts`
        `materializeHealthCheckups` が health_checkup を**全件(最大5年)** materialize →
        assemble が時系列 format として date フォルダごとに展開。**ウェルネス年齢も年ごと**に算出し
        各年フォルダへ HealthAgeData を同梱（`health_age_scores` も年ごと=推移グラフに乗る）。
        **問診(Lifestyle)は 1 回だけ**（過去年に当時の問診は無い＝案 A）。冪等は年(uid|test_date)単位・
        全年納品済みの uid だけ cron がスキップ。以前は最新1年だけ納品する不具合だった
        (`materializeHealthCheckup` が `limit(1)`)。正本 `docs/lab/スペシャルアカウント_複数年スキャン_仕様書.md §6.2`。
      - **【受診日 today ガード 2026-09-25・honda で 5 年分→1 JSON に潰れた事故の修正】**
        Elith 納品は `date/{YYYY_MM_DD}/` 単位＝5 JSON には**5 通りの受診日**が要る
        (`materializeHealthCheckups` は dateFolder で dedup)。受診日を読めない回が今日の日付で
        積まれると全部同じフォルダに畳まれて 1 年に潰れる。**真因は 2 つ**: ①§4.3-1 の today ガード
        未実装 (`saveScanToDb` が `date_source` を見ていなかった) ②複数年でも**背景ジョブ経路
        (送信=完了) に載って検証画面ごと飛んでいた** (`sendAll` が全ページ S3 キー揃いで enqueue)。
        → **スペシャルのときだけ** `scan-persist.saveScanResult(requireReadableDate)` が
        `date_source:'today'` を **insert 前に** `blocked` で差し戻し (保存しない=捏造ゼロ)、
        `api/scan/save` は `isSpecialAccount(uid)` で立てて **422 `exam_date_unreadable`**、
        `scan.astro` はこの回を止め受診日を画面に出す、`sendAll` は複数年 (`doneEl`) を背景に載せず
        前景検証を通す、`scan-worker` にも保険ガード (来たら `failJob`)。**通常利用者は不変**。
        **既存 honda データは事後に直せない=再アップロードが要る**。切り分けは
        `GET /api/debug/viewer` の **`health_checkup_years`** (active 行/distinct 受診日=JSON 数)。
        **残る穴 (§11)**: `extractExamDate` は最初の日付を採るので生年月日/印字日を年跨ぎで拾い衝突し得る
        (読み取り仕様は変えない方針=実物を見てから判断)。検証 `verify:scan-async` ⑥ + `verify:scan-persist` 17 件。
    - 検証 `npm run verify:single-purchase` 55 件 (CI の A 層)・**退行注入 22 種**。
      **うち 1 つは最初の版で落ちなかったので差し替えた** (ヘッダー側の同じ条件を拾っていた)。

### 性別の語彙 (2026-10-28 確定・発注者確認)

- **`customer_profiles.gender` は `male` / `female` / `prefer_not_to_say` か NULL だけ**
  (wellfort `20261028000050` の CHECK)。**空文字を入れない** — 「未選択」は NULL で表す。
- **なぜ要るか**: 自由テキストのまま運用され、本番に **`男性`(語彙外) が 1 件**入っていた。
  これが `app_bridge.customer_account.sex` へ素通しで流れ、`elith-delivery.ts` の
  `normSexStrict` が `male` へ写せず、`health-age.ts` / `coach-context.ts` /
  `blood-reference-master.ts` の **`=== 'male'` に当たらない** →
  **ウェルネス年齢と血液の基準値が黙って女性側に倒れる**。画面はエラーを出さない。
- 2026-10-28 に本番で `男性` → `male` へ正規化し `refresh_customer_account`(16 行) を
  流し直して、語彙外・空文字・ブリッジ側の残りが **4 つとも 0 件**であることを確認済み。
- **語彙の写しは 4 か所** = この CHECK / `wellfort-site src/lib/corporate.ts` の `GENDERS` /
  3 画面の select (`mypage.astro` / `CheckoutFlow.astro` / `WellfortProductDetail.astro`)。
  増やすときは 4 つそろえる。**`/mypage` は空文字でなく `null` を送る**
  (この 1 行を入れずに CHECK を当てると、性別が未入力の人が保存できない)。
- **`birth_date` に CHECK は足さない** — `date` 型が語彙を保証し、画面も
  `<input type="date">` で必ず往復する。変更の禁止は別
  (`20261028000020_customer_identity_fields_guard.sql`)。

### PII / データ分離
- `customer` スキーマ(PII) と `diagnosis` スキーマ(非PII) を **`diagnostic_user_id` のみで橋渡し**。
  氏名・住所・生年月日を診断系/外部/S3 に載せない (`docs/architecture/data_integration_requirements.md` §1.3,
  `docs/lab/lab_integration_workflow.md` §1.1)。氏名OCRのみでの顧客割当確定は禁止。

#### DB 権限まわりの既知の宿題 (総合テスト時に必ず潰す・2026-08-20)

> **【2026-11-19・本番で実測 → 是正 migration を用意】下の 2 項目 ([最重要] と `dev_authn_write`) は
> 宿題のまま本番に残っていた。** `pg_policies` 実測で `dev_read_all` / `dev_authn_write` が
> **customer 6 表 + diagnosis 11 表 = 17 表**に有効 (= 公開用キーだけで検査値・報告書・ウェルネス年齢・
> `app_users` の全行が読める)。原因は「表を作るたびに前の表の書き方を写した」こと —
> 9 表 (scan_jobs / shared_access_* / admin_impersonation_* / elith_delivery_items / elith_delivery_runs /
> lab_test_id_captures) は個別に閉じたが、**7 表は開発用の書き方を写して作られ**
> (例 `20260820000010:84-92`)、初期の 10 表は一度も処理されなかった。
> - **是正 = `20261119000010_close_dev_policies.sql`** (未適用・**要 `db push`**)。customer / diagnosis の
>   dev_ ポリシーを名指しせず全部 drop / 全表 RLS 有効 / 全表・全シーケンスを anon・authenticated から revoke /
>   default privileges も revoke / service_role は残す。**冪等・DDL のみ**。
> - **閉じても壊れない根拠**: アプリのデータ処理は全部 `getServerSupabase()` (service_role)。ブラウザで
>   公開用キーを使うのは `sb.auth.*` と Storage の署名付き upload だけで、表は 0 件。wellfort-site の
>   notices-admin・本リポジトリの sync-announcements も service_role。→ **アプリより先に適用してよい**。
> - **書き込みについての訂正**: `dev_authn_write` は残っているが、リポジトリの migration が
>   anon / authenticated に付与している表権限は **SELECT だけ**なので、リポジトリどおりなら
>   **書き込みは表権限で止まる** (ローカル PG16 で全 migration を当てて実測: authenticated の UPDATE は
>   `permission denied`)。**本番の表権限がリポジトリと一致しているかは未確認**
>   (`information_schema.role_table_grants` で anon / authenticated の非 SELECT 権限を見る)。
> - **検証**: `npm run verify:dev-policies-closed` (静的・CI の A 層。閉じる migration の中身 / 後続 migration が
>   開発用の書き方を写さない / 新しい表に明示 revoke / ブラウザ側が表に触らない。**退行注入 8 種**で名指しに落ちる) /
>   `npm run verify:anon-db-access` (適用後に本番へ**公開用キーで GET だけ**。中身は表示しない。
>   200 は 0 行でも FAIL)。ローカル PG16 で「17 表 34 ポリシー再現 → 適用 → 0 本・anon/authenticated 権限 0・
>   anon 読み取り `permission denied`・service_role は読み書き可・再適用も成功・今後作る表にも付与されない」を確認済み。

Supabase database linter の指摘を棚卸しした結果。**テストフェーズの前提 (admin なら誰でも同じ
データが見える) を維持するため、今は直さない**。本番相当へ切り替える段で以下を必ず処理する。
- **[最重要] `customer` スキーマの PII が anon キーで読める**。
  `20260601000020_rls_policies.sql:45` の `grant select on all tables in schema customer to anon`
  ＋ 同 `:63` の `dev_read_all` (`for select using (true)`) の組み合わせ。anon キーは
  `GoogleOneTap.astro:35,53` でブラウザに出るため、**公開鍵だけで `customer_profiles` の
  氏名/住所/生年月日/メール/電話が引ける**。上の「PII は診断系/外部に載せない」方針と正面衝突する。
  → 本番では customer 系の read を `auth.uid()` 紐付け (または service_role 限定) に絞る。
  ※ linter の `rls_policy_always_true` は SELECT を対象外にしているので**この件は警告に出ない**。
- **`dev_authn_write` (`for all to authenticated using(true) with check(true)`) が全 15 テーブル**。
  `20260601000020_rls_policies.sql:67` のループ生成 + 後続マイグレーションの個別コピー。
  authenticated JWT を取れれば全テーブルに書ける。元コード `:51` にも
  「本番移行時に customer 系は service_role 以外の write を禁止する」と書いてある。
- **`function_search_path_mutable` は解消済** (`20260820000050_function_search_path.sql`)。
  3 つとも `new.updated_at = now()` だけで名前解決をしないため `search_path=''` 固定で挙動不変。
  ローカル PG16 で 3 トリガーが発火し続けることを確認済み。
- **Leaked Password Protection (Auth)** はコードでなく Supabase Dashboard の設定
  (Authentication → Providers → Password)。本アプリの認証は `signInWithIdToken` (Google) のみ
  (`GoogleOneTap.astro:56`) なので、**そもそもメール/パスワード サインアップを無効化するのが本筋**。
  ホスト側で有効かは未確認 (`supabase/config.toml:45,48` はローカル用の設定であり本番を表さない)。

## 主要ドキュメント索引

| ドキュメント | 内容 |
|---|---|
| `docs/interview/AI問診_仕様と設計原則.md` | **AI問診の確定仕様・設計原則（責務分界/禁止事項/二重話者問題/修正方針）。コード変更前必読** |
| `docs/operations/Gemini_APIキー作成手順書_Wellfort_v1.0.md` | Gemini キー発行・**Vercel 環境変数運用**・ローテーション |
| `docs/architecture/system_architecture_overview.md` | 全体構成・**Vercel/タイムアウト**・データフロー |
| `docs/elith/elith_s3_data_handoff_spec.md` | **Elith S3 受け渡し仕様** (パス/命名/format_id/JSON) |
| `docs/elith/elith_batch_centralization_design.md` | Elith バッチ**一元化設計**(キーは Vercel・役割分担・admin バッチ) |
| `docs/elith/elith_assembly_wrapping_spec.md` | **納品セット アセンブリのラップ仕様(Elith向け説明)**。フォルダ/命名/ウェルネス年齢の時系列化(検査日毎・旧1件を撤回)・疑似データも同様に時系列生成・**LAiF AI疾病発症予測(Other/ai_prediction)のファイル仕様=Elith承諾により確定(§5・2026-08)。合成は data.items[] の発症率%/相対リスク比のみジッタ・昨年比は前年の相対リスク比を引継ぎ(実装済)**・manifest不一致の確認事項 |
| **`docs/specs/special_account_management_spec_20261001.md`** | **【スペシャルアカウントの「管理画面と Elith 納品の起動」の正本。仕様のみ・未実装】** 発注者指示 2026-10-01。**スペシャルは 23:00 JST の cron 対象から外し、`/admin/special-accounts` の行の［Elith納品］ボタンでだけ本番納品する**（cron 自体は残し、契約者/単品の自動納品は壊さない）/ **AI問診は必須ではない**・最低条件は「uid 確定 ∧ Elith へ渡せるデータが 1 種類以上」（`decideReady()` の fail-closed は契約者用なので触らない）/ 一覧を 1 アカウント 1 行へ整理し**検査種別ごとの件数＋最新日**を出す / ［追加検査データ］［共有URL設定］［Elith納品］の 3 ボタン / **追加検査登録は「登録」だけにし、その場で本番納品しない** / 検診・人間ドックの Admin 登録を追加（`source` 違いで 2 行目を作らない）/ **裁定済み D-1〜D-8**（2026-10-01・§25.1。**発注者裁定は全て確定だが、Elith 確認事項 E-1〜E-6 と実装時に実測する V-1〜V-4 は未確認のまま**）/ **v1.3 の精査 4 点**（`putVerified` の追加 GET は新規・変更で最大 2 回／run snapshot に**納品ファイル 1 件ごとの `format_id`・`delivered_date`・`destination_key`・`sha256`** を持たせ同日同件数の内容変更も検知／**確認モーダルの正本は DB 件数でなく実際の assemble 結果 = delivery preview**・不一致なら警告・確定後は同じ plan を putVerified・snapshot は verified 結果から／**`elith_delivery_runs` はスペシャルの手動納品 run 限定で通常 cron へ広げない**） / **§6.5・§13.4 = 承認画面案 (2026-10-01) の補正事項**（画像だけを見て存在しない機能を実装させないための禁止事項。氏名・会社名は持っていないので表示前提にしない / UID は UUID / **共有URLにパスワードを足さない・「ダウンロード可」権限は存在しない**・scope は `view` 固定＋`interview`/`scan` のみ / AdminLayout は既存のまま） |
| **`docs/specs/special_account_additional_tests_spec_20260930.md`** | **【スペシャルアカウントの追加検査 (遺伝子/血液/がんリスク/AI疾病予測) の正本。触る前に必読・2026-09-30 実装済み】** 原本選択 1 回で 原本S3→DB→Dashboard→Elith 納品→読戻し検証 まで通し、**`/admin/lab-results` への二重アップロードを廃止**する。既存パイプラインの組み合わせに徹する (専用の別解析を作らない) / **重複防止は DB でなくアプリが守る** (UNIQUE に `source` が入り NULL で効かない) / 受診日必須・today fallback 禁止 / 原本キーに氏名を入れない / manifest を作らない / `elith_delivery_items` を新設 / 検証 `npm run verify:special-additional-tests` 142 件 + 退行注入 7 種 |
| **`docs/operations/トランスコスモス10名_完成済み報告書PDF_手順書.md`** | **完成済み AI疾病予防報告書 PDF 10 本を、Elith 再処理なしで本人のダッシュボードから開けるようにする運用手順** (2026-10-05・P0・実装済み)。**これは `ai_prediction` / LAiF ではない** (`test_artifacts` に書かない) / 操作は ZIP 1 個 → `/admin/transcosmos-reports` / **PDF 本体は Vercel Functions を通さず**ブラウザ → Supabase Storage `lab-results` へ直送 (本文上限 4.5MB) / 保存キーは相対で氏名を入れない / `app_users` placeholder は `diagnostic_user_id` 1 列だけ / 冪等 / **本番で壊れていた 2 件** (`report-route` の 500・`astro check` 6 errors) の真因と直し方 / この環境で確認できていないこと |
| **`docs/operations/スペシャルアカウント_仕様書.md`** | **スペシャルアカウントの正本 (アプリ全体)**。EC 購入を伴わない招待で**本人の実データ**を扱う枠。**デモ枠と相手は同じ (招待相手) で、違うのは見せるもの**だけ — どちらを見せるかは admin が `/admin/experience-accounts` のスイッチで切り替える (§4.2.3)。**実装は分けてある** (混ぜると本人の画面に他人名義のダミーが出る)。判定 / 登録 (メール) と判定 (uid) の分離 / 供給元の和と除外 / サインインの橋渡しの位置 / **全停止スイッチを持たない理由** / 検証 / 切り分け |
| **`docs/specs/special_demo_integration_spec_20261022.md`** | **【Special / Demo 統合の正本。この領域に触る前に必読・2026-10-22】** 発注者裁定 10 件・絶対条件 13 件を含む。**1 人 = 1 canonical `diagnostic_user_id`** を保ったまま **Demo 資格と Real(Special) 資格を同時に持てる**ようにし、**資格と表示モードを分離**する。Dual のログイン直後は必ず Real / Demo 表示中だけ Demo データ / Real は同じ UID の実データ / **UID が既に異なる場合は自動統合しない (fail-closed)** / **同じ UID に両資格が在るのは正常な Dual** (本番に 2 件実在) / **Demo fixture を追加しない** (`kit.astro` の `st.step === 3` は段の行で出荷の現在 step ではない＝発送済みのデモ出荷では撮影ブロックは出る) / **Demo 専用 flag を作らない・migration を増やさない** (app_config は後述の `demo.display_uids` 1 本だけ) / **Special 専用 UI は `effectiveMode === 'real' && isSpecialAccount(uid)`** (`dashboard.astro` の `singlePurchase`・`scan.astro` の `multiYear`) / **AI問診・AIスキャンに Demo 擬似成功を足さない** / 旧 admin 2 画面は `/admin/experience-accounts` へ redirect し**旧 API も canonical 解決層を通す**。**PR-A (バーコード Demo-safe) / PR-B (canonical UID) / PR-C (表示モード) / PR-D (書込み監査) / PR-E (統合管理画面) がすべて実装済み**で、残るのは**本番での通し確認**だけ。**PR-B = `src/lib/experience-accounts.ts` が uid を決める唯一の層** (正本 §4.1.1)。`mintSpecialUid` の直呼びを admin API から撤去し**採番の口を 1 つに戻した** / `api/auth/resolve.ts` の変更は**1 か所だけ** / **Real 側は uid が無ければ発行・Demo 側は発行しない** (デモの uid は従来どおりサインイン時に決まる) / 競合は 409・照会失敗は 503 で、どちらも `issueAdminCred`・early return・detach / upsert・名簿・Cookie の**すべてより前** / `can_demo` / `can_real` / `dual_capability` を `/api/debug/viewer` に追加 / 検証 `npm run verify:experience-accounts` 62 件・**退行注入 12 種**・**既存 verify 3 本 (special-accounts / demo-gate / email-auth) は弱めずに新しい形へ書き直した**。**PR-C = `src/lib/view-mode.ts` が「いまどちらを表示するか」を決める唯一の層** (正本 §4.2.1 / §4.2.2 / §4.3)。**`demoFallbackEnabled` は撤去**し 20 call site を `shouldUseDemoData(uid, mode)` へ全件置換・**スペシャル排他 1 行も撤廃** (排他ではなくモードで分ける・別の場所へ移植しない) / **`mode` は必須の引数で既定値を置かない**から渡し忘れは `astro check` が落ちる / **既定は Dual=real / Demo だけ=demo / 一般顧客=real / 未サインイン=demo** (裁定は Dual についてのものなので、他の枠は PR-C 前の挙動を変えていない) / **Special 専用 UI と PR-A のゲートは `effectiveMode` で見る** / **モジュール変数にモードを置かない** (SSR は 1 isolate なので他人のモードが漏れる) / 検証 `npm run verify:view-mode`・**退行注入 15 種** (**うち 1 件は注入して初めて検査の穴が見つかり直した** = `isDemoAccount` の直呼びで旧判定が戻るのを拾えていなかった)・**既存 verify 8 本＋stub 3 本を弱めずに書き直した**。**【§4.2.3・同日の発注者指示で切替の持ち主が変わった】「ユーザーに切り替えさせる、なんてありえない」「SP アカウントやデモを使う人間は、マスコミや有力な大口クライアントなんだぞ」「ダッシュボードのスイッチ＋Cookie ＞＞＞ メディアにネガティブプロモーションする気か？」** → **表示モードはアカウントの属性**にし、**admin が `/admin/experience-accounts` の列「いま出る画面」で決める** (app_config **`demo.display_uids`**)。**撤去 = Cookie `welltect_mode` / `POST /api/session/view-mode` / `ViewModeSwitch.astro` / `MODE_COOKIE` / `parseMode` / `modeCookieOptions` / `switchable` / `requested`**。`resolveViewMode(viewer)` は**引数が viewer 1 つだけ**で、**`viewModeFromRequest` はリクエストから何も読まない** (Cookie もクエリも読む実装を足さない=足した瞬間に禁じた形へ戻る)。**資格 → 表示 の順は崩さない** (`forcedDemo = canDemo && isForcedDemoDisplay(uid)`。逆にすると `demo.display_uids` が資格の二重管理になり**除外リストで止めた人にダミーが出る**)。**既定は 1 つも変えていない**ので admin が指定しなければ今日までと同じ挙動で、**全停止 `PUBLIC_DEMO_FALLBACK=false` が指定より強い**。書く口は **`POST /api/admin/demo-accounts` の `display_demo` / `display_real`** だけで、**資格の無い uid・除外中の uid は却下して理由を返す** (黙って受けると「指定したのにデモが出ない」を admin が追えない)・`display_real` は冪等。管理一覧は **`resolveViewMode()` 本体を呼ぶ** (画面用に条件を書き写すと**管理画面と本人の画面が食い違う**)・`isForcedDemoDisplay` を直に呼ばない (資格のガードを飛ばす)。**思わぬ収穫** = モードが閲覧者でなくアカウントに付いたので、**admin 代理表示で A さんを開くと A さん本人と同じ画面**になり、絶対条件 11 (「A さんの画面のつもりでダミーを見る」の禁止) が**分岐ではなく構造で**満たされた。`/api/debug/viewer` の `mode` は **`forced_demo`** を返す (`switchable`/`requested` は廃止)。検証 `verify:view-mode` **177 件** / `verify:experience-admin` **66 件** (app_config を差し替えて**実物の `resolveViewMode()` を通した結果**を見る) / wellfort `verify:experience-accounts-ui` ⑪・**退行注入 11 種** (**うち 2 件は注入して初めて検査の穴が見つかり直した** = 引数の数を見ていなかったので「利用者の希望を第 2 引数に戻す」が素通りした / `shouldUseDemoData` の結果だけを見て `effectiveMode` を見ていなかったので「資格のガードを外す」が素通りした。後者は `effectiveMode` が嘘の `demo` になると**`singlePurchase` / `multiYear` が黙って消える**)。**【スイッチの形・2 度目の差し戻し 2026-10-22】「切り替えだぞ！スイッチだぞ！一目でどちらのモードか表示でわかるように。スイッチで "切り替え" 出来ないと意味ないだろ！」** — 1 度目は**状態バッジ＋その時だけ出る片方のボタン**にしてしまい差し戻された。**この形に戻さないこと**。要件は 1 つのコントロールで ①**両方の選択肢を常に出す** ②**いまどちらかが塗りで分かる** (一覧を流し見して「誰にダミーが出ているか」が一目で分かるのがこの列の役目) ③**反対側を押すとその場で切り替わる**。実装 = wellfort `displaySwitch()` (`role="radiogroup"` ＋ `role="radio"` 2 つ・`aria-checked`・**色だけで表さない**=塗り ＋ `●` ＋ ラベル・**実データ=teal `#0f766e` / デモ=amber `#b45309` で別色**〔同じ色の濃淡だと流し見で区別が付かない〕・赤は使わない)。**いま出ている側と資格の無い行には `data-disp-*` を付けない** = 押しても何も起きない (ハンドラは data 属性で結線しているのでここが唯一のガード)。**資格が無い行もスイッチを出す** (押せないだけ=いまどちらが出ているかは資格に関わらず一目で分かるべき)。**uid 食い違いの行だけ「—」**。**書き込みの前の確認は残す** (§4.4.8 と同じ理由)。**【説明文の枠組みも訂正】「デモとスペシャルは目的が逆」と書かない** — どちらも**EC で購入していない招待相手 (マスコミ・有力な大口クライアント等) の枠**で、違うのは**見せるもの**だけ。**同じ相手に対して admin が状況に応じて切り替える**ので 1 行にスイッチが要る。「目的が逆」と書くと**スイッチの存在理由が消える**。**未確認 = 本番で 1 回通すこと** (この環境に Supabase が無いので app_config の往復は未確認)。**PR-D = `viewer.writeTargetUid` を使う 7 本を分類に従って塞いだ** (正本 §4.4〜§4.4.7)。**分類 A (Demo-safe no-op)** = `external-id` / `self-report` (PR-A 済) ＋ **`notices/[id]/read`** (デモのお知らせ ID は `demo-un-0001` で**既読 API の形の検査 `/^[0-9a-f-]{36}$/i` を通らず押した瞬間に 400** だった → `DEMO_NOTICE_IDS` を唯一の定義にして **UUID の形へ**。**API 側の形の検査は緩めない**・**fixture を足したのではなく既にある 2 件の ID の形を直しただけ**)。**分類 B (Demo では 403 `demo_mode_write_blocked`)** = `scan/save` / `scan/jobs` / `scan/export` / `interview/export`。**擬似成功を足さない**ので `ok: true` を返さない (裁定 4)。**番人は `write-guard.ts` の `denyDemoWrite` 1 本**で、判定は `shouldUseDemoData()` を通し**資格の関数を直に呼ばない**・**`viewer.uid` と `writeTargetUid` の 2 つとも見る**・**一般顧客は Demo 表示でも止まらない** (ゲートを広げると利用者が保存できなくなるのにデモで試している側には何も起きない)・**文言は 1 か所**で `scan.astro` 2 か所と `notices.astro` がサーバの `message` を優先する。**もう 1 つ直した fail-open** = `external-id` / `self-report` が `viewModeFromRequest()` を **`refreshConfig()` より前**で呼んでいたため、**冷えた isolate では app_config 未取得で資格が無いと見え、app_config で登録したデモ用アカウントだけが黙って本番へ書く**状態だった (7 本とも `refreshConfig()` → モード の順に揃えた)。検証 `npm run verify:write-audit` **96 件** (`notices/[id]/read` と `scan/save` の POST を**実走させて書き込み関数の呼び出し回数を数える**)・`verify:view-mode` は **161 件**へ・**退行注入 20 種** (**うち 1 件は注入して初めて検査の穴が見つかり直した** = 資格の関数を直に呼ぶ形に戻すと `data:` URL から相対 import が解決できず**スクリプトごと落ちて名指しにならなかった**)。**残っていること (判断待ち)** = 分類 B の**入口はまだ操作を誘う** (デモの利用者はスキャンし終えてから 403 を受け取る)・**AI問診の完了画面は止まったことを出さない** (元から fire-and-forget)。**PR-E = 入口を `/admin/experience-accounts` 1 枚・1 人 1 行へ統合** (正本 §4.5〜§4.5.5)。**読む口だけ新設** (`GET /api/admin/experience-accounts` ＋ `src/lib/experience-admin.ts`) し、**書く口は既存 2 本のまま** (どちらも `canonicalUidForRegistration` を通る=**uid を決める口は 1 つ**)。**メールの sha256 で束ね**、canonical uid は **Real 優先** (`resolveCanonicalUidByEmail` と同じ順序)・**畳めない uid 行は捨てない**・**PII (メールの現物/生年月日の実値/生テキスト) を返さない**。画面の約束 = **資格の列は「登録済み」ではなく資格** (uid 未発行・除外中は「資格なし」＋理由) / **競合 (uid 食い違い) は出すが画面では直さない** / **デモを足すときはメールを再入力させ 送る前にブラウザで SHA-256 を突き合わせる** (別人のアドレスだと**その別人にダミーが出て この行は何も変わらない**) / **Dual 登録は スペシャル → デモ の順** (Real が uid を発行し Demo は写す) / **uid 行の操作は `data-side` で名簿ごとに呼び分ける** (側を無視すると**デモの行がスペシャル側の除外リストへ書かれて「外したのに効かない」**) / **全停止 (`PUBLIC_DEMO_FALLBACK=false`) は資格と別に出す** (資格は残るのに誰にも出ない状態があるため)。**旧 2 URL は redirect** (削除しない=リンクを 404 にしない・**中身は残さない**=入口を 2 つ作らない)。**直した誤り 2 件** = 旧 UI の説明が PR-C と矛盾していた (排他は撤廃済み) / **詳細行の `colspan` が PR-E より前から 1 つ足りなかった**。検証 `npm run verify:experience-admin` **55 件** (A 層) ＋ wellfort `verify:experience-accounts-ui` **166 件** (117→+49・regression-guard に追加)。`verify:admin-target` / `verify:admin-onclick` は**読む先を新 URL へ直した** (弱めていない)。**退行注入 30 種** (**うち 2 件は注入して初めて検査の穴が見つかり直した** = 競合の行の鍵の並びで偶然通っていた / 認可の位置の検査が import 行に当たっていた) |
| **`docs/operations/Special_Demo統合_本番通し確認手順.md`** | **【PR-A 〜 PR-E を本番で 1 回ずつ通すときの手順。仕様は書かない】** 正本 `docs/specs/special_demo_integration_spec_20261022.md` の各節末「未確認」を手順へ落としたもの。**DB migration も app_config キーも 0 なので順序の制約は 1 つだけ** (Scan=API → wellfort=画面)。`GET /api/debug/viewer?k=…` の読み方 (**「資格」と「いま出るか」は別物** = `can_demo:true` × `demo_enabled:false` は Real 表示中で正常) / 確認 24 件 (A 統合画面 7・B canonical UID 2・C 表示モード 6・D 書込み監査 6・E バーコード 3) / 症状→最初に見る場所の切り分け表 / **やらないこと** (本番の Demo 由来台帳行を消さない=裁定 5・re-key しない・fixture を増やさない・排他を移植しない・本番の Dual 2 件は正常なので直さない) / 申し送り 3 件 |
| **`docs/operations/デモ用アカウント_仕様書.md`** | **デモ用アカウントの正本 (アプリ全体)**。目的 / 誰が見るか / 判定の順序と理由 / 3 供給元の和 / 増やし方 / 実装上の約束 / 検証 / 切り分け。**権限 (admin) の仕組みに乗せない**のが設計の要 |
| **`docs/elith/AI疾病予防報告書_引継ぎ書.md`** | **【この機能に着手する人が最初に読む】** 新規セッション用の入口。読む順番 / 越えてはならない線 / コードの地図 / 検証コマンド / いま動いているものと残っているもの / 詰まったときの切り分け。**仕様は書かない** (仕様の正は下の仕様書) |
| **`docs/operations/AI疾病予防報告書_承認機能_本番反映手順.md`** | **【承認機能を本番へ入れるときの手順。順序を間違えると承認ゲートが効かない】** **① DB migration (2 本) → ② Scan-Chat-AI → ③ wellfort-site**。**migration 適用前に新規の Elith 取込が起きると承認を通らず公開され得る** (アプリは列が無い環境を fail-open で扱う) / 適用後に確かめる SQL (`pending` が 0 件であること) / 各段の確認手順 / 1 件での通し確認 / **生成ロジックや章立ての設定を変えると承認済みが「紙面が変わった（非公開）」になる**こと / 切り戻し |
| **`docs/elith/AI疾病予防報告書_承認と再作成_仕様書.md`** | **【報告書の承認ゲートと 1 件再作成の正本。触る前に必読・2026-10-07 実装済み】** **§3.3 承認した紙面の指紋** (紙面は保存されないので `approved` だけでは足りない / 指紋の対象は生成ロジックが作る部分だけで閲覧者の値は除外 / **文脈非依存だから承認側と表示側の指紋が一致する** / 保証は「紙面の完全一致」ではない / `ourWellnessAge` フォールバックは意図された現行仕様 / app_config を変えると全件再承認) / **§13.1 本番反映の順序** **紙面は保存されておらず表示のたびに生成される**という前提から始まる (ここを誤解すると「再作成」の意味を取り違える) / 既存 `status` を使わず専用列を足した理由 / **既存の公開中の報告書を導入時に消さない migration の 3 段** / ユーザー側 6 経路の承認ゲートと fail-closed / **完成済み PDF (トランスコスモス 10 名) を再作成しない理由** / 失敗時に 1 バイトも変えない処理順 / 一括 API を作らない / `publish_rev` による競合検知 / 検証と退行注入 15 種 / 申し送り (migration 適用・本番での通し確認) |
| **`docs/elith/AI疾病予防報告書_仕様書.md`** | **【この機能の唯一の入口。最初にこれを読む】** 紙面の正はモック 2 タイプで、仕様書は紙面を散文で書かない (2 回の作り直しの直接の対策)。目的 / 正の所在 / 素材 (sha256 つき) / デザイン見本 §4.3 / 変更手順 / 検証 / **決裁台帳 §6** |
| `docs/旧版・ボツ/` | **食い違う旧版の置き場。参照しない。** 実装の根拠にしない。決裁台帳の引用元としてのみ生きている |
| `docs/旧版・ボツ/ai_prevention_report_HANDOVER.md` | **【旧版】引き継ぎ書**。ミッションの3層/**設計ポリシー=サービスの2本柱**/越えてはならない線/参照すべきドキュメントの順序/素材/回答待ち。**1 回目の実装はリバート済み・2 回目 (パイロット版 v0.1) が実装済み** (spec §9.2/§9.3) |
| `docs/旧版・ボツ/ai_prevention_report_REVERT_LIST.md` | **リバート対象コミットの一覧**。Scan-Chat-AI 11 件 (うち 10 件は本番反映済み) / wellfort-site 2 件 / 併せて外すもの (CLAUDE.md の【実装】記述・`checkup_values` マイグレーション) |
| `docs/elith/mock/ai_prevention_report_type2.html` | **紙面モック (タイプ2)。飾りではなく契約の入力**。`npm run verify:sheet-contract` がここから紙面契約を抽出し実装と突き合わせる (spec §1.3.10)。冒頭コメントに annotation の意味とモック補正の記録 |
| `docs/旧版・ボツ/ai_prevention_report_generation_spec.md` | **AI疾病予防報告書 生成機能の仕様 (パイプライン⑥・2026-08-28)**。受領 JSON 3 点 → アプリが可読な報告書を生成。入力仕様/出力は HTML+印刷CSS(PDF生成しない)/章立て/決定論の変換規則/**作れないもの①〜④と捏造ゼロの境界**/受領データの既知不具合/実装計画/Elith 確認事項 |
| `docs/elith/batch_scan_to_elith_usage.md` | サンプル一括スキャン→S3 バッチ手順 (`scripts/batch-scan-to-elith.mjs`) |
| **`docs/lab/lab_data_pipeline_master_spec.md`** | **検査データ・パイプライン 総合仕様書(E2E正本・上位文書)・現行 v2.1 / 基準日 2026-10-09**。EC購入→キット/タイミング→発送指示/進捗→AI問診/検体返送→各社受渡→受領チェック(週次)→Elithラップ/S3書出→AI診断PDF受取/表示 を6ステップで連結。詳細は(a)(b)(c)へ委譲(二重管理しない)。**【v2.1 で追加】§4-5 = 4検査横断の「検査ID紐づけ／問診受渡／結果受領」の正本**(優先順位 = §4-5 ＞ 会社別詳細仕様 ＞ 旧版。上書き箇所は §4-5.11 に列挙)。**§4-5.8 = v2.1 原案の実装状況を実コードで再確認した訂正 4 件** — ①Partner Portal は本番画面でサンプルは上り入力ファイルの取得だけ ②LAiF XLSX に入るのは人単位の仮名ID 1 か所で**② 整理番号の採番機構は未実装** ③血液の氏名列は**実在する**(`姓`/`名`/`姓かな`/`名かな`)ので残るゲートはパーサ改修と実受領CSV確認 ④**「Scan-Chat-AI は `customer` を読み取り専用でしか触れない」は誤り**(`HP_BRIDGE_READONLY_KEY` は wellfort-site の `app_bridge` 用)。**§4-5.12 の 3 = 最重要の未決**: `customer.lab_tests` に**行を作るコードが両リポジトリに 0 件**(SELECT は `src/lib/chat-context.ts:79-80` の 1 か所だけ)＝**外部ID紐づけ全体の先行条件** |
| **`docs/lab/kit_receipt_external_id_capture_spec.md`** | **【受取時・外部検査ID 撮影／登録の正本。触る前に必読・v1.2／実装済み・既定 off】**ユーザーがキットを受け取った時点で外部IDをスマホ撮影・読取し、`lab_tests.id` へ紐づける。**P0 = プリベントのバーコードNo.(例 `704000xxx`)** / **P1 = デメカル 15桁「問合せ番号」(Secondary)** / **対象外 = Genoplan**(正本はタカセ返送CSV 方式。**ユーザー撮影方式へ置き換えない**)。**【UI の確定事項】プリベントの撮影対象に QR コードを据えない** — 書面全体を見せ「ユーザーID」と**1次元バーコード**を枠で囲う。
**【2026-10-21・先方の説明】ユーザーID の頭 `704` は Wellfort 法人を表す** → **読み取りが成功したかの
検査に使う** (`labid.prevent_org_prefix` 既定 `704`・正本 §2.1.3)。①バーコードと印字が食い違ったら
**`704` で始まる側を採る** (両方そう/両方そうでないときは従来どおりバーコード・`barcode_ocr_mismatch` は残す)
②採った値が外れたら `org_prefix_mismatch` + `review_required` (**登録は止めない**・画面は図へ戻す)
③**問診CSV のゲートは `confirmed` でもブロック**。**期待パターン (`labid.prevent_pattern`) とは別物** —
あちらは総桁数を含む形式例で実物が未確認なので緩めてよいが、**接頭辞は緩めない**。
**足りない接頭辞を補わない** (捏造)。**デメカルには置かない** (概念を未確認)。
**空・数字でない設定は判定しない** (打ち間違いで全件を止めない)。**画面の文言はサーバが返す値を使う** (焼かない)。

**【2026-10-21・発注者指示で UI を 3 点変更 (§4.4.2 / §4.4.3 / §4.6.4)】①入口は撮影だけ**にした
=**「写真を選ぶ」も「手で入力」も置かない**。**手入力は 1 回目の直しで私が足して撤回させられたもの**
(発注者「**チェックデジットもないのに、重要な検査IDを手入力させる対応はありえない**」)。
**この番号にはチェックディジットが無い**ので 1 桁の打ち間違いが**正しい形の別の番号**になり、
形式検証も `704` 接頭辞検査も通って `confirmed`+`linked` になる=**画面も台帳も正常に見えたまま
別の検査に紐づく**。撮影の誤りは突合・接頭辞・証跡画像で拾えるが、**手入力の誤りは何も拾えず
証跡も無い**。**「行き止まりにしない」(§5.1) は撮り直しと QR でスマホへ送る導線で満たす** —
**誤りを混ぜる逃げ道を置くことでは満たさない**。PC からの登録手段は無くなった (QR が唯一の口)。
サーバは `captureMethod: 'file'/'manual'` を受け続ける (既存の台帳行と DB の check 制約・
§12.1 の admin 訂正も `manual`)。**画面から送るのは `camera` だけ**。
**【解決済み・§12.2・発注者判断 2026-10-22 = 案 (c)】登録の値を画面から採らない。**
画面が `read` の候補を `manual` で送り返していたため、**どんなにきれいに読めても
`confirmed` にならず問診CSV のゲートが全件ブロック**していた (本番は off なので無傷)。
→ **`read` の結果 (`barcode`/`printed` の生値だけ) をサーバ側に控え、`register` は
`evidenceKey` で引き直して評価する** (`src/lib/external-id-read-cache.ts`)。
**控え先は証跡画像の隣の S3** (`<evidenceKey>.read.json`) = **migration を足さない**・
保存期間の決定 (§9 D-3) が画像と控えに同時に効く。**プロセス内メモリには置かない**
(serverless は read と register が別インスタンスに載り得る)。`.read.json` は
`isEvidenceKey` を通らないので**ブラウザは PUT も読み出しもできない**。
**判定は控えない** — `register` が `evaluateExternalId` を呼び直す (判定の置き場所を
2 つにしない。控えると `labid.*` を直したあとに古い判定が貼り付く)。
**結び付き (uid / 受取 / 検査) を全部確認**・TTL 60 分 (未来日時と読めない日時も期限切れ扱い)・
引けなければ**撮り直しへ (fail-closed)**。**body が値を持ってきたら 400 で落とす**
(黙って無視しない・控えを引くより前・保存より前)。`confirmedValue` は**画面が古くないかの
突き合わせ専用で値の出どころではない**。**案 (a)=画面に barcode/printed を送り返させるのは却下**
(一致する 2 値を送れば誰でも `confirmed` を作れゲートの前提が崩れる)。
**本番での通し確認は未実施** — on にする前に実機で 撮影→読取→登録 を 1 回通し
`confirmed`+`linked` を確かめる。
**②登録済みでも「登録し直す」から撮り直せる** (§8.3「再撮影を第一選択」なのに画面に戻る口が無かった。
~~**確認を 1 段挟む**~~ **→ 2026-10-22 の裁定 (§4.4.7) で撮影の前の確認は廃止・1 押しでカメラ** (**上書きの確認は登録のボタンのほうへ移した**=§4.4.8)・**API と DB は無変更**=旧行を `superseded` に落として入れ直す既存の挙動に乗るだけ)。
**③プリベントの用紙の図を実物のトレースに差し替えた** (**1 回目は色だけ合わせて配置を作ってしまい実物と別物**
→ 発注者「配置が全く違う！正確にトレースして」で写し直した。白地に黒 1 色・①〜④ は**黒い角丸の吹き出し**・
左に六角形のシール 3 枚 (2 本目は空)・右上にログイン枠・中央右が読み取り対象・左下に密封シール・右下に口止めシール ×2。
**紙の上に当社の文字を置かない**=書き込みは囲み 2 本と紙の外の凡例だけ・**実物の写真とパスワードの値は入れない**)。
**admin の確認・訂正経路 (§12.1) は 2026-10-22 に実装した (§12.5・下記)** — 利用者の撮り直しで直るのは撮り方の問題だけで、
`pattern_mismatch` / `deferred` / `conflict` は直らない (**`conflict` を利用者に撮り直させてはいけない**)。**§3.2 = 裁定 D-1 = 案A (登録時に `lab_tests` 行を作る)**: 本番の shipment は `app_bridge`(= `orders` のミラー)由来で `lab_company_id` が空・`customer_id` が実は `diagnostic_user_id`・受取 ID が `customer.kit_shipments` に無いので、**材料はその場で引き直し `shipment_id` は実在を確かめた時だけ入れる**(埋めに行くと本番で FK 違反)。材料が揃わない回は **`deferred` で台帳に残し撮影を失わない**。**§6.2 = 画像は `scan-upload-ticket.ts` の形を流用**(サーバ採番キー+完全一致 validator+署名に Content-Type/長さ固定)。**`putOriginal()` は使わない**(Object Lock 10年=撮り直しが消せない)。**§6.4 = 裁定 D-4 = サーバ側 Gemini**(`BarcodeDetector` は iOS Safari 非対応＝単独では不可。`/scan` と同じ「ブラウザ → S3 → Gemini」で追加依存ゼロ)。**§7.1 = AI問診ゲートは二段**(本当のゲートは**プリベント問診CSV 生成側の fail-closed**。`interview-cycle.ts` には足さない＝fail-safe が「催促しない」側なので fail-open になる)。
**【2026-10-21・発注者指示でフローを 3 点修正 (§7.1)】①AI問診の開始は条件なしで可能** —
一度こちらが「がんリスク検査がプランにある人は登録済みを開始条件にする」案を出したが
**発注者が取り消した**。`chat.astro` に開始ゲートを足さない (**この決定を蒸し返さない**)。
**②未登録の回は「未登録」として一覧に出し、DL させない** (**発注者指示 2026-10-23。
同年 10-21 の「行ごと落とす」を置き換えた**)。落とすと先方には「まだ来ない」のか
「そもそも無い」のかが分からないため、**行は出して待ちであることを見せる**。
**出せるのは作成日だけ** — 番号はまだ無いので**代わりになる値を置かない**
(`lab_tests.id` / `diagnostic_user_id` / `shipment_ref` も、**読み取り途中のマスクした値**も)。
理由 (「お客様の受取確認待ち」) を添え、**無効なボタンだけを置かない**。
判定は `checkPreventQuestionnaireGate()` を**一覧の組み立て時にも**通す。
**ダウンロードを止めるのはサーバ側 (CSV 生成の fail-closed) で、UI の無効化をゲートの代わりにしない**。
**本番の一覧は未実装** — ポータルの「取得」は静的サンプルを返している
(wellfort-site `public/partner-samples/704000123.csv`・実測)。**見え方は先に入れた** =
確認用のプレビュー `partner-portal-preview.astro` に未登録の行 (`prevent.pending`・ダミー)。
**LAiF の一覧は 1 文字も変わらない**。検証 = wellfort-site `npm run verify:prevent-portal` の
**⑦⑧** (⑧ は描画関数を**実際に動かして**行数・列数・押せるボタンの数を数える)・
**退行注入 8 種**。
**③7 日ワーニング (実装済み)** = がんリスク検査キットの `shipped_at` から **7 日以上**たっていて
台帳に有効な行が無い回に、**カメラ読込の受取確認を促す帯**を出す
(`/kit` のカード内 ＋ ダッシュボードの進捗の直上)。判定は純関数
`src/lib/external-id-reminder.ts` の `barcodeReminders()` **1 か所**で、画面は描くだけ。
**「登録済」は台帳に有効な行が在るか (`status <> 'superseded'`) で見る。`confirmed` を条件にしない**
— ここは「撮ってもらう」ための催促なので**撮影が済んでいる人を急かさない**のが要件
(§12.2 の不具合が直るまで全員を催促し続けることになる)。**②の fail-closed なゲートとは別物で混ぜない**。
`labid.prevent_capture` が off の間は 1 件も出さず**台帳を引きもしない**・共有閲覧では出さない・
日数は実測値をそのまま出す (丸めない)・赤にしない (`status-watch`)。**ゲートは部品として先に置いた** = `checkPreventQuestionnaireGate()`(純関数) ＋ `loadCapturedExternalId()`。**CSV 生成を実装する人は出力前に必ず通すこと**(CSV 生成そのものは未実装)。**【v1.1 の是正 2 点・発注者指示 2026-10-11・§3.2.1 / §7.1】①`lab_tests` 行を「人 + 検査種別で 1 件だから」という理由で使い回さない** — プリベントは年 1 回なので 2 年目の撮影で前年の行がちょうど 1 件ヒットし、**前年の `external_barcode` を今年の値で上書きする**(画面も台帳も `linked` と表示するので黙って壊れる)。使い回す根拠は**同じ `(diagnostic_user_id, shipment_ref, provider)` の台帳行が持つ `lab_test_id` だけ**(=同じ回の撮り直し)・初回は今回用の行を作る・`linkLabTest()` は **`test_type` で `lab_tests` を引く問い合わせを 1 本も出さない**。**②問診CSV のゲートは `status='confirmed'` ∧ `lab_test_link_status='linked'` ∧ `lab_test_id` 非 null の 3 条件**で、`review_required`/`deferred`/`conflict` は fail-closed でブロック(**値だけを見て通すと、この検査のものだと確定していない番号でプリベントへ出る**)。`loadCapturedExternalId()` は **`shipmentRef` か `labTestId` が必須**(「その人の最新」を返すと前年のレコードで今年が通る)。**migration の構造は変えていない**。**【③-1 の設計原則・確定 2026-10-11・発注者指示】正本 = `lab_data_pipeline_master_spec.md` §4-5.12 の 3。** ③-1(出荷時に `lab_tests` 行を作る)の正本キーは**「1 回・1 検査」を一意に示す cross-system key (`test_instance_ref` 相当・名前は既存命名を調べて決める)**。**`orders.id` 単独は使わない**(1 注文に複数検査が含まれ得る)・**`shipment_id` も流用しない**(本番の受取 ID は `orders.id` で `customer.kit_shipments.id` とは別物=配送の単位は検査の単位でない)。**③-1 が入ったら出荷時にそのキーで `lab_tests` を作り、受取撮影側は新規作成せずその行を更新する** → 二重行の懸念は消える。いまの「初回撮影は必ず新しい行を作る」は ③-1 が無い間の形。**今回の範囲では ③-1 まで拡張しない**。**【既定 off】`labid.prevent_capture` / `labid.demecal_capture` が off なので画面にも API にも出ない** — **実物の同梱書面 1 枚でバーコード規格と桁数を確定してから on にする**(`704000xxx` は業務上の形式例にすぎない。**v2.1 の「両リポジトリに `704000` は 0 件」は実装着手前の実測**で、現在は app_config の既定値として入っているので**「0 件」を現在の実測として引用しない**)。桁数は app_config `labid.prevent_pattern` で、**外れても登録は通り `review_required` になるだけ**(止めると実物の形式が違う回に何も記録できない)。**【ON の必須条件 = 実装済み 2026-10-22・§12.5】`review_required` を解決する admin の確認・訂正経路 (証跡つき)。** ゲートが fail-closed なので、**パターン外・手入力・`barcode_ocr_mismatch`・`deferred`・`conflict` の回は「撮影はできたが先へ進めない」状態で滞留する** (正常系は問題ないが例外系に出口が無い)。画面 = wellfort-site **`/admin/external-id-captures`** (サイドバー「検査連携」) / 中継 = 同 `api/admin/external-id-captures/[action].ts` (allow-list = `list`/`detail`/`correct`/`discard`) / 処理 = Scan `src/lib/external-id-admin.ts` ＋ `api/admin/external-id-captures/{list,detail,correct,discard}.ts` (Bearer `ADMIN_API_KEY`)。証跡の表示は `createEvidenceViewUrl()` の **presigned GET・5 分**。**migration は 1 本も足していない** (受け皿 `previous_value`/`corrected_at`/`corrected_by`/`correction_reason` は `20261011000010` に在る)。
**守った線**: **`status` を直に `confirmed` へ書く口を作らない** (確認も訂正も `persistExternalIdCapture()` を `correction: { by, reason }` つきで通す＝重複判定・紐付け・旧行の `superseded` 化を二重に持たない) / **`lab_test_link_status` を手で `linked` にしない** (**`conflict` は admin でも自動で奪わない**＝確定を押しても `conflict`・`review_required`・ゲート不通過のまま返る) / **ゲートに 1 行も触らない** (むしろ実関数 `checkPreventQuestionnaireGate` を一覧の各行に当てて「**確定したのに止まっている**」理由を画面へ出す) / **理由は必須** (空なら問い合わせも書き込みも 0 件で 400) / **操作者は `adminIdentity()` の digest だけ** (中継が渡すのはサーバ検証済み email・**素の email は DB・ログ・応答に出さない**) / **全文と証跡写真は 1 行を開いたときだけ** (一覧はマスク・S3 キーも返さない) / **一括の口を作らない**・見ていた行が `superseded` なら **409**。
**`discard` (無効化) だけ `persistExternalIdCapture` を通らない** — `conflict` は同じ番号が別の行に在る限りどちらも確定できないので誤登録側を外す出口が要る。**書く列は `status='superseded'` ＋ 監査 3 列だけ**で `confirmed` も link も `lab_tests` も触らないので、§12.1 が禁じた二重化は起きない (撮り直しのときに `external-id-persist.ts:191-196` がやっているのと同じ 1 行の更新)。**行は消さない** (`previous_value` の鎖を切らない)。
**未確認 = 本番で 1 回通すこと** (この環境に Supabase も S3 も鍵も無いので、署名 URL の実挙動と訂正の往復・とくに `deferred` が確認だけで `linked` になるかは未確認)。wellfort-site の `astro check` はこの環境で実行できない (`@astrojs/check` 未同梱) ので TypeScript の transpile で構文のみ確認。
**【§4.4.5・催促の帯から 1 タップでカメラ 2026-10-22・発注者指示「『カメラで撮影』ボタンのフローを省略して、『撮影して登録する』ボタンだけで即、カメラを起動して」】** 帯の `<a>` に **`data-extid-start`** を付け、`external-id-capture.ts` が**同じページの撮影ブロックを引き当てて `openCamera()` を呼ぶ**。ハンドラは **`[data-extid-capture]` のガードより前** (帯はブロックの**外**なので後ろだと到達せず**静かに元の 2 段へ戻る**)。card 側のボタンも**文言を「撮影して登録する」に統一** (押す先は従来どおり＝変えたのは名前だけ)。**勝手には開かない** = ①同じページにブロックが在る (ダッシュボードは `/kit` へ移動＝**移った先で自動起動しない**) ②カメラを使える端末 (`(pointer: coarse)`・PC は QR が出口) ③未登録の回 (登録済みは上書き確認を飛ばさない)。**`href` は外さない** (JS 無効の行き先が消えると行き止まり)。**【§4.4.6・押した面にボタンを残さない／「これではありません」を撤去 2026-10-22・発注者指示「ここのボタンを削除」「『これではありません…』の文書も削除して」】** **「登録し直す」「撮り直す」はそれ自体が press なので、その場でカメラを開く** (もう 1 枚挟まない=§4.4.5 と同じ「2 段」の解消)。**登録済みから入り直した面のボタンはサーバが `hidden` で出す**。**まだ一度も登録していない面のボタンだけ残す** — そこは他に撮影を始める口が無い (帯は発送から 7 日たたないと出ない) ので、消すと**行き止まり**になる。**カメラを開けなかった回だけ JS がボタンを出す** (権限拒否・カメラ非対応で出口が消えるのを防ぐ)。あわせて**プリベントの「これではありません」(QR・URL / パスワード) を撤去** — **図の凡例が同じことを描いており文と図で二重**だった (§4.4.4 と同じ理由)。`CONFUSABLE.prevent` を空にし**空の provider では見出しごと描かない**。**デメカルの 3 行は 1 文字も変えない** (あちらの図は管理用の記号を描いていない=消すと案内が欠ける)。**【§4.4.7・最上位の要件 2026-10-22・発注者裁定「何度もユーザーにボタンを押させるのは絶対に NG!!!! どんな場合でも １）カメラを起動 ２）撮影 の 2 アクションにして!!!」】** **確認のために押させる段を全部外した**: ①読めたら**確認を挟まず登録する** (「この番号で登録する」を撤去) ②読めなかったら**押させずにカメラへ戻す** (「撮り直す」を撤去) ③**「登録し直す」は 1 押しでカメラ** (§4.4.3 の上書き確認を廃止・**前の番号は台帳に残る**ので取り返しはつく・「撮り直すと ○○ を上書きします」はボタンの下に常時出す) ④**ダッシュボードの帯から来た回は着いた先でカメラが開く** (押したのは利用者なので「勝手に開く」には当たらない。**合図は `sessionStorage` の「直前のタップ」1 件だけ=読んだら消す・60 秒・受取 ID と時刻のみ・URL には足さない**(クエリに出すとアクセスログに残る)。合図が無ければ**絶対に開かない**。開けなかった回はボタンが出る)。**【§4.4.8・同日中に範囲を確定 2026-10-22・発注者裁定「撮影までが 2 アクション！登録する際の確認は必要でしょ？どう考えても！書き込みや登録の際に、確認が無いなんて UX が、この世にありえる？？それこそチェックデジットもないのに？？」】§4.4.7 は「撮影まで」にかかる規則で、登録 (書き込み) には及ばない。①の「確認を挟まず登録する」は撤回し「この番号で登録する」を戻した** (私の取り違え)。**理由 = チェックディジットが無いので、誤読を機械で見分けられるのは 先頭 `704` と桁数の 2 つだけ** (`704` で始まる 9 桁の誤読は形として正しいので自動では弾けない=§12.4.2 の残差) **かつ `decode_skip_llm` が既定 on になってからバーコードと印字の突合も無い** → **本人が番号を見て確定する段が、誤読に対する最後の網**。外すとその網がどこにも無くなる。**撮影までは §4.4.7 のまま 2 アクション** (読み取りの進行で押させる段は足さない・読めなかった回は押させずにカメラへ戻す=**ここでは何も書かない**ので「書き込みの前の確認」に当たらない)。**「撮り直す」は確認の面に戻した** (押すとその場でカメラ)。**上書きの確認は押す前でなく登録のボタンのほうに置く** — 「登録し直す」は 1 押しでカメラのまま (**押しても何も書かない**) で、登録のボタンが **「上書きして登録する」** になり、その上に「登録すると ○○ を上書きします。前の番号は記録として残ります」を出す。**番号を直す口は置かない** (違っていたら撮り直す)。**【§4.4.9・実機報告 2026-10-22「ダッシュボードの『撮影して登録する』ボタンからも即カメラが起動しないぞ！」】真因 = ダッシュボードが `external-id-capture.ts` を読み込んでいなかった** (`initExternalIdCapture()` は `/kit` だけ) → 帯を押しても click ハンドラが動かず**合図が書かれない**ので、着いた先の `resumeStart()` は何も受け取れず**ただのリンク**だった。**検査がすり抜けたのは、スクリプトの中身しか見ておらず「どの画面がそのスクリプトを読むか」を見る検査が 1 本も無かったから** (中身はどれも正しいのでファイル単位では 1 件も落ちない)。→ 合図を **`src/scripts/external-id-start.ts`** へ切り出し (**鍵・期限・`rememberStart`/`takeStart` の唯一の定義**・`external-id-capture.ts` はここから import)、**ダッシュボードはこれだけを読む** (**`external-id-capture.ts` を読ませない** = `camera-scan` を静的に引くのでカメラの処理が撮影ブロックの無いページに入る。実測 648 バイト・`getUserMedia` 0 件)。**再発防止 = `npm run verify:extid-flow`** (実ブラウザ・CI の browser 層。実物を束ねて配り**どちらのページがどちらを読むかは実際の `.astro` から決める**ので、import を外すと落ちる。カメラの口だけスタブ。7 件・**退行注入 3 種**)。**`openCamera` の呼び出しは 7 か所で固定** (定義/ボタン/帯/登録し直す/**撮り直す**/読めなかった回/別ページ) = 増えたら勝手に開く経路が足されたということ。**登録を呼ぶのは `[data-extid-register]` のハンドラ 1 か所だけ** (数で固定=自動登録が戻ったら落ちる)。検証 `npm run verify:external-id-capture` **718 件** (CI の A 層。**⑳ が admin の確認・訂正経路** = `evaluateExternalId` と `checkPreventQuestionnaireGate` を**文字列化せず data: URL 経由で import** し S3 だけスタブにして実物を動かす (一覧がマスクだけ・未適用を 0 件と混同しない・確認で `confirmed`＋`linked`＋ゲート通過・`conflict` は確定しない・理由なしは書き込み 0 件・`superseded` は 409・無効化は 4 列だけ)。wellfort-site 側は **`npm run verify:external-id-admin-ui` 64 件** (画面の inline script を切り出して**実際に描かせる／押させる**)。**⑭ が年跨ぎの回帰①〜⑤** = 2 年連続で `lab_tests` が 2 行・前年未撮影でブロック・`review_required` でブロック・`deferred`/`conflict` でブロック・二重 submit で同じ `lab_test_id`。**⑯ が 7 日ワーニング**=閾値・暦日の数え方・off・発送前・登録済み・別検査を純関数で実測し、画面側は「同じ関数を使っているか」「押す先があるか」を見る。**⑰ が §12.2 の控え**=S3 をメモリへ差し替えて往復・結び付き・期限・鍵を実走し、**画面が送る形で `confirmed` になりゲートが通ること**と**旧実装の payload では `manual_entry` でブロックされること**まで固定)・**退行注入 125 種** (③ の 17 種＋§12.2 の 14 種＋§12.3 の 8 種＋§12.4 の 10 種＋§4.4.4 の 10 種＋§12.5/§4.4.5 の 26 種＋§4.4.6 の 7 種＋**§4.4.7 の 10 種**＋**§4.4.8 の 4 種** (自動登録へ戻す・確認ボタンを消す・撮り直すを消す・上書きの文言を消す) を追加。**うち 7 件は注入して初めて検査の穴が見つかり直した** = マスクの検査が `maskExternalId` の出現しか見ていなかった / off の検査が変数名の近さしか見ていなかった / 控えの書き込み失敗を throw へ変えるとスクリプトごと落ちて名指しの FAIL にならなかった / `timing` の鍵を `/\w+:/` で数えていたので**省略記法 (`uid,`) が素通りした** / 図のラベル検査が読み上げ用の `<title>` に当たって**ラベルを消しても通った** / **認可の位置の検査が import 行に当たっていて**`isAdminAuthorized` を DB 取得の後ろへ動かしても通った / **署名 GET のキー検証の検査が lazy な `[\s\S]*?` で後ろの `fetchEvidence` に当たっていて**`createEvidenceViewUrl` から `isEvidenceKey` を外しても通った)。
**【§4.4.4・プリベントの説明文を撤去し撮影ボタンを大きくした 2026-10-22・発注者指示】**
①**「シールを貼る前に…／ユーザーIDの印字と横線のバーコード／QRコードとパスワードは読み取りません」の 3 行を削除**
(同じことを**図**が描いており文と図で二重だった。図の側に「シールを貼る前に撮影」「ユーザーID ＋ バーコードの枠＝読み取り対象」
「ここは読み取りません」が入っているので**案内は欠けない**)。`GUIDE.prevent` は空配列・**文が無い provider では `<ul>` を描かない**・
**デメカルの 3 行は 1 文字も変えない**。②**「カメラで撮影」「この位置で撮る」を大きく** (高さ 44→**56px** / 文字 16→**18px** /
枠 1→**2px** / アイコン 18→**22px** / 全幅・`flex-1`。実測 390px で 324×56・249×56・折り返し無し)。
**色は `.btn-data` のままで brand 塗りにしない** (塗りは画面に 1 つ = AI疾病予防報告書のタイル。この帯はダッシュボードでそれと並ぶ)。
高さ・級数は `global.css` の **`.btn-pair.btn-pair-lg` 1 か所**で、**2 クラスで定義する**
(1 クラス同士だと生成順で負けて `px-2` が残る =`.as-item.as-primary` と同じ型)。「閉じる」は変えない。
**【§12.3・待ち時間 2026-10-22・発注者指摘「撮影から表示まで30秒近く」】長すぎる。確実に分かった 1 件 = 思考がオンのままだった** — `thinkingBudget: 0` は 2.x の書き方で、**3.x では `gemini.ts` の `thinkingBudgetToLevel` が 0 を `'low'` に写す**ので既定の `gemini-3.1-flash-lite` は**毎回 low で考えていた** (`voice-choice-llm.ts:111-122` が同じ罠で**空応答**の実障害を出しており、**その注意書きがこの経路に届いていなかった**)。→ **この経路だけ `thinkingLevel: 'minimal'` を明示**し、**共用の `thinkingBudgetToLevel` は触らない** (スキャン本経路と共用)。あわせて **`maxOutputTokens` 512 → 1024** (**思考トークンも含まれる**ので切れると `unparsable` → 撮り直し = 待ちが 2 倍)。**`minimal` を受けないモデルでも読めるよう 400 のときだけ thinking を外して 1 回だけやり直す** (公式の対応表に `gemini-3.1-flash-lite` の名前が無く `scan.model` は admin から変えられる。`callGemini` は 4xx を再試行しない)。**どれだけ速くなるかは未実測** (この環境に Gemini キーが無い)＝**「これで 30 秒が解決した」とは言わない**。**残りは推測せず実測で分ける** (R1/R4): 応答に `timing` (`s3_ms`/`gemini_ms`/`cache_ms`/`total_ms`/`bytes`・**ms とバイト数だけで PII 無し**。`gemini_ms` には 503 の指数バックオフ再試行も含まれる) ＋ 画面に**待ちの経過秒** (5 秒以降・「写真を送っています」と「番号を読み取っています」の**どちらが長いかが画面で分かる**。無言で 30 秒止まると**もう一度押される**実害もここで消える)。**経路の形**: シャッター → ticket(iad1) → S3 PUT(東京) → read(iad1) → GetObject(東京→iad1) → Gemini → 控え PUT(東京) = **太平洋の往復が 3 回・写真は 2 回渡る・何も並行していない**。**まだ採らない (発注者判断が要る)**: 写真をさらに小さくする (実 frame は約 1500px 幅しかなく**バーコードと 9 桁を読む**のに余裕が無い) / **太平洋の 2 回渡りを 1 回にする** (本文で送る形。`/scan` に前例があるが**証跡＝読んだ画像そのものという保証が弱まる**) / リージョン変更 (iad1 は Gemini との近さで選ばれている)。
**【§12.4・LLM を使わないデコード 2026-10-22・発注者指示「LLM使わない案をいくつか出して」→ 案 A ＋ 案 C を採用】**
**案 A = 撮ったその場で端末内デコードして番号を出す** (`src/scripts/external-id-barcode.ts`)。
①`BarcodeDetector` (内蔵・**ダウンロード 0 バイト**・**Codabar を持つか `getSupportedFormats()` で確かめてから**使う。**iOS Safari は 17.0〜27.2 まで "Disabled by default"** なので単独では成立しない=裁定 D-4 はいまも有効)
→ ②`@undecaf/zbar-wasm` (**gzip 174.73 kB 実測**・`?url` でハッシュ付き資産・この画面を開いたときだけ取る。比較した `zxing-wasm` は同じ結果で gzip 401 kB なので**小さい方**)。
**表示だけで登録の値にしない** (§12.2 は不変) / **番号が先に出るのでサーバの読み取り前に「登録」を押せる** → `register` が `c.pending` を待つ (待たないと控えが無く**読めているのに撮り直し**) / **サーバが先に答えた回は画面を触らない** (`turn.serverDone`・遅れて届いた端末側の値で上書きしない) / 食い違ったら**黙って差し替えず 1 行出す** / **正規化は `normalizeExternalId` を import** (規則を 2 か所に置かない)。
**案 C = サーバも決定論を先に試す** (`src/lib/barcode-decode.ts`・sharp → グレースケール → `scanGrayBuffer`。**実測 119ms で `A704000123A`/`ZBAR_CODABAR`**)。
**既定は Gemini と並行**なので待ち時間は増えない。狙い= ①バーコード側が LLM の読みより確か (突き合わせが「機械が読んだバーコード × OCR した印字」になる) ②**Gemini が落ちた回でも読み取りが続く** (従来は 422 で撮り直し) ③`labid.decode_skip_llm` を on にすれば Gemini を呼ばない。
**【`labid.decode_skip_llm` は既定 on・発注者指示 2026-10-22「decode_skip_llm を on にして」・§12.4.1】** 決定論デコードで読めた回は **Gemini を呼ばない**＝§12.3 で残っていた `gemini_ms` が待ち時間から消える (読めない回だけ Gemini へ落ちる)。**変えたのは既定値 1 つだけ**で判定・ゲート・控え・登録は 1 行も触っていない。**帰結を隠さない**: 印字IDの OCR が無いので `single_source` → **`review_required`**・画面は毎回「片方しか読み取れていません」・**問診CSV の fail-closed ゲートは通さない** (CSV 生成が未実装なので今日の本番で止まるものは無いが、ON 運用でここが詰まる)。**①は 2026-10-22 に裁定済み (§12.4.2・下記)。②§12.1 の admin 確認・訂正経路は残っている**。**DB 値が勝つ**ので admin に行があればそちらが使われる (このキーは新設直後＝行は無い想定)。効いているかは `timing` の **`llm_called:false` ＋ `decode_source:'barcode'`** で見る (`gemini` ばかりなら実写で決定論が効いていない)。
**QR は読まない** (zbar は QR も読むので**1 次元 allow-list で弾いてから decode**・**画面とサーバで同じ集合であることを検査で見張る**) / **縮小しない** (バーの細さが効く) / **複数の 1 次元が食い違ったら選ばない** / **sharp も wasm も遅延 import ＋ 全 try/catch** = Vercel で読めなくても**今日までと同じ挙動 (Gemini だけ) に戻るだけ**。
`timing` に `decode_ms`/`decode_format`/`decode_source`/`llm_called` を追加 (**`decode_source` が `gemini` ばかりなら実写で効いていない**＝切り分けの材料)。
**未確認**: 実写での読み取り率 / Vercel の関数で wasm と sharp が読めるか / iPhone 実機の端末内デコード時間。
**【§12.4.2・裁定 2026-10-22・発注者指示「片方しか、、、の表示を止めて、最初に読めた状態で確定にして」】`single_source` は自動確定を妨げない。**
`decode_skip_llm` on の正常系は毎回 `single_source` なので、review のままだと**全件がゲートで止まる**。
→ **判定に `NON_BLOCKING_REASONS = ['single_source']` の allow-list** を置き
`status = reasons.some(blocksAutoConfirm) ? 'review_required' : 'confirmed'`・**画面の「片方しか…」を撤去**。
**理由コードは台帳と監査に残す**・**ゲート (`checkPreventQuestionnaireGate`) は 1 行も触っていない**
(通るようになったのは status が変わったからで、緩めたのではない)。**allow-list なので将来 `ReviewReason` を
足しても既定はブロック側**。**残る検査は 2 つだけ**: **冒頭 3 桁 `704`** (先方の説明=**事実として確認済み**・
`labid.prevent_org_prefix`) と **桁数** (`labid.prevent_pattern` 既定 `^704000[0-9]{3}$`=9 桁。
**ただしこの形は業務上の形式例が出どころで実物の書面では未確認**)。
**`pattern_unknown` は確定させない** (桁数を検査できない回は fail-closed)・`barcode_ocr_mismatch` /
`manual_entry` / `org_prefix_mismatch` は従来どおりブロック。**引き換えにバーコード×印字の突合が無くなる**
(チェックディジットが無いので、9 桁で `704` から始まる誤読は自動確定し得る。残る網は証跡画像と `conflict`)。
**生成物の手順書は `npm run dump:external-id-prompt` で焼き直す** (判定表 4 行が confirmed へ)。**【§4.4.10・デモの読取テストを本番の台帳へ書かない 2026-10-22・PR-A・実装済み】** `register` に**デモの分岐が無く** `persistExternalIdCapture()` がそのまま走っていた (**本番に 1 件実在**=出荷 `…0002`・`review_required`/`deferred`)。デモのがんリスク出荷でも**撮影ブロックは出る** — `kit.astro` の `st.step === 3` は `SHIPMENT_STAGES` を描くループ内の**受取という段の行**で、出荷の現在 step ではない (**Phase 0 で「出ない」と報告したのは誤り。fixture は追加しない**=発注者裁定)。→ **`demoFallbackEnabled(uid)` ∧ `isDemoShipmentId(shipmentRef)` の両方**が立つときだけ、**`recallRead`/`evaluateExternalId`/`confirmedValue` 照合の後・`getServerSupabase()` と `persistExternalIdCapture()` の前**で返す。**片方だけにしない** (資格だけ→デモ用アカウントが本物の出荷を登録できない / ID だけ→本物の利用者が偽の成功を受け取れる)。応答は **`demo: true` ＋ マスクだけ** (**全文は返さない**)・画面は**再読込せず**「読取テスト完了／デモモードのため番号は保存されません／もう一度撮影する」へ戻し**何度でも**繰り返せる。**fail-closed はデモでも効く** (控え無し 409・読めない 400・画面と食い違い 409・画面から値 400)。**専用 flag を作らない** (`labid.prevent_capture` は本番で既に on)・**migration なし**。**`demoFallbackEnabled` は PR-C で `effectiveMode === 'demo'` へ差し替える暫定** (スペシャル排他をここへ移植しない)。検証は **㉑ が API の `POST` を実走させて `persistExternalIdCapture` の呼び出し回数を数える** (デモ 10 回で **0 回**・デモ資格×本物の出荷は no-op にしない・本物の利用者×デモの出荷はデモ扱いにしない)。**`openCamera` の呼び出しは 8 か所**へ (デモの「もう一度撮影する」が増えた)。合計 **754 件**。正本 §4.4.10 ＋ `docs/specs/special_demo_integration_spec_20261022.md` |
| `docs/lab/lab_data_reception_overview.md` | **4検査のデータ受取 詳細**(血液=リージャー/**PowerShell**・がん=プリベント/専用ポータル+S3+パスキー=**採用方式(v2.1 で「提案中」は失効)**・AI疾病予測=LAiF/専用ポータル+S3・遺伝子=Genoplan/**サーバ側API取得**。方式/経路/現状/課題/次アクション)。**§5 = ID 連携の実務断面**(3 層の ID・`customer.lab_tests`・② 上りIDの採番規則案 §5.3・実装ギャップ §5.4)。E2E全体像は上記 master_spec が上位で、**検査ID紐づけ/問診受渡/結果受領の横断は同書 §4-5 が正本**(本書は §4-5 と矛盾しない範囲で有効) |
| `docs/lab/questionnaire_to_lab_csv_spec.md` | **AI問診回答→各社CSV 変換仕様(実装用)**。共通設問No→各社必要行のマスターマッピング表+各社項目リスト+生成ルール(フリー/選択/範囲/複数)+PII確認事項。元=Wellfort問診項目マトリクスExcel |
| `docs/lab/demecal_auto_download_overview_spec.md` | 血液検査データ自動DL (デメカル/mTLS) 概要 |
| **`docs/lab/demecal_unattended_spec.md`** | **【無人定期取得の正本 2026-08-31】** 発注者判断「最初から無人」。無人にしてよい根拠(`last_to` 単調前進=走らない日があっても取り漏れゼロ)/取り込み専用キー `LAB_INTAKE_API_KEY`(**未実装・ADMIN_API_KEY を PC に置かないため必須**)/実行ログAPI/秘密の保管(DPAPI)/タスク設定/監視(GitHub Actions を見張りにして通知基盤を作らない)/失敗時の挙動表/未確定と実装TODO |
| `docs/subscription/subscription_management_feature_requirements.md` | サブスク契約管理 拡張 機能要件 (要件1〜4・データモデル・付録Bマトリクス) |
| `docs/subscription/subscription_management_implementation_guide.md` | 上記の実装手順書 |
| **`docs/subscription/検査キット_データモデル_仕様書.md`** | **【サブスク→検査キット→進捗 の背骨。ここに触る前に最初に読む】** **実装方針は確定 (2026-09-10)= 目標モデル(正規化＋版管理)を実装。上位正本 §6.1/§8-5 の「確定＝案A」がそれ。旧 A/A′/B は対症案 S1/S2/S3 へ格下げ・不採用**。**名前の衝突に注意: 上位正本の「案A」= 本書の旧「案C」で、本書の旧「案A」は別物**(表示だけ)。**実装は staging 限定・Production は NO-TOUCH・外部連携は sandbox/disabled/staging のみ・本番のタカセ/検査会社/メールへの実送信は禁止** (§10.1)。現在地(実測)と目標モデルの差の正本。**最新仕様の 7 テーブルは本番・staging とも実在 0 件**／**`app_bridge.kit_shipment` はキットでなく `orders` のミラー(1注文=1行・回の列なし)**／**同名別物が 2 つあり別 DB に在る**(`kit_shipment` 単数=使用中 / `kit_shipments` 複数=未使用)／`create-order` が決済前に `pending` で INSERT する仕様違反／`/kit` の 10 件表示の因果／埋め方 3 案 |
| `docs/subscription/kit_lifecycle_and_handoff_management_spec.md` | **検査キット 出荷・進捗・データ受渡 統合管理仕様(サブスク駆動)**。プラン×キット×発送タイミング/タカセ定期出荷/ライフサイクル状態機械+AI問診促し/進捗駆動の各社受渡・Elith作成指示。**§4.1.1=LAiF上りCSV(AI疾病発症予測 入力フォーム 約158項目)の写像仕様＋生成フロー**(健診スキャン+AI問診+基本情報を集約=スキャンフローに足さない別export・整理番号/生年月日は要確認)。**§4.3.1=権利と条件(Elith AI診断の自動生成トリガ・確定2026-09-24)**: 権利=契約 plan_composition から自動判定(4プラン+単品・名称では判定しない)・条件=その回の予定検査が全部揃ってから発火(回窓連動の問診・HealthAgeは非ブロッカー)・**発火=毎日23:00 JST の cron `GET /api/cron/elith-deliver`(vercel.json `0 14 * * *`=14:00 UTC・Elith が深夜バッチ取込のため)。`skipDelivered:true` で納品済みの回は再送しない(冪等)。admin ボタンは従来どおり毎回ラップ**・**前提=契約テーブル(subscriptions/plan_compositions*)が実在0件で埋め込みが自動判定の先行条件**・埋め込み前は cron が拾えるのは単品/スペシャルのみでコースプランは admin 手動。**§4.3.1 E=契約テーブル埋め込みの進捗(2026-09-24)**: DDL済(wellfort `20260910000010`)・マスタseed済ファイル(`seed-kit-composition.sql`)・**遡及backfill用意(`backfill-subscription-composition.sql`=既存契約を version=1 へpin・NULL行のみ冪等)**・新規契約pinはcreate-order改修(§8.3)へ・**DB適用は発注者(staging限定/Prod NO-TOUCH)**。**【構成の訂正 2 件・発注者確認 2026-10-28】正本は LP (`wellfort-site src/pages/welltect.astro` の 4 プラン定義)。①ライト(30・40代)に**遺伝子 初回1回**を追加 — seed に行が無く**このプランの購入者に遺伝子キットが 1 件も割り当たらなかった**(実機で発覚)。**§1 の表の転記漏れ**で、同節の本文(「遺伝子: 初年度1回目のみ発送」「プラン限定は血液だけ」)と矛盾していた。②スタンダード(30・40代)の血液を**年2回→年1回**(§1 の `⚠ 要確認` が解消)。現行 `ship_rule` 3 値では年1回を表せないので **`annual`(毎年1回だけ)を追加**(wellfort `20261028000030`)。**`first_only` では代用できない**(生涯1回)。再発防止 = wellfort `npm run verify:kit-composition` が **LP ↔ seed を実 DB で 1 セルずつ両方向**突き合わせる(LP を書き換えても seed を書き換えても落ちる)。**この表・LP・seed は 3 つ揃えて直すこと。** **【出荷予定の生成を実装 2026-10-28・§2.3.1】上の「別タスク」を実装した。** 契約が `active` になった時点で **`plan_composition_items` から「契約 × 年 × 回 × キット」の出荷予定を作り、新表 `app_bridge.kit_schedule` で Web アプリへ公開する**(wellfort `20261028000040`)。これで購入直後に「遺伝子検査 / がんリスク検査 … 出荷準備」が並ぶ。**個人購入の本線(`create-order` / `gmo-return` / `amazon-pay/complete`)は 1 バイトも変えていない** — 3 つの入口はどれも決済成立時に `status` を `active` へ昇格させるので、**`subscriptions` のトリガ 1 本で全経路を拾える**(法人契約の `active` 直挿入も同じ)。**`app_bridge.kit_shipment`(注文ミラー)は触らない**(個人購入の本線が読んでいる・`test_type` は `test_products.category` の日本語カテゴリ名でキットの単位を表せない)。**トリガは例外を外へ出さない** — 決済確定の UPDATE と同じトランザクションで走るので `RAISE` すると**決済が通ったのに注文が確定しない**。`WARNING` に落とし、取りこぼしは**日次バッチ**(Edge Function `sync-app-bridge` ＋ `app-bridge-sync-cron.yml`。① 生成 → ② `app_bridge.refresh_all` の順)が拾う(`generated` が毎日 0 でなければ兆候)。**pin を書き戻さない**(`subscriptions` を UPDATE するとトリガが再帰する)。**冪等**で既存行は `DO NOTHING`=運用者が動かした予定日と `instruction_sent_at` を壊さない。**到達済みの契約年までしか作らない**(先の年を前倒しで出さない)。Scan 側は `bridge-queries.ts` が **① が 1 行でもあれば ① だけを使い ② を混ぜない**(両方並べると同じ回に「プラン 1 行」と「キット 3 行」が出る)・**`kit_schedule` が読めない環境ではログだけ残して ② で成立**(migration 適用前にアプリを配ってもダッシュボードを落とさない)・予定だけの行は日時列が全部 null なので `shipmentLabel` が**段階 1「出荷準備」**を返す。**実装で見つけたバグ 1 件** = ミラー同期トリガを `CASE TG_TABLE_NAME WHEN 'kit_lifecycle' THEN NEW.schedule_id ELSE NEW.id END` と書いたら、PL/pgSQL が式をまとめて解決するため **`kit_shipment_schedule` 側のトリガでも `NEW.schedule_id` の解決が走り落ちた**(分岐は評価されないのに落ちる)。それが上の例外ハンドラに吸われ**決済は通るのに予定が 1 行も作られない**=元の症状と見分けが付かなかった。検証 wellfort `npm run verify:kit-schedule` **70 件**(CI の `kit-schedule` job) / Scan `npm run verify:staging-bridge` に **⑩⑪** を追加・**退行注入 21 種**。**うち 3 件は注入して初めて検査の穴が見つかり直した** — `prosrc LIKE '%名前%'` が**コメントの中の文字列に当たっていた** / 「読めない」だけでは表の権限を固定できない(`anon`/`authenticated` はスキーマの USAGE が無いので表に SELECT を与えても読めないまま通る) / **`verify-staging-bridge.mjs` がスタブの記録をモジュール変数に置いており、supabase.ts の実体が 2 つできるため既存の `__clientCalls.length === 0` 系が空振りで通っていた**(記録先を `globalThis` へ移し「staging が production へ落ちない」が初めて実際に測れるようになった)。**残る未実装** = 予定日に合わせた出荷指示 CSV(`cron-shipping` のスケジュール参照型への拡張)・解約との連動・`lab_handoff`。**本番反映の順序と切り分けは `wellfort-site docs/operations/検査キット出荷予定_本番反映手順.md`**(**① migration → ② Edge Function → ④ wellfort → ⑤ Scan**。**④ を ① より後にすると、性別が未入力の人が /mypage で保存できない**) |
| **`wellfort-site docs/operations/検査キット出荷予定_本番反映手順.md`** | **【検査キットの出荷予定を本番へ入れるときの手順。仕様は書かない】** 順序(① migration 2 本 → ② Edge Function `sync-app-bridge` → ③ Secrets は新規なし → ④ wellfort-site → ⑤ Scan-Chat-AI)と**順序を守る理由** / 当てる前の確認 SQL(前提の表 5 つ・構成明細が 0 件でないか・語彙外の性別が 0 件か) / **既存の契約ぶんを作る 1 回きりの SQL**(`generate_missing_kit_schedules()` → `refresh_all()`・冪等) / 通し確認(ライト 30・40代 = 3 行 / スタンダード 30・40代 = 4 行) / **症状 → 最初に見る場所の切り分け表 8 件** / 切り戻し / 申し送り |
| `docs/lab/wellfort_admin_lab_upload_spec.md` | 管理UI: 検査結果ファイルアップロード仕様。**責務分界(UI=wellfort-site / API=Scan-Chat-AI・§3/§6-1)の正** |
| `docs/lab/lab_integration_workflow.md` | 検査機関→ユーザー割当ワークフロー (PII 制約) |
| `docs/lab/kit_progress_management.md` | 検査キット発送・進捗管理 |
| `docs/architecture/data_integration_requirements.md` | PII 分離・連携要件 |
| **`docs/operations/がんリスク検査_ALA-PDS_追加登録手順書.md`** | **検査済みなのにダッシュボードに出ていないがんリスク検査 (ALA-PDS) を、原本 PDF から後追いで登録する運用手順**。コード変更なしで既存 admin 画面 2 つだけで完結する (**①`/admin/elith-batch` で回を作り数値を入れる → ②`/admin/lab-results` で原本 PDF を付ける** の順。逆順は必ず `artifact_not_found` で止まる)。**受診日を空欄にすると 2 件が同じ日付になり片方が S3 キー衝突で消える**・`external_test_id` はこの口では入らない・切り分け表つき。ALA 方式の判定 (日付でなく項目名の完全一致)・推移グラフは ALA 最新 2 件だけ、というコード側の前提も記載 (`808e27a`) |
| `docs/operations/S3原本ストレージ_構築手順書.md` | **原本を S3 ap-northeast-1 へ置くためのインフラ手順** (Object Lock / ライフサイクル / IAM / Vercel env / 動作確認)。Compliance モードの不可逆性に注意 |
| **`docs/operations/スキャンS3直アップロード_バケット設定手順書.md`** | **スキャンで 10MB を通すための AWS 側作業** (①CORS=必須・無いと PDF は 3.2MB のまま / ②ライフサイクル=推奨)。バケット・プレフィックス・CORS 未設定は**本番の実測値**。設定前後を同じコマンドで判定できる確認手順つき。**CORS はバケットを公開しない**・ライフサイクルの prefix を誤ると Elith 納品が消える、の 2 点が要注意 |
| `docs/architecture/id_management_and_correlation_spec.md` | **ID体系の正本**(顧客ID/診断ユーザーID=diagnostic_user_id/注文/契約/出荷/検査/各社上りID/Elith client_id を層別整理・相関マップ・PII境界・受け皿カラム`lab_tests.external_test_id`/`external_barcode` は**実在**)。**【§0 が一部失効・2026-10-09】「現時点＝全ID は Wellfort 側で採番・管理」は外部ID運用については失効**し、**外部検査会社の番号も実運用に入る**(内部主キー=`lab_tests.id` は不変・外部IDは相関キーとして併置)。外部ID運用の現行正本=`docs/lab/lab_data_pipeline_master_spec.md` §4-5。**§1.1 の「customer スキーマ = HP/wellfort-site Supabase」も不正確**(`customer` は Scan-Chat-AI 自身のプロジェクト。詳細は §0 の注記) |
| `docs/architecture/diagnostic_session_data_spec.md` | 診断セッションのデータ構造 |
| `docs/scan/scan_feature_requirements.md` / `docs/scan/scan_s3_export.md` | AIスキャン機能要件 / S3書き出し |
| `docs/scan/health_age_caba_v5.4_spec.md` | **ウェルネス年齢 ①正規版(CABA v5.4)確定事項** (免責2文/WBC桁正規化/補完定数/SBP・FEV補正・Wellfort確認2026-08) |
| `docs/scan/health_age_simple_v7.0_spec.md` | **ウェルネス年齢 ②簡易版(CABA v7.0)** = 血球分画/ALP/WBC/CRP を持たない簡易書式向けフォールバック。**改称(健康年齢→ウェルネス年齢)の適用範囲・段階フォールバック①②③・移植元の復元手順と数値照合表**もここ |
| `docs/scan/scan_canonicalization_standard_format_design.md` | **戦略正本: 検査票→標準フォーマット正準化(2層戦略)**。①読取=native multimodal維持 / ②正準化=健診標準フォーマット(KMAT)への決定論マッピング新規 |
| **`docs/scan/スキャン非同期処理_仕様書.md`** | **【送信後はバックグラウンドで読み取る。P0〜P5 実装済み 2026-09-15。残るは発注者による migration 適用と `CRON_SECRET` 設定】発注者判断 2026-09-10「S3 に置いて定期的に削除で進めて」。** 画像を全ページ S3 へ / 削除は既存ライフサイクル(1日)＋読了時削除の二段 / `diagnosis.scan_jobs` / ワーカーは 1 起動で回せるだけ回す / **Vercel の上限は 60s でなく 300〜800s・Cron 最小間隔はプラン依存**(一次資料つき) / 段階 P0〜P5 / **発注者確認 4 件** |
| `docs/ai_reviews/` | Gemini/ChatGPT へのレビュー依頼・相談ドラフト集(開発経緯の記録。確定仕様は各 spec が正本) |

## CI (2026-09-08 新設・`.github/workflows/ci.yml`)

**既存の `verify:*` を PR で自動実行する。新しい検査をここに書き足さない** (二重管理しない)。
それまで CI では 1 本も走っておらず (workflows は `sol-publisher.yml` のみ)、実際に
**並行ブランチ `claude/ai-disease-prevention-report-v2-tjf4am` に `.report-prose { max-width: none }`**
= 2026-09-06 の裁定 (45em) と逆方向の変更が残っていた。**このブランチは救出しない・再利用しない**
(発注者判断 2026-09-08・分類 C 旧仕様)。

| job | 中身 | 実測 | 状態 |
|---|---|---|---|
| `static-required` | astro check / build / A 層 | 60s + npm ci | **required** |
| `pwsh-verify` | B 層 6 本 (PowerShell 必須) | 未実測 | 初回 non-required |
| `browser-screen` | **`verify:screen` 単独** | 12s | non-required → **優先して昇格** |
| `browser-extended` | interview-ui / scan-pages / scan-upload | 83s | 当面 non-required |

- **`verify:screen` を単独 job にしてある**のは、上記の回帰を落とせるのがこれだけで、
  他のブラウザ検査の flaky で required 化を止められないようにするため。
  実測: `45em → none` を注入すると「本文の行長が 836px で上限 720px を超えた」で落ちる。
- **`verify:print` は入れない** (発注者判断)。`poppler-utils` がランナー未同梱で、和文フォント
  (BIZ UDGothic) が無いと検査 ⓪ が「中国語フォントが埋め込まれている」で**必ず**落ちる
  = 実ロジックでなく環境差で赤くなる。**廃止ではなく Phase 2 以降の保留項目。**
- **`CHROMIUM_PATH` を CI で設定しない。** 各スクリプトは
  `executablePath: CHROMIUM_PATH ?? '/opt/pw-browsers/chromium'` で試して**失敗したら
  `chromium.launch()` へフォールバックする** (`verify-screen.mjs:64-68` ほか 3 本同形)。
  無理に指すと Playwright が期待する版と食い違ったときに**フォールバックごと失敗する**(実測)。
- **secret は 1 つも要らない**。秘密が要りそうな検査は**自分でダミー値を注入している**
  (`verify-demecal-final-setup.mjs:430-433`)。24 本とも **localhost 以外へアクセスしない**。
  権限は `contents: read` のみ・push も deployment もしない。
- **ブランチ棚卸しの前に `git rev-parse --is-shallow-repository` を必ず見る。**
  この作業環境は shallow clone で、そのまま測ると ahead/behind・merge-base・patch-id が
  全部狂う (実測: 3 本が「共通祖先なし・未反映 199/276/220」→ `--unshallow` 後は全て ahead 0)。
  **shallow のままブランチ救出の可否を判定しない。**

## コード / スタック
- Astro v5 + TypeScript (SSR / Vercel)。UI=`.astro`、API=`src/pages/api/**.ts`、ロジック=`src/lib/`。
- Supabase 2スキーマ (`customer`=PII / `diagnosis`=非PII)。マイグレーション=`supabase/migrations/`。
- 標準スクリプトは `scripts/*.mjs` (Node ESM, 追加依存なし方針)。
- 主要ライブラリ: `@google/genai`(Gemini)、`@aws-sdk/client-s3`(S3)、`@supabase/supabase-js`。

## デプロイ元ブランチ (2026-08-29 確定・発注者判断「A案」)

**症状**: 本番へマージすると UI デザインや LAiF デモ画面が**前の版に戻る**ことが頻発していた。

**真因 = git ではなくブランチ運用の食い違い** (実測で特定):

| repo | GitHub 既定ブランチ | 実際に作業/デプロイしたいブランチ | 結果 |
|---|---|---|---|
| Scan-Chat-AI | `claude/awesome-carson-UeyUZ` (=作業ブランチ・`main` は**存在しない**) | 同じ | 事故なし |
| wellfort-site | **`main`** | `claude/wellfort-ui-design-draft-7y8dup` | **Preview 止まり + 二重管理** |

- Vercel は **Production Branch に設定されたブランチだけ**を Production にする。wellfort-site は
  既定が `main` なので、`wellfort-ui-design-draft-7y8dup` へマージしても **Preview のまま**だった。
- 結果 `main` と当該ブランチが**双方向に乖離** (main に無い 25 件 / 当該に無い 11 件)。
- さらに**同じ作業が両ブランチに別ハッシュで二重に入っていた**
  (`LAiFサンプル: 黒枠…` = main `b8eb12f` / 本番 `d85e4e7` 等 4 組)。マージでなく同じ変更を 2 回当てた形跡。
  → git は別物として扱うので、両者をマージすると **LAiF/partner 領域で必ず競合**し、
    解決を取り違えると片方の版に戻る。**これが「戻る」の正体。**
- **実測した競合 3 件はいずれも「main が古い」**: `api/partner/upload.ts` と
  `partner-portal-preview.astro` が **main=20MB / 本番=50MB** (先日の LAiF 34MB 弾かれ対応が巻き戻る)、
  LAiF サンプル xlsx は **`xl/` 配下の XML ハッシュが完全一致** = 中身同一でファイル名規則化の差のみ。
  → **`main` にしかない新しい中身は無い。捨ててよい** (発注者確認済み)。

**確定 (A案)**: **wellfort-site の Vercel Production Branch を
`claude/wellfort-ui-design-draft-7y8dup` にする** (Scan-Chat-AI と同じ「既定=作業ブランチ」の形に揃える)。
`main` は使わない。**Vercel の設定変更は発注者側の操作** (UNFIX からは実行も確認もできない)。

- 切替前に検証済み: 当該ブランチで `astro build` 成功 / `astro check` のエラー数はマージ前後とも 82 で増減なし。
- **CI の追随**: `.github/workflows/deploy-supabase-functions.yml` は `main` への push で発火していた。
  デプロイ元が変わると **Edge Function の自動デプロイが黙って止まる**ため、
  trigger branches に当該ブランチを追加済み (`f21ac3f`)。`supabase/` の中身は両ブランチ同一。
  もう一方の `charge-subscriptions-cron.yml` は cron/手動のみで branches 指定が無く影響なし。
- **【解決済み 2026-08-29・発注者対応】GitHub の既定ブランチも
  `claude/wellfort-ui-design-draft-7y8dup` へ切替済み**。これで新規 PR の base が本番ブランチに
  なり、`main` 経由の二重管理は再発しない。**`main` は使わない** (中身は古い・捨ててよいと確認済み)。
  - **注意**: 切替前に `main` から切られたローカル/リモートのブランチは、**本番の 26 件を欠いたまま**
    残っている。実例: 本リバート作業で wellfort-site の作業ブランチが `main` と完全一致
    (0/0) で、対象コミット `71e7936`/`680c73e` を含んでいなかった。
    **既存ブランチで作業を再開するときは、まず本番ブランチとの差分を確認すること。**

- **【再発 2026-09-01・実測】上の注意が現実になった。デプロイ元が別ブランチに差し替わっていた。**
  発端は「`https://www.wellfort.co.jp/partner-portal-preview` が 404」。
  - **本番サイトのデプロイ元は `claude/hopeful-darwin-1vdsq0` だった** (2 つの独立した証拠で断定):
    ① `/admin/notify-recipients` = **このブランチにしか無いページ**が HTTP 200 で
    `<title>注文通知先 - Wellfort Admin` を返す ② `/company` が「本田大作 5 件 /
    物部慶幸 **0 件**」= hopeful-darwin と一致 (本番ブランチ側は物部慶幸が
    `company.astro` に 5・`news.astro` に 2 残っていた)。
  - 同ブランチは **2026-07-30 分岐で本番ブランチの 144 コミットを欠いていた**。
    結果、**11 本のページ・API が本番サイトから丸ごと消えていた**:
    `partner-portal-preview` / `api/partner/upload` / `admin/payment-config` +
    `api/admin/payment-config` / `api/payment-status` / `admin/demo-accounts` +
    `api/admin/demo-accounts` / `admin/demecal-csv` / `api/admin/config` /
    `api/admin/elith-verify` / `api/admin/elith-plan-timeseries`。
    内容面でも 8/24〜8/31 の更新 (提携=BISEIDO・医師の声の写真・recruit 準備中・
    アイコン `?v=3`・resolve-customer の admin 判定 等) が全部落ちていた。
  - **切り戻す順序を間違えない**: 先に**稼働中のブランチの独自コミットを本番ブランチへマージ**
    してから Vercel を戻す。逆にすると代表者名が物部慶幸へ戻る等の巻き戻りが起きる。
    → マージ済み (`20169a3`・10 コミット。競合 3 件は config.toml=両方採用 /
    AdminLayout=メニュー両方 / `gmo-return.ts`=**本番の `resolvePaymentEnv` を残し**
    hopeful-darwin 側の `gmoEnvBrand`/`gmoApiBase` は**本番ブランチに存在しない**ので
    解決経路だけ移植)。
  - **404 は「どのページが 404 か」で分岐点が割り出せる**。ページの追加日を
    `git log --diff-filter=A` で引き、200 と 404 の境界を挟めば分岐日が出る
    (今回: `/admin/elith-batch` 7/16=200 ⇔ `/partner-portal-preview` 8/10=404 → 7/30 分岐)。
  - **どのブランチが実際にデプロイされているかは、そのブランチにしか無いページを叩いて確かめる。**
    設定画面を見られない側からでも、これで確定できる。

## 開発ブランチ / ブランチ管理 (2リポジトリ・ドメイン別・ペア運用・2026-08 定義)
- **ドメイン別ブランチ**: wellfort-site は EC/FA/Elith 等 関心事が混在するため、関心事ごとにブランチを分ける
  (`claude/<domain>-<topic>`。EC/FA と Elith を混ぜない)。
- **Elith/scan精度 作業の正本ペア (この作業線)**:
  - **Scan-Chat-AI = `claude/clever-cray-ngg0h6`** (読取/正準化/dedup/perception/**golden 正解データ(docs)**)。
  - **wellfort-site = `claude/elith-verify-image-json`** (admin UI・**goldenCheck 照合器**・necessity 可視化)。
  - **🎯 検証はこの2本を同時デプロイして成立** (Scan-Chat-AI API × wellfort-site admin)。EC/FA ブランチには触らない。
- **照合(検証)のタイプ別定義** (照合器=wellfort-site admin / golden正解データ=Scan-Chat-AI docs):
  | タイプ | format_id | 取得 | 🎯値golden(決定論・画像非依存) | 🔍画像照合(LLM) | ④の照合 |
  |---|---|---|---|---|---|
  | 健康診断(検診) | HealthCheckupData | アプリscan | ○ `docs/scan/golden/scan_golden_healthcheckup_20250123.md` | ○ | — |
  | 人間ドック | HealthCheckupData | アプリscan | ○ `docs/scan/golden/scan_golden_humandock_20240924.md`／`…_20250217.md`(湘南メディカル個人表様式・未実施多数=定性番人) | ○ | — |
  | がんリスク | CancerRiskAssessmentData | adminバッチ | ○ `docs/scan/golden/scan_golden_cancer_alapds_20251226.md`(ALA-PDS様式1) | ○ | — |
  | 遺伝子 | GeneticTestResultData | adminバッチ | 建立待ち(様式1) | ○ | — |
  | AI疾病発症予測(LAiF) | Other/ai_prediction | adminバッチ(多ページPDF) | ○ `docs/scan/golden/scan_golden_ai_prediction_laif_20250818.md`(様式1・2ページ目=本人結果) | △(値中心・名前セル不可読) | — |
  | 血液 | BloodTestData | デメカルCSV | (CSV由来値で可) | **×(画像なし)** | **CSV↔JSON構造照合(決定論・Scan-Chat-AI scripts)** |
  - **🎯値golden = 画像非依存**なので全タイプで使える(正解値さえ建立すれば)。`elith-batch.astro goldenCheck` は
    `test_date` で検体切替(検診/人間ドック実装済・②③は様式1つで各1本)。
  - **golden は必ず元画像から人手で起こす (2026-08 確定・R2/R3)**: スキャン run の raw_markdown を"正解"にしてはならない。
    実障害(2026-08): 人間ドック golden を scan 出力から作った結果、その run の隣接行シフト/脂質混入を golden が継承し
    (LDL/HDL/TG・LDH/ALP/γ-GTP・好酸球/好塩基球 が誤り。LDL+HDL=176>TC=151 の物理矛盾を見落とし)、**正しいスキャンを
    誤判定して改善を誤導**した(ChatGPT指摘で発覚→元画像で全項目再監査し修正、`docs/scan/golden/scan_golden_humandock_20240924.md`)。
    建立時は 推移グラフ/Friedewald(TC≒LDL+HDL+TG/5)/基準値レンジ 等でクロス検算する。
  - **🔍画像照合 = 画像がある型(検診/人間ドック/がん/遺伝子)のみ**。④血液は CSV が決定論正解源=画像照合不可 →
    **CSV↔JSON 構造照合**(全項目写像=漏れゼロ/余剰=捏造ゼロ/単位・判定コード対応)を Scan-Chat-AI 側 fixture で。
- **git 規定との関係**: タスク既定は両repo `clever-cray-ngg0h6` だが、wellfort-site の Elith admin は上記のとおり
  `elith-verify-image-json` を正本とする(発注者承認 2026-08)。別ブランチへの push は都度明示許可を得る。
</content>
