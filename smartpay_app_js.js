/*
  smartpay_app_js.js
  - Fetches rate/campaign CSV data from the data API (worker/)
  - Renders UI in index.html
  - Implements:
    * default selections
    * page2 shows first 5 items and "詳細を表示" to expand
    * clicking an item opens dialog to set custom rate, reset, or close
    * selected methods and custom rates saved in localStorage
*/

// 還元率データ API（worker/ の Cloudflare Worker）。店舗の還元率とキャンペーンの CSV を1回でまとめて返す。
const DATA_API_URL = "https://tokucom-data.tokucom.workers.dev/data"; // 変えるときは index.html の preload も合わせる

let storeData = []; // array of objects from CSV
let campaignData = null; // null = 未読込 / array = 読込済み
// 還元率の列（シートの列・キャンペーン・店舗ごとの登録はこの id で扱う）
//  group: 設定画面のくくり（credit / qr / ic）。各くくりの中は、利用者の多い順（目安）に並べる。
const methods = [
  // クレジットカード
  { id: "rakuten_card", name: "楽天カード", group: "credit" },
  { id: "smbc_touch", name: "三井住友カード（スマホタッチ）", group: "credit" },
  { id: "smbc_card", name: "三井住友カード（スマホタッチ以外）", group: "credit" },
  { id: "aeon_card", name: "イオンカード", group: "credit" },
  { id: "d_card", name: "dカード", group: "credit" },
  { id: "paypay_card", name: "PayPayカード", group: "credit" },
  { id: "olive_touch", name: "Olive（スマホタッチ）", group: "credit" },
  { id: "olive_card", name: "Olive（スマホタッチ以外）", group: "credit" },
  { id: "epos_card", name: "エポスカード", group: "credit" },
  { id: "jcb_w", name: "JCBカード W", group: "credit" },
  { id: "jcb_s", name: "JCBカード S", group: "credit" },
  { id: "mufg_card", name: "三菱UFJカード", group: "credit" },
  { id: "au_pay_card", name: "au PAYカード", group: "credit" },
  { id: "amazon_touch", name: "Amazon Mastercard（スマホタッチ）", group: "credit" },
  { id: "amazon_card", name: "Amazon Mastercard（スマホタッチ以外）", group: "credit" },
  { id: "saison_card", name: "セゾンカード", group: "credit" },
  { id: "seven_card", name: "セブンカード・プラス", group: "credit" },
  { id: "view_card", name: "ビューカード", group: "credit" },
  { id: "recruit_card", name: "リクルートカード", group: "credit" },
  { id: "orico_card", name: "オリコカード THE POINT", group: "credit" },
  { id: "life_card", name: "ライフカード", group: "credit" },
  { id: "famima_card", name: "ファミマカード", group: "credit" },
  { id: "ana_card", name: "ANAカード", group: "credit" },
  { id: "jal_card", name: "JALカード", group: "credit" },
  { id: "amex", name: "アメックス（アメリカン・エキスプレス発行）", group: "credit" },
  // QRコード決済
  { id: "paypay", name: "PayPay", group: "qr" },
  { id: "rakuten_pay", name: "楽天ペイ", group: "qr" },
  { id: "d_barai", name: "d払い", group: "qr" },
  { id: "au_pay", name: "au PAY", group: "qr" },
  { id: "aeon_pay", name: "AEON Pay", group: "qr" },

  // 交通系IC
  { id: "ic_other", name: "交通系IC", group: "ic" }
];

// 設定画面で選ぶ項目。1枚のカードで払い方によって還元率が違うもの（三井住友カード・Olive）は、
// 1項目で複数の列をまとめて選ぶ（検索結果には払い方ごとに並ぶ）。
const PICKS = (() => {
  const combined = {
    smbc_touch: { id: "smbc", name: "三井住友カード", cols: ["smbc_touch", "smbc_card"] },
    olive_touch: { id: "olive", name: "Olive", cols: ["olive_touch", "olive_card"] },
    amazon_touch: { id: "amazon", name: "Amazon Mastercard", cols: ["amazon_touch", "amazon_card"] }
  };
  const skip = new Set(["smbc_card", "olive_card", "amazon_card"]);
  return methods.filter(m => !skip.has(m.id))
    .map(m => combined[m.id] ? { ...combined[m.id], group: m.group } : { id: m.id, name: m.name, group: m.group, cols: [m.id] });
})();
const PICK_GROUPS = [
  { id: "credit", name: "クレジットカード" },
  { id: "qr", name: "QRコード決済" },
  { id: "ic", name: "交通系IC" }
];
// 設定画面の上に常に出す項目（初期選択）。自分で追加した支払方法もこの下に並ぶ。
const TOP_PICK_IDS = ["smbc", "mufg_card", "jcb_w", "ic_other", "paypay"];

// CSVの列名（決済手段名）と method id の対応
// 先頭が今の表記。旧表記（2026-11-23 以前のシートの列名）も読めるように残している。
// 照合は normalizeText で行うので、全角・半角の括弧や％、空白の違いは区別しない。
const columnMap = {
  // クレカ
  rakuten_card: ["楽天カード", "Rakuten Card", "rakuten_card"],
  smbc_card: ["三井住友カード", "三井住友カード（スマホタッチ以外）", "SMBCカード", "smbc_card"],
  smbc_touch: ["三井住友カード（スマホタッチ）", "SMBCタッチ", "smbc_touch"],
  olive_touch: ["Olive（スマホタッチ）", "Oliveタッチ", "olive_touch"],
  olive_card: ["Olive", "Olive（スマホタッチ以外）", "Oliveフレキシブルペイ", "オリーブ", "olive_card"],
  mufg_card: ["三菱UFJカード", "mufg_card"],
  jcb_w: ["JCBカード W", "jcb_w"],
  recruit_card: ["リクルートカード", "recruit_card"],
  epos_card: ["エポスカード", "EPOSカード", "epos_card"],
  amex: ["アメックス", "アメックス（アメリカン・エキスプレス発行）", "AMEX", "amex", "Amex"],
  famima_card: ["ファミマカード", "ファミマTカード", "famima_card"],
  aeon_card: ["イオンカード", "イオンカードセレクト", "aeon_card"],
  ana_card: ["ANAカード", "ana_card"],
  jal_card: ["JALカード", "jal_card"],
  d_card: ["dカード", "d_card"],
  paypay_card: ["PayPayカード", "paypay_card"],
  jcb_s: ["JCBカード S", "jcb_s"],
  au_pay_card: ["au PAYカード", "au PAY カード", "au_pay_card"],
  amazon_touch: ["Amazon Mastercard（スマホタッチ）", "amazon_touch"],
  amazon_card: ["Amazon Mastercard（スマホタッチ以外）", "amazon_card"],
  saison_card: ["セゾンカード", "saison_card"],
  seven_card: ["セブンカード・プラス", "セブンカード", "seven_card"],
  view_card: ["ビューカード", "view_card"],
  orico_card: ["オリコカード THE POINT", "オリコカード", "orico_card"],
  life_card: ["ライフカード", "life_card"],
  // QR
  paypay: ["PayPay", "paypay"],
  d_barai: ["d払い", "d_barai"],
  rakuten_pay: ["楽天ペイ", "楽天Pay", "RakutenPay", "rakuten_pay"],
  au_pay: ["au PAY", "au_pay"],
  aeon_pay: ["AEON Pay", "イオンペイ", "aeon_pay"],
  // 交通系
  ic_other: ["交通系IC", "交通系IC（Suica・PASMOなど）", "Suica", "PASMO", "ic_other"]
};

// --- おすすめ枠（持っていない高還元カード） ---
// 検索結果のランキングの下に、「設定で選んでいないが、この店でいま持っている決済手段より還元率が高いカード」を出す。
// アフィリエイトリンクや解説記事ができたら、下の affiliateUrl / articleUrl に URL を入れるだけで表示される。
//  methodIds    : 還元率を見る決済手段（methods の id）。どれか1つでも設定で選ばれていれば「持っている」とみなして出さない。
//  affiliateUrl : 「このカードを作る」のリンク先（アフィリエイト）。空ならボタンを出さない。
//  articleUrl   : 「解説はこちら」のリンク先（tokucom.jp の記事なら "/articles/<slug>/"）。空ならボタンを出さない。
//  ※ 両方とも空のカードは表示しない。すべて空のあいだは、おすすめ枠そのものが出ない。
//  ※ 確認用: URL の末尾に ?recommend_preview=1 を付けると、リンクが空でも枠を表示する（ボタンは仮表示）。
// クレカ（1%）（0.5%）や交通系IC（Suica/PASMO）は、特定のカードではないのでここに入れない。
const RECOMMEND_CARDS = [
  { name: "Olive", methodIds: ["olive_touch", "olive_card"], affiliateUrl: "", articleUrl: "" },
  { name: "三井住友カード", methodIds: ["smbc_touch", "smbc_card"], affiliateUrl: "", articleUrl: "" },
  { name: "三菱UFJカード", methodIds: ["mufg_card"], affiliateUrl: "", articleUrl: "" },
  { name: "JCBカード W", methodIds: ["jcb_w"], affiliateUrl: "", articleUrl: "" }
];
const RECOMMEND_MAX = 3;
const RECOMMEND_PREVIEW = /[?&]recommend_preview=1\b/.test(location.search);

const page1 = document.getElementById("page1");
const page2 = document.getElementById("page2");
const methodList = document.getElementById("methodList");
const resultDiv = document.getElementById("result");
const showMoreBtn = document.getElementById("showMoreBtn");
const settingsBtn = document.getElementById("settingsBtn");
const searchBtn = document.getElementById("searchBtn");
const saveBtn = document.getElementById("saveBtn");
const overlay = document.getElementById("overlay");
const dialog = document.getElementById("dialog");
const dialogContent = document.getElementById("dialogContent");
const dialogInput = document.getElementById("dialogInput");
const dialogSave = document.getElementById("dialogSave");
const dialogReset = document.getElementById("dialogReset");
const dialogClose = document.getElementById("dialogClose");

let showAll = false;
let dialogTarget = null;
// 設定画面で編集中の選択（method id の配列）。null = 編集していない。
// 簡略表示で画面に出ていない項目の選択もここに保持する。
let draftSelection = null;

const MAX_CUSTOM_RATE = 100;
function isValidRate(n) {
  return typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= MAX_CUSTOM_RATE;
}

// --- storage helpers ---
// myMethods   : 選んでいる列の id と、自分で追加した支払方法の id（"custom:…"）の配列
// customRates : 列の id → 基本還元率
// customMethods: 自分で追加した支払方法 [{ id: "custom:…", name, rate }]
function loadSettings() {
  try {
    const v = JSON.parse(localStorage.getItem("myMethods"));
    if (Array.isArray(v)) return v;
  } catch (e) { /* 壊れていたら初期値 */ }
  return defaultSelection();
}
function saveSettings(list) {
  localStorage.setItem("myMethods", JSON.stringify(list));
}
function defaultSelection() {
  return PICKS.filter(p => TOP_PICK_IDS.includes(p.id)).flatMap(p => p.cols);
}
function loadCustomRates() {
  let obj;
  try { obj = JSON.parse(localStorage.getItem("customRates") || "{}"); } catch (e) { obj = {}; }
  if (!obj || typeof obj !== "object") obj = {};
  // 過去に保存された負数などの不正な値は無視する
  for (const k of Object.keys(obj)) {
    if (!isValidRate(obj[k])) delete obj[k];
  }
  return obj;
}
function saveCustomRates(obj) {
  localStorage.setItem("customRates", JSON.stringify(obj));
}

// --- 自分で追加した支払方法（一覧にない支払方法） ---
// シートに列がないので、どの店でも登録した基本還元率で比べる（店舗ごとの還元率の登録があればそちらを優先）。
const CUSTOM_METHODS_KEY = "customMethods";
const CUSTOM_PREFIX = "custom:";
const MAX_CUSTOM_NAME = 30;
function isCustomId(id) { return String(id).startsWith(CUSTOM_PREFIX); }
function loadCustomMethods() {
  let list;
  try { list = JSON.parse(localStorage.getItem(CUSTOM_METHODS_KEY) || "[]"); } catch (e) { list = []; }
  if (!Array.isArray(list)) return [];
  return list.filter(m => m && isCustomId(m.id) && typeof m.name === "string" && m.name.trim() && isValidRate(m.rate));
}
function saveCustomMethods(list) {
  localStorage.setItem(CUSTOM_METHODS_KEY, JSON.stringify(list));
}
function newCustomId() {
  return CUSTOM_PREFIX + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}
function findCustomMethod(id) {
  return loadCustomMethods().find(m => m.id === id) || null;
}
// 名前（表記ゆれは区別しない）から、自分で追加した支払方法を探す
function findCustomByName(name) {
  const n = normalizeText(name);
  return n ? loadCustomMethods().find(m => normalizeText(m.name) === n) || null : null;
}
// 一覧の列・自分で追加した支払方法のどちらか（見つからなければ null）
function resolveAnyMethodId(name) {
  const c = findCustomByName(name);
  return resolveMethodId(name) || (c ? c.id : null);
}

