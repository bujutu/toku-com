// トクコムの還元率データ API（Cloudflare Workers）
//
// GET /data で、店舗の還元率シートとキャンペーンシートの CSV を1つの JSON にまとめて返す。
//   { "stores": "<CSV>", "campaigns": "<CSV>", "fetchedAt": "<ISO 8601>" }
// アプリは起動時にこれを1回取得するだけでよく、2枚のシートを別々に取りに行かなくて済む。
//
// 設定（Cloudflare のダッシュボード「設定 > 変数とシークレット」）
//   STORES_CSV_URL    : 還元率シートの CSV の URL（シークレット）
//   CAMPAIGNS_CSV_URL : キャンペーンシートの CSV の URL（シークレット）
//   ALLOWED_ORIGINS   : 取得を許可するサイト（カンマ区切り）。wrangler.toml の [vars]
//
// キャッシュ: 取得した CSV はこの Worker のメモリに CACHE_TTL_MS のあいだ保持し、
// そのあいだはシートに取りに行かない（表示が速くなり、シート側の一時的な不調も受けにくい）。
// シートの取得に失敗したときは、最後に取得できたデータを返す。

const CACHE_TTL_MS = 5 * 60 * 1000;
const BROWSER_MAX_AGE_S = 60;

let cached = null;  // { body: string, at: number }

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") || "";
    const allowed = (env.ALLOWED_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean);
    const originOk = allowed.includes(origin);
    const cors = originOk ? { "Access-Control-Allow-Origin": origin, "Vary": "Origin" } : { "Vary": "Origin" };

    if (url.pathname !== "/data") return text(404, "Not Found", cors);
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: { ...cors, "Access-Control-Allow-Methods": "GET", "Access-Control-Max-Age": "86400" } });
    }
    if (request.method !== "GET") return text(405, "Method Not Allowed", cors);
    if (!originOk) return text(403, "Forbidden", cors);

    // 短時間に大量のリクエストが来たときの保護（wrangler.toml で RATE_LIMITER を設定したときだけ有効）
    if (env.RATE_LIMITER) {
      const ip = request.headers.get("CF-Connecting-IP") || "unknown";
      const { success } = await env.RATE_LIMITER.limit({ key: ip });
      if (!success) return text(429, "Too Many Requests", cors);
    }

    let body;
    try {
      body = await getBundle(env);
    } catch (e) {
      console.error("data fetch failed:", e);
      return text(502, "Bad Gateway", cors);
    }
    return new Response(body, {
      status: 200,
      headers: {
        ...cors,
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": `public, max-age=${BROWSER_MAX_AGE_S}`,
      },
    });
  },
};

async function getBundle(env) {
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.body;
  try {
    const body = await buildBundle(env);
    cached = { body, at: Date.now() };
    return body;
  } catch (e) {
    if (cached) { console.warn("using previous data:", e); return cached.body; }
    throw e;
  }
}

async function buildBundle(env) {
  const [stores, campaigns] = await Promise.all([
    fetchCsv(env.STORES_CSV_URL),
    fetchCsv(env.CAMPAIGNS_CSV_URL),
  ]);
  return JSON.stringify({ stores, campaigns, fetchedAt: new Date().toISOString() });
}

async function fetchCsv(src) {
  if (!src) throw new Error("CSV URL is not set");
  const res = await fetch(src, { redirect: "follow" });
  if (!res.ok) throw new Error("HTTP " + res.status);
  const csv = (await res.text()).replace(/^﻿/, "");
  // エラーページなど CSV 以外が返ってきたときは採用しない（どちらのシートも先頭行に「店舗名」がある）
  if (!csv.split(/\r?\n/, 1)[0].includes("店舗名")) throw new Error("unexpected response");
  return csv;
}

function text(status, msg, headers) {
  return new Response(msg, { status, headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" } });
}
