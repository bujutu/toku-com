"""
スマホ決済 × 自治体キャンペーンを集めて、2つのファイルを作る。

対象（どれも公式の一覧から取る。取得は1日1回）
  - PayPay   : https://paypay.ne.jp/event/support-local/（一覧ページ＋各詳細ページ）
  - d払い    : 「街のお店を応援」ページが読む jichitai.json（＋各詳細ページで付与上限）
  - au PAY   : 「あなたの街のau PAY キャンペーン」ページ（＋各詳細ページ）
  - 楽天ペイ : 楽天ペイのキャンペーン一覧 JSON から「◯◯市の対象店舗にて最大◯％還元」の題名で拾う
メルペイ・ゆうちょPay などは公式の一覧がないので、キャンペーンシートの「自治体」列で手入力する。

1. _posts/2026-12-06-jichitai-campaigns.md
   一覧記事（https://tokucom.jp/articles/jichitai-campaigns/）。
   PayPay だけだったころの /articles/paypay-jichitai-campaigns/ からは redirect_from で転送する。
   キャンペーンの中身が変わったときだけ書き換える（更新日時だけの変更ではコミットしない）。
2. data/jichitai-campaigns.json
   アプリの「現在地の自治体キャンペーンを表示」が読むデータ。
   %で戻ってくるポイント還元キャンペーンだけを入れる（商品券・家電購入・マイナポイント・抽選の+100%などは除く）。

どれかの取得に失敗したとき（サイトに届かない・ページの作りが変わった）は、その決済手段だけ前回のデータを使い続ける。

もとは bujutu.github.io（ブログ）で動いていたものを 2026-12-06 に移した。
GitHub Actions（.github/workflows/update-jichitai-campaigns.yml）が毎日実行する。
"""
import json
import os
import re
import ssl
from datetime import date, datetime, timedelta, timezone

import requests
from requests.adapters import HTTPAdapter
from bs4 import BeautifulSoup
from jinja2 import Template

BASE_URL = "https://paypay.ne.jp/event/support-local/"
DPAY_PAGE_URL = "https://service.smt.docomo.ne.jp/keitai_payment/campaign/dpay_ouen/"
DPAY_JSON_URL = DPAY_PAGE_URL + "js/jichitai.json"
AUPAY_URL = "https://media.aupay.wallet.auone.jp/dominant/"
RAKUTEN_PAGE_URL = "https://pay.rakuten.co.jp/campaign/"
RAKUTEN_JSON_URL = "https://common-service.payment.rakuten.co.jp/ptcms/campaign-medias/common-campaign-list.json"

# 決済手段の並び順と、一覧記事に出す公式一覧ページ
SOURCES = [
    ("PayPay", BASE_URL),
    ("d払い", DPAY_PAGE_URL),
    ("au PAY", AUPAY_URL),
    ("楽天ペイ", RAKUTEN_PAGE_URL),
]
METHOD_ORDER = [m for m, _ in SOURCES]

PREFS = ("北海道 青森県 岩手県 宮城県 秋田県 山形県 福島県 茨城県 栃木県 群馬県 埼玉県 千葉県 東京都 神奈川県 "
         "新潟県 富山県 石川県 福井県 山梨県 長野県 岐阜県 静岡県 愛知県 三重県 滋賀県 京都府 大阪府 兵庫県 奈良県 "
         "和歌山県 鳥取県 島根県 岡山県 広島県 山口県 徳島県 香川県 愛媛県 高知県 福岡県 佐賀県 長崎県 熊本県 "
         "大分県 宮崎県 鹿児島県 沖縄県").split()
PREF_RE = "(" + "|".join(PREFS) + ")"

# 還元率がこれより高いもの（商店街イベントの「抽選で最大+100%」など）はアプリに出さない
MAX_RATE = 50

# 全店舗が対象と、自治体の公式ページで確認できたキャンペーン（手で書く）。
# ここに書いたものだけ、アプリが還元率の順位に反映する。書いていないものは「対象店なら最大◯%」の案内だけになる。
#
# 自動では判定しない。決済会社の告知はどれも「指定する加盟店」としか書いておらず、
# 同じ書き方でもスーパーやドラッグストアが対象外のことがあるため（例: 石岡市 2027年1月）。
# 大手と中小で還元率が違うもの（最大20%・大手は10% など）も、最大の率が全店舗に当てはまらないので書かない。
#
# start は回を区別するためのもの（次の回は条件が変わることがあるので、毎回確認して足す）。
# scope: "all" = コンビニを含む全店舗 / "all_except_convenience" = コンビニ以外の全店舗
# 書き方:
#   {"pref": "◯◯県", "city": "◯◯市", "start": "2027-04-01", "scope": "all_except_convenience",
#    "source": "https://（全店舗が対象と書いてある公式ページ）"},
ALL_STORE_CAMPAIGNS = [
]
SCOPE_TEXT = {"all": "全店舗", "all_except_convenience": "コンビニ以外の全店舗"}

