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
// キャッシュ（表示を速くし、シート側の一時的な不調も受けにくくする）
//   1) この Worker のメモリ: CACHE_TTL_MS 以内ならそのまま返す
//   2) KV（DATA_KV）: メモリは Worker が使われないと消えるので、消えない保存場所にも置いておく
//   3) どちらも CACHE_TTL_MS より古いときは、古いデータをすぐ返し、返したあとに裏でシートを取り直す。
//      ただし MAX_STALE_MS より古いときは、取り直しを待ってから返す。
//   シートの取得に失敗したときは、古さに関係なく最後に取得できたデータを返す。
// DATA_KV が設定されていなければ、メモリだけで動く。

const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_STALE_MS = 60 * 60 * 1000;
// KV の書き込みは無料枠が1日1,000回なので、中身が変わったとき、または前回の書き込みから
// KV_REWRITE_MS たったときだけ書く（古さの判定に使う保存時刻を更新するため）。
const KV_REWRITE_MS = 30 * 60 * 1000;
const KV_KEY = "bundle";
const BROWSER_MAX_AGE_S = 60;

let cached = null;      // { body: string, at: number, content: string }
let refreshing = null;  // 実行中の取り直し（同時に何本も走らせない）
let lastKvWriteAt = 0;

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
      body = await getBundle(env, ctx);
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

async function getBundle(env, ctx) {
  if (!cached && env.DATA_KV) cached = await readKv(env);
  const age = cached ? Date.now() - cached.at : Infinity;
  if (age < CACHE_TTL_MS) return cached.body;
  if (age < MAX_STALE_MS) {
    ctx.waitUntil(refresh(env).catch(e => console.warn("background refresh failed:", e)));
    return cached.body;
  }
  try {
    return (await refresh(env)).body;
  } catch (e) {
    if (cached) { console.warn("using previous data:", e); return cached.body; }
    throw e;
  }
}

function refresh(env) {
  if (!refreshing) {
    refreshing = buildBundle(env)
      .then(async next => {
        const changed = !cached || cached.content !== next.content;
        cached = next;
        if (env.DATA_KV && (changed || Date.now() - lastKvWriteAt > KV_REWRITE_MS)) {
          await writeKv(env, next);
        }
        return next;
      })
      .finally(() => { refreshing = null; });
  }
  return refreshing;
}

async function readKv(env) {
  try {
    const { value, metadata } = await env.DATA_KV.getWithMetadata(KV_KEY);
    if (!value || !metadata || typeof metadata.at !== "number") return null;
    const { stores, campaigns } = JSON.parse(value);
    return { body: value, at: metadata.at, content: stores + "\u0000" + campaigns };
  } catch (e) {
    console.warn("KV read failed:", e);
    return null;
  }
}

async function writeKv(env, entry) {
  try {
    await env.DATA_KV.put(KV_KEY, entry.body, { metadata: { at: entry.at } });
    lastKvWriteAt = Date.now();
  } catch (e) {
    console.warn("KV write failed:", e);
  }
}

async function buildBundle(env) {
  const [stores, campaigns] = await Promise.all([
    fetchCsv(env.STORES_CSV_URL),
    fetchCsv(env.CAMPAIGNS_CSV_URL),
  ]);
  const at = Date.now();
  const body = JSON.stringify({ stores, campaigns, fetchedAt: new Date(at).toISOString() });
  return { body, at, content: stores + "\u0000" + campaigns };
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
