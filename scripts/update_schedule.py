#!/usr/bin/env python3
"""
Fetches and normalizes Kharkiv power outage schedules (GPV) and emergency alerts (GAV / repairs)
from official Kharkivoblenergo sources:
  1. Telegram public channel: https://t.me/s/kharkivenergy ("Харківобленерго⚡️Новини")
  2. Official website news:   https://oblenergo.kharkiv.ua/uk
  3. Open JSON mirror:        https://raw.githubusercontent.com/yaroslav2901/OE_OUTAGE_DATA/main/data/Kharkivoblenerho.json

Outputs: data/schedule.json
Uses Python standard library only (fast, zero-dependency execution in GitHub Actions).
"""

import datetime
import html
import json
import os
import re
import sys
import urllib.request
from pathlib import Path

try:
    from zoneinfo import ZoneInfo
    KYIV_TZ = ZoneInfo("Europe/Kyiv")
except Exception:
    KYIV_TZ = datetime.timezone(datetime.timedelta(hours=2))

ROOT = Path(__file__).resolve().parent.parent
OUT_PATH = ROOT / "data" / "schedule.json"

HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "Accept-Language": "uk-UA,uk;q=0.9,ru;q=0.8,en;q=0.7",
}

SUBQUEUES = [
    "1.1", "1.2",
    "2.1", "2.2",
    "3.1", "3.2",
    "4.1", "4.2",
    "5.1", "5.2",
    "6.1", "6.2",
]

UK_MONTHS = {
    "січня": 1, "січень": 1,
    "лютого": 2, "лютий": 2,
    "березня": 3, "березень": 3,
    "квітня": 4, "квітень": 4,
    "травня": 5, "травень": 5,
    "червня": 6, "червень": 6,
    "липня": 7, "липень": 7,
    "серпня": 8, "серпень": 8,
    "вересня": 9, "вересень": 9,
    "жовтня": 10, "жовтень": 10,
    "листопада": 11, "листопад": 11,
    "грудня": 12, "грудень": 12,
}


def fetch_text(url: str, timeout: int = 20) -> str:
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read().decode("utf-8", errors="replace")


def clean_html_to_text(raw_html: str) -> str:
    txt = re.sub(r"<br\s*/?>", "\n", raw_html, flags=re.I)
    txt = re.sub(r"</p\s*>", "\n", txt, flags=re.I)
    txt = re.sub(r"<[^>]+>", "", txt)
    txt = html.unescape(txt)
    txt = txt.replace("\xa0", " ")
    lines = [re.sub(r"[ \t]+", " ", line).strip() for line in txt.splitlines()]
    return "\n".join(lines).strip()


def parse_uk_date(text: str, ref_dt: datetime.datetime) -> str | None:
    """Extract target schedule date (YYYY-MM-DD) from Ukrainian post text."""
    # Match e.g. "12 грудня", "на 13 грудня", "05 січня"
    m = re.search(
        r"\b(\d{1,2})\s+(січня|лютого|березня|квітня|травня|червня|липня|серпня|вересня|жовтня|листопада|грудня)\b",
        text,
        re.I,
    )
    if m:
        day = int(m.group(1))
        month = UK_MONTHS[m.group(2).lower()]
        year = ref_dt.year
        # Handle December -> January rollover
        if ref_dt.month == 12 and month == 1:
            year += 1
        elif ref_dt.month == 1 and month == 12:
            year -= 1
        try:
            return datetime.date(year, month, day).isoformat()
        except ValueError:
            return None

    # Fallback: "сьогодні" / "завтра"
    low = text.lower()
    if "завтра" in low:
        return (ref_dt.date() + datetime.timedelta(days=1)).isoformat()
    if "сьогодні" in low:
        return ref_dt.date().isoformat()
    return None


def time_to_minutes(t: str) -> int:
    h, m = t.split(":")
    return int(h) * 60 + int(m)


def minutes_to_time(mins: int) -> str:
    h = mins // 60
    m = mins % 60
    return f"{h:02d}:{m:02d}"


def normalize_intervals(intervals: list[list[str]]) -> list[list[str]]:
    """Sort and merge overlapping/touching [start, end] intervals."""
    pairs = []
    for s, e in intervals:
        sm = time_to_minutes(s)
        em = time_to_minutes(e)
        if em == 0 and sm > 0:
            em = 24 * 60
        if 0 <= sm < em <= 24 * 60:
            pairs.append((sm, em))
    if not pairs:
        return []
    pairs.sort()
    merged = [pairs[0]]
    for sm, em in pairs[1:]:
        prev_s, prev_e = merged[-1]
        if sm <= prev_e:
            merged[-1] = (prev_s, max(prev_e, em))
        else:
            merged.append((sm, em))
    return [[minutes_to_time(s), minutes_to_time(e)] for s, e in merged]