POST_PATH = "_posts/2026-12-06-jichitai-campaigns.md"
TEMPLATE_PATH = "scripts/template_jichitai_post.md.j2"
JSON_PATH = "data/jichitai-campaigns.json"

JST = timezone(timedelta(hours=9))
HEADERS = {"User-Agent": "Mozilla/5.0 (compatible; bujutu-campaign-bot)"}


def page_text(html):
    soup = BeautifulSoup(html, "html.parser")
    for tag in soup(["script", "style", "noscript"]):
        tag.decompose()
    text = soup.get_text(" ")
    return re.sub(r"\s+", " ", text)


def campaign_section(text, pref, city):
    """
    お知らせページ（/notice/…）は複数の自治体をまとめて載せることがあるので、
    「＜秋田県秋田市「…」概要＞」から次の「＜」までをその自治体の説明として切り出す。
    見つからなければ全文を返す。
    """
    for key in (f"＜{pref}{city}", f"{pref}{city}「"):
        i = text.find(key)
        if i >= 0:
            j = text.find("＜", i + 1)
            return text[i:j if j > 0 else len(text)]
    return text


def extract_rate(text):
    """
    還元率（％）を数値で返す。見つからなければ None。
    「最大20％」があればそれを優先し、なければ「10％付与」「20％還元」「30％戻ってくる」を探す。
    """
    t = text.replace("%", "％")
    patterns = (
        r"最大\s*(\d+(?:\.\d+)?)\s*％",
        r"(\d+(?:\.\d+)?)\s*％\s*(?:の\s*PayPayポイント\s*が?\s*)?(?:付与|還元|戻)",
    )
    for pattern in patterns:
        for m in re.finditer(pattern, t):
            rate = float(m.group(1))
            # 「付与率は最大66.5％」のような共通の注意書きを拾わないよう、現実的な範囲だけ採用する
            if 0 < rate <= 50:
                return rate
    return None


def extract_limit(text):
    """
    付与上限を短い文字列で返す（見つからなければ空文字）。
    イベントページ: 「付与上限 1,000ポイント／回・4,000ポイント／期間」「2,000ポイント／回および期間」
    お知らせページ: 「1回あたりの付与上限：6,000ポイント」「期間あたりの付与上限：6,000ポイント」
    """
    m = re.search(
        r"付与上限[］\]]?\s*(?:※\d+\s*)?([\d,]+ポイント／[回期間月日]+"
        r"(?:(?:・|および)(?:[\d,]+ポイント／)?[回期間月日]+)*)", text)
    if m:
        return m.group(1)
    parts = []
    for label, pattern in (
        ("回", r"1回(?:あたり|当たり)の付与上限\s*[：:]?\s*([\d,]+)\s*ポイント"),
        ("期間", r"期間(?:あたり|当たり|中)の付与上限\s*[：:]?\s*([\d,]+)\s*ポイント"),
    ):
        mm = re.search(pattern, text)
        if mm:
            parts.append(f"{mm.group(1)}ポイント／{label}")
    return "・".join(parts)


def parse_period(period):
    """「2026/12/1 〜 12/27」「2026/12/1 〜 2027/1/5」を (開始日, 終了日) の ISO 文字列にする。"""
    s = period.replace("～", "〜").replace("~", "〜")
    m = re.match(r"\s*(\d{4})/(\d{1,2})/(\d{1,2})\s*〜\s*(?:(\d{4})/)?(\d{1,2})/(\d{1,2})", s)
    if not m:
        return None, None
    return _period_dates(*m.groups())


def _period_dates(y1, m1, d1, y2, m2, d2):
    start = date(int(y1), int(m1), int(d1))
    end = date(int(y2) if y2 else start.year, int(m2), int(d2))
    if end < start:  # 年をまたぐのに終了日の年が省略されている
        end = date(end.year + 1, end.month, end.day)
    return start.isoformat(), end.isoformat()