// --- 支払方法の一覧を見直したときの移行（2026-12） ---
// 外した項目（Visa・Mastercardのタッチ決済、iD、QUICPay、クレカ（0.5%）（1%））を選んでいた人は、
// 同じ名前・同じ還元率の「自分で追加」に置き換え、検索結果が変わらないようにする。
// Suica・PASMO は交通系IC にまとめる。三井住友カード・Olive はどちらかを選んでいたら両方の払い方を選ぶ。
// 元の設定は *_v1 のキーに控えを残す。
const METHODS_VERSION_KEY = "methodsVersion";
const METHODS_VERSION = 2;
const METHODS_NOTICE_KEY = "methodsNotice";
const REMOVED_METHODS = {
  "credit_1.0": { name: "その他のクレジットカード（1%）", rate: 1 },
  "credit_0.5": { name: "その他のクレジットカード（0.5%）", rate: 0.5 },
  visa_touch: { name: "Visaのタッチ決済", rate: 0.5 },
  mastercard_touch: { name: "Mastercard®タッチ決済", rate: 0.5 },
  id: { name: "iD", rate: 0.5 },
  quicpay: { name: "QUICPay", rate: 0.5 }
};
const MERGED_METHODS = { suica: "ic_other", pasmo: "ic_other" };
function migrateMethods() {
  if (Number(localStorage.getItem(METHODS_VERSION_KEY)) >= METHODS_VERSION) return;
  const rawSel = localStorage.getItem("myMethods");
  let sel = null;
  try { sel = JSON.parse(rawSel); } catch (e) { sel = null; }
  const customs = loadCustomMethods();
  const addCustom = (name, rate) => {
    const found = customs.find(m => normalizeText(m.name) === normalizeText(name));
    if (found) return found.id;
    const c = { id: newCustomId(), name, rate };
    customs.push(c);
    return c.id;
  };

  // 設定を保存したことがない人は、以前の初期選択を選んでいたものとして置き換える（お知らせは出さない）
  const isNew = !Array.isArray(sel);
  if (isNew) sel = ["smbc_touch", "mufg_card", "jcb_w", "credit_1.0", "ic_other", "paypay"];

  const rates = loadCustomRates();
  const entriesRaw = localStorage.getItem(STORE_RATES_KEY);
  if (!isNew) localStorage.setItem("myMethods_v1", rawSel);
  localStorage.setItem("customRates_v1", localStorage.getItem("customRates") || "{}");
  if (entriesRaw) localStorage.setItem(STORE_RATES_KEY + "_v1", entriesRaw);

  const mapped = {}; // 古い id → 新しい id
  const idFor = old => {
    if (mapped[old]) return mapped[old];
    if (REMOVED_METHODS[old]) {
      const r = REMOVED_METHODS[old];
      mapped[old] = addCustom(r.name, rates[old] != null ? rates[old] : r.rate);
    } else if (MERGED_METHODS[old]) {
      mapped[old] = MERGED_METHODS[old];
    } else {
      mapped[old] = old;
    }
    return mapped[old];
  };

  let changed = false;
  const next = [];
  for (const old of sel) {
    const id = idFor(old);
    if (id !== old) changed = true;
    if (!next.includes(id)) next.push(id);
  }
  // 1枚のカードの払い方は、まとめて選ぶ
  for (const p of PICKS) {
    if (p.cols.length > 1 && p.cols.some(c => next.includes(c))) {
      for (const c of p.cols) if (!next.includes(c)) next.push(c);
    }
  }
  // Suica・PASMO の基本還元率は交通系IC へ（高いほう）
  for (const [old, to] of Object.entries(MERGED_METHODS)) {
    if (rates[old] != null) {
      rates[to] = rates[to] != null ? Math.max(rates[to], rates[old]) : rates[old];
      changed = true;
    }
  }
  for (const old of [...Object.keys(REMOVED_METHODS), ...Object.keys(MERGED_METHODS)]) delete rates[old];

  // 店舗ごとの登録も付け替える
  let entries = [];
  try { entries = JSON.parse(entriesRaw || "[]"); } catch (e) { entries = []; }
  if (Array.isArray(entries)) {
    for (const e of entries) {
      if (!e || !e.methodId || isCustomId(e.methodId)) continue;
      if (REMOVED_METHODS[e.methodId] || MERGED_METHODS[e.methodId]) {
        e.methodId = idFor(e.methodId);
        e.methodName = "";
        changed = true;
      }
    }
    if (entriesRaw) localStorage.setItem(STORE_RATES_KEY, JSON.stringify(entries));
  }

  saveCustomMethods(customs);
  saveCustomRates(rates);
  saveSettings(next);
  if (changed && !isNew) localStorage.setItem(METHODS_NOTICE_KEY, "1");
  localStorage.setItem(METHODS_VERSION_KEY, String(METHODS_VERSION));
}

// --- HTML escape ---
function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

// --- CSV parser (supports quoted fields containing commas, quotes and newlines) ---
function parseCSV(text) {
  const rows = [];
  let row = [], field = "", inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else {
        field += c;
      }
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ",") {
      row.push(field); field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      rows.push(row); row = [];
    } else {
      field += c;
    }
  }
  if (field !== "" || row.length > 0) { row.push(field); rows.push(row); }
  return rows.filter(r => r.some(v => v.trim() !== ""));
}

// --- CSV loading ---
// 取得に成功したCSVは localStorage に保存し、オフラインや取得失敗のときはそれを使う。
const DATA_CACHE_KEYS = { stores: "cache_storeCsv", campaigns: "cache_campaignCsv",
  local: "cache_localCampaignJson", muni: "cache_gsiMuni" };
let offlineDataDate = null; // 保存済みデータで動いているとき、その取得日時(ms)。最新データなら null。
let lastFreshAt = 0;        // 最新の店舗データを最後に取得できた時刻(ms)

// データ API は1回の取得で店舗・キャンペーンの両方を返すので、続けて呼ばれたときは同じ結果を使う
const BUNDLE_REUSE_MS = 10 * 1000;
let bundleRequest = null; // { promise, at }
function fetchBundle() {
  if (!bundleRequest || Date.now() - bundleRequest.at > BUNDLE_REUSE_MS) {
    const promise = fetch(DATA_API_URL).then(res => {
      if (!res.ok) throw new Error("HTTP " + res.status);
      return res.json();
    });
    bundleRequest = { promise, at: Date.now() };
    promise.catch(() => { if (bundleRequest && bundleRequest.promise === promise) bundleRequest = null; });
  }
  return bundleRequest.promise;
}

// part: "stores" | "campaigns"
// 戻り値: { text, savedAt }  savedAt は最新を取得できたら null、保存済みを使ったら取得日時(ms)
async function fetchCsv(part, cacheKey, requiredHeader) {
  try {
    const bundle = await fetchBundle();
    const text = String(bundle[part] || "").replace(/^\uFEFF/, "");
    // 想定外の中身だった場合は採用しない
    if (!text.split(/\r?\n/, 1)[0].includes(requiredHeader)) throw new Error("unexpected response");
    try {
      localStorage.setItem(cacheKey, JSON.stringify({ savedAt: Date.now(), text }));
    } catch (e) { /* 保存できなくても表示は続ける */ }
    return { text, savedAt: null };
  } catch (e) {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(cacheKey) || "null"); } catch (e2) { /* 壊れていれば無視 */ }
    if (saved && typeof saved.text === "string") {
      console.warn("CSV fetch failed, using saved copy:", e);
      return { text: saved.text, savedAt: saved.savedAt };
    }
    throw e;
  }
}

// 端末に保存してある前回のデータ（なければ null）
function savedCsvText(cacheKey) {
  try {
    const saved = JSON.parse(localStorage.getItem(cacheKey) || "null");
    return saved && typeof saved.text === "string" ? saved.text : null;
  } catch (e) { return null; }
}

function csvToObjects(text) {
  const rows = parseCSV(text);
  const headers = rows.shift().map(h => h.trim());
  return rows.map(r => {
    const obj = {};
    r.forEach((v,i)=> obj[headers[i]] = (v||"").trim());
    return obj;
  });
}

function storesFromCsv(text) {
  // 店舗名のない行（区切り行など）は除外
  return csvToObjects(text).filter(o => (o["店舗名"] || o["name"] || "") !== "");
}

// 起動直後に、前回保存したデータですぐ検索できるようにする。
// 最新データの取得（loadData / loadCampaigns）は並行して進め、届いたら差し替える。
// 最新が届くまでのわずかな間なので、「最新データを取得できない」旨の表示は出さない。
function useSavedDataFirst() {
  try {
    const stores = savedCsvText(DATA_CACHE_KEYS.stores);
    if (stores && storeData.length === 0) {
      storeData = storesFromCsv(stores);
      buildSearchIndex();
    }
    const campaigns = savedCsvText(DATA_CACHE_KEYS.campaigns);
    if (campaigns && campaignData === null) campaignData = csvToObjects(campaigns);
  } catch (e) {
    console.warn("saved data could not be used:", e);
  }
}

async function loadData() {
  try {
    const { text, savedAt } = await fetchCsv("stores", DATA_CACHE_KEYS.stores, "店舗名");
    storeData = storesFromCsv(text);
    offlineDataDate = savedAt;
    if (!savedAt) lastFreshAt = Date.now();
    buildSearchIndex();
    console.log("CSV loaded, rows:", storeData.length, savedAt ? "(saved copy)" : "");
  } catch (e) {
    console.error("CSV load failed:", e);
  }
}

// --- キャンペーン（日付・曜日限定、終了日つき） ---
// シート列: 店舗名 / 決済手段 / 還元率 / 曜日 / 日付 / 開始日 / 終了日 / 備考
//  店舗名  : 検索結果の店舗名と一致、または「全店舗」
//  曜日    : 月,火,水… （空 = 毎日）
//  日付    : 5,15,25 や 末日 （空 = 毎日）  ※曜日と日付の両方を書いた場合は両方に合致した日のみ
//  開始日/終了日 : 2026/11/30 形式（空 = 無期限、終了日はその日を含む）
async function loadCampaigns() {
  try {
    const { text } = await fetchCsv("campaigns", DATA_CACHE_KEYS.campaigns, "店舗名");
    campaignData = csvToObjects(text);
    console.log("Campaigns loaded, rows:", campaignData.length);
  } catch (e) {
    console.error("Campaign load failed:", e);
    campaignData = [];
  }
}

function refreshData() {
  return Promise.all([loadData(), loadCampaigns()]);
}

// 通信が復帰したら最新データを取り直す
window.addEventListener("online", refreshData);

// アプリを開きっぱなしにしていても古い還元率を出し続けないよう、
// 前面に戻ったとき、最後に最新データを取得してから一定時間たっていれば取り直す
const REFRESH_INTERVAL_MS = 60 * 60 * 1000;
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && Date.now() - lastFreshAt > REFRESH_INTERVAL_MS) {
    refreshData();
  }
});

function normalizeText(s) {
  return String(s || "").normalize("NFKC").toLowerCase().replace(/\s+/g, "");
}

function resolveMethodId(name) {
  const n = normalizeText(name);
  if (!n) return null;
  for (const m of methods) {
    if (normalizeText(m.id) === n || normalizeText(m.name) === n) return m.id;
    if ((columnMap[m.id] || []).some(c => normalizeText(c) === n)) return m.id;
  }
  return null;
}

function parseDateLocal(s) {
  const m = String(s || "").normalize("NFKC").match(/^(\d{4})[\/\-.年](\d{1,2})[\/\-.月](\d{1,2})/);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}

function isCampaignActive(c, today) {
  const start = parseDateLocal(c["開始日"]);
  const end = parseDateLocal(c["終了日"]);
  if (start && today < start) return false;
  if (end && today > end) return false;

  const days = (c["曜日"] || "").replace(/[曜\s]/g, "");
  if (days && !days.includes("月火水木金土日".charAt(((today.getDay() + 6) % 7)))) return false;

  const dates = (c["日付"] || "").normalize("NFKC").split(/[,、・\s]+/).filter(Boolean);
  if (dates.length) {
    const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
    const isLastDay = tomorrow.getDate() === 1;
    const hit = dates.some(d => d === "末日" ? isLastDay : Number(d.replace(/日$/, "")) === today.getDate());
    if (!hit) return false;
  }
  return true;
}

// 検索店舗・決済手段に今日有効なキャンペーンのうち、最も還元率が高いものを返す
function findActiveCampaign(storeName, methodId, today) {
  if (!campaignData) return null;
  const store = normalizeText(storeName);
  let best = null;
  for (const c of campaignData) {
    if (String(c["自治体"] || "").trim()) continue; // 自治体キャンペーンは現在地を判定したときだけ（findLocalCampaign）
    const cs = normalizeText(c["店舗名"]);
    if (cs !== store && cs !== "全店舗") continue;
    if (resolveMethodId(c["決済手段"]) !== methodId) continue;
    const rate = parseFloat(String(c["還元率"]).normalize("NFKC"));
    if (Number.isNaN(rate)) continue;
    if (!isCampaignActive(c, today)) continue;
    if (!best || rate > best.rate) best = { rate, end: parseDateLocal(c["終了日"]), note: c["備考"] || "" };
  }
  return best;
}

function campaignLabel(camp, today) {
  let text = camp.local ? `${camp.area}キャンペーン・対象店のみ` : "キャンペーン中";
  if (camp.end) {
    const left = Math.round((camp.end - today) / 86400000);
    text += `（〜${camp.end.getMonth() + 1}/${camp.end.getDate()}`
          + (left === 0 ? " 本日まで" : left <= 7 ? ` あと${left}日` : "") + "）";
  }
  if (camp.note) text += ` ${camp.note}`;
  return `<span class="campaign">${escapeHtml(text)}</span>`;
}

