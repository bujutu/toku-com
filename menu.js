// ヘッダー右上の三本線（☰）メニュー。全ページで <header> の直後に読み込む。
// トップ（index.html）では smartpay_app_js.js が window.tokucomApp を用意するので、
// 設定・アップデート・還元率の共有はその場で開く。ほかのページからはトップへ移動してから開く
// （/#settings・/#update・/#share）。
(function () {
  "use strict";
  var header = document.querySelector("header");
  if (!header || document.querySelector(".tc-menu-btn")) return;

  var css = [
    "header{position:relative}",
    ".tc-menu-btn{position:absolute;top:50%;right:8px;transform:translateY(-50%);width:44px;height:44px;margin:0;padding:0;border:0;border-radius:10px;background:transparent;color:#fff;cursor:pointer;display:flex;align-items:center;justify-content:center;-webkit-tap-highlight-color:transparent}",
    ".tc-menu-btn:hover,.tc-menu-btn:focus-visible{background:rgba(255,255,255,.16);outline:none}",
    ".tc-menu-btn svg{width:26px;height:26px;display:block}",
    ".tc-menu-overlay{position:fixed;inset:0;background:rgba(15,23,42,.45);opacity:0;visibility:hidden;transition:opacity .25s,visibility .25s;z-index:2000}",
    ".tc-menu{position:fixed;top:0;right:0;bottom:0;width:min(82vw,320px);background:#fff;color:#111;box-shadow:-8px 0 32px rgba(0,0,0,.18);transform:translateX(100%);visibility:hidden;transition:transform .28s cubic-bezier(.2,.8,.2,1),visibility .28s;z-index:2001;display:flex;flex-direction:column;overflow-y:auto;overscroll-behavior:contain;text-align:left;font-size:15px;line-height:1.4}",
    ".tc-menu-open .tc-menu-overlay{opacity:1;visibility:visible}",
    ".tc-menu-open .tc-menu{transform:none;visibility:visible}",
    ".tc-menu-head{display:flex;align-items:center;justify-content:space-between;height:60px;padding:0 8px 0 20px;border-bottom:1px solid #eef0f3;flex-shrink:0}",
    ".tc-menu-title{font-weight:700;font-size:16px;color:#1366d6}",
    ".tc-menu-close{width:44px;height:44px;margin:0;padding:0;border:0;border-radius:10px;background:transparent;color:#555;cursor:pointer;display:flex;align-items:center;justify-content:center}",
    ".tc-menu-close:hover,.tc-menu-close:focus-visible{background:#f1f3f6;outline:none}",
    ".tc-menu-group{list-style:none;margin:0;padding:8px}",
    ".tc-menu-group+.tc-menu-group{border-top:1px solid #eef0f3}",
    ".tc-menu-item{display:flex;align-items:center;gap:14px;width:100%;margin:0;padding:12px;border:0;border-radius:10px;background:transparent;color:#111;font:inherit;text-align:left;text-decoration:none;cursor:pointer;box-sizing:border-box}",
    ".tc-menu-item:hover,.tc-menu-item:focus-visible{background:#eef4fd;outline:none}",
    ".tc-menu-item.current{background:#eef4fd}",
    ".tc-menu-icon{flex-shrink:0;width:36px;height:36px;border-radius:10px;background:#eef4fd;color:#1366d6;display:flex;align-items:center;justify-content:center}",
    ".tc-menu-icon svg{width:20px;height:20px}",
    ".tc-menu-icon.sub{background:#f1f3f6;color:#555}",
    ".tc-menu-text{display:flex;flex-direction:column;min-width:0}",
    ".tc-menu-label{font-weight:600}",
    ".tc-menu-desc{font-size:12px;color:#6b7280;margin-top:1px}",
    ".tc-menu-status{font-size:12px;color:#2e7d32;padding:0 12px 6px 62px;min-height:0}",
    ".tc-menu-status:empty{display:none}",
    "body.tc-menu-lock{overflow:hidden}",
    // 下へスクロール中はヘッダーを隠し、少し上に戻すと画面上部に出す（下の autoHideHeader）。
    // z-index はトップの設定ダイアログ（.overlay 900 / .dialog 1000）より下。
    "header.tc-autohide{position:sticky;top:0;z-index:800;transition:transform .25s ease,box-shadow .25s ease}",
    "header.tc-header-hidden{transform:translateY(-100%)}",
    "header.tc-header-float{box-shadow:0 2px 8px rgba(0,0,0,.18)}",
    // 目次などで見出しに飛んだとき、ヘッダーに隠れないように
    "h2[id],h3[id],h4[id]{scroll-margin-top:72px}",
    "@media (prefers-reduced-motion:reduce){.tc-menu,.tc-menu-overlay,header.tc-autohide{transition:none}}"
  ].join("\n");
  var style = document.createElement("style");
  style.textContent = css;
  document.head.appendChild(style);

  function svg(d) {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + "</svg>";
  }
  var ICON = {
    menu: svg('<path d="M4 7h16M4 12h16M4 17h16"/>'),
    close: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
    home: svg('<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>'),
    settings: svg('<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>'),
    articles: svg('<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 12h7M9 16h7"/>'),
    howto: svg('<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5V14M12 17.5v.01"/>'),
    backup: svg('<path d="M12 3v11M7.5 9.5L12 14l4.5-4.5"/><path d="M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/>'),
    update: svg('<path d="M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5"/>'),
    share: svg('<circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="M8.2 10.8l7.6-4.4M8.2 13.2l7.6 4.4"/>')
  };

  // 1つ目: ページ移動、2つ目: 操作
  var GROUPS = [
    [
      { key: "home", href: "/", label: "トクコム", desc: "トップ・お店の検索" },
      { key: "settings", action: "settings", label: "設定", desc: "持っている決済手段・店舗ごとの還元率" },
      { key: "backup", href: "/backup.html", label: "バックアップ", desc: "設定の書き出し・読み込み（機種変更）" },
      { key: "articles", href: "/articles/", label: "記事一覧" },
      { key: "howto", href: "/how-to.html", label: "使い方" }
    ],
    [
      { key: "update", action: "update", label: "アップデート", desc: "トクコムと還元率データを最新にする", sub: true },
      { key: "share", action: "share", label: "還元率を共有する", desc: "知っている還元率を運営者に送る", sub: true }
    ]
  ];

  var path = location.pathname.replace(/index\.html$/, "");
  function itemHtml(it) {
    var current = it.href && it.href === path;
    var inner =
      '<span class="tc-menu-icon' + (it.sub ? " sub" : "") + '">' + ICON[it.key] + "</span>" +
      '<span class="tc-menu-text"><span class="tc-menu-label">' + it.label + "</span>" +
      (it.desc ? '<span class="tc-menu-desc">' + it.desc + "</span>" : "") + "</span>";
    var tag = it.href
      ? '<a class="tc-menu-item' + (current ? " current" : "") + '" href="' + it.href + '"' + (current ? ' aria-current="page"' : "") + ">" + inner + "</a>"
      : '<button type="button" class="tc-menu-item" data-action="' + it.action + '">' + inner + "</button>";
    return "<li>" + tag + (it.action === "update" ? '<div class="tc-menu-status" role="status"></div>' : "") + "</li>";
  }

  var btn = document.createElement("button");
  btn.type = "button";
  btn.className = "tc-menu-btn";
  btn.setAttribute("aria-label", "メニューを開く");
  btn.setAttribute("aria-expanded", "false");
  btn.setAttribute("aria-controls", "tcMenu");
  btn.innerHTML = ICON.menu;
  header.appendChild(btn);

  var root = document.createElement("div");
  root.className = "tc-menu-root";
  root.innerHTML =
    '<div class="tc-menu-overlay"></div>' +
    '<nav id="tcMenu" class="tc-menu" aria-label="メニュー" aria-hidden="true">' +
    '<div class="tc-menu-head"><span class="tc-menu-title">メニュー</span>' +
    '<button type="button" class="tc-menu-close" aria-label="メニューを閉じる">' + ICON.close + "</button></div>" +
    GROUPS.map(function (g) { return '<ul class="tc-menu-group">' + g.map(itemHtml).join("") + "</ul>"; }).join("") +
    "</nav>";

  var overlay = root.querySelector(".tc-menu-overlay");
  var drawer = root.querySelector(".tc-menu");
  var statusEl = root.querySelector(".tc-menu-status");

  function isOpen() { return document.documentElement.classList.contains("tc-menu-open"); }
  function open() {
    document.documentElement.classList.add("tc-menu-open");
    document.body.classList.add("tc-menu-lock");
    btn.setAttribute("aria-expanded", "true");
    drawer.setAttribute("aria-hidden", "false");
    var first = drawer.querySelector(".tc-menu-close");
    setTimeout(function () { first.focus(); }, 50);
  }
  function close(restoreFocus) {
    document.documentElement.classList.remove("tc-menu-open");
    document.body.classList.remove("tc-menu-lock");
    btn.setAttribute("aria-expanded", "false");
    drawer.setAttribute("aria-hidden", "true");
    if (restoreFocus !== false) btn.focus();
  }

  btn.addEventListener("click", function () { isOpen() ? close() : open(); });
  overlay.addEventListener("click", function () { close(); });
  root.querySelector(".tc-menu-close").addEventListener("click", function () { close(); });
  document.addEventListener("keydown", function (e) {
    if (!isOpen()) return;
    if (e.key === "Escape") { e.preventDefault(); close(); return; }
    if (e.key === "Tab") {
      // メニューの中だけでフォーカスを回す
      var f = drawer.querySelectorAll("a,button");
      var a = f[0], z = f[f.length - 1];
      if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); }
      else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
    }
  });

  function app() { return window.tokucomApp; }
  function runAction(name) {
    var a = app();
    if (!a) { location.href = "/#" + name; return; }
    if (name === "settings") { close(false); a.openSettings(); }
    else if (name === "share") { close(false); a.openShare(); }
    else if (name === "update") {
      a.runUpdate(function (msg) { statusEl.textContent = msg; });
    }
  }
  drawer.addEventListener("click", function (e) {
    var b = e.target.closest("[data-action]");
    if (b) { runAction(b.getAttribute("data-action")); return; }
    var link = e.target.closest("a.tc-menu-item");
    if (link && link.classList.contains("current")) {
      // 今いるページ: トップなら検索画面に戻す
      e.preventDefault();
      close(false);
      if (app() && app().showSearch) app().showSearch();
    }
  });

  function start() {
    document.body.appendChild(root);
    // ほかのページから来たとき（/#settings など）
    var m = /^#(settings|update|share)$/.exec(location.hash);
    if (m && app()) {
      history.replaceState(null, "", location.pathname + location.search);
      if (m[1] === "update") open();
      runAction(m[1]);
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();

  // 下へスクロール中はヘッダーを隠し、少し上に戻したら表示する（どこからでも☰に届くように）
  (function autoHideHeader() {
    header.classList.add("tc-autohide");
    var lastY = window.scrollY, ticking = false;
    function update() {
      ticking = false;
      var y = window.scrollY;
      if (isOpen()) { lastY = y; return; }
      if (y <= header.offsetHeight) {
        header.classList.remove("tc-header-hidden", "tc-header-float");
      } else if (y > lastY + 6) {
        header.classList.add("tc-header-hidden", "tc-header-float");
      } else if (y < lastY - 6) {
        header.classList.remove("tc-header-hidden");
        header.classList.add("tc-header-float");
      } else {
        return; // 小さな揺れは無視（lastY も据え置き）
      }
      lastY = y;
    }
    window.addEventListener("scroll", function () {
      if (!ticking) { ticking = true; requestAnimationFrame(update); }
    }, { passive: true });
  })();
})();