def clean_city(name):
    """「秋田市 第2弾」「福岡市（○○商品券）」→「秋田市」「福岡市」"""
    name = re.split(r"[\s　（(]", name.strip())[0]
    return name


class LegacyRenegotiationAdapter(HTTPAdapter):
    """
    service.smt.docomo.ne.jp は古い TLS 再ネゴシエーションにしか対応しておらず、
    GitHub Actions の Python（OpenSSL 3）では UNSAFE_LEGACY_RENEGOTIATION_DISABLED で接続できない。
    このホストにだけ再ネゴシエーションを許可する（証明書の検証はそのまま行う）。
    """
    def init_poolmanager(self, *args, **kwargs):
        ctx = ssl.create_default_context()
        ctx.options |= getattr(ssl, "OP_LEGACY_SERVER_CONNECT", 0x4)
        kwargs["ssl_context"] = ctx
        return super().init_poolmanager(*args, **kwargs)


SESSION = requests.Session()
SESSION.mount("https://service.smt.docomo.ne.jp/", LegacyRenegotiationAdapter())


def get(url, timeout=30):
    res = SESSION.get(url, headers=HEADERS, timeout=timeout)
    res.raise_for_status()
    return res


def detail_text(url):
    """詳細ページの本文テキスト。取れなければ空文字。"""
    try:
        return page_text(get(url, timeout=20).content.decode("utf-8", "replace"))
    except Exception:
        return ""


def fetch_detail(url, pref, city):
    text = detail_text(url)
    if not text:
        return None, ""
    if "/notice/" in url:
        text = campaign_section(text, pref, city)
    return extract_rate(text), extract_limit(text)


def points_limit(text):
    """
    d払い・楽天ペイの詳細ページの付与上限を「1,000ポイント／回・4,000ポイント／期間」の形にする。
      d払い   : 「※1回あたり上限1,000ポイント、期間中上限は大手対象店舗・中小対象店舗合算で4,000ポイントです」
      楽天ペイ: 「期間中上限：4,000ポイント（通常ポイント／条件あり） 1回あたり上限：1,000ポイント」
    """
    parts = []
    for label, pattern in (
        ("回", r"1回(?:あたり|当たり)(?:の)?上限\s*[：:]?\s*([\d,]+)\s*ポイント"),
        ("期間", r"期間中(?:の)?上限\s*[：:]?\s*(?:は[^\d]{0,30})?([\d,]+)\s*ポイント"),
    ):
        m = re.search(pattern, text)
        if m:
            parts.append(f"{m.group(1)}ポイント／{label}")
    return "・".join(parts)


def split_pref_city(text):
    """「茨城県 稲敷市」「東京都利島村」→ ("茨城県", "稲敷市")。「富山県」→ ("富山県", "")。読めなければ None。"""
    s = re.sub(r"\s+", "", text or "")
    m = re.match(PREF_RE + r"(.*)$", s)
    if not m:
        return None
    pref, rest = m.groups()
    if not rest:
        return pref, ""
    c = re.match(r"(.+?郡)?(.+?[市区町村])", rest)
    if not c:
        return None
    return pref, c.group(2)


def item(method, pref, city, title, rate, start, end, limit, url, note=""):
    """city が空のものは県内全域（アプリは都道府県だけで照合する）。note は記事とアプリに出す補足。"""
    c = {"pref": pref, "city": city, "title": title, "method": method,
         "rate": rate, "start": start, "end": end, "limit": limit, "url": url}
    if note:
        c["note"] = note
    return c