// --- 現在地の自治体キャンペーン ---
// 「現在地の自治体キャンペーンを反映」を押したときだけ位置情報を取得し、市区町村を判定して、
// その市区町村で開催中の自治体キャンペーン（PayPay など）の還元率を検索結果に反映する。
//  - 位置情報（緯度・経度）は国土地理院の逆ジオコーダに送って市区町村コードに変えるだけで、
//    端末にもサーバーにも保存しない。判定した市区町村もページを閉じるまでのメモリ上だけで持つ。
//  - キャンペーンの元データ
//    1) PayPay・d払い・au PAY・楽天ペイの公式の自治体キャンペーン一覧を毎日自動で取り込んだ /data/jichitai-campaigns.json
//       （このリポジトリの GitHub Actions が更新。scripts/update_campaigns.py）
//    2) キャンペーンシートで「自治体」列に市区町村名を書いた行（メルペイなど一覧がないものや、自動で拾えないものを手で追加する用）
//       自治体: 「栃木県鹿沼市」または「鹿沼市」。複数は「、」区切り。店舗名が空なら全店舗扱い。
//  - 対象店舗（中小店のみ、ポスター掲示店のみ など）は判定できないので、「対象店のみ」と注記して表示する。
// 現在地のマーク（地図アプリでおなじみのしずく型のピン）
const PIN_SVG = '<svg class="pin" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 1.5C7.86 1.5 4.5 4.86 4.5 9c0 5.6 7.5 13.5 7.5 13.5S19.5 14.6 19.5 9c0-4.14-3.36-7.5-7.5-7.5z"/><circle cx="12" cy="9" r="2.8" fill="#fff"/></svg>';
const LOCAL_CAMPAIGN_URL = "/data/jichitai-campaigns.json";
const GSI_REVERSE_URL = "https://mreversegeocoder.gsi.go.jp/reverse-geocoder/LonLatToAddress";
const GSI_MUNI_URL = "https://maps.gsi.go.jp/js/muni.js";
const MUNI_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
let currentArea = null;      // { pref, city, parts, label } 判定した市区町村（保存しない）
let localCampaignJson = null; // 自治体キャンペーンの JSON（campaigns 配列）

const PREF_RE = /^(北海道|東京都|京都府|大阪府|.{2,3}県)/;

// 「栃木県鹿沼市」「鹿沼市」→ { pref, city }
function splitArea(text) {
  const s = String(text || "").normalize("NFKC").replace(/\s+/g, "");
  const m = s.match(PREF_RE);
  return m ? { pref: m[1], city: s.slice(m[1].length) } : { pref: "", city: s };
}

// キャンペーンの自治体（pref, city）が現在地（area）に当てはまるか
//  政令市の区にいるときは「横浜市」「鶴見区」「横浜市鶴見区」のどれでも当てはまる。
//  郡部の町村（「久慈郡　大子町」）は「大子町」で当てはまる。
//  市区町村が空で都道府県だけのもの（楽天ペイの県限定キャンペーンなど）は、その都道府県内ならどこでも当てはまる。
function areaMatches(pref, city, area) {
  if (!area) return false;
  if (!city) return !!pref && pref === area.pref;
  if (pref && area.pref && pref !== area.pref) return false;
  const c = normalizeText(city);
  return area.parts.some(p => normalizeText(p) === c) || normalizeText(area.city) === c;
}

// 国土地理院の市区町村コード表（muni.js）。1回取得したら端末に保存して使い回す（位置情報ではない）。
async function loadMuniTable() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(DATA_CACHE_KEYS.muni) || "null"); } catch (e) { /* 無視 */ }
  if (saved && saved.table && Date.now() - saved.savedAt < MUNI_MAX_AGE_MS) return saved.table;
  try {
    const res = await fetch(GSI_MUNI_URL);
    if (!res.ok) throw new Error("HTTP " + res.status);
    const text = await res.text();
    const table = {};
    // GSI.MUNI_ARRAY["9205"] = '9,栃木県,9205,鹿沼市';
    const re = /MUNI_ARRAY\["(\d+)"\]\s*=\s*'([^']*)'/g;
    let m;
    while ((m = re.exec(text))) {
      const f = m[2].split(",");
      if (f.length >= 4) table[m[1]] = [f[1], f[3]];
    }
    if (Object.keys(table).length === 0) throw new Error("unexpected muni.js");
    try { localStorage.setItem(DATA_CACHE_KEYS.muni, JSON.stringify({ savedAt: Date.now(), table })); } catch (e) { /* 無視 */ }
    return table;
  } catch (e) {
    if (saved && saved.table) return saved.table;
    throw e;
  }
}

async function loadLocalCampaignJson() {
  try {
    const res = await fetch(LOCAL_CAMPAIGN_URL, { cache: "no-cache" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const data = await res.json();
    if (!Array.isArray(data.campaigns)) throw new Error("unexpected json");
    try { localStorage.setItem(DATA_CACHE_KEYS.local, JSON.stringify({ savedAt: Date.now(), data })); } catch (e) { /* 無視 */ }
    localCampaignJson = data.campaigns;
  } catch (e) {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(DATA_CACHE_KEYS.local) || "null"); } catch (e2) { /* 無視 */ }
    localCampaignJson = saved && saved.data && Array.isArray(saved.data.campaigns) ? saved.data.campaigns : [];
    console.warn("Local campaign load failed:", e);
  }
}

function getPosition() {
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject,
      { enableHighAccuracy: false, timeout: 15000, maximumAge: 5 * 60 * 1000 });
  });
}

// 緯度経度 → { pref, city, parts, label }
async function detectArea() {
  const pos = await getPosition();
  const lat = pos.coords.latitude.toFixed(5);
  const lon = pos.coords.longitude.toFixed(5);
  const [geo, table] = await Promise.all([
    fetch(`${GSI_REVERSE_URL}?lat=${lat}&lon=${lon}`).then(r => {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    }),
    loadMuniTable()
  ]);
  const code = geo && geo.results && String(Number(geo.results.muniCd));
  const row = code && table[code];
  if (!row) return null; // 海上・国外など
  const [pref, name] = row;
  const parts = name.split(/[\s　]+/).filter(Boolean);
  return { pref, city: parts.join(""), parts, label: pref + parts.join("") };
}

// 現在地で今日有効な自治体キャンペーン（決済手段・店舗は問わない）
// 1件 = { rate, start, end, methodId, method, store, area, url, limit, note }
function localCampaignsToday(today) {
  if (!currentArea) return [];
  const list = [];
  for (const c of localCampaignJson || []) {
    if (!areaMatches(c.pref, c.city, currentArea)) continue;
    const rate = Number(c.rate);
    const start = parseDateLocal(c.start);
    const end = parseDateLocal(c.end);
    if (!(rate > 0) || (start && today < start) || (end && today > end)) continue;
    list.push({ rate, start, end, methodId: resolveMethodId(c.method), method: c.method, store: "",
      area: c.city || c.pref, url: c.url || "", limit: c.limit || "", note: c.note || "" });
  }
  for (const c of campaignData || []) {
    const areas = String(c["自治体"] || "").split(/[,、]/).map(splitArea).filter(a => a.city || a.pref);
    const hit = areas.find(a => areaMatches(a.pref, a.city, currentArea));
    if (!hit) continue;
    const rate = parseFloat(String(c["還元率"]).normalize("NFKC"));
    if (Number.isNaN(rate) || !isCampaignActive(c, today)) continue;
    const store = normalizeText(c["店舗名"]) === "全店舗" ? "" : (c["店舗名"] || "");
    list.push({ rate, start: parseDateLocal(c["開始日"]), end: parseDateLocal(c["終了日"]),
      methodId: resolveMethodId(c["決済手段"]), method: c["決済手段"], store, area: hit.city || hit.pref,
      url: "", limit: "", note: c["備考"] || "" });
  }
  return list.filter(c => c.methodId);
}

// この店・この決済手段に当てはまる自治体キャンペーンのうち、最も還元率が高いもの
function findLocalCampaign(storeName, methodId, today) {
  const store = normalizeText(storeName);
  let best = null;
  for (const c of localCampaignsToday(today)) {
    if (c.methodId !== methodId) continue;
    if (c.store && normalizeText(c.store) !== store) continue;
    if (!best || c.rate > best.rate) best = { ...c, local: true };
  }
  return best;
}

// 検索結果の下に出す、自治体キャンペーンの注意書き
function localCampaignNoteHtml(camps) {
  if (camps.length === 0) return "";
  const items = camps.map(c => {
    const mName = (methods.find(m => m.id === c.methodId) || {}).name || c.method;
    let t = `${c.area}の${mName}キャンペーン（最大${c.rate}%`;
    if (c.limit) t += `、付与上限 ${c.limit}`;
    t += "）";
    if (c.note) t += ` ${c.note}`;
    const link = c.url ? ` <a href="${escapeHtml(c.url)}" target="_blank" rel="noopener">公式ページ</a>` : "";
    return `<li>${escapeHtml(t)}${link}</li>`;
  }).join("");
  return `<div class="local-note">`
    + `<div class="local-note-title">${PIN_SVG}現在地の自治体キャンペーンを反映しています</div>`
    + `<ul>${items}</ul>`
    + `<div>対象は、その市区町村内でキャンペーンのポスターを掲示しているお店だけです（大手チェーンや一部の店舗は対象外、店舗の規模で還元率が変わることもあります）。`
    + `対象かどうかは、店頭のポスターや決済アプリ（PayPayなら「近くのおトク」）で確認してください。</div>`
    + `</div>`;
}

const localBtn = document.getElementById("localBtn");
const localStatus = document.getElementById("localStatus");

function setLocalStatus(html) {
  localStatus.innerHTML = html;
  localStatus.classList.toggle("hidden", !html);
}

function renderLocalStatus() {
  if (!currentArea) { setLocalStatus(""); return; }
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const camps = localCampaignsToday(today);
  const head = `<div class="local-area">${PIN_SVG}現在地: <strong>${escapeHtml(currentArea.label)}</strong>`
    + ` <button type="button" class="local-clear">解除</button></div>`;
  if (camps.length === 0) {
    setLocalStatus(head + `<div class="local-none">開催中の自治体キャンペーンは見つかりませんでした。</div>`);
    return;
  }
  const rows = camps.map(c => {
    const mName = (methods.find(m => m.id === c.methodId) || {}).name || c.method;
    const end = c.end ? `（〜${c.end.getMonth() + 1}/${c.end.getDate()}）` : "";
    const store = c.store ? `${c.store}で ` : "";
    return `<li>${escapeHtml(`${store}${mName} 最大${c.rate}%${end}`)}</li>`;
  }).join("");
  setLocalStatus(head + `<ul class="local-list">${rows}</ul>`
    + `<div class="local-hint">店名を検索すると、この還元率で比べます。キャンペーンのポスターを掲示している対象店だけの還元率なので、店頭で確認してください。</div>`);
}

// 「解除」するまで反映を続ける設定。端末に保存するのは「オン」の印だけで、位置情報や市区町村は保存しない。
// オンのあいだは、アプリを開くたび（と、しばらくしてから前面に戻ったとき）に現在地を取り直す。
const LOCAL_AUTO_KEY = "localCampaignAuto";
const LOCAL_REDETECT_MS = 10 * 60 * 1000;
let lastLocalDetectAt = 0;
let localDetecting = false;
function localAutoOn() {
  try { return localStorage.getItem(LOCAL_AUTO_KEY) === "1"; } catch (e) { return false; }
}
function setLocalAuto(on) {
  try { on ? localStorage.setItem(LOCAL_AUTO_KEY, "1") : localStorage.removeItem(LOCAL_AUTO_KEY); } catch (e) { /* 無視 */ }
}
// 反映中（または自動で取得中）はボタンを隠し、現在地の表示と「解除」を出す
function updateLocalBtn() {
  localBtn.classList.toggle("hidden", !!currentArea || (localDetecting && localAutoOn()));
}

localStatus.addEventListener("click", (e) => {
  if (!e.target.closest(".local-clear")) return;
  currentArea = null;
  setLocalAuto(false);
  renderLocalStatus();
  updateLocalBtn();
  if (!resultDiv.classList.contains("hidden") && storeInput.value.trim()) doSearch();
});

// auto: 設定がオンのため自動で取り直すとき（失敗しても設定は消さない。拒否されたときだけ消す）
async function runLocalDetect(auto) {
  if (localDetecting) return;
  if (!("geolocation" in navigator)) {
    setLocalStatus(`<div class="local-error">この端末・ブラウザでは位置情報を使えません。</div>`);
    return;
  }
  localDetecting = true;
  localBtn.disabled = true;
  updateLocalBtn();
  if (!currentArea) setLocalStatus(`<div class="local-none">現在地を確認しています…</div>`);
  let result = "error";
  try {
    if (campaignData === null) await loadCampaigns();
    const [area] = await Promise.all([detectArea(), loadLocalCampaignJson()]);
    if (!area) {
      currentArea = null;
      setLocalStatus(`<div class="local-error">現在地の市区町村を判定できませんでした（日本国内でお試しください）。</div>`);
      return;
    }
    currentArea = area;
    lastLocalDetectAt = Date.now();
    setLocalAuto(true);
    renderLocalStatus();
    const now = new Date();
    result = localCampaignsToday(new Date(now.getFullYear(), now.getMonth(), now.getDate())).length ? "match" : "none";
    if (!resultDiv.classList.contains("hidden") && storeInput.value.trim()) doSearch();
  } catch (e) {
    console.warn("Local campaign detection failed:", e);
    const denied = e && e.code === 1; // PERMISSION_DENIED
    if (denied) setLocalAuto(false);
    currentArea = null;
    setLocalStatus(`<div class="local-error">${denied
      ? "位置情報の利用が許可されていません。ブラウザの設定でこのサイトの位置情報を許可してから、もう一度押してください。"
      : "現在地を取得できませんでした。電波の良い場所で、もう一度お試しください。"}</div>`);
  } finally {
    localDetecting = false;
    localBtn.disabled = false;
    updateLocalBtn();
    // 利用状況だけを記録する（場所の情報は送らない）
    if (typeof gtag === "function") gtag("event", "local_campaign", { result, auto: auto ? 1 : 0 });
  }
}

