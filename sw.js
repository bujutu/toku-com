// アプリ本体（HTML/JS/アイコン）を端末に保存し、オフラインでも起動できるようにする。
// アプリ本体（APP_SHELL）は保存済みのものをすぐ返して素早く表示し、裏で最新版を取得して保存する
// （サイトを更新したときは、次に開いたときから新しい版になる）。
// それ以外の自サイトのファイル（記事・自治体キャンペーンの JSON など）は、ネットワークの最新版を優先する。
// 還元率データ（データ API）はここでは扱わず、アプリ側が localStorage に保存する。
//
// APP_SHELL のファイル構成を変えたときは CACHE の番号を上げること。
// v2: ネットワーク取得時にブラウザのHTTPキャッシュを使わず、毎回サーバーに最新か確認するようにした。
// v3: 右上メニュー（menu.js）を追加。
// v4: アプリ本体は保存済みのものを先に表示するようにした。
// v5: バックアップページ（backup.html・backup.js・qrcode.js）を追加。
const CACHE = "tokucom-v5";
const APP_SHELL = [
  "./",
  "./index.html",
  "./how-to.html",
  "./privacypolicy.html",
  "./smartpay_app_js.js",
  "./menu.js",
  "./backup.html",
  "./backup.js",
  "./qrcode.js",
  "./manifest.json",
  "./icon-192.png",
  "./icon-512.png"
];
const NETWORK_TIMEOUT_MS = 3000;
const APP_SHELL_PATHS = new Set(APP_SHELL.map(url => new URL(url, self.location.href).pathname));

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => cache.addAll(APP_SHELL.map(url => new Request(url, { cache: "reload" }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  const request = event.request;
  // 自サイトのGETだけを扱う。データ API・Analytics・広告などはブラウザに任せる。
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (APP_SHELL_PATHS.has(url.pathname)) {
    event.respondWith(cacheFirst(request, event));
  } else {
    event.respondWith(networkFirst(request));
  }
});

// ブラウザのHTTPキャッシュ（GitHub Pages は最大10分）に古いJSが残っていても使わないよう、
// 毎回サーバーに確認する（変わっていなければ 304 で中身は送られないので軽い）。
// 画面遷移のリクエストは init を付けて作り直せないので、URL から作る。
function freshRequest(request) {
  return new Request(request.url, { cache: "no-cache", credentials: "same-origin" });
}

// サーバーから最新版を取得し、成功したら保存する
function fetchAndStore(cache, request) {
  return fetch(freshRequest(request)).then(response => {
    if (response.ok) cache.put(request, response.clone()).catch(() => {});
    return response;
  });
}

// アプリ本体: 保存済みがあればすぐ返し、裏で最新版に更新する。保存済みがなければネットワークから。
async function cacheFirst(request, event) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request, { ignoreSearch: true });
  if (cached) {
    event.waitUntil(updateCache(cache, request));
    return cached;
  }
  return fetchAndStore(cache, request).catch(err => offlineFallback(cache, request, err));
}

// 裏での更新用。保存し終わるまで待つ（途中で Service Worker が止められないように）
function updateCache(cache, request) {
  return fetch(freshRequest(request))
    .then(response => response.ok ? cache.put(request, response) : null)
    .catch(() => {});
}

// 保存済みがないページへの移動は、オフラインならトップ画面を返す
async function offlineFallback(cache, request, err) {
  if (request.mode === "navigate") {
    const index = await cache.match("./index.html");
    if (index) return index;
  }
  throw err;
}

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request, { ignoreSearch: true });

  const network = fetchAndStore(cache, request);

  if (!cached) {
    return network.catch(err => offlineFallback(cache, request, err));
  }

  // 保存済みがある場合: 通信失敗、または電波が弱く応答が遅いときは保存済みを返す
  return Promise.race([
    network.catch(() => cached),
    new Promise(resolve => setTimeout(() => resolve(cached), NETWORK_TIMEOUT_MS))
  ]);
}