def parse_gpv_queues(text: str) -> dict[str, list[list[str]]] | None:
    """Parse 12 subqueues (1.1 .. 6.2) and their outage intervals from text."""
    queues: dict[str, list[list[str]]] = {}
    for line in text.splitlines():
        m = re.match(r"^\s*(?:черга\s*)?([1-6]\.[12])\s*[:\-–—]?\s*(.+)$", line, re.I)
        if not m:
            continue
        q = m.group(1)
        rest = m.group(2).strip()
        raw_ranges = re.findall(r"(\d{1,2}:\d{2})\s*[\-–—−]\s*(\d{1,2}:\d{2})", rest)
        if raw_ranges:
            cleaned = []
            for s, e in raw_ranges:
                sh, sm = s.split(":")
                eh, em = e.split(":")
                cleaned.append([f"{int(sh):02d}:{sm}", f"{int(eh):02d}:{em}"])
            queues[q] = normalize_intervals(cleaned)
        elif any(w in rest.lower() for w in ["не відкл", "без відкл", "світло є", "не вимик"]):
            queues[q] = []

    if len(queues) >= 6:
        # Ensure all 12 keys exist if most are present
        for sq in SUBQUEUES:
            queues.setdefault(sq, [])
        return queues
    return None


def extract_locations(text: str) -> list[str]:
    """Extract districts, settlements, and streets mentioned in an emergency/repair post."""
    found = []
    patterns = [
        r"(?:м\.|с\.|смт\.?|сел\.|с-ще)\s*[А-ЯІЇЄҐ][а-яіїєґ'’\-]+(?:\s+[А-ЯІЇЄҐ][а-яіїєґ'’\-]+)?",
        r"[А-ЯІЇЄҐ][а-яіїєґ'’\-]+(?:ськ|цьк)(?:ому|ого|ий|а|ій)\s+(?:р-н[іу]?|район[іу]?)",
        r"(?:вул\.|пров\.|пр-т\.?|просп\.|пр\.|б-р\.?|майдан|шосе|в-д)\s*[А-ЯІЇЄҐ0-9][а-яіїєґА-ЯІЇЄҐ0-9'’\-\.\s]{2,35}",
    ]
    for pat in patterns:
        for m in re.findall(pat, text):
            item = re.sub(r"[,;:\.\s]+$", "", m.strip())
            if len(item) >= 4 and item not in found:
                found.append(item)
    return found[:12]


def parse_telegram_channel(max_pages: int = 2) -> tuple[list[dict], str | None]:
    """Fetch recent posts from https://t.me/s/kharkivenergy."""
    posts: list[dict] = []
    seen_ids: set[int] = set()
    latest_pdf_url: str | None = None
    url = "https://t.me/s/kharkivenergy"

    for _ in range(max_pages):
        try:
            body = fetch_text(url)
        except Exception as exc:
            print(f"[WARN] Failed fetching {url}: {exc}", file=sys.stderr)
            break

        # Extract message blocks cleanly
        chunks = body.split('class="tgme_widget_message_wrap')
        min_id = None
        for chunk in chunks[1:]:
            pid_m = re.search(r'data-post="kharkivenergy/(\d+)"', chunk)
            if not pid_m:
                continue
            pid = int(pid_m.group(1))
            min_id = pid if min_id is None else min(min_id, pid)
            if pid in seen_ids:
                continue
            seen_ids.add(pid)

            dt_m = re.search(r'<time datetime="([^"]+)"', chunk)
            txt_m = re.search(
                r'<div class="tgme_widget_message_text[^"]*"[^>]*>(.*?)</div>',
                chunk,
                re.S,
            )
            if not txt_m or not dt_m:
                continue

            raw_html = txt_m.group(1)
            # Check for official PDF link
            for href in re.findall(r'href="([^"]+\.pdf[^"]*)"', raw_html, re.I):
                if "oblenergo.kharkiv" in href or "oblenergo.kharkov" in href:
                    latest_pdf_url = html.unescape(href)

            text = clean_html_to_text(raw_html)
            dt_iso = dt_m.group(1)
            try:
                dt_obj = datetime.datetime.fromisoformat(dt_iso.replace("Z", "+00:00")).astimezone(KYIV_TZ)
            except Exception:
                dt_obj = datetime.datetime.now(KYIV_TZ)

            posts.append({
                "id": pid,
                "datetime": dt_obj.isoformat(),
                "dt": dt_obj,
                "text": text,
                "url": f"https://t.me/kharkivenergy/{pid}",
            })

        if min_id is None:
            break
        url = f"https://t.me/s/kharkivenergy?before={min_id}"

    posts.sort(key=lambda x: x["id"])
    return posts, latest_pdf_url


