#!/usr/bin/env python3
"""
Analyzes data/addresses.json and maps Kharkiv districts, microdistricts, major avenues,
and nearby suburbs to their observed power outage queues/subqueues -> data/map_zones.json.
"""

import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ADDR_PATH = ROOT / "data" / "addresses.json"
OUT_PATH = ROOT / "data" / "map_zones.json"


def norm(text: str) -> str:
    return (
        str(text or "")
        .lower()
        .replace("і", "и")
        .replace("ї", "и")
        .replace("ы", "и")
        .replace("є", "е")
        .replace("э", "е")
        .replace("ё", "е")
        .replace("ґ", "г")
        .replace("ь", "")
        .replace("ъ", "")
        .replace("'", "")
        .replace("’", "")
    )


# Approximate center coordinates & radius (meters) of Kharkiv microdistricts and nearby suburbs
# paired with street/keyword matchers verified against data/addresses.json
ZONES = [
    {
        "id": "center",
        "name": "Центр / Нагірний",
        "area": "м. Харків",
        "lat": 50.0045,
        "lng": 36.2355,
        "radius": 1350,
        "keywords": ["сумск", "пушкинск", "сковород", "римарск", "свобод", "нікольськ", "никольск", "мироносиц", "алчевськ", "алчевск", "чорноглаз", "манізер", "багалія", "дарвіна", "бекетов", "конституц", "ярослава мудр", "короленк", "університет"],
    },
    {
        "id": "pavlove_pole",
        "name": "Павлове Поле / 23 Серпня",
        "area": "м. Харків",
        "lat": 50.0365,
        "lng": 36.2185,
        "radius": 1450,
        "keywords": ["науки", "23 серпн", "23 август", "отакара ярош", "дерев'янк", "деревянк", "новгородськ", "новгородск", "космонавт", "тобольськ", "тобольск", "шскспир", "шекспір", "єсенін", "клочківськ", "клочковск", "старицьк", "балакірєв"],
    },
    {
        "id": "oleksiivka",
        "name": "Олексіївка",
        "area": "м. Харків",
        "lat": 50.0615,
        "lng": 36.2045,
        "radius": 1650,
        "keywords": ["перемог", "людвига свобод", "людвіга свобод", "ахсаров", "цілиноград", "целиноград", "олексіїв", "алексеев", "архітектор", "малопанасів", "лозівеньк", "клас", "клин"],
    },
    {
        "id": "saltivka",
        "name": "Салтівка (601–608, Барабашово)",
        "area": "м. Харків",
        "lat": 50.0110,
        "lng": 36.3290,
        "radius": 2200,
        "keywords": ["салтівськ", "салтовск", "академіка павлов", "академика павлов", "тракторобуд", "ювілейн", "юбилейн", "валентинів", "валентинов", "гвардійців", "гвардейцев", "широнінц", "широнинц", "гарібальд", "познанськ", "амосов", "медкомплекс", "краснодар", "владислава зубенк", "дафі", "дафи", "караван", "барабаш"],
    },
    {
        "id": "north_saltivka",
        "name": "Північна Салтівка / Героїв Праці",
        "area": "м. Харків",
        "lat": 50.0435,
        "lng": 36.3510,
        "radius": 1750,
        "keywords": ["героїв прац", "героев труд", "дружби народ", "дружбы народ", "наталії ужв", "наталии ужв", "бучм", "метробуд", "леся сердук", "леся сердюк", "корка", "північна салтів", "родников", "джерельн", "світл"],
    },
    {
        "id": "zhukovskogo",
        "name": "Селище Жуковського / П'ятихатки",
        "area": "м. Харків",
        "lat": 50.0595,
        "lng": 36.2860,
        "radius": 1800,
        "keywords": ["жуковськ", "жуковск", "астрономіч", "проскури", "чкалов", "вадика", "п'ятихат", "пятихат", "академіка курчатов", "білгородськ", "харківське шосе", "шишківк"],
    },
    {
        "id": "kyivsky_shevchenko",
        "name": "Журавлівка / вул. Шевченка",
        "area": "м. Харків",
        "lat": 50.0145,
        "lng": 36.2660,
        "radius": 1500,
        "keywords": ["шевченк", "матіюшенк", "матюшенк", "веснін", "веснина", "журавлів", "тахіаташ", "ромен ролан", "ромена ролан", "леся курбас", "саперн", "жилярд"],
    },
    {
        "id": "francuzky_zakhysnykiv",
        "name": "Захисників України / Французький б-р",
        "area": "м. Харків",
        "lat": 49.9915,
        "lng": 36.2755,
        "radius": 1450,
        "keywords": ["французьк", "академіка павлов", "захисників україн", "героїв харков", "московськ", "тарасенк", "плеханів", "молочн", "хемз", "польов", "семиград", "якір", "тюрін", "сабуров"],
    },
    {
        "id": "novi_doma",
        "name": "Нові Дома / Палац Спорту",
        "area": "м. Харків",
        "lat": 49.9615,
        "lng": 36.3220,
        "radius": 1850,
        "keywords": ["петра григоренк", "танкоп", "харківських дивіз", "жасмінов", "стадіонн", "садов", "олімпійськ", "героїв сталінград", "байрон", "ньютон", "льва ландау", "комунальн", "туркестан", "ощепков", "рибалк"],
    },
    {
        "id": "htz",
        "name": "ХТЗ / Індустріальний / Масельського",
        "area": "м. Харків",
        "lat": 49.9475,
        "lng": 36.3790,
        "radius": 2100,
        "keywords": ["архітектора альошин", "альошин", "миру", "біблик", "біблік", "індустріальн", "масельськ", "тракторобудівн", "фрунз", "пожарськ", "северина потоц", "луї пастер", "верстатобуд", "героїв харков, 2", "героїв харкова 2", "сантехзавод", "хтз", "дванадцятого квітн"],
    },
    {
        "id": "rogan",
        "name": "Рогань / Горизонт / Сонячний",
        "area": "м. Харків",
        "lat": 49.9210,
        "lng": 36.4340,
        "radius": 2000,
        "keywords": ["роган", "горизонт", "грицевц", "зубарєв", "сергія грицевц", "шариков", "велика кільцев", "ростовськ", "докучаєв"],
    },
    {
        "id": "nemyshlia",
        "name": "Немишля / Салтівка-південь",
        "area": "м. Харків",
        "lat": 49.9850,
        "lng": 36.3480,
        "radius": 1500,
        "keywords": ["немишл", "краснодарськ", "велозавод", "єдност", "амосов", "сонячн", "602"],
    },
    {
        "id": "kholodna_hora",
        "name": "Холодна Гора / Південний вокзал",
        "area": "м. Харків",
        "lat": 49.9855,
        "lng": 36.1830,
        "radius": 1700,
        "keywords": ["полтавськ", "холодногір", "єлізаров", "наріманов", "дудинськ", "пермськ", "кандар", "волонтерськ", "соціалістич", "клапцов", "григорів", "залютин", "вокзальн", "благовіщен", "коцарськ", "чеботар"],
    },
    {
        "id": "bavaria",
        "name": "Нова Баварія / Липовий Гай",
        "area": "м. Харків",
        "lat": 49.9560,
        "lng": 36.1650,
        "radius": 1850,
        "keywords": ["бавар", "любові мал", "постишев", "катаєв", "кибальчич", "даргомиж", "липовий гай", "канатн", "новожанів", "москалів", "селянськ", "конева", "гончарів", "власенк"],
    },
    {
        "id": "gagarina_odeska",
        "name": "пр. Гагаріна / Одеська / Основа",
        "area": "м. Харків",
        "lat": 49.9465,
        "lng": 36.2565,
        "radius": 1900,
        "keywords": ["гагарін", "одеськ", "одесск", "основ", "аеропорт", "зернов", "морозов", "матросов", "достоєвськ", "вальдай", "жихор", "деповськ", "ватутін", "георгіївськ", "конектор", "оргтехніка", "мегастар", "таврія", "федоренк"],
    },
    {
        "id": "sortuvannya",
        "name": "Сортування / Іванівка / Котлова",
        "area": "м. Харків",
        "lat": 50.0175,
        "lng": 36.1835,
        "radius": 1650,
        "keywords": ["велика панасів", "котлов", "сортув", "іванівк", "беркоса", "лозівськ", "черепанов", "новоіванів"],
    },
    {
        "id": "pisochyn",
        "name": "Пісочин",
        "area": "Приміська зона",
        "lat": 49.9540,
        "lng": 36.1050,
        "radius": 2000,
        "keywords": ["пісочин", "писочин", "мобіль", "квартальн"],
    },
    {
        "id": "solonytsivka",
        "name": "Солоницівка / Пересічне",
        "area": "Приміська зона",
        "lat": 49.9940,
        "lng": 36.0530,
        "radius": 2200,
        "keywords": ["солоницівк", "солоницывк", "пересічн", "подвірк"],
    },
    {
        "id": "liubotyn",
        "name": "Люботин",
        "area": "Харківський р-н",
        "lat": 49.9480,
        "lng": 35.9280,
        "radius": 2800,
        "keywords": ["люботин"],
    },
    {
        "id": "bezliudivka",
        "name": "Безлюдівка / Васищеве",
        "area": "Харківський р-н",
        "lat": 49.8690,
        "lng": 36.2690,
        "radius": 2200,
        "keywords": ["безлюдівк", "васищев"],
    },
    {
        "id": "vysokyi_merefa",
        "name": "Високий / Мерефа",
        "area": "Харківський р-н",
        "lat": 49.8550,
        "lng": 36.1150,
        "radius": 3200,
        "keywords": ["високий", "мереф", "бабаї", "покотилів"],
    },
    {
        "id": "chuhuiv",
        "name": "Чугуїв / Кочеток",
        "area": "Чугуївський р-н",
        "lat": 49.8350,
        "lng": 36.6850,
        "radius": 3200,
        "keywords": ["чугуїв", "чугуев", "кочеток", "есхар"],
    },
]