def fetch_paypay():
    """PayPay: 一覧ページから自治体キャンペーンを抽出する"""
    html = get(BASE_URL).text
    soup = BeautifulSoup(html, "html.parser")

    rows = soup.select("tr.supportLocal__row")
    if not rows:
        raise RuntimeError("No rows found; page layout may have changed.")

    campaigns = []
    for row in rows:
        link_tag = row.select_one("a.supportLocal__link")
        if not link_tag:
            continue

        url = link_tag.get("href") or ""
        if ((not url.startswith("https://paypay.ne.jp/event/")
             and not url.startswith("https://paypay.ne.jp/notice/"))
                or "voucher" in url):
            continue

        # 種類（「ポイント還元キャンペーン」「プレミアム商品券（住民限定）」など）
        kind_tag = None
        table = row.find_parent("table")
        if table:
            kind_tag = table.find_previous_sibling(["h5", "h4"])
        kind = kind_tag.get_text(strip=True) if kind_tag else ""
        if "商品券" in kind:
            continue

        # 都道府県
        pref_box = row.find_parent(class_="supportLocal__pref")
        pref_tag = pref_box.select_one(".supportLocal__subtitle") if pref_box else None
        pref = pref_tag.get_text(strip=True) if pref_tag else ""

        full_name = link_tag.get_text(strip=True)
        city = clean_city(full_name)

        date_tag = row.select_one("p.supportLocal__date")
        period = date_tag.get_text(strip=True) if date_tag else ""
        start, end = parse_period(period)

        rate, limit = fetch_detail(url, pref, city)
        campaigns.append(item("PayPay", pref, city, full_name, rate, start, end, limit, url))

    return campaigns


def parse_dot_period(period):
    """d払いの「2026.12.1～2026.12.27」→ (開始日, 終了日)。「開催中～2027.3.31」は開始日なし。"""
    s = re.sub(r"<[^>]+>", " ", period or "")
    m = re.search(r"(\d{4})\.(\d{1,2})\.(\d{1,2})\s*[～〜~]\s*(?:(\d{4})\.)?(\d{1,2})\.(\d{1,2})", s)
    if m:
        return _period_dates(*m.groups())
    m = re.search(r"[～〜~]\s*(\d{4})\.(\d{1,2})\.(\d{1,2})", s)
    if m:
        return None, date(*map(int, m.groups())).isoformat()
    return None, None


def fetch_dpay():
    """d払い: 「街のお店を応援」ページが読む JSON から、%還元のポイント還元キャンペーンを取る"""
    data = json.loads(get(DPAY_JSON_URL).content.decode("utf-8-sig"))
    if not isinstance(data, list) or not data:
        raise RuntimeError("unexpected d払い json")
    campaigns = []
    for c in data:
        if c.get("event") == "開催終了" or c.get("campaign_type") != "ポイント還元":
            continue
        m = re.search(r"最大\s*[+＋]?\s*(\d+(?:\.\d+)?)\s*[％%]", c.get("return_point") or "")
        if not m:
            continue  # 「最大100,000ポイント」（家電購入）など%でないもの
        rate = float(m.group(1))
        if not 0 < rate <= MAX_RATE:
            continue  # 商店街イベントの「最大+100%」（抽選）など
        area = split_pref_city(c.get("sub_area"))
        if not area:
            continue
        pref, city = area
        start, end = parse_dot_period(c.get("period"))
        url = requests.compat.urljoin(DPAY_PAGE_URL, c.get("href") or "")
        limit = points_limit(detail_text(url)) if url.startswith(DPAY_PAGE_URL) else ""
        title = re.sub(r"\s+", " ", c.get("sub_area") or "").strip()
        campaigns.append(item("d払い", pref, city, title, rate, start, end, limit, url))
    return campaigns


def aupay_limit(text):
    """「還元上限 1au IDあたり1,000円相当(不課税)/回、大手・中小あわせて4,000円相当(不課税)/期間 au PAY カード…」"""
    m = re.search(r"還元上限\s*(.+?)\s*(?:au PAY カード|還元残高|キャンペーン期間)", text)
    if not m:
        return ""
    s = m.group(1)
    s = re.sub(r"1\s*au\s*IDあたり", "", s)
    s = re.sub(r"[（(]不課税[)）]", "", s)
    s = s.replace("/", "／").strip()
    return s[:60]


def fetch_aupay():
    """au PAY: 「あなたの街のau PAY キャンペーン」の一覧と各詳細ページ"""
    soup = BeautifulSoup(get(AUPAY_URL).content.decode("utf-8", "replace"), "html.parser")
    links = soup.select("a.camp-item")
    if not links:
        raise RuntimeError("No au PAY items found; page layout may have changed.")
    campaigns = []
    for a in links:
        url = (a.get("href") or "").split("?")[0]
        if "/dominant/lp/" not in url:
            continue
        url = requests.compat.urljoin(AUPAY_URL, url)
        pref_tag = a.select_one(".camp-item-ttl")
        city_tag = a.select_one(".camp-item-lead")
        note_tag = a.select_one(".camp-item-notes")
        pref = pref_tag.get_text(strip=True) if pref_tag else ""
        name = city_tag.get_text(strip=True) if city_tag else ""
        area = split_pref_city(pref + name)
        if not area:
            continue
        pref, city = area
        period = re.sub(r"[（(][^）)]*[）)]", "", note_tag.get_text(strip=True) if note_tag else "")
        start, end = parse_period(period.replace("期間：", ""))
        text = detail_text(url)
        rate = extract_rate(text) if text else None
        campaigns.append(item("au PAY", pref, city, pref + name, rate, start, end, aupay_limit(text), url))
    return campaigns


