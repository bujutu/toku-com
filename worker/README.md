# tokucom-data（Cloudflare Workers）

アプリ（`smartpay_app_js.js`）が読む還元率データの API。`GET /data` で店舗の還元率シートとキャンペーンシートを1つの JSON にまとめて返す。

取得したデータはメモリと KV（`DATA_KV`）に保存する。5分以内ならそのまま返し、5分〜1時間古いときはすぐ返してから裏でシートを取り直す。1時間より古いときは取り直しを待つ。シートを取れないときは古くても最後のデータを返す。

## 設定
- シークレット `STORES_CSV_URL` / `CAMPAIGNS_CSV_URL`：各シートの CSV の URL（ダッシュボード「設定 > 変数とシークレット」）
- `ALLOWED_ORIGINS`：`wrangler.toml` の `[vars]`
- `RATE_LIMITER`：`wrangler.toml` の `[[ratelimits]]`
- `DATA_KV`：`wrangler.toml` の `[[kv_namespaces]]`（KV「tokucom-data-cache」をダッシュボードで紐付け済み。未設定でもメモリだけで動く）

## デプロイ
GitHub とは自動連携していない。`main` にマージしても本番には反映されないので、マージ後に Cloudflare のダッシュボードで `tokucom-data` →「コードを編集」→ `src/index.js` の中身を貼り付けて「デプロイ」する。
`DATA_KV` とシークレットはダッシュボードで設定してある。ダッシュボードからのデプロイでは `wrangler.toml` は使われないので、`ALLOWED_ORIGINS` や `RATE_LIMITER` もダッシュボード側の設定が有効になる。

## ローカル確認
```
npx wrangler dev   # .dev.vars に STORES_CSV_URL などを書く（コミットしない）
```
