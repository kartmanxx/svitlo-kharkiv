#!/usr/bin/env python3
"""
Parses Kharkivoblenergo PDF directories into a fast, searchable JSON index: data/addresses.json

Sources:
  1. Official 2026-2027 PDF ("Адреси та черги 26-27.pdf") — exact 12 subqueues (1.1 .. 6.2),
     covers Kharkiv Oblast settlements + major Kharkiv facilities/enterprises.
  2. Reference Kharkiv City 2024 PDF ("Grafik 06-10.04.2024.pdf") — Kharkiv city residential
     streets with base queue (1 .. 6), clearly flagged as archival reference so users know
     to verify their exact .1 / .2 subqueue on the official portal.
"""

import json
import re
import sys
import urllib.request
from pathlib import Path

import pdfplumber

ROOT = Path(__file__).resolve().parent.parent
TEMP_DIR = ROOT / "Temp"
OUT_PATH = ROOT / "data" / "addresses.json"

OFFICIAL_PDF_26_27 = TEMP_DIR / "Адреси та черги 26-27.pdf"
REF_PDF_2024 = TEMP_DIR / "Grafik 06-10.04.2024.pdf"
OFFICIAL_PDF_URL = "https://oblenergo.kharkiv.ua/sites/default/files/pdf/%D0%90%D0%B4%D1%80%D0%B5%D1%81%D0%B8%20%D1%82%D0%B0%20%D1%87%D0%B5%D1%80%D0%B3%D0%B8%2026-27.pdf"

SUBQUEUE_COLS = [
    "1.1", "1.2",
    "2.1", "2.2",
    "3.1", "3.2",
    "4.1", "4.2",
    "5.1", "5.2",
    "6.1", "6.2",
]


def clean_text(text: str) -> str:
    if not text:
        return ""
    text = text.replace("\n", " ").replace("\r", " ")
    text = re.sub(r"\s+", " ", text).strip()
    text = re.sub(r"\s+([,;:.])", r"\1", text)
    return text


def detect_settlement(text: str, is_kharkiv_city: bool = False) -> str:
    if is_kharkiv_city:
        return "м. Харків"

    # Explicit settlement matches
    patterns = [
        r"(?:м\.|г\.)\s*[А-ЯІЇЄҐа-яіїєґ'’\-]+",
        r"[А-ЯІЇЄҐ][а-яіїєґ'’\-]+\s+м\.",
        r"(?:смт\.?|с\.м\.т\.?|с-ще)\s*[А-ЯІЇЄҐ][а-яіїєґ'’\-]+",
        r"[А-ЯІЇЄҐ][а-яіїєґ'’\-]+\s+смт\.?",
        r"(?:с\.|сел\.|п\.)\s*[А-ЯІЇЄҐ][а-яіїєґ'’\-]+",
        r"[А-ЯІЇЄҐ][а-яіїєґ'’\-]+\s+с\.",
    ]
    for pat in patterns:
        m = re.search(pat, text)
        if m:
            return clean_text(m.group(0))

    # Check if Kharkiv city enterprise / street
    if any(k in text for k in ["ТРЦ", "ПАТ", "ТОВ", "АТ ", "ПраТ", "КЛАСС", "РОСТ", "Героїв Харкова", "Гагаріна", "Тарасенко", "Георгіївська", "Ромена Ролана", "Селянська"]):
        return "м. Харків (підприємства / об'єкти)"

    # District fallback
    m_dist = re.search(r"[А-ЯІЇЄҐ][а-яіїєґ'’\-]+\s+р-н", text)
    if m_dist:
        return clean_text(m_dist.group(0))

    return "Харківська область"