def fetch_rakuten():
    """楽天ペイ: キャンペーン一覧 JSON から「茨城県稲敷市の対象店舗にて最大20％還元」のような題名のものを取る"""
    data = get(RAKUTEN_JSON_URL).json()
    items = data.get("campaigns") if isinstance(data, dict) else None
    if not items:
        raise RuntimeError("unexpected 楽天ペイ json")
    campaigns = []
    for c in items:
        if "pay" not in (c.get("services") or []):
            continue
        title = c.get("title") or ""
        m = re.match(PREF_RE + r"(\S*?)の対象店舗.*?最大\s*(\d+(?:\.\d+)?)\s*[％%]\s*還元", title)
        if not m:
            continue
        area = split_pref_city(m.group(1) + m.group(2))
        if not area:
            continue
        pref, city = area
        rate = float(m.group(3))
        url = c.get("link") or ""
        start = (c.get("startDate") or "")[:10] or None
        end = (c.get("endDate") or "")[:10] or None
        text = detail_text(url) if url.startswith("https://pay.rakuten.co.jp/") else ""
        rate, note = rakuten_rate_for_everyone(text, rate)
        if not 0 < rate <= MAX_RATE:
            continue
        if not city and not note:
            note = "楽天ペイ独自の地域限定キャンペーン"
        campaigns.append(item("楽天ペイ", pref, city, title, rate, start, end, points_limit(text), url, note))
    return campaigns


def rakuten_rate_for_everyone(text, title_rate):
    """
    題名の「最大20％」に楽天モバイル契約者だけの上乗せが含まれていることがある（例: 富山県）。
      【楽天ペイ利用特典】…最大10％分進呈 【楽天モバイルご契約者限定特典】…さらに最大＋10％分進呈
    このときは誰でも受けられる率（10%）を使い、上乗せは補足に書く。
    """
    base = re.search(r"【楽天ペイ利用特典】[^【]*?最大\s*(\d+(?:\.\d+)?)\s*[％%]", text)
    extra = re.search(r"【楽天モバイルご契約者限定特典】[^【]*?最大\s*[+＋]?\s*(\d+(?:\.\d+)?)\s*[％%]", text)
    if base and extra:
        b, e = float(base.group(1)), float(extra.group(1))
        return b, f"楽天ペイ独自の地域限定キャンペーン。楽天モバイル契約者はさらに+{e:g}%（合計最大{b + e:g}%）"
    return title_rate, ""


FETCHERS = {"PayPay": fetch_paypay, "d払い": fetch_dpay, "au PAY": fetch_aupay, "楽天ペイ": fetch_rakuten}


def apply_scope(campaigns):
    """ALL_STORE_CAMPAIGNS に書いたものに scope を付ける（前回データの scope は付け直す）"""
    table = {(s["pref"], s["city"], s["start"]): s["scope"] for s in ALL_STORE_CAMPAIGNS}
    for c in campaigns:
        c.pop("scope", None)
        scope = table.get((c["pref"], c["city"], c.get("start")))
        if scope:
            if scope not in SCOPE_TEXT:
                raise ValueError(f"unknown scope: {scope}")
            c["scope"] = scope
    return campaigns


def load_previous():
    """前回の JSON（決済手段ごとに、取得に失敗したときの代わりに使う）"""
    for path in (JSON_PATH, "data/paypay-jichitai.json"):
        if os.path.exists(path):
            try:
                with open(path, encoding="utf-8") as f:
                    return json.load(f).get("campaigns") or []
            except Exception:
                pass
    return []