localBtn.addEventListener("click", () => runLocalDetect(false));

// 設定がオンなら、開いたとき（初期化の最後）と、しばらくしてから前面に戻ったときに現在地を取り直す
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && localAutoOn() && Date.now() - lastLocalDetectAt > LOCAL_REDETECT_MS) {
    runLocalDetect(true);
  }
});

// --- rendering methods list (page2) ---
// 上：よく使われる項目（初期選択）と自分で追加した支払方法。
// 「詳細を表示」：くくり（クレジットカード・QRコード決済・交通系IC）と「一覧にない支払方法を追加」。くくりを押すと項目が開く。
// 同じ項目が上とくくりの中の両方に出ることがあるが、チェックは同じ選択（draftSelection）を見ているので常にそろう。
const openGroups = new Set();
function pickChecked(p, selected) {
  return p.cols.some(c => selected.includes(c));
}
function pickRate(p, customRates) {
  for (const c of p.cols) if (customRates[c] != null) return customRates[c];
  return null;
}
function methodRowHtml(key, name, checked, rateText, rateSet, rateLabel) {
  // 左半分（チェック＋名前）を押すとチェックが切り替わり、右半分を押すと還元率の設定を開く
  return `
      <div class="method-row" data-id="${escapeHtml(key)}">
        <label class="mr-check">
          <input type="checkbox" value="${escapeHtml(key)}" ${checked ? "checked" : ""}>
          <span class="name">${escapeHtml(name)}</span>
        </label>
        <button type="button" class="mr-rate${rateSet ? " set" : ""}" data-id="${escapeHtml(key)}"
          aria-label="${escapeHtml(rateLabel)}">${escapeHtml(rateText)}</button>
      </div>`;
}
function pickRowHtml(p, selected, customRates) {
  const cr = pickRate(p, customRates);
  return methodRowHtml(p.id, p.name, pickChecked(p, selected),
    cr != null ? `${cr}%（設定中）` : "基本還元率 ›", cr != null, `${p.name}の基本還元率を設定`);
}
function customRowHtml(m, selected) {
  return methodRowHtml(m.id, m.name, selected.includes(m.id), `${m.rate}% ›`, true, `${m.name}の名前と還元率を変更`)
    .replace('class="method-row"', 'class="method-row custom"');
}
function renderMethodList() {
  const selected = draftSelection || loadSettings();
  const customRates = loadCustomRates();
  const customs = loadCustomMethods();
  let html = "";
  if (localStorage.getItem(METHODS_NOTICE_KEY)) {
    html += `<div class="method-notice">支払方法の一覧を見直しました。Visa・Mastercardのタッチ決済、iD、QUICPay などは、`
      + `その裏にあるカード（三井住友カードなど）を選ぶと正しい還元率で比べられます。これまでの設定は「自分で追加」した支払方法として残しています。`
      + `<button type="button" class="method-notice-close">閉じる</button></div>`;
  }
  html += PICKS.filter(p => TOP_PICK_IDS.includes(p.id)).map(p => pickRowHtml(p, selected, customRates)).join("");
  html += customs.map(m => customRowHtml(m, selected)).join("");
  if (showAll) {
    html += `<div class="method-groups">`;
    for (const g of PICK_GROUPS) {
      const items = PICKS.filter(p => p.group === g.id);
      const count = items.filter(p => pickChecked(p, selected)).length;
      const open = openGroups.has(g.id);
      html += `<button type="button" class="grp-head" data-group="${g.id}" aria-expanded="${open}">`
        + `<span class="grp-name">${escapeHtml(g.name)}</span>`
        + `<span class="grp-count">${count ? `${count}件選択中` : ""}</span>`
        + `<span class="grp-arrow">${open ? "▾" : "▸"}</span></button>`;
      if (open) html += `<div class="grp-body">${items.map(p => pickRowHtml(p, selected, customRates)).join("")}</div>`;
    }
    html += `<button type="button" class="grp-head grp-add">＋ 一覧にない支払方法を追加</button>`;
    html += `</div>`;
  }
  methodList.innerHTML = html;
}

methodList.addEventListener("click", (e) => {
  const head = e.target.closest(".grp-head");
  if (head) {
    if (head.classList.contains("grp-add")) { openCustomDialog(null); return; }
    const g = head.dataset.group;
    if (openGroups.has(g)) openGroups.delete(g); else openGroups.add(g);
    renderMethodList();
    return;
  }
  if (e.target.closest(".method-notice-close")) {
    localStorage.removeItem(METHODS_NOTICE_KEY);
    renderMethodList();
    return;
  }
  // 行の右半分 → 還元率の設定
  const btn = e.target.closest(".mr-rate");
  if (btn) {
    if (isCustomId(btn.dataset.id)) openCustomDialog(btn.dataset.id);
    else openDialogFor(btn.dataset.id);
  }
});

// チェックの変更は、その都度 draftSelection に反映する（三井住友カード・Olive は払い方の列をまとめて）
methodList.addEventListener("change", (e) => {
  if (!e.target.matches('input[type="checkbox"]')) return;
  if (!draftSelection) draftSelection = loadSettings();
  const key = e.target.value;
  const pick = PICKS.find(p => p.id === key);
  const ids = pick ? pick.cols : [key];
  if (e.target.checked) {
    for (const id of ids) if (!draftSelection.includes(id)) draftSelection.push(id);
  } else {
    draftSelection = draftSelection.filter(x => !ids.includes(x));
  }
  renderMethodList(); // 上とくくりの中の同じ項目のチェックをそろえる
});

// open dialog（基本還元率。三井住友カード・Olive は払い方の列すべてに同じ値を入れる）
function openDialogFor(pickId) {
  dialogTarget = pickId;
  const p = PICKS.find(x => x.id === pickId);
  const current = pickRate(p, loadCustomRates());
  dialogContent.innerHTML = `<strong>${escapeHtml(p.name)} の基本還元率</strong>`
    + `<div style="margin-top:8px; color:#555;">現在: ${current != null ? current + '%（設定中）' : '未設定（トクコムのデータを使用）'}</div>`
    + `<div style="margin-top:6px; font-size:12px; color:#666;">通常の還元率です。アプリの還元率の方が高いお店（特典のあるお店など）では、そちらを使います。</div>`;
  dialogInput.value = current != null ? String(current) : "";
  overlay.classList.remove("hidden");
  dialog.classList.remove("hidden");
  dialogInput.focus();
}
function setPickRate(pickId, value) {
  const p = PICKS.find(x => x.id === pickId);
  const customRates = loadCustomRates();
  for (const c of p.cols) {
    if (value == null) delete customRates[c]; else customRates[c] = value;
  }
  saveCustomRates(customRates);
}

// dialog controls
dialogSave.addEventListener("click", ()=> {
  if (!dialogTarget) return;
  const v = dialogInput.value.trim();
  if (v === "") {
    // treat as reset
    setPickRate(dialogTarget, null);
  } else {
    const n = Number(v);
    if (!isValidRate(n)) {
      alert(`0〜${MAX_CUSTOM_RATE}の数値を入力してください。例: 1.5`);
      return;
    }
    setPickRate(dialogTarget, n);
  }
  renderMethodList();
  closeDialog();
});
dialogReset.addEventListener("click", ()=> {
  if (!dialogTarget) return;
  setPickRate(dialogTarget, null);
  renderMethodList();
  closeDialog();
});
dialogClose.addEventListener("click", closeDialog);
overlay.addEventListener("click", () => { closeDialog(); closeCustomDialog(); });

function closeDialog() {
  dialogTarget = null;
  overlay.classList.add("hidden");
  dialog.classList.add("hidden");
}

// --- 一覧にない支払方法を追加 / 変更 ---
const customDialog = document.getElementById("customDialog");
const customTitle = document.getElementById("customTitle");
const customName = document.getElementById("customName");
const customRate = document.getElementById("customRate");
const customDelete = document.getElementById("customDelete");
const customStatus = document.getElementById("customStatus");
let customEditingId = null;
customName.maxLength = MAX_CUSTOM_NAME;

function openCustomDialog(id) {
  const m = id ? findCustomMethod(id) : null;
  customEditingId = m ? m.id : null;
  customTitle.textContent = m ? "支払方法を変更" : "一覧にない支払方法を追加";
  customName.value = m ? m.name : "";
  customRate.value = m ? String(m.rate) : "";
  customDelete.classList.toggle("hidden", !m);
  customStatus.textContent = "";
  overlay.classList.remove("hidden");
  customDialog.classList.remove("hidden");
  customName.focus();
}
function closeCustomDialog() {
  customEditingId = null;
  overlay.classList.add("hidden");
  customDialog.classList.add("hidden");
}
// 選択（編集中と保存済みの両方）に id を足す・外す
function updateSelection(fn) {
  saveSettings(fn(loadSettings()));
  if (draftSelection) draftSelection = fn(draftSelection);
}
document.getElementById("customSave").addEventListener("click", () => {
  const name = customName.value.trim().slice(0, MAX_CUSTOM_NAME);
  const rateText = customRate.value.trim();
  const rate = Number(rateText);
  const list = loadCustomMethods();
  const dup = list.find(m => m.id !== customEditingId && normalizeText(m.name) === normalizeText(name));
  const error = !name ? "支払方法の名前を入力してください。"
    : resolveMethodId(name) ? "その支払方法は一覧にあります。「詳細を表示」から選んでください。"
    : dup ? "同じ名前の支払方法がすでにあります。"
    : (rateText === "" || !isValidRate(rate)) ? `還元率は0〜${MAX_CUSTOM_RATE}の数値で入力してください。例: 1.5`
    : "";
  if (error) { customStatus.textContent = error; return; }

  const prev = list.find(m => m.id === customEditingId);
  if (prev) {
    prev.name = name;
    prev.rate = rate;
  } else {
    const id = newCustomId();
    list.push({ id, name, rate });
    updateSelection(sel => sel.includes(id) ? sel : [...sel, id]);
    // どんな支払方法が使われているかを知り、一覧に加えるものを決めるため、名前だけを Google Analytics で集計する
    if (typeof gtag === "function") gtag("event", "custom_method_add", { method_name: name });
  }
  saveCustomMethods(list);
  closeCustomDialog();
  renderMethodList();
  renderEntryList();
});
customDelete.addEventListener("click", () => {
  if (!customEditingId) return;
  const m = findCustomMethod(customEditingId);
  saveCustomMethods(loadCustomMethods().filter(x => x.id !== customEditingId));
  const id = customEditingId;
  updateSelection(sel => sel.filter(x => x !== id));
  // この支払方法で登録した店舗ごとの還元率は、名前だけの支払方法として残す
  if (m) {
    const entries = loadStoreRates();
    for (const e of entries) {
      if (e.methodId === id) { e.methodId = "other:" + normalizeText(m.name); e.methodName = m.name; }
    }
    saveStoreRates(entries);
  }
  closeCustomDialog();
  renderMethodList();
  renderEntryList();
});
document.getElementById("customClose").addEventListener("click", closeCustomDialog);

// show more toggle
showMoreBtn.addEventListener("click", ()=> {
  showAll = !showAll;
  showMoreBtn.textContent = showAll ? "簡略表示" : "詳細を表示";
  renderMethodList();
});

// settings button to open page2
settingsBtn.addEventListener("click", ()=> {
  draftSelection = loadSettings();
  page1.classList.add("hidden");
  page2.classList.remove("hidden");
  renderMethodList();
  setEntryEditing(false);
});

// save button on page2
saveBtn.addEventListener("click", ()=> {
  // 画面に表示されていない項目（閉じているくくりの中）も含めて保存する
  const selected = draftSelection || loadSettings();
  const valid = [...methods.map(m => m.id), ...loadCustomMethods().map(m => m.id)];
  saveSettings(valid.filter(id => selected.includes(id)));
  draftSelection = null;
  page2.classList.add("hidden");
  page1.classList.remove("hidden");
});

// --- 店舗名検索 ---
// 表記ゆれを吸収: 全角/半角・大文字/小文字・カタカナ/ひらがなを同一視し、空白と中黒を除く
function normalizeName(s) {
  return String(s || "").normalize("NFKC").toLowerCase()
    .replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/[\s・]/g, "");
}

