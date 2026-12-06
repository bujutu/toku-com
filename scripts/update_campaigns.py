"""
PayPay × 自治体キャンペーンを集めて、2つのファイルを作る。

1. _posts/2026-12-06-paypay-jichitai-campaigns.md
   一覧記事（https://tokucom.jp/articles/paypay-jichitai-campaigns/）。
   キャンペーンの中身が変わったときだけ書き換える（更新日時だけの変更ではコミットしない）。
2. data/paypay-jichitai.json
   アプリの「現在地の自治体キャンペーンを反映」が読むデータ。
   ポイント還元キャンペーンだけを入れる（プレミアム商品券は除く）。

もとは bujutu.github.io（ブログ）で動いていたものを 2026-12-06 に移した。
GitHub Actions（.github/workflows/update-paypay-campaigns.yml）が毎日実行する。
"""
import json
import os
import re
from datetime import date, datetime, timedelta, timezone

import requests
from bs4 import BeautifulSoup
from jinja2 import Template

BASE_URL = "https://paypay.ne.jp/event/support-local/"

POST_PATH = "_posts/2026-12-06-paypay-jichitai-campaigns.md"
TEMPLATE_PATH = "scripts/template_paypay_post.md.j2"
JSON_PATH = "data/paypay-jichitai.json"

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
    y1, m1, d1, y2, m2, d2 = m.groups()
    start = date(int(y1), int(m1), int(d1))
    end = date(int(y2) if y2 else start.year, int(m2), int(d2))
    if end < start:  # 年をまたぐのに終了日の年が省略されている
        end = date(end.year + 1, end.month, end.day)
    return start.isoformat(), end.isoformat()


def clean_city(name):
    """「秋田市 第2弾」「福岡市（○○商品券）」→「秋田市」「福岡市」"""
    name = re.split(r"[\s　（(]", name.strip())[0]
    return name


def fetch_detail(url, pref, city):
    try:
        html = requests.get(url, headers=HEADERS, timeout=20).text
    except Exception:
        return None, ""
    text = page_text(html)
    if "/notice/" in url:
        text = campaign_section(text, pref, city)
    return extract_rate(text), extract_limit(text)


def fetch_campaigns():
    """一覧ページから自治体キャンペーンを抽出する"""
    html = requests.get(BASE_URL, headers=HEADERS, timeout=30).text
    soup = BeautifulSoup(html, "html.parser")

    rows = soup.select("tr.supportLocal__row")
    if not rows:
        # ページの構造が変わって何も読めない場合は、既存のデータを消さずに止める
        raise SystemExit("No rows found; page layout may have changed. Keeping existing files.")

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

        status_tag = row.select_one("[class*='supportLocal__label']")
        status = status_tag.get_text(strip=True) if status_tag else "開催中"

        date_tag = row.select_one("p.supportLocal__date")
        period = date_tag.get_text(strip=True) if date_tag else "不明"
        start, end = parse_period(period)

        rate, limit = fetch_detail(url, pref, city)

        campaigns.append({
            "pref": pref,
            "name": city,
            "title": full_name,
            "status": status,
            "period": period,
            "start": start,
            "end": end,
            "rate_value": rate,
            "rate": f"最大{rate:g}%" if rate else "要確認",
            "limit": limit,
            "url": url,
        })

    return campaigns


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


def render_markdown(campaigns, now):
    with open(TEMPLATE_PATH, encoding="utf-8") as f:
        template = Template(f.read())
    rendered = template.render(campaigns=campaigns, source_url=BASE_URL, generated_at=now.strftime("%Y-%m-%d %H:%M:%S %z"))

    old = None
    if os.path.exists(POST_PATH):
        with open(POST_PATH, encoding="utf-8") as f:
            old = f.read()
    # 更新日時だけが違う場合は書き換えない（空のコミットを毎日作らないため）
    if old is not None and strip_generated_at(old) == strip_generated_at(rendered):
        return False
    return write_if_changed(POST_PATH, rendered)


def render_json(campaigns, now):
    items = []
    for c in campaigns:
        if not c["rate_value"] or not c["end"]:
            continue  # 還元率や期間が読めないものはアプリに出さない
        items.append({
            "pref": c["pref"],
            "city": c["name"],
            "title": c["title"],
            "method": "PayPay",
            "rate": c["rate_value"],
            "start": c["start"],
            "end": c["end"],
            "limit": c["limit"],
            "url": c["url"],
        })
    body = {"source": BASE_URL, "campaigns": items}

    old_body = None
    if os.path.exists(JSON_PATH):
        try:
            with open(JSON_PATH, encoding="utf-8") as f:
                old = json.load(f)
            old_body = {"source": old.get("source"), "campaigns": old.get("campaigns")}
        except Exception:
            old_body = None
    if old_body == body:
        return False
    data = {"updated": now.isoformat(timespec="seconds"), **body}
    return write_if_changed(JSON_PATH, json.dumps(data, ensure_ascii=False, indent=1) + "\n")


if __name__ == "__main__":
    now = datetime.now(JST)
    campaigns = fetch_campaigns()
    post_changed = render_markdown(campaigns, now)
    json_changed = render_json(campaigns, now)
    print(f"campaigns={len(campaigns)} post_changed={post_changed} json_changed={json_changed}")