def parse_26_27_pdf(pdf_path: Path) -> list[dict]:
    entries: list[dict] = []
    if not pdf_path.exists():
        # Try downloading from official site
        try:
            pdf_path.parent.mkdir(parents=True, exist_ok=True)
            req = urllib.request.Request(OFFICIAL_PDF_URL, headers={"User-Agent": "Mozilla/5.0"})
            with urllib.request.urlopen(req, timeout=30) as r:
                pdf_path.write_bytes(r.read())
        except Exception as exc:
            print(f"[WARN] Could not download official PDF: {exc}", file=sys.stderr)
            return entries

    with pdfplumber.open(pdf_path) as pdf:
        for page_idx, page in enumerate(pdf.pages):
            tables = page.extract_tables() or []
            for table in tables:
                for row in table:
                    if not row or len(row) < 13:
                        continue
                    addr_raw = clean_text(row[0] or "")
                    if not addr_raw:
                        continue
                    # Skip header rows
                    if "Назви населених пунктів" in addr_raw or "Графік погодинних" in addr_raw:
                        continue

                    queues = []
                    for col_idx, cell in enumerate(row[1:13]):
                        if cell and "X" in cell.upper():
                            queues.append(SUBQUEUE_COLS[col_idx])

                    if not queues:
                        continue

                    settlement = detect_settlement(addr_raw, is_kharkiv_city=False)
                    entries.append({
                        "q": queues[0] if len(queues) == 1 else ", ".join(queues),
                        "queues": queues,
                        "s": settlement,
                        "a": addr_raw,
                        "src": "official_26_27",
                        "p": page_idx + 1,
                    })
    return entries


def parse_2024_kharkiv_pdf(pdf_path: Path) -> list[dict]:
    entries: list[dict] = []
    if not pdf_path.exists():
        return entries

    with pdfplumber.open(pdf_path) as pdf:
        for page_idx, page in enumerate(pdf.pages):
            tables = page.extract_tables() or []
            for table in tables:
                for row in table:
                    if not row or len(row) < 7:
                        continue
                    addr_raw = clean_text(row[0] or "")
                    if not addr_raw:
                        continue
                    if "Назви населених пунктів" in addr_raw or "Графік відключень" in addr_raw:
                        continue

                    queues = []
                    for col_idx, cell in enumerate(row[1:7]):
                        if cell and re.search(r"\d{2}:\d{2}", cell):
                            queues.append(str(col_idx + 1))

                    if not queues:
                        continue

                    # Detect if this row belongs to an oblast town or Kharkiv city
                    is_oblast = bool(re.search(r"(?:р-н|смт\.|с\.\s*[А-ЯІЇЄҐ]|м\.\s*(?!Харків))", addr_raw))
                    settlement = detect_settlement(addr_raw, is_kharkiv_city=not is_oblast)

                    entries.append({
                        "q": queues[0],
                        "queues": [f"{q}.1" for q in queues] + [f"{q}.2" for q in queues],
                        "s": settlement,
                        "a": addr_raw,
                        "src": "ref_2024",
                        "p": page_idx + 1,
                    })
    return entries


def deduplicate(entries: list[dict]) -> list[dict]:
    seen = set()
    out = []
    for e in entries:
        key = (e["src"], e["q"], e["a"].lower())
        if key in seen:
            continue
        seen.add(key)
        out.append(e)
    return out


def main():
    official = parse_26_27_pdf(OFFICIAL_PDF_26_27)
    ref_2024 = parse_2024_kharkiv_pdf(REF_PDF_2024)

    all_entries = deduplicate(official + ref_2024)
    official_count = sum(1 for e in all_entries if e["src"] == "official_26_27")
    ref_count = sum(1 for e in all_entries if e["src"] == "ref_2024")

    payload = {
        "meta": {
            "officialPeriod": "01.10.2026 – 01.04.2027",
            "officialCount": official_count,
            "kharkivRef2024Count": ref_count,
            "totalCount": len(all_entries),
            "officialCheckUrl": "https://www.oblenergo.kharkiv.ua/uk/gaoinfo",
        },
        "entries": all_entries,
    }

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Saved {OUT_PATH} | official_26_27={official_count}, ref_2024={ref_count}, total={len(all_entries)}")


if __name__ == "__main__":
    main()