def main():
    raw = json.loads(ADDR_PATH.read_text(encoding="utf-8"))
    entries = raw.get("entries", [])

    output_zones = []
    for z in ZONES:
        kw_norms = [norm(k) for k in z["keywords"]]
        queue_weights: dict[str, int] = {}
        queue_counts: dict[str, int] = {}
        sample_streets: list[str] = []
        official_hits = 0
        ref_hits = 0

        for e in entries:
            is_kharkiv_zone = z["area"] == "м. Харків"
            entry_settlement = e.get("s", "")
            # Prevent oblast town streets (e.g. Шевченка in Валки) from polluting Kharkiv city districts
            if is_kharkiv_zone and not entry_settlement.startswith("м. Харків"):
                continue

            hay = norm(f"{entry_settlement} {e.get('a', '')}")
            if not any(k in hay for k in kw_norms):
                continue

            is_official = e.get("src") == "official_26_27"
            if is_official:
                official_hits += 1
            else:
                ref_hits += 1

            weight = 3 if is_official else 1
            for sq in e.get("queues", []):
                queue_weights[sq] = queue_weights.get(sq, 0) + weight
                queue_counts[sq] = queue_counts.get(sq, 0) + 1

            if len(sample_streets) < 5:
                txt = e.get("a", "").strip()
                snippet = txt[:95] + ("…" if len(txt) > 95 else "")
                if snippet not in sample_streets:
                    sample_streets.append(snippet)

        # Rank subqueues for this zone
        ranked = sorted(queue_weights.items(), key=lambda kv: (-kv[1], kv[0]))
        total_w = sum(queue_weights.values()) or 1
        top_queues = [
            {
                "q": sq,
                "pct": round((w / total_w) * 100),
                "hits": queue_counts[sq],
            }
            for sq, w in ranked[:6]
        ]

        output_zones.append({
            "id": z["id"],
            "name": z["name"],
            "area": z["area"],
            "lat": z["lat"],
            "lng": z["lng"],
            "radius": z["radius"],
            "totalMatches": official_hits + ref_hits,
            "officialHits": official_hits,
            "refHits": ref_hits,
            "queues": top_queues,
            "allQueues": [sq for sq, _ in ranked],
            "samples": sample_streets,
        })

    payload = {
        "meta": {
            "zoneCount": len(output_zones),
            "note": "Орієнтовна карта зон, побудована на основі аналізу 713 записів довідників Харківобленерго (2024 та 2026–2027).",
        },
        "zones": output_zones,
    }
    OUT_PATH.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    matched_zones = sum(1 for z in output_zones if z["totalMatches"] > 0)
    print(f"Saved {OUT_PATH} | zones={len(output_zones)}, with_matches={matched_zones}")
    for z in output_zones:
        top_str = ", ".join(f"{x['q']}({x['pct']}%)" for x in z["queues"][:3])
        print(f"  {z['name']:36s} | matches={z['totalMatches']:3d} | top: {top_str}")


if __name__ == "__main__":
    main()