def fetch_oe_outage_mirror() -> dict[str, dict]:
    """Fetch fallback/cross-check schedule from yaroslav2901/OE_OUTAGE_DATA."""
    url = "https://raw.githubusercontent.com/yaroslav2901/OE_OUTAGE_DATA/main/data/Kharkivoblenerho.json"
    result: dict[str, dict] = {}
    try:
        raw = json.loads(fetch_text(url))
    except Exception as exc:
        print(f"[WARN] Failed fetching OE_OUTAGE_DATA mirror: {exc}", file=sys.stderr)
        return result

    fact = raw.get("fact", {})
    update_str = fact.get("update", "")
    data_map = fact.get("data", {})

    for ts_str, q_map in data_map.items():
        try:
            day_dt = datetime.datetime.fromtimestamp(int(ts_str), tz=KYIV_TZ)
            day_key = day_dt.date().isoformat()
        except Exception:
            continue

        queues: dict[str, list[list[str]]] = {}
        for gpv_key, hours in q_map.items():
            sq = gpv_key.replace("GPV", "").strip()
            if sq not in SUBQUEUES:
                continue
            intervals = []
            for h_str, status in hours.items():
                try:
                    h = int(h_str) - 1  # '1' -> 00:00..01:00
                except ValueError:
                    continue
                if h < 0 or h > 23:
                    continue
                if status == "no":
                    intervals.append([f"{h:02d}:00", f"{h+1:02d}:00"])
                elif status == "first":
                    intervals.append([f"{h:02d}:00", f"{h:02d}:30"])
                elif status == "second":
                    intervals.append([f"{h:02d}:30", f"{h+1:02d}:00"])
            queues[sq] = normalize_intervals(intervals)

        if queues:
            for sq in SUBQUEUES:
                queues.setdefault(sq, [])
            result[day_key] = {
                "date": day_key,
                "queues": queues,
                "source": "OE_OUTAGE_DATA (дзеркало Харківобленерго)",
                "sourceUrl": "https://oblenergo.kharkiv.ua/uk",
                "updatedAt": raw.get("lastUpdated") or update_str,
                "note": f"Оновлено з дзеркала: {update_str}" if update_str else "",
            }
    return result


def fetch_oblenergo_news() -> list[dict]:
    """Fetch recent news headlines & links from oblenergo.kharkiv.ua/uk."""
    items: list[dict] = []
    try:
        body = fetch_text("https://oblenergo.kharkiv.ua/uk")
    except Exception as exc:
        print(f"[WARN] Failed fetching oblenergo.kharkiv.ua: {exc}", file=sys.stderr)
        return items

    seen = set()
    for path, raw_title in re.findall(r'href="(/uk/node/\d+)"[^>]*>(.*?)</a>', body, re.S):
        if path in seen:
            continue
        title = clean_html_to_text(raw_title)
        if not title or len(title) < 12:
            continue
        seen.add(path)
        low = title.lower()
        if any(k in low for k in ["відкл", "графік", "аварійн", "знеструм", "обстріл", "ремонт", "енерг", "світл"]):
            items.append({
                "title": title,
                "url": f"https://oblenergo.kharkiv.ua{path}",
                "locations": extract_locations(title),
            })
        if len(items) >= 12:
            break
    return items


