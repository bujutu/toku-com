# tokucom-data（Cloudflare Workers）

アプリ（`smartpay_app_js.js`）が読む還元率データの API。`GET /data` で店舗の還元率シートとキャンペーンシートを1つの JSON にまとめて返し、5分間キャッシュする。

## 設定
- シークレット `STORES_CSV_URL` / `CAMPAIGNS_CSV_URL`：各シートの CSV の URL（ダッシュボード「設定 > 変数とシークレット」）
- `ALLOWED_ORIGINS`：`wrangler.toml` の `[vars]`
- `RATE_LIMITER`：`wrangler.toml` の `[[ratelimits]]`

## デプロイ
Cloudflare の Workers Builds でこのリポジトリにつないでいる（ルートディレクトリ `worker`）。`main` にマージすると自動でデプロイされる。

## ローカル確認
```
npx wrangler dev   # .dev.vars に STORES_CSV_URL などを書く（コミットしない）
```
