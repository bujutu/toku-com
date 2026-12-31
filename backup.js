// バックアップ（設定の書き出し・読み込み）ページ（backup.html）
// 設定は端末の localStorage にだけあるので、まとめて1つの「バックアップコード」にして別の端末へ移したり、保存したりする。
// 送り方は コピー・共有 / QRコード（https://tokucom.jp/backup.html#transfer=<コード> を読み取って開く）/ ファイル保存。
// サーバーには何も送らない（#以降はサーバーにも送られない。backup.html・index.html の先頭で URL から外す）。
// コード = "TC1" + deflate-raw で圧縮した JSON の base64url（圧縮できないブラウザでは "TC0" + 非圧縮）。
// JSON = { v: 1, t: 書き出した時刻, d: { localStorage のキー: 保存されている文字列 } }
// 読み込むと今の設定を置き換えてトップへ戻る（古い版の設定は、トップの migrateMethods などが今の形に直す）。
// 直前の設定は BACKUP_PREV_KEY に残し、「読み込む前の設定に戻す」で戻せる。
// 設定のキーを増やしたときは BACKUP_KEYS にも足すこと（smartpay_app_js.js のキー名と同じ）。
(function () {
  "use strict";
  const BACKUP_KEYS = ["myMethods", "customRates", "customMethods", "storeRates", "methodsVersion", "localCampaignAuto"];
  const BACKUP_PREV_KEY = "settingsBackup"; // smartpay_app_js.js のアップデートでも消さない
  const PENDING_KEY = "pendingTransfer"; // ページ先頭で、リンクのコードを一時保存する
  const QR_MAX = 1500; // これより長いURLはQRが細かくなりすぎて読み取りにくい
  const CODE_RE = /TC[01][A-Za-z0-9_-]{8,}/;
  const MAX_INPUT = 300000;   // 貼り付け・ファイルから読む文字数の上限
  const MAX_JSON = 1000000;   // 展開後の大きさの上限（バイト）
  const MAX_ITEMS = 1000;     // 1つの設定に入れる件数の上限
  const $ = id => document.getElementById(id);

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  function collectSettings() {
    const d = {};
    for (const k of BACKUP_KEYS) {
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
  // limit を超えたら途中でやめて Error（展開すると巨大になる細工したコードで固まらないように）
  async function pipeBytes(bytes, stream, limit) {
    const reader = new Blob([bytes]).stream().pipeThrough(stream).getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (limit && total > limit) { reader.cancel().catch(() => {}); throw new Error("too large"); }
      chunks.push(value);
    }
    const out = new Uint8Array(total);
    let pos = 0;
    for (const c of chunks) { out.set(c, pos); pos += c.length; }
    return out;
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
    text = String(text || "");
    if (text.length > MAX_INPUT) throw new Error("コードが長すぎます。トクコムで書き出したコードを貼り付けてください。");
    const m = CODE_RE.exec(text.replace(/\s+/g, ""));
    if (!m) throw new Error("バックアップコードが見つかりません。前の端末で「コピー」したものを、そのまま貼り付けてください。");
    const code = m[0];
    const broken = "コードが途中で切れているようです。もう一度コピーしてください。";
    let bytes;
    try { bytes = b64urlToBytes(code.slice(3)); } catch (e) { throw new Error(broken); }
    if (code[2] === "1") {
      if (typeof DecompressionStream !== "function") throw new Error("このブラウザでは読み込めません。ブラウザを最新版にするか、別のブラウザでお試しください。");
      try { bytes = await pipeBytes(bytes, new DecompressionStream("deflate-raw"), MAX_JSON); } catch (e) { throw new Error(broken); }
    }
    if (bytes.length > MAX_JSON) throw new Error(broken);
    let obj;
    try { obj = JSON.parse(new TextDecoder().decode(bytes)); } catch (e) { throw new Error(broken); }
    if (!obj || obj.v !== 1 || !obj.d || typeof obj.d !== "object") throw new Error("トクコムのバックアップコードではないようです。");
    return { v: 1, t: Number(obj.t) || 0, d: sanitizeSettings(obj.d) };
  }

  // --- 読み込む内容の検査 ---
  // コードは誰でも作れるので、中身を信用しない。知っているキーだけを、決まった形の値だけ残し、
  // 形の合わない項目は捨てる（アプリ側も表示のときにエスケープしているが、ここでも形をそろえておく）。
  const isRate = n => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 100;
  const str = (v, max) => typeof v === "string" ? v.slice(0, max) : "";
  const ID_RE = /^[\w.:\-]{1,80}$/;
  function parseJson(v) {
    if (typeof v !== "string") return undefined;
    try { return JSON.parse(v); } catch (e) { return undefined; }
  }
  function cleanMyMethods(v) {
    if (!Array.isArray(v)) return undefined;
    return [...new Set(v.filter(x => typeof x === "string" && ID_RE.test(x)))].slice(0, MAX_ITEMS);
  }
  function cleanCustomRates(v) {
    if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
    const out = {};
    for (const [k, r] of Object.entries(v).slice(0, MAX_ITEMS)) {
      if (ID_RE.test(k) && k !== "__proto__" && isRate(r)) out[k] = r;
    }
    return out;
  }
  function cleanCustomMethods(v) {
    if (!Array.isArray(v)) return undefined;
    return v.filter(m => m && typeof m === "object" && typeof m.id === "string" && /^custom:[\w]{1,40}$/.test(m.id)
        && typeof m.name === "string" && m.name.trim() && isRate(m.rate))
      .slice(0, MAX_ITEMS)
      .map(m => ({ id: m.id, name: str(m.name, 30), rate: m.rate }));
  }
  function cleanStoreRates(v) {
    if (!Array.isArray(v)) return undefined;
    return v.filter(e => e && typeof e === "object" && typeof e.store === "string" && e.store.trim()
        && typeof e.methodId === "string" && e.methodId && isRate(e.rate))
      .slice(0, MAX_ITEMS)
      .map(e => {
        const sent = e.share === true && e.shareState === "sent";
        return {
          id: typeof e.id === "string" && ID_RE.test(e.id) ? e.id : ("imp" + Math.random().toString(36).slice(2, 10)),
          store: str(e.store, 100),
          methodId: str(e.methodId, 120),
          methodName: str(e.methodName, 30),
          rate: e.rate,
          comment: str(e.comment, 200),
          scope: e.scope === "rate" ? "rate" : "store",
          baseRate: isRate(e.baseRate) ? e.baseRate : null,
          // 送信待ちの共有は、読み込んだ端末から自動で送られないように取り消す（送信済みの印だけ残す）
          share: sent,
          shareState: sent ? "sent" : "",
          sentKey: sent ? str(e.sentKey, 2000) : "",
          updatedAt: Number.isFinite(e.updatedAt) ? e.updatedAt : Date.now()
        };
      });
  }
  function sanitizeSettings(raw) {
    const d = {};
    const put = (k, val) => { if (val !== undefined) d[k] = JSON.stringify(val); };
    put("myMethods", cleanMyMethods(parseJson(raw.myMethods)));
    put("customRates", cleanCustomRates(parseJson(raw.customRates)));
    put("customMethods", cleanCustomMethods(parseJson(raw.customMethods)));
    put("storeRates", cleanStoreRates(parseJson(raw.storeRates)));
    const ver = parseJson(raw.methodsVersion);
    if (Number.isInteger(ver) && ver >= 0 && ver < 1000) d.methodsVersion = String(ver);
    if (raw.localCampaignAuto === "1") d.localCampaignAuto = "1";
    return d;
  }
  function formatDateTime(t) {
    if (!t) return "";
    const d = new Date(t);
    const p = x => String(x).padStart(2, "0");
    return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }
  function summaryHtml(obj, title) {
    const parse = (k, def) => { try { return JSON.parse(obj.d[k] || def); } catch (e) { return JSON.parse(def); } };
    const n = x => Array.isArray(x) ? x.length : (x && typeof x === "object" ? Object.keys(x).length : 0);
    const sel = parse("myMethods", "null");
    const items = [
      `持っている決済手段: ${Array.isArray(sel) ? sel.length + "件" : "初期設定のまま"}`,
      `基本還元率の設定: ${n(parse("customRates", "{}"))}件`,
      `一覧にない支払方法: ${n(parse("customMethods", "[]"))}件`,
      `店舗ごとの還元率: ${n(parse("storeRates", "[]"))}件`,
      `現在地の自治体キャンペーン: ${obj.d.localCampaignAuto === "1" ? "オン" : "オフ"}`
    ];
    return `<div>${escapeHtml(title)}${obj.t ? `（${escapeHtml(formatDateTime(obj.t))}）` : ""}</div><ul>${items.map(x => `<li>${escapeHtml(x)}</li>`).join("")}</ul>`;
  }
  function backupUrl(code) {
    return location.origin + "/backup.html#transfer=" + code;
  }
  function backupMessage(code) {
    return "トクコムの設定のバックアップコードです。新しい端末でトクコムのメニュー（☰）→「バックアップ」の「読み込む」に、このメッセージをそのまま貼り付けてください（下のリンクを開いても読み込めます）。\n" + backupUrl(code);
  }
  function track(action) {
    if (typeof gtag === "function") gtag("event", "settings_transfer", { action });
  }

  // --- 書き出し ---
  const exportStatus = $("exportStatus");
  const qrBox = $("exportQr");
  const shareBtn = $("exportShareBtn");
  let exportCode = "";
  // 開いたとき・別のタブで設定を変えて戻ってきたときに作り直す
  async function refreshExport() {
    const obj = collectSettings();
    exportCode = await encodeSettings(obj);
    $("exportSummary").innerHTML = summaryHtml(obj, "この端末の設定");
    if (!qrBox.classList.contains("hidden")) showQr();
  }
  shareBtn.classList.toggle("hidden", typeof navigator.share !== "function");

  $("exportCopyBtn").addEventListener("click", async () => {
    const text = backupMessage(exportCode);
    try {
      await navigator.clipboard.writeText(text);
    } catch (e) {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); } catch (e2) { /* 無視 */ }
      ta.remove();
    }
    exportStatus.textContent = "コピーしました。新しい端末に送って、「読み込む」に貼り付けてください。";
    track("copy");
  });
  shareBtn.addEventListener("click", async () => {
    try {
      await navigator.share({ text: backupMessage(exportCode) });
      track("share");
    } catch (e) { /* キャンセル */ }
  });

  let qrLibPromise = null;
  function loadQrLib() {
    if (window.qrcode) return Promise.resolve(window.qrcode);
    if (!qrLibPromise) {
      qrLibPromise = new Promise((resolve, reject) => {
        const s = document.createElement("script");
        s.src = "/qrcode.js";
        s.onload = () => window.qrcode ? resolve(window.qrcode) : reject(new Error("qrcode"));
        s.onerror = () => { qrLibPromise = null; reject(new Error("qrcode")); };
        document.head.appendChild(s);
      });
    }
    return qrLibPromise;
  }
  async function showQr() {
    const url = backupUrl(exportCode);
    qrBox.classList.remove("hidden");
    if (url.length > QR_MAX) {
      qrBox.innerHTML = `<p class="hint">登録が多いため、QRコードに入りきりません。「コピー」か「ファイルに保存」をお使いください。</p>`;
      return;
    }
    try {
      const qrcode = await loadQrLib();
      const qr = qrcode(0, "L");
      qr.addData(url);
      qr.make();
      // iPhone・iPad では、ホーム画面に追加したアプリと Safari の保存場所が別なので注意を出す
      const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
      qrBox.innerHTML = `<img alt="バックアップ用QRコード" src="${qr.createDataURL(4, 4)}">` +
        (ios ? `<p class="hint">「ホーム画面に追加」したトクコムを新しい iPhone でも使う場合は、読み取ると Safari で開くため、ホーム画面のトクコムには入りません。ホーム画面から開いて「読み込む」でコードを貼り付けてください。</p>` : "");
    } catch (e) {
      qrBox.innerHTML = `<p class="hint">QRコードを表示できませんでした。通信できる場所でもう一度お試しください。</p>`;
    }
  }
  $("exportQrBtn").addEventListener("click", () => { showQr(); track("qr"); });
  $("exportFileBtn").addEventListener("click", () => {
    const d = new Date();
    const p = x => String(x).padStart(2, "0");
    const name = `tokucom-backup-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}.txt`;
    const blob = new Blob([backupMessage(exportCode) + "\n"], { type: "text/plain" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    exportStatus.textContent = `「${name}」を保存しました。`;
    track("file");
  });

  // --- 読み込み ---
  const codeInput = $("importCode");
  const importSummary = $("importSummary");
  const importWarn = $("importWarn");
  const importStatus = $("importStatus");
  const importDo = $("importDo");
  const undoBtn = $("importUndo");
  const fileInput = $("importFile");
  let parsed = null;
  function loadPrev() {
    try {
      const b = JSON.parse(localStorage.getItem(BACKUP_PREV_KEY) || "null");
      return b && b.v === 1 && b.d ? b : null;
    } catch (e) { return null; }
  }
  function renderUndo() {
    const b = loadPrev();
    undoBtn.classList.toggle("hidden", !b);
    if (b) undoBtn.textContent = `読み込む前の設定に戻す（${formatDateTime(b.t)} に置き換えた設定）`;
  }
  async function checkCode() {
    parsed = null;
    importSummary.classList.add("hidden");
    importWarn.classList.add("hidden");
    importStatus.textContent = "";
    const text = codeInput.value.trim();
    if (!text) return;
    try {
      parsed = await decodeSettings(text);
      importSummary.innerHTML = summaryHtml(parsed, "読み込む設定");
      importSummary.classList.remove("hidden");
      importWarn.classList.remove("hidden");
    } catch (e) {
      importStatus.textContent = e.message;
    }
  }
  // 設定を置き換えてトップへ戻る
  function applySettings(obj, message) {
    const current = collectSettings();
    try {
      localStorage.setItem(BACKUP_PREV_KEY, JSON.stringify(current));
      for (const k of BACKUP_KEYS) {
        if (obj.d[k] != null) localStorage.setItem(k, obj.d[k]);
        else localStorage.removeItem(k);
      }
    } catch (e) {
      // 保存できる容量を超えたときなど。途中まで書き換わらないよう、元の設定に戻す
      for (const k of BACKUP_KEYS) {
        try {
          if (current.d[k] != null) localStorage.setItem(k, current.d[k]);
          else localStorage.removeItem(k);
        } catch (e2) { /* 無視 */ }
      }
      importStatus.textContent = "この端末に保存できませんでした。設定は変えていません。";
      return false;
    }
    importDo.disabled = true;
    undoBtn.disabled = true;
    importWarn.classList.add("hidden");
    importStatus.textContent = "";
    importSummary.innerHTML = `<div>${escapeHtml(message)}</div>`;
    importSummary.classList.remove("hidden");
    setTimeout(() => { location.href = "/"; }, 1200);
    return true;
  }
  codeInput.addEventListener("input", checkCode);
  $("importPickFile").addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", async () => {
    const f = fileInput.files && fileInput.files[0];
    if (!f) return;
    if (f.size > MAX_INPUT * 4) { importStatus.textContent = "ファイルが大きすぎます。トクコムで保存したファイルを選んでください。"; return; }
    codeInput.value = (await f.text()).slice(0, MAX_INPUT);
    checkCode();
  });
  importDo.addEventListener("click", async () => {
    if (!parsed) await checkCode();
    if (!parsed) {
      if (!importStatus.textContent) importStatus.textContent = "バックアップコードを貼り付けてください。";
      return;
    }
    if (applySettings(parsed, "読み込みました。トップに戻ります…")) track("import");
  });
  undoBtn.addEventListener("click", () => {
    const b = loadPrev();
    if (!b) return;
    // 戻した後も、もう一度やり直せるように今の設定と入れ替える
    if (applySettings({ ...b, d: sanitizeSettings(b.d) }, "読み込む前の設定に戻しました。トップに戻ります…")) track("undo");
  });

  // QRコード・リンクから開いたとき（ページ先頭でコードを一時保存している）
  let pending = null;
  try {
    pending = sessionStorage.getItem(PENDING_KEY);
    if (pending) sessionStorage.removeItem(PENDING_KEY);
  } catch (e) { /* 無視 */ }
  if (pending) {
    codeInput.value = pending;
    $("importSection").scrollIntoView();
  }
  refreshExport();
  renderUndo();
  checkCode();
  window.addEventListener("pageshow", e => { if (e.persisted) { refreshExport(); renderUndo(); } });
})();