def classify_alert(post: dict) -> dict | None:
    """Identify emergency (GAV/SpecGAV), cancellation, or localized outage/repair announcements."""
    txt = post["text"]
    low = txt.lower()

    is_gav = any(k in low for k in [
        "графіки аварійних відключень",
        "графік аварійних відключень",
        "аварійні відключення",
        "спеціальні графіки аварійних",
        "спецгав",
        "застосовано гав",
        "екстрені відключення",
    ])
    is_gav_cancel = any(k in low for k in [
        "аварійних відключень скасовано",
        "аварійні відключення скасовано",
        "гав скасовано",
        "скасовано графіки аварійних",
        "відмінено гав",
    ])
    first_lines = "\n".join(txt.splitlines()[:3]).lower()
    is_urgent_update = any(k in first_lines for k in ["оновлен", "зміни у графік", "скоригован", "коригуван"])
    is_localized = any(k in low for k in [
        "знеструмлен",
        "ремонтні роботи",
        "аварійно-відновлювальні",
        "тимчасово відсутнє електропостачання",
        "перерви в електропостачанні",
        "внаслідок ворожого обстрілу",
    ])

    if not (is_gav or is_gav_cancel or is_urgent_update or is_localized):
        return None

    # Skip generic safety/tips posts
    if any(k in low for k in ["правил електробезпеки", "чому важливо не вмикати", "прикрашання подвір"]):
        return None

    kind = "info"
    if is_gav_cancel:
        kind = "gav_cancelled"
    elif is_gav:
        kind = "gav"
    elif is_urgent_update:
        kind = "schedule_update"
    else:
        kind = "local_outage"

    first_line = txt.splitlines()[0] if txt else ""
    locations = extract_locations(txt)
    return {
        "id": f"tg-{post['id']}",
        "kind": kind,
        "title": first_line[:160],
        "text": txt[:900],
        "datetime": post["datetime"],
        "date": post["dt"].date().isoformat(),
        "url": post["url"],
        "source": "Харківобленерго⚡️Новини",
        "locations": locations,
    }


def main():
    now_kyiv = datetime.datetime.now(KYIV_TZ)
    today_str = now_kyiv.date().isoformat()
    tomorrow_str = (now_kyiv.date() + datetime.timedelta(days=1)).isoformat()

    tg_posts, latest_pdf_url = parse_telegram_channel(max_pages=2)
    mirror_days = fetch_oe_outage_mirror()
    site_news = fetch_oblenergo_news()

    days: dict[str, dict] = {}
    alerts: list[dict] = []

    # Parse Telegram posts chronologically so later updates overwrite earlier ones
    for post in tg_posts:
        queues = parse_gpv_queues(post["text"])
        if queues:
            target_date = parse_uk_date(post["text"], post["dt"])
            if target_date:
                # Extract summary note (first paragraph)
                first_para = post["text"].split("\n\n")[0].replace("\n", " ").strip()
                has_gop = "гоп" in post["text"].lower() or "обмеження потужності" in post["text"].lower()
                days[target_date] = {
                    "date": target_date,
                    "queues": queues,
                    "source": "Харківобленерго⚡️Новини (Telegram)",
                    "sourceUrl": post["url"],
                    "postId": post["id"],
                    "updatedAt": post["datetime"],
                    "note": first_para[:280],
                    "gopActive": has_gop,
                }

        alert = classify_alert(post)
        if alert:
            alerts.append(alert)

    # Merge mirror days if missing from Telegram
    for d_key, d_val in mirror_days.items():
        if d_key not in days:
            days[d_key] = d_val

    # Keep only recent & upcoming days (yesterday through +2 days)
    cutoff_min = (now_kyiv.date() - datetime.timedelta(days=1)).isoformat()
    filtered_days = {k: v for k, v in sorted(days.items()) if k >= cutoff_min}
    # If somehow empty, keep latest 3 parsed days
    if not filtered_days and days:
        for k in sorted(days.keys())[-3:]:
            filtered_days[k] = days[k]

    # Determine if GAV (Emergency Outages) is currently active today
    today_gav_events = [
        a for a in alerts
        if a["date"] == today_str and a["kind"] in ("gav", "gav_cancelled")
    ]
    gav_active = False
    gav_latest = None
    if today_gav_events:
        gav_latest = today_gav_events[-1]
        gav_active = gav_latest["kind"] == "gav"

    # Sort alerts newest first
    alerts.sort(key=lambda a: a["datetime"], reverse=True)

    output = {
        "generatedAt": now_kyiv.isoformat(),
        "timezone": "Europe/Kyiv",
        "today": today_str,
        "tomorrow": tomorrow_str,
        "officialPdfUrl": latest_pdf_url or "https://oblenergo.kharkiv.ua/sites/default/files/pdf/%D0%90%D0%B4%D1%80%D0%B5%D1%81%D0%B8%20%D1%82%D0%B0%20%D1%87%D0%B5%D1%80%D0%B3%D0%B8%2026-27.pdf",
        "emergency": {
            "gavActive": gav_active,
            "latestGav": gav_latest,
            "alerts": alerts[:20],
            "siteNews": site_news,
        },
        "days": filtered_days,
    }

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(json.dumps(output, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Saved {OUT_PATH} | days={list(filtered_days.keys())} | gavActive={gav_active} | alerts={len(alerts)}")


if __name__ == "__main__":
    main()