function levenshtein(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

// スコア: 完全一致 1 > 前方一致 0.85〜 > 部分一致 0.75〜 > 入力が店名を含む 0.65〜 > あいまい一致 0〜0.64
const FUZZY_CEIL = 0.64;
const SCORE_SUBSTRING = 0.65;            // これ以上は文字列として一致している
const SCORE_PICK = FUZZY_CEIL * 0.6;     // 検索で採用する下限（編集距離ベースの類似度60%）
const SCORE_SUGGEST = FUZZY_CEIL * 0.5;  // 候補に出す下限
function matchScore(q, t) {
  if (!q || !t) return 0;
  if (q === t) return 1;
  const ratio = Math.min(q.length, t.length) / Math.max(q.length, t.length);
  if (t.startsWith(q)) return 0.85 + 0.1 * ratio;
  if (t.includes(q)) return 0.75 + 0.1 * ratio;
  if (t.length >= 2 && q.includes(t)) return 0.65 + 0.1 * ratio;
  return FUZZY_CEIL * (1 - levenshtein(q, t) / Math.max(q.length, t.length));
}

// 店舗ごとの照合用文字列。「amazon(アマゾン)」のような括弧書きは、括弧の外・中をそれぞれ別名として扱う。
// シートに「よみ」「読み」「別名」列があれば、その値（カンマ・読点区切り）も別名として使う。
const ALIAS_COLUMNS = ["よみ", "読み", "別名"];
let searchIndex = [];
function buildSearchIndex() {
  searchIndex = storeData.map(record => {
    const name = record["店舗名"] || record["name"] || "";
    const flat = name.normalize("NFKC");
    const variants = new Map(); // 正規化文字列 -> 重み
    const add = (s, w) => {
      const n = normalizeName(s);
      if (n && (variants.get(n) || 0) < w) variants.set(n, w);
    };
    add(flat.replace(/[()]/g, ""), 1);
    add(flat.replace(/\(.*?\)/g, ""), 0.95);
    for (const m of flat.matchAll(/\((.*?)\)/g)) add(m[1], 0.95);
    for (const col of ALIAS_COLUMNS) {
      for (const a of (record[col] || "").split(/[,、\/]/)) add(a, 0.95);
    }
    return { record, name, variants: [...variants] };
  });
  // 自分で登録した店のうちシートにないものも検索できるようにする
  const known = new Set(searchIndex.map(e => normalizeName(e.name)));
  for (const entry of loadStoreRates().filter(e => !isRateRule(e))) {
    const n = normalizeName(entry.store);
    if (known.has(n)) continue;
    known.add(n);
    searchIndex.push({ record: { "店舗名": entry.store, __userOnly: true }, name: entry.store, variants: [[n, 1]] });
  }
}

// 入力に近い順に [{record, name, score}] を返す（同点はシートの並び順）
function searchStores(input, minScore) {
  const q = normalizeName(input);
  if (!q) return [];
  return searchIndex
    .map(e => ({
      record: e.record,
      name: e.name,
      score: Math.max(...e.variants.map(([t, w]) => matchScore(q, t) * w))
    }))
    .filter(x => x.score >= minScore)
    .sort((a, b) => b.score - a.score);
}

// --- 現金のみの店舗 ---
// シートに「現金のみ」列を作り、現金しか使えない店舗の行に ○ を入れる（空欄 = キャッシュレス可）。
// ○ / ◯ / 〇 / はい / TRUE / 1 などを「現金のみ」とみなす。
const CASH_ONLY_COLUMN = "現金のみ";
function isCashOnly(record) {
  const v = normalizeText(record[CASH_ONLY_COLUMN]);
  return ["○", "◯", "〇", "はい", "yes", "true", "1", "✓", "✔"].includes(v);
}

// 検索結果の注意書き。あいまい一致は店名の上、保存済みデータ表示中は店名の下に出す。
function noticeHtml(input, isFuzzyMatch) {
  return isFuzzyMatch
    ? `<div style="font-size:13px; color:#8a5a00; margin-bottom:6px;">「${escapeHtml(input)}」に近い店舗を表示しています</div>`
    : "";
}
function offlineNoticeHtml() {
  if (!offlineDataDate) return "";
  const d = new Date(offlineDataDate);
  return `<div style="font-size:13px; color:#8a5a00; margin-top:4px;">最新データを取得できないため、${d.getMonth() + 1}/${d.getDate()} 時点のデータを表示しています</div>`;
}

// シートに書かれた、店舗×決済手段の還元率（数値がなければ null）。空欄はそのお店で使えない。
function cellRate(record, key) {
  const v = record[key];
  if (!v) return null;
  return /[\d.]+/.test(v) ? parseFloat(v) : null;
}
function sheetRate(record, methodId) {
  const names = columnMap[methodId] || [];
  let hasColumn = false;
  for (const nm of names) {
    for (const key of Object.keys(record)) {
      if (normalizeText(key) === normalizeText(nm)) {
        hasColumn = true;
        const r = cellRate(record, key);
        if (r != null) return r;
      }
    }
  }
  // 列名が完全には一致しないときだけ、名前を含む列を探す。
  // （列があって空欄なら「使えない」。「PayPay」の空欄を「PayPayカード」の値で埋めないように）
  if (hasColumn) return null;
  for (const key of Object.keys(record)) {
    for (const nm of names) {
      if (normalizeText(key).includes(normalizeText(nm))) {
        const r = cellRate(record, key);
        if (r != null) return r;
      }
    }
  }
  return null;
}

// --- search handling ---
searchBtn.addEventListener("click", () => doSearch());

async function doSearch() {
  const input = document.getElementById("storeInput").value.trim();
  if (!input) {
    resultDiv.classList.remove("hidden");
    resultDiv.innerHTML = "店名を入力してください";
    return;
  }

  // ensure CSV loaded
  if (storeData.length === 0) {
    await loadData();
  }
  if (campaignData === null) {
    await loadCampaigns();
  }

  // 店舗名（と別名）だけを対象に、完全一致 > 前方一致 > 部分一致 > あいまい一致 の順で最も近い1件を採用
  const bestMatch = searchStores(input, SCORE_PICK)[0] || null;
  const matchedRecord = bestMatch ? bestMatch.record : null;
  const isFuzzyMatch = bestMatch ? bestMatch.score < SCORE_SUBSTRING : false;

  if (!matchedRecord) {
    resultDiv.classList.remove("hidden");
    resultDiv.innerHTML = storeData.length === 0
      ? "還元率データを読み込めませんでした。通信環境を確認して、もう一度お試しください。"
      : "一致する店舗が見つかりませんでした（店名を確認してください）";
    return;
  }

  // 現金のみの店舗はランキングを出さない
  if (isCashOnly(matchedRecord)) {
    const name = matchedRecord["店舗名"] || matchedRecord["name"] || "該当店舗";
    resultDiv.classList.remove("hidden");
    resultDiv.innerHTML = noticeHtml(input, isFuzzyMatch) + `<strong>${escapeHtml(name)}</strong>` + (offlineNoticeHtml() || "<br>") + `<br>`
      + `<div class="cash-only">現金のみ</div>`
      + `<div style="font-size:13px; color:#555; margin-top:6px;">この店舗ではキャッシュレス決済が使えません。</div>`;
    return;
  }

  // Build display using selected methods & custom rates
  const my = loadSettings();
  const customRates = loadCustomRates();

  function lookupRate(record, methodId) {
    const custom = customRates[methodId];
    const csvValue = sheetRate(record, methodId);
    if (custom == null) return csvValue;
    if (csvValue == null) {
      return null;
    }
    if (csvValue === 0) {
      return 0;
    }
    // 基本還元率は「ふだんの店」の値。特典で高くなっている店（コンビニ7%など）を下げないよう、高いほうを使う。
    // 特定の店で低くなることが分かっている場合は「店舗ごとの還元率」で登録する。
    return Math.max(custom, csvValue);
  }

  // compile results: for each selected or available method show rate
  // 店舗名を取得して matchedName に代入
  const matchedName = matchedRecord["店舗名"] || matchedRecord["name"] || "該当店舗";
  // 自分で登録した「この店 × 支払方法」の還元率。シート・キャンペーン・個別設定より優先する。
  const entries = entriesForStore(matchedName);
  const entryOf = id => entries.find(e => e.methodId === id) || null;
  // シートにない店（自分で登録しただけの店）は、登録した支払方法だけを出す
  const customs = loadCustomMethods();
  const allIds = [...methods.map(m => m.id), ...customs.map(m => m.id)];
  const baseIds = matchedRecord.__userOnly ? [] : (my.length ? my : allIds).filter(id => allIds.includes(id));
  const methodsToShow = [...new Set([...baseIds, ...entries.map(e => e.methodId)])];
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  // 決済手段ごとの還元率（有効なキャンペーンの還元率が通常より高い場合はそちらを採用）
  function effectiveRate(mId) {
    const entry = entryOf(mId);
    if (entry) return { rate: entry.rate, camp: null, entry };
    // 自分で追加した支払方法は、どの店でも登録した還元率（キャンペーンのデータはない）
    if (isCustomId(mId)) {
      const cm = customs.find(m => m.id === mId);
      return { rate: cm ? cm.rate : null, camp: null, entry: null, custom: true };
    }
    let rate = lookupRate(matchedRecord, mId);
    // 通常の還元率が 0 / 未設定（= その店で使えない）決済手段には適用しない。
    let camp = findActiveCampaign(matchedName, mId, today);
    const local = findLocalCampaign(matchedName, mId, today);
    if (local && (!camp || local.rate > camp.rate)) camp = local;
    const useCamp = camp && rate > 0 && camp.rate > rate;
    if (useCamp) rate = camp.rate;
    return { rate, camp: useCamp ? camp : null, entry: null };
  }

  const resultList = [];
  for (const mId of methodsToShow) {
    resultList.push({ name: methodDisplayName(mId, entryOf(mId)), ...effectiveRate(mId) });
  }
  // 使えない（値がない）決済手段は出さない。0% は 0% と出す。
  // 名前とラベルは左の列で折り返し、還元率は右の列にそろえる。
  const displayList = resultList
    .filter(x => x.rate != null)
    .sort((a,b)=>b.rate-a.rate)
    // 1位（同率なら全部）を少しだけ強調する。0% しかないときは強調しない。
    .map((x, i, arr) => `<div class="rank-row${x.rate > 0 && x.rate === arr[0].rate ? " top" : ""}"><div class="rank-name">${escapeHtml(x.name)}`
            + (x.camp ? ` ${campaignLabel(x.camp, today)}` : "")
            + (x.entry || x.custom ? ` <span class="user-rate">設定中</span>` : "")
            + (x.entry && x.entry.comment ? `<div class="user-comment">${escapeHtml(x.entry.comment)}</div>` : "")
            + `</div><div class="rank-rate">${x.rate}%</div></div>`);
  const rankHtml = displayList.length
    ? `<div class="rank-list">${displayList.join("")}</div>`
    : `<div style="font-size:13px; color:#555;">このお店では使用可能な決済手段が登録されていません</div>`;

  const bestHeld = Math.max(0, ...resultList.map(x => x.rate || 0));
  const recommendHtml = buildRecommendHtml(methodsToShow, bestHeld, effectiveRate, today);

  // 実際に還元率へ反映した自治体キャンペーン（注意書き用）
  const usedLocal = [...new Map(resultList.filter(x => x.camp && x.camp.local)
    .map(x => [x.camp.area + x.camp.methodId, x.camp])).values()];

  resultDiv.classList.remove("hidden");
  resultDiv.innerHTML = noticeHtml(input, isFuzzyMatch) + `<strong>${escapeHtml(matchedName)}</strong>` + offlineNoticeHtml() + rankHtml
    + localCampaignNoteHtml(usedLocal)
    + `<button type="button" class="small secondary entry-open" data-store="${escapeHtml(matchedName)}">このお店の還元率を登録する</button>`
    + recommendHtml;
}

// おすすめ枠の HTML。出すものがなければ空文字。
//  my         : 持っている決済手段の id（設定で選んだもの＋この店で自分で登録したもの）
//  bestHeld   : 持っている決済手段の、この店での最高還元率
//  rateOf(id) : { rate, camp } を返す
function buildRecommendHtml(my, bestHeld, rateOf, today) {
  const items = [];
  for (const card of RECOMMEND_CARDS) {
    if (card.methodIds.some(id => my.includes(id))) continue;           // 持っている
    const affiliateUrl = (card.affiliateUrl || "").trim();
    const articleUrl = (card.articleUrl || "").trim();
    if (!affiliateUrl && !articleUrl && !RECOMMEND_PREVIEW) continue;  // リンクがまだない
    // そのカードの決済手段のうち、この店で一番還元率が高いもの
    let best = null;
    for (const id of card.methodIds) {
      const r = rateOf(id);
      if (r.rate > 0 && (!best || r.rate > best.rate)) best = { id, ...r };
    }
    if (!best || best.rate <= bestHeld) continue;                       // 今の手持ちより得でない
    items.push({ card, best, affiliateUrl, articleUrl });
  }
  if (items.length === 0) return "";

  items.sort((a, b) => b.best.rate - a.best.rate);
  const shown = items.slice(0, RECOMMEND_MAX);
  const hasAd = shown.some(x => x.affiliateUrl) || RECOMMEND_PREVIEW;

  const rows = shown.map(({ card, best, affiliateUrl, articleUrl }) => {
    const mObj = methods.find(m => m.id === best.id);
    const detail = mObj && mObj.name !== card.name ? `<div class="rec-detail">${escapeHtml(mObj.name)}で支払った場合</div>` : "";
    const links = [];
    if (affiliateUrl || RECOMMEND_PREVIEW) {
      links.push(`<a class="rec-btn rec-ad" href="${escapeHtml(affiliateUrl || "#")}" target="_blank" rel="sponsored noopener"`
        + ` data-rec="affiliate" data-card="${escapeHtml(card.name)}">このカードを作る<span class="rec-pr">PR</span></a>`);
    }
    if (articleUrl || RECOMMEND_PREVIEW) {
      links.push(`<a class="rec-btn rec-article" href="${escapeHtml(articleUrl || "#")}"`
        + ` data-rec="article" data-card="${escapeHtml(card.name)}">解説はこちら</a>`);
    }
    return `<div class="rec-item">`
      + `<div class="rec-head"><span class="rec-name">${escapeHtml(card.name)}</span>`
      + `<span class="rec-rate">${best.rate}%</span>`
      + (best.camp ? ` ${campaignLabel(best.camp, today)}` : "") + `</div>`
      + detail
      + `<div class="rec-links">${links.join("")}</div>`
      + `</div>`;
  }).join("");

  return `<div class="recommend">`
    + `<div class="rec-title">持っていないカードなら、このお店でもっとお得</div>`
    + rows
    + (hasAd ? `<div class="rec-note">※「このカードを作る」は広告（アフィリエイト）リンクです。還元率は掲載時点の情報で、条件により変わります。</div>` : "")
    + `</div>`;
}

// おすすめ枠のリンクがクリックされた回数を GA4 で見られるようにする
resultDiv.addEventListener("click", (e) => {
  const a = e.target.closest("a[data-rec]");
  if (!a) return;
  if (RECOMMEND_PREVIEW && a.getAttribute("href") === "#") { e.preventDefault(); return; }
  if (typeof gtag === "function") {
    gtag("event", "recommend_click", { link_type: a.dataset.rec, card_name: a.dataset.card });
  }
});

// --- 店舗ごとの還元率（自分で登録） ---
// 「この店ではこの支払方法が◯%」をユーザーが自分で登録できる。端末の localStorage にだけ保存し、
// 検索結果ではシート・キャンペーン・決済手段ごとの個別設定より優先して表示する。
// 1件 = { id, store, methodId, methodName, rate, comment, scope, baseRate, share, shareState, sentKey, updatedAt }
//  methodId   : methods の id。一覧にない支払方法は "other:<名前>"（methodName に名前）
//  scope      : "store" この店だけ / "rate" この支払方法でシートの値が baseRate% の店すべて
//               （例: Olive の 7% が自分の条件では 20% → 「Olive が 7% の店すべて」を 20% に）
//  share      : 「運営者に共有する」にチェックがあるか
//  shareState : "" 未送信 / "pending" 送信待ち（通信できなかった） / "sent" 送信済み
//  sentKey    : 最後に送った内容。内容を変えて保存し直したときだけ再送する。
const STORE_RATES_KEY = "storeRates";
const OTHER_METHOD = "__other";
const MAX_COMMENT = 200;

// --- 共有（運営者への通知） ---
// 共有にチェックがあると、内容を Googleフォームに送信する。フォームの「新しい回答のメール通知」で運営者に届く。
// フォームを作ったら、action（…/formResponse）と各質問の entry 番号を入れる。action が空のあいだは
// 「運営者に共有する」のチェック欄を出さない（自分用の登録はそのまま使える）。
//  entry 番号の調べ方: フォームの ⋮ →「事前入力した URL を取得」で各欄に適当な値を入れて「リンクを取得」。
//  URL の entry.123456789=… の数字が各質問の番号。
const SHARE_FORM = {
  // Googleフォーム「お得コンパス 還元率情報」（https://forms.gle/AdsATv7qnFUGwbQX8）
  action: "https://docs.google.com/forms/d/e/1FAIpQLSccQnu6vok7rDsEppMJw-36VZ3Y9kf4svjF0UMhHySGEFZniQ/formResponse",
  fields: {
    store: "entry.687730820",    // 店舗名
    method: "entry.1467302211",  // 支払方法
    rate: "entry.66530975",      // 還元率
    comment: "entry.1482936080", // コメント
    current: "entry.1813193749"  // 登録時のアプリの表示
  }
};
const SHARE_ENABLED = Boolean(SHARE_FORM.action);

function loadStoreRates() {
  let list;
  try { list = JSON.parse(localStorage.getItem(STORE_RATES_KEY) || "[]"); } catch (e) { list = []; }
  if (!Array.isArray(list)) return [];
  return list.filter(e => e && typeof e.store === "string" && e.store.trim() && e.methodId && isValidRate(e.rate));
}
function saveStoreRates(list) {
  localStorage.setItem(STORE_RATES_KEY, JSON.stringify(list));
}
// シートの店舗名を変えたときは、ここに「旧店名: 新店名」を書く。
// 自分で登録した還元率（店ごとの登録）は店名で結び付いているので、旧店名のままだと新しい店名の店に反映されない。
// 起動時に旧店名の登録を新店名へ書き換える（同じ店・同じ支払方法の登録が新店名で既にあれば、そちらを残す）。
const STORE_RENAMES = {
  "スギ薬局(スギ)": "スギ薬局" // 2026-12-16
};
function renameStoresInEntries() {
  let list;
  try { list = JSON.parse(localStorage.getItem(STORE_RATES_KEY) || "[]"); } catch (e) { return; }
  if (!Array.isArray(list)) return;
  const renames = new Map(Object.entries(STORE_RENAMES).map(([from, to]) => [normalizeName(from), to]));
  const key = e => normalizeName(e.store) + "\n" + e.methodId;
  const existing = new Set(list.filter(e => e && typeof e.store === "string" && !isRateRule(e)).map(key));
  let changed = false;
  const out = [];
  for (const e of list) {
    const to = e && typeof e.store === "string" && !isRateRule(e) ? renames.get(normalizeName(e.store)) : null;
    if (!to) { out.push(e); continue; }
    changed = true;
    const renamed = { ...e, store: to };
    if (existing.has(key(renamed))) continue; // 新店名での登録を優先する
    existing.add(key(renamed));
    out.push(renamed);
  }
  if (changed) saveStoreRates(out);
}
function isRateRule(e) {
  return e.scope === "rate" && isValidRate(e.baseRate) && e.baseRate > 0;
}
// この店に当てはまる登録（支払方法ごとに1件）。「この店だけ」の登録を、「◯%の店すべて」より優先する。
function entriesForStore(storeName) {
  const n = normalizeName(storeName);
  const all = loadStoreRates();
  const own = all.filter(e => !isRateRule(e) && normalizeName(e.store) === n);
  const record = findStoreRecord(storeName);
  if (record) {
    for (const rule of all.filter(isRateRule)) {
      if (own.some(e => e.methodId === rule.methodId)) continue;
      if (sheetRate(record, rule.methodId) === rule.baseRate) own.push(rule);
    }
  }
  return own;
}
// 「◯%の店すべて」の対象になる店の数
function countStoresWithRate(methodId, rate) {
  return storeData.filter(r => !isCashOnly(r) && sheetRate(r, methodId) === rate).length;
}
function entryTitle(e) {
  return isRateRule(e) ? `${methodDisplayName(e.methodId, e)} が ${e.baseRate}% のお店すべて` : e.store;
}
function methodDisplayName(methodId, entry) {
  if (entry && entry.methodName && String(methodId).startsWith("other:")) return entry.methodName;
  if (isCustomId(methodId)) {
    const c = findCustomMethod(methodId);
    return c ? c.name : (entry && entry.methodName) || "自分で追加した支払方法";
  }
  const m = methods.find(x => x.id === methodId);
  return m ? m.name : methodId;
}
function findStoreRecord(storeName) {
  const n = normalizeName(storeName);
  return storeData.find(r => normalizeName(r["店舗名"] || r["name"]) === n) || null;
}

// 共有で送る内容
function sharePayload(entry) {
  const record = findStoreRecord(entry.store);
  const current = record && !String(entry.methodId).startsWith("other:") ? sheetRate(record, entry.methodId) : null;
  return {
    // 「◯%の店すべて」は店名を入れず、適用範囲だけを書く
    store: isRateRule(entry) ? `${methodDisplayName(entry.methodId, entry)}が${entry.baseRate}%のお店すべてに適用` : entry.store,
    method: methodDisplayName(entry.methodId, entry),
    rate: String(entry.rate),
    comment: entry.comment || "",
    // 数値のみ（%なし）。シートにない店・値がない支払方法は空欄
    current: isRateRule(entry) ? String(entry.baseRate) : current != null ? String(current) : ""
  };
}

// Googleフォームへ送信。成功したら true。
// フォームは別ドメインなので応答の中身は読めない（no-cors）。通信できれば届いたとみなす。
async function sendShare(entry) {
  if (!SHARE_ENABLED) return false;
  const data = sharePayload(entry);
  const body = new URLSearchParams();
  for (const [k, field] of Object.entries(SHARE_FORM.fields)) {
    if (field) body.append(field, data[k]);
  }
  try {
    await fetch(SHARE_FORM.action, { method: "POST", mode: "no-cors", body });
    if (typeof gtag === "function") gtag("event", "store_rate_share", { method_name: data.method });
    return true;
  } catch (e) {
    console.warn("share failed:", e);
    return false;
  }
}

// 共有にチェックがあり、まだ送っていない（または内容が変わった）ものを送る
let sharing = false;
async function flushShares() {
  if (!SHARE_ENABLED || sharing) return;
  sharing = true;
  try {
    const list = loadStoreRates();
    let changed = false;
    for (const e of list) {
      if (!e.share) continue;
      const key = JSON.stringify(sharePayload(e));
      if (e.shareState === "sent" && e.sentKey === key) continue;
      const ok = await sendShare(e);
      e.shareState = ok ? "sent" : "pending";
      if (ok) e.sentKey = key;
      changed = true;
    }
    if (changed) {
      // 送信中に編集・削除されたものを上書きしないよう、送信結果だけを最新の一覧に反映する
      const latest = loadStoreRates();
      for (const e of latest) {
        const done = list.find(x => x.id === e.id);
        if (done && done.updatedAt === e.updatedAt) { e.shareState = done.shareState; e.sentKey = done.sentKey; }
      }
      saveStoreRates(latest);
      renderEntryList();
    }
  } finally {
    sharing = false;
  }
}
window.addEventListener("online", flushShares);

// --- 登録ダイアログ ---
const entryDialog = document.getElementById("entryDialog");
const entryStore = document.getElementById("entryStore");
const entryStoreList = document.getElementById("entryStoreList");
const entryMethod = document.getElementById("entryMethod");
const entryOtherWrap = document.getElementById("entryOtherWrap");
const entryOther = document.getElementById("entryOther");
const entryRate = document.getElementById("entryRate");
const entryComment = document.getElementById("entryComment");
const entryShareWrap = document.getElementById("entryShareWrap");
const entryShare = document.getElementById("entryShare");
const entryDelete = document.getElementById("entryDelete");
const entryScopeWrap = document.getElementById("entryScopeWrap");
const entryCurrent = document.getElementById("entryCurrent");
const entryScopeRateLabel = document.getElementById("entryScopeRateLabel");
const entryStatus = document.getElementById("entryStatus");
let entryEditingId = null;

// 支払方法の選択肢（自分で追加した支払方法も入れるので、開くたびに作り直す）
function buildEntryMethodOptions() {
  const group = (label, list) => list.length
    ? `<optgroup label="${escapeHtml(label)}">` + list.map(m => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.name)}</option>`).join("") + `</optgroup>`
    : "";
  entryMethod.innerHTML = `<option value="">選んでください</option>`
    + group("自分で追加した支払方法", loadCustomMethods())
    + PICK_GROUPS.map(g => group(g.name, methods.filter(m => m.group === g.id))).join("")
    + `<option value="${OTHER_METHOD}">その他（名前を入力）</option>`;
}
buildEntryMethodOptions();
entryComment.maxLength = MAX_COMMENT;
entryShareWrap.classList.toggle("hidden", !SHARE_ENABLED);

entryMethod.addEventListener("change", () => {
  entryOtherWrap.classList.toggle("hidden", entryMethod.value !== OTHER_METHOD);
  updateEntryScope();
});
entryStore.addEventListener("input", () => updateEntryScope());

// 店と支払方法が決まったら、シートの今の還元率と「適用範囲」の選択肢を出す。
// シートに値がない（その店で使えない・一覧にない支払方法）ときは「この店だけ」なので選択肢を出さない。
let entryBaseRate = null;
function updateEntryScope(keepChoice) {
  const record = findStoreRecord(entryStore.value.trim());
  const methodId = entryMethod.value;
  const base = record && methods.some(m => m.id === methodId) ? sheetRate(record, methodId) : null;
  entryBaseRate = base > 0 ? base : null;
  entryScopeWrap.classList.toggle("hidden", entryBaseRate == null);
  if (entryBaseRate == null) { setEntryScope("store"); return; }
  const name = methodDisplayName(methodId);
  const count = countStoresWithRate(methodId, entryBaseRate);
  entryCurrent.textContent = `アプリの表示: ${name} ${entryBaseRate}%`;
  entryScopeRateLabel.textContent = `${name} が ${entryBaseRate}% のお店すべて（${count}店）`;
  if (!keepChoice) setEntryScope("store");
}
function setEntryScope(v) {
  for (const r of document.getElementsByName("entryScope")) r.checked = r.value === v;
}
function getEntryScope() {
  const r = [...document.getElementsByName("entryScope")].find(x => x.checked);
  return r && entryBaseRate != null ? r.value : "store";
}

// entry があれば編集、なければ新規（store を入れておける）
function openEntryDialog(entry, store) {
  entryEditingId = entry ? entry.id : null;
  buildEntryMethodOptions();
  const isOther = entry && String(entry.methodId).startsWith("other:");
  entryStore.value = entry ? entry.store : (store || "");
  entryMethod.value = entry ? (isOther ? OTHER_METHOD : entry.methodId) : "";
  entryOther.value = isOther ? entry.methodName : "";
  entryOtherWrap.classList.toggle("hidden", !isOther);
  entryRate.value = entry ? String(entry.rate) : "";
  entryComment.value = entry ? (entry.comment || "") : "";
  entryShare.checked = entry ? Boolean(entry.share) : false;
  entryDelete.classList.toggle("hidden", !entry);
  entryStatus.textContent = "";
  // 店名の候補（シートの店舗名）
  entryStoreList.innerHTML = [...new Set(storeData.map(r => r["店舗名"] || r["name"]))]
    .map(n => `<option value="${escapeHtml(n)}"></option>`).join("");
  updateEntryScope();
  if (entry && isRateRule(entry)) {
    // 登録したときの基準の値で表示する（シートの値がその後変わっていても）
    entryBaseRate = entry.baseRate;
    entryScopeWrap.classList.remove("hidden");
    const name = methodDisplayName(entry.methodId);
    entryCurrent.textContent = `登録時のアプリの表示: ${name} ${entry.baseRate}%`;
    entryScopeRateLabel.textContent = `${name} が ${entry.baseRate}% のお店すべて（${countStoresWithRate(entry.methodId, entry.baseRate)}店）`;
    setEntryScope("rate");
  }
  overlay.classList.remove("hidden");
  entryDialog.classList.remove("hidden");
  (entryStore.value ? entryMethod : entryStore).focus();
}
function closeEntryDialog() {
  entryEditingId = null;
  overlay.classList.add("hidden");
  entryDialog.classList.add("hidden");
}

document.getElementById("entrySave").addEventListener("click", () => {
  // シートにある店名と表記ゆれだけの違いなら、シートの表記にそろえる
  const typed = entryStore.value.trim();
  const record = findStoreRecord(typed);
  const store = record ? (record["店舗名"] || record["name"]) : typed;
  let methodId = entryMethod.value;
  let methodName = "";
  if (methodId === OTHER_METHOD) {
    methodName = entryOther.value.trim();
    // 一覧にある名前を入力した場合はその決済手段として扱う
    methodId = resolveAnyMethodId(methodName) || (methodName ? "other:" + normalizeText(methodName) : "");
    if (!methodId.startsWith("other:")) methodName = "";
  }
  const rateText = entryRate.value.trim();
  const rate = Number(rateText);
  const comment = entryComment.value.trim().slice(0, MAX_COMMENT);

  const error = !store ? "店舗名を入力してください。"
    : !methodId ? (entryMethod.value === OTHER_METHOD ? "支払方法の名前を入力してください。" : "支払方法を選んでください。")
    : (rateText === "" || !isValidRate(rate)) ? `還元率は0〜${MAX_CUSTOM_RATE}の数値で入力してください。例: 1.5`
    : "";
  if (error) { entryStatus.textContent = error; return; }

  const scope = getEntryScope();
  const baseRate = scope === "rate" ? entryBaseRate : null;
  const list = loadStoreRates();
  const prev = list.find(e => e.id === entryEditingId) || null;
  // 同じ店×支払方法（「◯%の店すべて」なら同じ支払方法×同じ基準値）の登録は1件にまとめる
  const sameTarget = e => e.methodId === methodId && (scope === "rate"
    ? isRateRule(e) && e.baseRate === baseRate
    : !isRateRule(e) && normalizeName(e.store) === normalizeName(store));
  const rest = list.filter(e => e.id !== entryEditingId && !sameTarget(e));
  const entry = {
    id: prev ? prev.id : Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    store, methodId, methodName, rate, comment, scope, baseRate,
    share: SHARE_ENABLED ? entryShare.checked : Boolean(prev && prev.share),
    shareState: prev ? prev.shareState || "" : "",
    sentKey: prev ? prev.sentKey || "" : "",
    updatedAt: Date.now()
  };
  rest.push(entry);
  saveStoreRates(rest);
  closeEntryDialog();
  afterEntriesChanged();
  flushShares();
});
entryDelete.addEventListener("click", () => {
  if (!entryEditingId) return;
  saveStoreRates(loadStoreRates().filter(e => e.id !== entryEditingId));
  closeEntryDialog();
  afterEntriesChanged();
});
document.getElementById("entryClose").addEventListener("click", closeEntryDialog);
overlay.addEventListener("click", closeEntryDialog);

// 登録を変えたら、検索の対象・設定画面の一覧・表示中の検索結果を更新する
function afterEntriesChanged() {
  buildSearchIndex();
  renderEntryList();
  if (!resultDiv.classList.contains("hidden") && resultDiv.querySelector(".entry-open")) doSearch();
}

// --- 設定画面の一覧 ---
// ふだんは一覧を見るだけ。「編集」で編集モードにすると、各行を押して変更・削除でき、「＋ 新しく登録」が出る。
// 「決定」は編集モードを終えて、上の決済手段の「決定」と同じく保存してトップへ戻る。
const entryList = document.getElementById("entryList");
const entryEditBtn = document.getElementById("entryEditBtn");
let entryEditing = false;
function setEntryEditing(on) {
  entryEditing = on;
  entryList.classList.toggle("editing", on);
  entryEditBtn.classList.toggle("active", on);
  entryEditBtn.textContent = on ? "編集中" : "編集";
  renderEntryList();
}
function renderEntryList() {
  const list = loadStoreRates().sort((a, b) =>
    entryTitle(a).localeCompare(entryTitle(b), "ja") || methodDisplayName(a.methodId, a).localeCompare(methodDisplayName(b.methodId, b), "ja"));
  const addRow = entryEditing ? `<button type="button" class="entry-add">＋ 新しく登録</button>` : "";
  if (list.length === 0) {
    entryList.innerHTML = (entryEditing ? "" : `<div class="entry-empty">まだ登録はありません。「編集」から登録できます</div>`) + addRow;
    return;
  }
  entryList.innerHTML = list.map(e => {
    const state = !e.share || !SHARE_ENABLED ? ""
      : e.shareState === "sent" ? `<span class="entry-state">共有済み</span>`
      : `<span class="entry-state pending">共有待ち</span>`;
    return `<button type="button" class="entry-row" data-id="${escapeHtml(e.id)}">`
      + `<span class="entry-main"><span class="entry-store">${escapeHtml(entryTitle(e))}</span>`
      + (isRateRule(e) ? "" : `<span class="entry-method">${escapeHtml(methodDisplayName(e.methodId, e))}</span>`) + state
      + (e.comment ? `<span class="entry-comment">${escapeHtml(e.comment)}</span>` : "")
      + `</span><span class="entry-rate">${e.rate}%</span>`
      + (entryEditing ? `<span class="entry-edit">変更 ›</span>` : "") + `</button>`;
  }).join("") + addRow;
}
entryList.addEventListener("click", (e) => {
  if (!entryEditing) return;
  if (e.target.closest(".entry-add")) { openEntryDialog(null, ""); return; }
  const row = e.target.closest(".entry-row");
  if (!row) return;
  const entry = loadStoreRates().find(x => x.id === row.dataset.id);
  if (entry) openEntryDialog(entry);
});
entryEditBtn.addEventListener("click", () => setEntryEditing(!entryEditing));
document.getElementById("entryDoneBtn").addEventListener("click", () => {
  setEntryEditing(false);
  saveBtn.click();
});

// 検索結果の「このお店の還元率を登録する」
resultDiv.addEventListener("click", (e) => {
  const btn = e.target.closest(".entry-open");
  if (btn) openEntryDialog(null, btn.dataset.store);
});

// initialize: load CSV in background and render defaults
migrateMethods(); // 支払方法の一覧を見直す前の設定を置き換える（1回だけ）
renameStoresInEntries(); // シートで店舗名を変えた店の登録を新しい店名に合わせる
buildSearchIndex(); // シートを読み込む前でも、自分で登録した店は検索できる
useSavedDataFirst(); // 前回のデータがあれば、通信を待たずに検索できる
loadData().then(()=> { console.log("Initial CSV load attempted"); flushShares(); });
loadCampaigns();
renderMethodList();
renderEntryList();
if (localAutoOn()) runLocalDetect(true); // 「現在地の自治体キャンペーン」を解除していなければ自動で反映

const suggestList = document.getElementById("suggestList");
const storeInput = document.getElementById("storeInput");

storeInput.addEventListener("input", () => {
  const v = storeInput.value.trim();
  if (!v || searchIndex.length===0) { suggestList.classList.add("hidden"); return; }

  // 同名の行が複数あっても候補は1つにまとめる
  const names = [...new Set(searchStores(v, SCORE_SUGGEST).map(x => x.name))].slice(0, 10);

  if (names.length === 0) { suggestList.classList.add("hidden"); return; }

  suggestList.innerHTML = names.map(n=>`<div>${escapeHtml(n)}</div>`).join("");
  suggestList.classList.remove("hidden");
});

suggestList.addEventListener("click", (e)=>{
  if(e.target.tagName === "DIV"){
    storeInput.value = e.target.textContent;
    suggestList.classList.add("hidden");
  }
});

// アップデート（設定画面のボタンと、右上メニューの「アップデート」から使う）
// setStatus に進み具合のメッセージを渡す
async function runAppUpdate(setStatus) {
  // オフラインで実行すると保存済みのアプリ本体を消してしまい、起動できなくなる
  if (!navigator.onLine) {
    setStatus("オフラインのためアップデートできません。通信できる場所でお試しください。");
    return;
  }
  setStatus("キャッシュ削除中…");

  try {
    // 1) Service Worker の解除
    if ('serviceWorker' in navigator) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      for (const reg of registrations) {
        await reg.unregister();
      }
    }

    // 2) Caches API の削除（HTML/JS/CSS/CSV などブラウザが保持したもの）
    if ('caches' in window) {
      const cacheNames = await caches.keys();
      for (const cacheName of cacheNames) {
        await caches.delete(cacheName);
      }
    }

    // 3) localStorage 内のユーザー設定を残して不要データのみ削除
    //   例: 「userSettings」「customRates」などは残す
    const keepKeys = ["customRates","myMethods",STORE_RATES_KEY, CUSTOM_METHODS_KEY, METHODS_VERSION_KEY, METHODS_NOTICE_KEY,
      "myMethods_v1", "customRates_v1", STORE_RATES_KEY + "_v1", TRANSFER_BACKUP_KEY, ...Object.values(DATA_CACHE_KEYS)];
    Object.keys(localStorage).forEach(key => {
      if (!keepKeys.includes(key)) {
        localStorage.removeItem(key);
      }
    });

    // 4) アプリ本体をサーバーから取り直し、ブラウザのHTTPキャッシュに残った古い版を置き換える
    //    （Service Worker と Caches API を消しても、HTTPキャッシュは残るため）
    await Promise.all(["./", "./index.html", "./smartpay_app_js.js", "./menu.js", "./sw.js"]
      .map(u => fetch(u, { cache: "reload" }).catch(() => null)));

    // 5) 還元率データを取り直す
    await refreshData();
    // 6) 新しいアプリで開き直す（画面に出ているのは古い版のままなので）
    setStatus(offlineDataDate
      ? "アプリは更新しましたが、還元率データを取得できませんでした。再読み込みします…"
      : "アプリと還元率データを更新しました。再読み込みします…");
    setTimeout(() => location.reload(), offlineDataDate ? 2500 : 800);
  } catch (e) {
    setStatus("エラーが発生しました: " + e);
  }
}
document.getElementById("clearCacheBtn").addEventListener("click", () => {
  const status = document.getElementById("clearStatus");
  runAppUpdate(msg => { status.textContent = msg; });
});

// --- 設定の引き継ぎ（機種変更など） ---
// 設定は端末の localStorage にだけあるので、まとめて1つの「引き継ぎコード」にして別の端末へ移す。
// 送り方は コピー・共有 / QRコード（https://tokucom.jp/#transfer=<コード> を読み取って開く）/ ファイル保存。
// サーバーには何も送らない（#以降はサーバーにも送られない。index.html の先頭で URL から外す）。
// コード = "TC1" + deflate-raw で圧縮した JSON の base64url（圧縮できないブラウザでは "TC0" + 非圧縮）。
// JSON = { v: 1, t: 書き出した時刻, d: { localStorage のキー: 保存されている文字列 } }
// 読み込むと今の設定を置き換える。直前の設定は TRANSFER_BACKUP_KEY に残し、「元に戻す」で戻せる。
const TRANSFER_KEYS = ["myMethods", "customRates", CUSTOM_METHODS_KEY, STORE_RATES_KEY, METHODS_VERSION_KEY, LOCAL_AUTO_KEY];
const TRANSFER_BACKUP_KEY = "settingsBackup";
const TRANSFER_PENDING_KEY = "pendingTransfer"; // index.html の先頭で、リンクのコードを一時保存する
const TRANSFER_QR_MAX = 1500; // これより長いURLはQRが細かくなりすぎて読み取りにくい
const TRANSFER_CODE_RE = /TC[01][A-Za-z0-9_-]{8,}/;

function collectSettings() {
  const d = {};
  for (const k of TRANSFER_KEYS) {
    const v = localStorage.getItem(k);
    if (v != null) d[k] = v;
  }
  return { v: 1, t: Date.now(), d };
}
function bytesToB64url(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function b64urlToBytes(str) {
  const s = atob(str.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
async function pipeBytes(bytes, stream) {
  const res = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await res.arrayBuffer());
}
async function encodeSettings(obj) {
  const raw = new TextEncoder().encode(JSON.stringify(obj));
  if (typeof CompressionStream === "function") {
    try { return "TC1" + bytesToB64url(await pipeBytes(raw, new CompressionStream("deflate-raw"))); } catch (e) { /* 非圧縮で */ }
  }
  return "TC0" + bytesToB64url(raw);
}
// 貼り付けた文章（共有したメッセージやリンクごとでもよい）からコードを取り出して読む。失敗したら Error（message は利用者向け）
async function decodeSettings(text) {
  const m = TRANSFER_CODE_RE.exec(String(text || "").replace(/\s+/g, ""));
  if (!m) throw new Error("引き継ぎコードが見つかりません。前の端末で「書き出す」→「コピー」したものを、そのまま貼り付けてください。");
  const code = m[0];
  let bytes;
  try { bytes = b64urlToBytes(code.slice(3)); } catch (e) { throw new Error("コードが途中で切れているようです。もう一度コピーしてください。"); }
  if (code[2] === "1") {
    if (typeof DecompressionStream !== "function") throw new Error("このブラウザでは読み込めません。ブラウザを最新版にするか、別のブラウザでお試しください。");
    try { bytes = await pipeBytes(bytes, new DecompressionStream("deflate-raw")); } catch (e) { throw new Error("コードが途中で切れているようです。もう一度コピーしてください。"); }
  }
  let obj;
  try { obj = JSON.parse(new TextDecoder().decode(bytes)); } catch (e) { throw new Error("コードが途中で切れているようです。もう一度コピーしてください。"); }
  if (!obj || obj.v !== 1 || !obj.d || typeof obj.d !== "object") throw new Error("トクコムの引き継ぎコードではないようです。");
  // 知っているキーだけを、JSON として読める値だけ使う
  const d = {};
  for (const k of TRANSFER_KEYS) {
    const v = obj.d[k];
    if (typeof v !== "string") continue;
    try { JSON.parse(v); } catch (e) { continue; }
    d[k] = v;
  }
  return { v: 1, t: Number(obj.t) || 0, d };
}
function settingsSummary(obj) {
  const parse = (k, def) => { try { return JSON.parse(obj.d[k] || def); } catch (e) { return JSON.parse(def); } };
  const sel = parse("myMethods", "null");
  const rates = parse("customRates", "{}");
  const customs = parse(CUSTOM_METHODS_KEY, "[]");
  const entries = parse(STORE_RATES_KEY, "[]");
  const n = x => Array.isArray(x) ? x.length : (x && typeof x === "object" ? Object.keys(x).length : 0);
  return {
    methods: Array.isArray(sel) ? sel.length : null, // null = 選んだことがない（初期設定のまま）
    rates: n(rates),
    customs: n(customs),
    entries: n(entries),
    local: obj.d[LOCAL_AUTO_KEY] === "1"
  };
}
function formatDateTime(t) {
  if (!t) return "";
  const d = new Date(t);
  const p = x => String(x).padStart(2, "0");
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
function summaryHtml(obj, title) {
  const s = settingsSummary(obj);
  const items = [
    `持っている決済手段: ${s.methods == null ? "初期設定のまま" : s.methods + "件"}`,
    `基本還元率の設定: ${s.rates}件`,
    `一覧にない支払方法: ${s.customs}件`,
    `店舗ごとの還元率: ${s.entries}件`,
    `現在地の自治体キャンペーン: ${s.local ? "オン" : "オフ"}`
  ];
  return `<div>${escapeHtml(title)}${obj.t ? `（${escapeHtml(formatDateTime(obj.t))}）` : ""}</div><ul>${items.map(x => `<li>${escapeHtml(x)}</li>`).join("")}</ul>`;
}
function transferUrl(code) {
  return location.origin + "/#transfer=" + code;
}
function transferMessage(code) {
  return "トクコムの設定の引き継ぎコードです。新しい端末でトクコムの「設定」→「設定の引き継ぎ」→「読み込む」に、このメッセージをそのまま貼り付けてください（下のリンクを開いても読み込めます）。\n" + transferUrl(code);
}
function trackTransfer(action) {
  if (typeof gtag === "function") gtag("event", "settings_transfer", { action });
}
function openTransferDialog(dlg) {
  overlay.classList.remove("hidden");
  dlg.classList.remove("hidden");
}
function closeTransferDialog(dlg) {
  dlg.classList.add("hidden");
  overlay.classList.add("hidden");
}

// 書き出し
const transferExportDialog = document.getElementById("transferExportDialog");
const transferExportStatus = document.getElementById("transferExportStatus");
const transferQr = document.getElementById("transferQr");
const transferShareBtn = document.getElementById("transferShareBtn");
let transferExportCode = "";
let qrLibPromise = null;
function loadQrLib() {
  if (window.qrcode) return Promise.resolve(window.qrcode);
  if (!qrLibPromise) {
    qrLibPromise = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "./qrcode.js";
      s.onload = () => window.qrcode ? resolve(window.qrcode) : reject(new Error("qrcode"));
      s.onerror = () => { qrLibPromise = null; reject(new Error("qrcode")); };
      document.head.appendChild(s);
    });
  }
  return qrLibPromise;
}
document.getElementById("transferExportBtn").addEventListener("click", async () => {
  const obj = collectSettings();
  transferExportCode = await encodeSettings(obj);
  document.getElementById("transferExportSummary").innerHTML = summaryHtml(obj, "この端末の設定");
  transferExportStatus.textContent = "";
  transferQr.innerHTML = "";
  transferQr.classList.add("hidden");
  transferShareBtn.classList.toggle("hidden", typeof navigator.share !== "function");
  openTransferDialog(transferExportDialog);
});
document.getElementById("transferCopyBtn").addEventListener("click", async () => {
  const text = transferMessage(transferExportCode);
  try {
    await navigator.clipboard.writeText(text);
  } catch (e) {
    // クリップボードが使えない環境では、読み込み欄を使って手でコピーしてもらう
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); } catch (e2) { /* 無視 */ }
    ta.remove();
  }
  transferExportStatus.textContent = "コピーしました。新しい端末に送って、「読み込む」に貼り付けてください。";
  trackTransfer("copy");
});
transferShareBtn.addEventListener("click", async () => {
  try {
    await navigator.share({ text: transferMessage(transferExportCode) });
    trackTransfer("share");
  } catch (e) { /* キャンセル */ }
});
document.getElementById("transferQrBtn").addEventListener("click", async () => {
  const url = transferUrl(transferExportCode);
  transferQr.classList.remove("hidden");
  if (url.length > TRANSFER_QR_MAX) {
    transferQr.innerHTML = `<p class="hint">登録が多いため、QRコードに入りきりません。「コピー」か「ファイルに保存」をお使いください。</p>`;
    return;
  }
  try {
    const qrcode = await loadQrLib();
    const qr = qrcode(0, "L");
    qr.addData(url);
    qr.make();
    // iPhone・iPad では、ホーム画面に追加したアプリと Safari の保存場所が別なので注意を出す
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
    transferQr.innerHTML = `<img alt="設定の引き継ぎ用QRコード" src="${qr.createDataURL(4, 4)}">` +
      (ios ? `<p class="hint">「ホーム画面に追加」したトクコムを新しい iPhone でも使う場合は、読み取ると Safari で開くため、アプリには入りません。アプリの中の「読み込む」でコードを貼り付けてください。</p>` : "");
    trackTransfer("qr");
  } catch (e) {
    transferQr.innerHTML = `<p class="hint">QRコードを表示できませんでした。通信できる場所でもう一度お試しください。</p>`;
  }
});
document.getElementById("transferFileBtn").addEventListener("click", () => {
  const d = new Date();
  const p = x => String(x).padStart(2, "0");
  const name = `tokucom-settings-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}.txt`;
  const blob = new Blob([transferMessage(transferExportCode) + "\n"], { type: "text/plain" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  transferExportStatus.textContent = `「${name}」を保存しました。`;
  trackTransfer("file");
});
document.getElementById("transferExportClose").addEventListener("click", () => closeTransferDialog(transferExportDialog));

// 読み込み
const transferImportDialog = document.getElementById("transferImportDialog");
const transferCode = document.getElementById("transferCode");
const transferImportSummary = document.getElementById("transferImportSummary");
const transferImportStatus = document.getElementById("transferImportStatus");
const transferImportWarn = document.getElementById("transferImportWarn");
const transferImportDo = document.getElementById("transferImportDo");
const transferUndo = document.getElementById("transferUndo");
const transferFile = document.getElementById("transferFile");
let transferParsed = null;
function loadTransferBackup() {
  try {
    const b = JSON.parse(localStorage.getItem(TRANSFER_BACKUP_KEY) || "null");
    return b && b.v === 1 && b.d ? b : null;
  } catch (e) { return null; }
}
function renderTransferUndo() {
  const b = loadTransferBackup();
  transferUndo.classList.toggle("hidden", !b);
  if (b) transferUndo.textContent = `読み込む前の設定に戻す（${formatDateTime(b.t)} に置き換えた設定）`;
}
async function checkTransferCode() {
  transferParsed = null;
  transferImportSummary.classList.add("hidden");
  transferImportWarn.classList.add("hidden");
  transferImportStatus.textContent = "";
  const text = transferCode.value.trim();
  if (!text) return;
  try {
    transferParsed = await decodeSettings(text);
    transferImportSummary.innerHTML = summaryHtml(transferParsed, "読み込む設定");
    transferImportSummary.classList.remove("hidden");
    transferImportWarn.classList.remove("hidden");
  } catch (e) {
    transferImportStatus.textContent = e.message;
  }
}
function openTransferImport(code) {
  transferCode.value = code || "";
  transferFile.value = "";
  renderTransferUndo();
  openTransferDialog(transferImportDialog);
  checkTransferCode();
}
// 設定を置き換えて開き直す（開き直すと、古い版の設定は migrateMethods などが今の形に直す）
function applySettings(obj, backup) {
  if (backup) localStorage.setItem(TRANSFER_BACKUP_KEY, JSON.stringify(backup));
  for (const k of TRANSFER_KEYS) {
    if (obj.d[k] != null) localStorage.setItem(k, obj.d[k]);
    else localStorage.removeItem(k);
  }
  setTimeout(() => location.reload(), 900);
}
document.getElementById("transferImportBtn").addEventListener("click", () => openTransferImport(""));
transferCode.addEventListener("input", checkTransferCode);
document.getElementById("transferPickFile").addEventListener("click", () => transferFile.click());
transferFile.addEventListener("change", async () => {
  const f = transferFile.files && transferFile.files[0];
  if (!f) return;
  transferCode.value = (await f.text()).slice(0, 200000);
  checkTransferCode();
});
transferImportDo.addEventListener("click", async () => {
  if (!transferParsed) await checkTransferCode();
  if (!transferParsed) {
    if (!transferImportStatus.textContent) transferImportStatus.textContent = "引き継ぎコードを貼り付けてください。";
    return;
  }
  const backup = { ...collectSettings(), t: Date.now() };
  applySettings(transferParsed, backup);
  transferImportDo.disabled = true;
  transferImportWarn.classList.add("hidden");
  transferImportSummary.innerHTML = "<div>読み込みました。開き直します…</div>";
  trackTransfer("import");
});
transferUndo.addEventListener("click", () => {
  const b = loadTransferBackup();
  if (!b) return;
  // 戻した後も、もう一度やり直せるように今の設定と入れ替える
  applySettings(b, { ...collectSettings(), t: Date.now() });
  transferImportStatus.textContent = "";
  transferImportWarn.classList.add("hidden");
  transferImportSummary.innerHTML = "<div>読み込む前の設定に戻しました。開き直します…</div>";
  transferImportSummary.classList.remove("hidden");
  trackTransfer("undo");
});
document.getElementById("transferImportClose").addEventListener("click", () => closeTransferDialog(transferImportDialog));
overlay.addEventListener("click", () => {
  closeTransferDialog(transferExportDialog);
  closeTransferDialog(transferImportDialog);
});

// QRコード・リンクから開いたとき（index.html の先頭でコードを一時保存している）
(function () {
  let code = null;
  try {
    code = sessionStorage.getItem(TRANSFER_PENDING_KEY);
    if (code) sessionStorage.removeItem(TRANSFER_PENDING_KEY);
  } catch (e) { /* 無視 */ }
  if (code) openTransferImport(code);
})();

// 右上メニュー（menu.js）から呼ぶ
window.tokucomApp = {
  showSearch() {
    if (!page2.classList.contains("hidden")) saveBtn.click();
    storeInput.focus();
  },
  openSettings() {
    if (page2.classList.contains("hidden")) settingsBtn.click();
    window.scrollTo(0, 0);
  },
  runUpdate: runAppUpdate,
  // 店舗ごとの還元率の登録画面を「運営者に共有する」にチェックを入れた状態で開く
  openShare() {
    openEntryDialog(null, storeInput.value.trim());
    if (SHARE_ENABLED) entryShare.checked = true;
  }
};