def collect(today):
    previous = load_previous()
    campaigns, failed = [], []
    for method in METHOD_ORDER:
        try:
            got = FETCHERS[method]()
        except Exception as e:
            print(f"::warning::{method} の取得に失敗したため前回のデータを使います: {e}")
            failed.append(method)
            got = [c for c in previous if c.get("method") == method]
        else:
            # 例外にならずに 0 件になったときは、ページの作りが変わった可能性があるので知らせる（データは今回の結果のまま）
            still_open = [c for c in previous if c.get("method") == method
                          and not (c.get("end") and c["end"] < today.isoformat())]
            if not got and still_open:
                print(f"::warning::{method} の取得結果が 0 件でした（前回は期間中のものが {len(still_open)} 件）。"
                      "ページの作りが変わった可能性があります")
        campaigns.extend(got)

    # 終わったものを除き、同じものの重複をなくして、都道府県順→市区町村→決済手段の順に並べる
    seen, result = set(), []
    for c in campaigns:
        if c.get("end") and c["end"] < today.isoformat():
            continue
        key = (c["method"], c["pref"], c["city"], c.get("start"), c.get("url"))
        if key in seen:
            continue
        seen.add(key)
        result.append(c)
    pref_index = {p: i for i, p in enumerate(PREFS)}
    result.sort(key=lambda c: (pref_index.get(c["pref"], 99), c["city"], METHOD_ORDER.index(c["method"]),
                               c.get("start") or ""))
    return apply_scope(result), failed


def write_if_changed(path, content):
    old = None
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            old = f.read()
    if old == content:
        return False
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        f.write(content)
    return True


def strip_generated_at(text):
    return re.sub(r"^updated: .*$", "", text or "", flags=re.M)


def group_for_post(campaigns, today):
    """一覧記事用に、市区町村ごとにまとめる"""
    groups = []
    for c in campaigns:
        name = c["city"] or "（県内全域）"
        if not groups or (groups[-1]["pref"], groups[-1]["name"]) != (c["pref"], name):
            groups.append({"pref": c["pref"], "name": name, "entries": []})
        rate = c.get("rate")
        start, end = c.get("start"), c.get("end")
        if start and end:
            period = f"{start.replace('-', '/')} 〜 {end.replace('-', '/')}"
        elif end:
            period = f"開催中 〜 {end.replace('-', '/')}"
        else:
            period = "公式ページで確認"
        groups[-1]["entries"].append({
            "method": c["method"],
            "status": "開催予定" if start and start > today.isoformat() else "開催中",
            "period": period,
            "rate": f"最大{rate:g}%" if rate else "要確認",
            "scope": SCOPE_TEXT.get(c.get("scope"), ""),
            "limit": c.get("limit") or "",
            "note": c.get("note") or "",
            "title": c["title"],
            "url": c["url"],
        })
    return groups


def render_markdown(campaigns, now):
    with open(TEMPLATE_PATH, encoding="utf-8") as f:
        template = Template(f.read())
    rendered = template.render(groups=group_for_post(campaigns, now.date()), sources=SOURCES,
                               generated_at=now.strftime("%Y-%m-%d %H:%M:%S %z"))

    old = None
    if os.path.exists(POST_PATH):
        with open(POST_PATH, encoding="utf-8") as f:
            old = f.read()
    # 更新日時だけが違う場合は書き換えない（空のコミットを毎日作らないため）
    if old is not None and strip_generated_at(old) == strip_generated_at(rendered):
        return False
    return write_if_changed(POST_PATH, rendered)


def render_json(campaigns, now):
    # 還元率が読めないものも前回データとして残すために入れておく（アプリは rate が 0 や null のものを使わない）
    body = {"sources": dict(SOURCES), "campaigns": campaigns}

    old_body = None
    if os.path.exists(JSON_PATH):
        try:
            with open(JSON_PATH, encoding="utf-8") as f:
                old = json.load(f)
            old_body = {"sources": old.get("sources"), "campaigns": old.get("campaigns")}
        except Exception:
            old_body = None
    if old_body == body:
        return False
    data = {"updated": now.isoformat(timespec="seconds"), **body}
    return write_if_changed(JSON_PATH, json.dumps(data, ensure_ascii=False, indent=1) + "\n")


if __name__ == "__main__":
    now = datetime.now(JST)
    campaigns, failed = collect(now.date())
    if len(failed) == len(METHOD_ORDER):
        raise SystemExit("All sources failed. Keeping existing files.")
    post_changed = render_markdown(campaigns, now)
    json_changed = render_json(campaigns, now)
    counts = {m: sum(1 for c in campaigns if c["method"] == m) for m in METHOD_ORDER}
    print(f"campaigns={counts} failed={failed} post_changed={post_changed} json_changed={json_changed}")
