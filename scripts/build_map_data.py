#!/usr/bin/env python3
"""
Builds rich multi-layer polygon map data for Kharkiv -> data/map_zones.json:
  1. districts (9):       Real OpenStreetMap polygons of Kharkiv's 9 administrative districts.
  2. microdistricts (34): Seamless Voronoi-clipped polygons of Kharkiv's 34 famous microdistricts
                          clipped strictly inside each parent district's real OSM boundary!
  3. quarters (40+):      Exact OpenStreetMap polygons of numbered Kharkiv microdistricts/quarters
                          (Saltivka 520-626, North Saltivka 2-5, Oleksiivka 336-338, Rogan 759-761, etc.)
  4. suburbs (6):         Major nearby Kharkiv suburbs (Pisochyn, Solonytsivka, Liubotyn, Merefa, Bezliudivka, Chuhuiv).
"""

import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ADDR_PATH = ROOT / "data" / "addresses.json"
GEOM_PATH = ROOT / "data" / "kharkiv_districts_geom.json"
OSM_MICROS_PATH = ROOT / "data" / "kharkiv_micros_osm.json"
OBLAST_RAIONS_PATH = ROOT / "data" / "kharkiv_oblast_raions_osm.json"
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


# 9 official administrative districts of Kharkiv
DISTRICTS = [
    {
        "id": "shevchenkivskyi",
        "name": "Шевченківський район",
        "subtitle": "Олексіївка, Павлове Поле, 23 Серпня, Центр (захід), Сокільники",
        "keywords": ["шевченківськ", "дзержинськ", "науки", "23 серпн", "23 август", "отакара ярош", "дерев'янк", "деревянк", "новгородськ", "космонавт", "тобольськ", "клочківськ", "клочковск", "перемог", "людвига свобод", "людвіга свобод", "ахсаров", "цілиноград", "олексіїв", "алексеев", "архітектор", "ромен ролан", "ромена ролан", "сумск", "свобод", "римарск", "балакірєв", "старицьк"],
    },
    {
        "id": "kyivskyi",
        "name": "Київський район",
        "subtitle": "Центр (схід), Журавлівка, П'ятихатки, Жуковського, Шишківка, Данилівка",
        "keywords": ["київськ", "пушкинск", "сковород", "мироносиц", "алчевськ", "ярослава мудр", "короленк", "нікольськ", "шевченк", "матюшенк", "веснін", "журавлів", "жуковськ", "астрономіч", "проскури", "чкалов", "п'ятихат", "курчатов", "білгородськ", "харківське шосе", "шишківк", "данилів", "жилярд", "героїв прац", "дружби народ", "дафі", "караван", "леся сердук", "леся сердюк"],
    },
    {
        "id": "saltivskyi",
        "name": "Салтівський район",
        "subtitle": "Салтівка (520–607), Північна Салтівка, Барабашово, Академіка Павлова",
        "keywords": ["салтівськ", "салтовск", "московськ", "академіка павлов", "тракторобуд", "ювілейн", "юбилейн", "валентинів", "гвардійців", "широнінц", "гарібальд", "познанськ", "зубенк", "бучм", "метробуд", "наталії ужв", "барабаш", "французьк", "тюрін", "сабуров", "родников", "джерельн", "світл"],
    },
    {
        "id": "nemyshlianskyi",
        "name": "Немишлянський район",
        "subtitle": "Немишля, 602-й, Нові Дома (північ), Кулиничі, Масельського, Медкомплекс",
        "keywords": ["немишл", "фрунзенськ", "краснодарськ", "велозавод", "амосов", "медкомплекс", "602", "кулинич", "рибалк", "ощепков", "танкоп", "харківських дивіз", "жасмінов", "стадіонн", "масельськ", "героїв харков, 2", "героїв харкова 2", "героїв харкова, 2", "льва ландау"],
    },
    {
        "id": "industrialnyi",
        "name": "Індустріальний район",
        "subtitle": "ХТЗ, Рогань, Горизонт, Сонячний, Східний, Індустріальна",
        "keywords": ["індустріальн", "орджонікідз", "альошин", "миру", "біблик", "біблік", "пожарськ", "северина потоц", "луї пастер", "верстатобуд", "сантехзавод", "хтз", "дванадцятого квітн", "роган", "горизонт", "грицевц", "зубарєв", "шариков", "велика кільцев", "ростовськ", "докучаєв", "видавництво харків"],
    },
    {
        "id": "slobidskyi",
        "name": "Слобідський район",
        "subtitle": "Нові Дома (південь), Палац Спорту, Одеська (схід), Захисників України, Аеропорт",
        "keywords": ["слобідськ", "комінтернів", "петра григоренк", "садов", "олімпійськ", "героїв сталінград", "байрон", "ньютон", "комунальн", "туркестан", "захисників україн", "тарасенк", "плеханів", "морозов", "матросов", "польов", "аеропорт", "федоренк", "героїв харков, 1", "героїв харкова, 1", "хемз"],
    },
    {
        "id": "osnovianskyi",
        "name": "Основ'янський район",
        "subtitle": "Основа, пр. Гагаріна, Жихор, Левада, Одеська (захід), Москалівка (схід)",
        "keywords": ["основ'ян", "основян", "червонозавод", "гагарін", "одеськ", "одесск", "основ", "зернов", "достоєвськ", "вальдай", "жихор", "деповськ", "ватутін", "георгіївськ", "конектор", "оргтехніка", "мегастар", "таврія", "молочн", "левад", "паркова (червонозавод"],
    },
    {
        "id": "novobavarskyi",
        "name": "Новобаварський район",
        "subtitle": "Нова Баварія, Липовий Гай, Новожанове, Москалівка (захід), Гончарівка",
        "keywords": ["новобавар", "жовтнев", "бавар", "любові мал", "постишев", "катаєв", "кибальчич", "даргомиж", "липовий гай", "канатн", "новожанів", "москалів", "селянськ", "конева", "гончарів", "власенк", "шалімов", "відроджен"],
    },
    {
        "id": "kholodnohirskyi",
        "name": "Холодногірський район",
        "subtitle": "Холодна Гора, Залютине, Південний вокзал, Сортування, Іванівка, Лиса Гора",
        "keywords": ["холодногір", "ленінськ", "полтавськ", "єлізаров", "наріманов", "дудинськ", "пермськ", "волонтерськ", "соціалістич", "клапцов", "григорів", "залютин", "вокзальн", "благовіщен", "коцарськ", "чеботар", "велика панасів", "котлов", "сортув", "іванівк", "беркоса", "лозівськ", "черепанов"],
    },
]

# 34 famous Kharkiv microdistricts partitioned cleanly inside their parent district's real OSM polygon!
MICRODISTRICTS = [
    # Шевченківський (4)
    {"id": "m_oleksiivka", "district": "shevchenkivskyi", "name": "Олексіївка", "short": "Олексіївка", "lat": 50.0620, "lng": 36.2030, "keywords": ["перемог", "людвига свобод", "людвіга свобод", "ахсаров", "цілиноград", "олексіїв", "алексеев", "архітектор"]},
    {"id": "m_pavlove_pole", "district": "shevchenkivskyi", "name": "Павлове Поле / 23 Серпня", "short": "Павлове Поле", "lat": 50.0360, "lng": 36.2200, "keywords": ["23 серпн", "23 август", "отакара ярош", "дерев'янк", "деревянк", "тобольськ", "космонавт", "старицьк", "балакірєв", "шекспір"]},
    {"id": "m_sokilnyky", "district": "shevchenkivskyi", "name": "Сокільники / Лісопарк", "short": "Сокільники", "lat": 50.0440, "lng": 36.2520, "keywords": ["новгородськ", "білгородськ", "дерев'янк", "сокільник", "сумск", "динамів"]},
    {"id": "m_center_west", "district": "shevchenkivskyi", "name": "Центр (Держпром / Наукова)", "short": "Наукова", "lat": 50.0080, "lng": 36.2220, "keywords": ["науки", "ромен ролан", "ромена ролан", "клочківськ", "клочковск", "свобод", "римарск", "сумск", "данилевськ", "культури"]},

    # Київський (6)
    {"id": "m_piatykhatky", "district": "kyivskyi", "name": "П'ятихатки", "short": "П'ятихатки", "lat": 50.0890, "lng": 36.2620, "keywords": ["п'ятихат", "курчатов", "лейпунськ", "академічна", "білгородськ"]},
    {"id": "m_zhukovskogo", "district": "kyivskyi", "name": "Сел. Жуковського", "short": "Жуковського", "lat": 50.0560, "lng": 36.2830, "keywords": ["жуковськ", "астрономіч", "проскури", "чкалов", "харківське шосе"]},
    {"id": "m_danylivka", "district": "kyivskyi", "name": "Велика Данилівка / Шишківка", "short": "Данилівка", "lat": 50.0490, "lng": 36.3220, "keywords": ["шишківк", "данилів", "жилярд", "героїв прац", "дафі", "караван"]},
    {"id": "m_pivn_salt_w", "district": "kyivskyi", "name": "Північна Салтівка (зах. / Героїв Праці)", "short": "Героїв Праці", "lat": 50.0365, "lng": 36.3480, "keywords": ["героїв прац", "дружби народ", "леся сердук", "леся сердюк", "родников", "джерельн", "світл"]},
    {"id": "m_zhuravlivka", "district": "kyivskyi", "name": "Журавлівка / вул. Шевченка", "short": "Журавлівка", "lat": 50.0150, "lng": 36.2680, "keywords": ["шевченк", "матюшенк", "веснін", "журавлів", "тахіаташ", "саперн"]},
    {"id": "m_center_east", "district": "kyivskyi", "name": "Центр (Нагірний / Пушкінська)", "short": "Центр", "lat": 50.0010, "lng": 36.2450, "keywords": ["пушкинск", "сковород", "мироносиц", "алчевськ", "ярослава мудр", "короленк", "нікольськ"]},

    # Салтівський (4)
    {"id": "m_pivn_salt_e", "district": "saltivskyi", "name": "Північна Салтівка (сх. / Бучми)", "short": "Півн. Салтівка", "lat": 50.0370, "lng": 36.3650, "keywords": ["бучм", "метробуд", "наталії ужв", "дружби народ", "леся сердюк", "героїв прац"]},
    {"id": "m_salt_520", "district": "saltivskyi", "name": "Салтівка (520–535 мкрн)", "short": "Салт. 520-535", "lat": 50.0170, "lng": 36.3480, "keywords": ["валентинів", "гвардійців", "широнінц", "тракторобуд", "академіка павлов", "зубенк", "бучм"]},
    {"id": "m_salt_601", "district": "saltivskyi", "name": "Салтівка (601–607 мкрн)", "short": "Салт. 601-607", "lat": 49.9970, "lng": 36.3510, "keywords": ["салтівськ", "салтовск", "ювілейн", "юбилейн", "гарібальд", "познанськ", "тракторобуд"]},
    {"id": "m_barabashovo", "district": "saltivskyi", "name": "Барабашово / Тюрінка", "short": "Барабашово", "lat": 49.9990, "lng": 36.3020, "keywords": ["барабаш", "французьк", "тюрін", "сабуров", "академіка павлов", "якір"]},

    # Немишлянський (4)
    {"id": "m_602", "district": "nemyshlianskyi", "name": "602-й / Медкомплекс", "short": "602-й", "lat": 49.9890, "lng": 36.3570, "keywords": ["602", "амосов", "медкомплекс", "салтівськ", "велозавод"]},
    {"id": "m_nemyshlia", "district": "nemyshlianskyi", "name": "Немишля / Краснодарська", "short": "Немишля", "lat": 49.9830, "lng": 36.3320, "keywords": ["немишл", "краснодарськ", "велозавод", "тракторобуд", "льва ландау"]},
    {"id": "m_kulynychi", "district": "nemyshlianskyi", "name": "Кулиничі / Затишшя", "short": "Кулиничі", "lat": 49.9780, "lng": 36.4050, "keywords": ["кулинич", "затиш", "немишл", "краснодарськ"]},
    {"id": "m_novi_doma_n", "district": "nemyshlianskyi", "name": "Нові Дома (північ) / Масельського", "short": "Масельського", "lat": 49.9610, "lng": 36.3420, "keywords": ["рибалк", "ощепков", "танкоп", "харківських дивіз", "жасмінов", "стадіонн", "масельськ", "героїв харков, 2", "героїв харкова 2"]},

    # Індустріальний (4)
    {"id": "m_htz", "district": "industrialnyi", "name": "ХТЗ / Індустріальна", "short": "ХТЗ", "lat": 49.9510, "lng": 36.3740, "keywords": ["альошин", "миру", "біблик", "біблік", "індустріальн", "хтз", "дванадцятого квітн", "фрунз", "пожарськ"]},
    {"id": "m_skhidnyi", "district": "industrialnyi", "name": "Східний / Плитковий", "short": "Східний", "lat": 49.9410, "lng": 36.4120, "keywords": ["северина потоц", "луї пастер", "верстатобуд", "сантехзавод", "шариков", "велика кільцев"]},
    {"id": "m_rogan", "district": "industrialnyi", "name": "Рогань", "short": "Рогань", "lat": 49.9180, "lng": 36.4120, "keywords": ["роган", "грицевц", "зубарєв", "докучаєв", "ростовськ"]},
    {"id": "m_horyzont", "district": "industrialnyi", "name": "Горизонт / Сонячний", "short": "Горизонт", "lat": 49.9270, "lng": 36.4420, "keywords": ["горизонт", "велика кільцев", "роган", "бульвар грицевц", "ростовськ"]},

    # Слобідський (3)
    {"id": "m_zakhysnykiv", "district": "slobidskyi", "name": "Захисників України / ХЕМЗ", "short": "ХЕМЗ", "lat": 49.9850, "lng": 36.2710, "keywords": ["захисників україн", "тарасенк", "плеханів", "польов", "героїв харков, 1", "хемз", "морозов"]},
    {"id": "m_novi_doma_s", "district": "slobidskyi", "name": "Нові Дома / Палац Спорту", "short": "Нові Дома", "lat": 49.9580, "lng": 36.3110, "keywords": ["петра григоренк", "садов", "олімпійськ", "героїв сталінград", "байрон", "ньютон", "комунальн", "туркестан"]},
    {"id": "m_odeska_aero", "district": "slobidskyi", "name": "Одеська (сх.) / Аеропорт", "short": "Аеропорт", "lat": 49.9320, "lng": 36.2860, "keywords": ["аеропорт", "федоренк", "героїв сталінград", "ньютон", "морозов", "матросов"]},

    # Основ'янський (3)
    {"id": "m_levada", "district": "osnovianskyi", "name": "Левада / Центр-південь", "short": "Левада", "lat": 49.9760, "lng": 36.2450, "keywords": ["гагарін", "левад", "молочн", "георгіївськ", "оргтехніка", "конектор"]},
    {"id": "m_osnova", "district": "osnovianskyi", "name": "Основа / Одеська (зах.)", "short": "Основа", "lat": 49.9460, "lng": 36.2500, "keywords": ["основ", "одеськ", "одесск", "зернов", "достоєвськ", "вальдай", "деповськ", "ватутін", "мегастар", "таврія"]},
    {"id": "m_zhykhor", "district": "osnovianskyi", "name": "Жихор", "short": "Жихор", "lat": 49.9080, "lng": 36.2520, "keywords": ["жихор", "гагарін", "основ", "достоєвськ"]},

    # Новобаварський (3)
    {"id": "m_honcharivka", "district": "novobavarskyi", "name": "Гончарівка / Москалівка", "short": "Москалівка", "lat": 49.9740, "lng": 36.2120, "keywords": ["москалів", "гончарів", "конева", "власенк", "катеринин"]},
    {"id": "m_bavaria", "district": "novobavarskyi", "name": "Нова Баварія", "short": "Нова Баварія", "lat": 49.9580, "lng": 36.1560, "keywords": ["бавар", "любові мал", "постишев", "катаєв", "кибальчич", "даргомиж", "канатн"]},
    {"id": "m_lypovyi_hai", "district": "novobavarskyi", "name": "Липовий Гай / Новожанове", "short": "Липовий Гай", "lat": 49.9420, "lng": 36.1950, "keywords": ["липовий гай", "новожанів", "селянськ", "шалімов", "відроджен"]},

    # Холодногірський (3)
    {"id": "m_sortuvannya", "district": "kholodnohirskyi", "name": "Сортування / Іванівка", "short": "Сортування", "lat": 50.0220, "lng": 36.1850, "keywords": ["велика панасів", "котлов", "сортув", "іванівк", "беркоса", "лозівськ", "черепанов"]},
    {"id": "m_kholodna_hora", "district": "kholodnohirskyi", "name": "Холодна Гора / Півд. вокзал", "short": "Холодна Гора", "lat": 49.9850, "lng": 36.1920, "keywords": ["полтавськ", "холодногір", "єлізаров", "наріманов", "дудинськ", "вокзальн", "благовіщен", "коцарськ", "чеботар", "клапцов"]},
    {"id": "m_zaliutyne", "district": "kholodnohirskyi", "name": "Залютине / Лиса Гора", "short": "Залютине", "lat": 49.9920, "lng": 36.1480, "keywords": ["залютин", "волонтерськ", "соціалістич", "пермськ", "григорів", "полтавськ"]},
]

# 7 official administrative raions of Kharkiv Oblast (real OSM polygons)
OBLAST_RAIONS = [
    {
        "id": "r_kharkivskyi",
        "osmName": "Харківський район",
        "name": "Харківський район",
        "short": "Харківський р-н",
        "alertsSlug": "harkivskij-rayon",
        "subtitle": "Ч. Лозова, Мала Данилівка, Дергачі, Циркуни, Солоницівка, Пісочин, Люботин, Мерефа, Високий, Безлюдівка, Н. Водолага",
        "keywords": ["харківськ", "дергач", "мала данил", "м.данил", "солониців", "пісочин", "люботин", "мереф", "високий", "покотилів", "безлюдів", "васищев", "південне", "буди", "водолаг", "роган", "вільшан", "коротич", "докучаєв"],
    },
    {
        "id": "r_chuhuivskyi",
        "osmName": "Чугуївський район",
        "name": "Чугуївський район",
        "short": "Чугуївський р-н",
        "alertsSlug": "chuguyivskij-rayon",
        "subtitle": "Чугуїв, Зміїв, Слобожанське, Есхар, Кочеток, Новопокровка, Малинівка, Старий Салтів, Печеніги, Вовчанськ",
        "keywords": ["чугуїв", "чугуев", "зміїв", "слобожанськ", "есхар", "кочеток", "новопокров", "малинівк", "вовчанськ", "введенк", "коробов", "коропов", "геївк", "лиман"],
    },
    {
        "id": "r_bohodukhivskyi",
        "osmName": "Богодухівський район",
        "name": "Богодухівський район",
        "short": "Богодухівський р-н",
        "alertsSlug": "bogoduhivskij-rayon",
        "subtitle": "Богодухів, Валки, Золочів, Краснокутськ, Коломак, Ков'яги",
        "keywords": ["богодух", "валк", "золочів", "краснокут", "коломак", "ков'яг", "пархомів", "шарівк", "мерчик"],
    },
    {
        "id": "r_iziumskyi",
        "osmName": "Ізюмський район",
        "name": "Ізюмський район",
        "short": "Ізюмський р-н",
        "alertsSlug": "izyumskij-rayon",
        "subtitle": "Ізюм, Балаклія, Барвінкове, Савинці, Донець, Борова",
        "keywords": ["ізюм", "балакл", "барвінк", "барвенк", "савинц", "донець", "боров", "андріївк"],
    },
    {
        "id": "r_lozivskyi",
        "osmName": "Лозівський район",
        "name": "Лозівський район",
        "short": "Лозівський р-н",
        "alertsSlug": "lozivskij-rayon",
        "subtitle": "Лозова, Златопіль (Первомайський), Близнюки, Панютине, Краснопавлівка",
        "keywords": ["лозов", "первомайск", "златоп", "близнюк", "панютин", "краснопавл", "біляївк", "олексіївськ"],
    },
    {
        "id": "r_berestynskyi",
        "osmName": "Берестинський район",
        "name": "Берестинський район",
        "short": "Берестинський р-н",
        "alertsSlug": "berestinskij-rayon",
        "subtitle": "Берестин (Красноград), Кегичівка, Сахновщина, Зачепилівка",
        "keywords": ["берестин", "красноград", "кегичів", "сахновщин", "зачепил", "старовір", "наталине"],
    },
    {
        "id": "r_kupianskyi",
        "osmName": "Куп’янський район",
        "name": "Куп'янський район",
        "short": "Куп'янський р-н",
        "alertsSlug": "kupyanskij-rayon",
        "subtitle": "Куп'янськ, Шевченкове, Великий Бурлук, Дворічна, Ківшарівка",
        "keywords": ["куп'ян", "купян", "шевченков", "великий бурлук", "дворіч", "ківшар"],
    },
]

# Key cities, towns & settlements across Kharkiv Oblast (exact OSM coordinates)
OBLAST_TOWNS = [
    # --- Харківський район (24 НП) ---
    {"id": "t_ch_lozova", "raion": "r_kharkivskyi", "name": "с. Черкаська Лозова", "short": "Ч. Лозова", "hromada": "Малоданилівська громада", "lat": 50.1045, "lng": 36.2223, "major": True, "keywords": ["черкаська лозов", "ч.лозов", "мала данил", "м.данил"], "fallbackQueues": ["1.2", "1.1", "3.1", "3.2"]},
    {"id": "t_m_danylivka", "raion": "r_kharkivskyi", "name": "с-ще Мала Данилівка", "short": "М. Данилівка", "hromada": "Малоданилівська громада", "lat": 50.0635, "lng": 36.1636, "major": False, "keywords": ["мала данил", "м.данил"]},
    {"id": "t_derhachi", "raion": "r_kharkivskyi", "name": "м. Дергачі", "short": "Дергачі", "hromada": "Дергачівська громада", "alertsSlug": "harkivskij-rayon/dergachivska-terytorialna-hromada", "lat": 50.1071, "lng": 36.1206, "major": True, "keywords": ["дергач"]},
    {"id": "t_slatyne", "raion": "r_kharkivskyi", "name": "с-ще Слатине", "short": "Слатине", "hromada": "Дергачівська громада", "alertsSlug": "harkivskij-rayon/dergachivska-terytorialna-hromada", "lat": 50.2091, "lng": 36.1572, "major": False, "keywords": ["слатин", "дергач"]},
    {"id": "t_tsyrkuny", "raion": "r_kharkivskyi", "name": "с. Циркуни", "short": "Циркуни", "hromada": "Циркунівська громада", "lat": 50.0820, "lng": 36.3871, "major": True, "keywords": ["циркун"]},
    {"id": "t_rus_lozova", "raion": "r_kharkivskyi", "name": "с. Руська Лозова", "short": "Р. Лозова", "hromada": "Дергачівська громада", "alertsSlug": "harkivskij-rayon/dergachivska-terytorialna-hromada", "lat": 50.1417, "lng": 36.2863, "major": False, "keywords": ["руська лозов", "дергач"]},
    {"id": "t_lyptsi", "raion": "r_kharkivskyi", "name": "с. Липці", "short": "Липці", "hromada": "Липецька громада", "alertsSlug": "harkivskij-rayon/lipecka-terytorialna-hromada", "lat": 50.2037, "lng": 36.4244, "major": False, "keywords": ["липц"]},
    {"id": "t_vilkhivka", "raion": "r_kharkivskyi", "name": "с. Вільхівка", "short": "Вільхівка", "hromada": "Вільхівська громада", "alertsSlug": "harkivskij-rayon/vilhivska-terytorialna-hromada", "lat": 49.9875, "lng": 36.5137, "major": False, "keywords": ["вільхівк"]},
    {"id": "t_solonytsivka", "raion": "r_kharkivskyi", "name": "с-ще Солоницівка", "short": "Солоницівка", "hromada": "Солоницівська громада", "alertsSlug": "harkivskij-rayon/solonicivska-terytorialna-hromada", "lat": 49.9906, "lng": 36.0551, "major": True, "keywords": ["солоницівк", "солоницывк", "подворк", "подвірк"]},
    {"id": "t_pisochyn", "raion": "r_kharkivskyi", "name": "с-ще Пісочин", "short": "Пісочин", "hromada": "Пісочинська громада", "lat": 49.9548, "lng": 36.1039, "major": True, "keywords": ["пісочин", "писочин"]},
    {"id": "t_korotych", "raion": "r_kharkivskyi", "name": "с-ще Коротич", "short": "Коротич", "hromada": "Пісочинська громада", "lat": 49.9517, "lng": 36.0396, "major": False, "keywords": ["коротич", "пісочин"]},
    {"id": "t_liubotyn", "raion": "r_kharkivskyi", "name": "м. Люботин", "short": "Люботин", "hromada": "Люботинська громада", "alertsSlug": "harkivskij-rayon/lyubotinska-terytorialna-hromada", "lat": 49.9436, "lng": 35.9185, "major": True, "keywords": ["люботин"]},
    {"id": "t_vilshany", "raion": "r_kharkivskyi", "name": "с-ще Вільшани", "short": "Вільшани", "hromada": "Солоницівська громада", "alertsSlug": "harkivskij-rayon/solonicivska-terytorialna-hromada", "lat": 50.0514, "lng": 35.8839, "major": False, "keywords": ["вільшан", "ольшан"]},
    {"id": "t_budy", "raion": "r_kharkivskyi", "name": "с-ще Буди", "short": "Буди", "hromada": "Південноміська громада", "lat": 49.8916, "lng": 36.0238, "major": False, "keywords": ["буди"]},
    {"id": "t_pokotylivka", "raion": "r_kharkivskyi", "name": "с-ще Покотилівка", "short": "Покотилівка", "hromada": "Височанська громада", "alertsSlug": "harkivskij-rayon/visochanska-terytorialna-hromada", "lat": 49.9161, "lng": 36.1804, "major": False, "keywords": ["покотилів"]},
    {"id": "t_vysokyi", "raion": "r_kharkivskyi", "name": "с-ще Високий", "short": "Високий", "hromada": "Височанська громада", "alertsSlug": "harkivskij-rayon/visochanska-terytorialna-hromada", "lat": 49.8912, "lng": 36.1287, "major": True, "keywords": ["високий"]},
    {"id": "t_pivdenne", "raion": "r_kharkivskyi", "name": "м. Південне", "short": "Південне", "hromada": "Південноміська громада", "lat": 49.8847, "lng": 36.0667, "major": False, "keywords": ["південне"]},
    {"id": "t_merefa", "raion": "r_kharkivskyi", "name": "м. Мерефа", "short": "Мерефа", "hromada": "Мереф'янська громада", "alertsSlug": "harkivskij-rayon/merefyanska-terytorialna-hromada", "lat": 49.8183, "lng": 36.0629, "major": True, "keywords": ["мереф"]},
    {"id": "t_bezliudivka", "raion": "r_kharkivskyi", "name": "с-ще Безлюдівка", "short": "Безлюдівка", "hromada": "Безлюдівська громада", "lat": 49.8707, "lng": 36.2985, "major": True, "keywords": ["безлюдів"]},
    {"id": "t_vasyshcheve", "raion": "r_kharkivskyi", "name": "с-ще Васищеве", "short": "Васищеве", "hromada": "Безлюдівська громада", "lat": 49.8354, "lng": 36.3312, "major": False, "keywords": ["васищев"]},
    {"id": "t_khorosheve", "raion": "r_kharkivskyi", "name": "с-ще Хорошеве", "short": "Хорошеве", "hromada": "Безлюдівська громада", "lat": 49.8534, "lng": 36.2240, "major": False, "keywords": ["хорошев", "безлюдів"]},
    {"id": "t_nova_vodolaha", "raion": "r_kharkivskyi", "name": "с-ще Нова Водолага", "short": "Н. Водолага", "hromada": "Нововодолазька громада", "alertsSlug": "harkivskij-rayon/novovodolazka-terytorialna-hromada", "lat": 49.7181, "lng": 35.8602, "major": True, "keywords": ["водолаг"]},
    {"id": "t_rohan_smt", "raion": "r_kharkivskyi", "name": "с-ще Рогань", "short": "Рогань (с-ще)", "hromada": "Роганська громада", "lat": 49.9035, "lng": 36.4791, "major": False, "keywords": ["смт роган", "роган"]},
    {"id": "t_dokuchaievske", "raion": "r_kharkivskyi", "name": "с-ще Докучаєвське", "short": "Докучаєвське", "hromada": "Роганська громада", "lat": 49.8940, "lng": 36.4496, "major": False, "keywords": ["докучаєв"]},

    # --- Чугуївський район (10 НП) ---
    {"id": "t_chuhuiv", "raion": "r_chuhuivskyi", "name": "м. Чугуїв", "short": "Чугуїв", "hromada": "Чугуївська громада", "lat": 49.8366, "lng": 36.6899, "major": True, "keywords": ["чугуїв", "чугуев"]},
    {"id": "t_zmiiv", "raion": "r_chuhuivskyi", "name": "м. Зміїв", "short": "Зміїв", "hromada": "Зміївська громада", "lat": 49.7019, "lng": 36.3633, "major": True, "keywords": ["зміїв"]},
    {"id": "t_slobozhanske", "raion": "r_chuhuivskyi", "name": "м. Слобожанське", "short": "Слобожанське", "hromada": "Слобожанська громада", "lat": 49.5990, "lng": 36.5242, "major": True, "keywords": ["слобожанськ"]},
    {"id": "t_eskhar", "raion": "r_chuhuivskyi", "name": "с-ще Есхар", "short": "Есхар", "hromada": "Новопокровська громада", "lat": 49.7953, "lng": 36.5927, "major": False, "keywords": ["есхар"]},
    {"id": "t_kochetok", "raion": "r_chuhuivskyi", "name": "с-ще Кочеток", "short": "Кочеток", "hromada": "Чугуївська громада", "lat": 49.8720, "lng": 36.7255, "major": False, "keywords": ["кочеток"]},
    {"id": "t_novopokrovka", "raion": "r_chuhuivskyi", "name": "с-ще Новопокровка", "short": "Новопокровка", "hromada": "Новопокровська громада", "lat": 49.8377, "lng": 36.5550, "major": False, "keywords": ["новопокров"]},
    {"id": "t_malynivka", "raion": "r_chuhuivskyi", "name": "с-ще Малинівка", "short": "Малинівка", "hromada": "Малинівська громада", "lat": 49.8007, "lng": 36.7181, "major": False, "keywords": ["малинівк", "малинік"]},
    {"id": "t_staryi_saltiv", "raion": "r_chuhuivskyi", "name": "с-ще Старий Салтів", "short": "Ст. Салтів", "hromada": "Старосалтівська громада", "lat": 50.0719, "lng": 36.7861, "major": False, "keywords": ["старий салтів", "салтів"]},
    {"id": "t_pechenihy", "raion": "r_chuhuivskyi", "name": "с-ще Печеніги", "short": "Печеніги", "hromada": "Печенізька громада", "lat": 49.8655, "lng": 36.9398, "major": False, "keywords": ["печеніг"]},
    {"id": "t_vovchansk", "raion": "r_chuhuivskyi", "name": "м. Вовчанськ", "short": "Вовчанськ", "hromada": "Вовчанська громада", "alertsSlug": "chuguyivskij-rayon/vovchanska-terytorialna-hromada", "lat": 50.2929, "lng": 36.9370, "major": True, "keywords": ["вовчанськ"]},

    # --- Богодухівський район (6 НП) ---
    {"id": "t_bohodukhiv", "raion": "r_bohodukhivskyi", "name": "м. Богодухів", "short": "Богодухів", "hromada": "Богодухівська громада", "alertsSlug": "bogoduhivskij-rayon/bogoduhivska-terytorialna-hromada", "lat": 50.1602, "lng": 35.5221, "major": True, "keywords": ["богодух"]},
    {"id": "t_valky", "raion": "r_bohodukhivskyi", "name": "м. Валки", "short": "Валки", "hromada": "Валківська громада", "alertsSlug": "bogoduhivskij-rayon/valkivska-terytorialna-hromada", "lat": 49.8306, "lng": 35.6088, "major": True, "keywords": ["валк"]},
    {"id": "t_zolochiv", "raion": "r_bohodukhivskyi", "name": "с-ще Золочів", "short": "Золочів", "hromada": "Золочівська громада", "lat": 50.2791, "lng": 35.9824, "major": True, "keywords": ["золочів"]},
    {"id": "t_krasnokutsk", "raion": "r_bohodukhivskyi", "name": "с-ще Краснокутськ", "short": "Краснокутськ", "hromada": "Краснокутська громада", "lat": 50.0626, "lng": 35.1648, "major": True, "keywords": ["краснокут"]},
    {"id": "t_kolomak", "raion": "r_bohodukhivskyi", "name": "с-ще Коломак", "short": "Коломак", "hromada": "Коломацька громада", "lat": 49.8436, "lng": 35.3135, "major": False, "keywords": ["коломак"]},
    {"id": "t_koviahy", "raion": "r_bohodukhivskyi", "name": "с-ще Ков'яги", "short": "Ков'яги", "hromada": "Валківська громада", "lat": 49.9044, "lng": 35.5694, "major": False, "keywords": ["ков'яг"]},

    # --- Ізюмський район (6 НП) ---
    {"id": "t_izium", "raion": "r_iziumskyi", "name": "м. Ізюм", "short": "Ізюм", "hromada": "Ізюмська громада", "lat": 49.1913, "lng": 37.2784, "major": True, "keywords": ["ізюм"]},
    {"id": "t_balakliia", "raion": "r_iziumskyi", "name": "м. Балаклія", "short": "Балаклія", "hromada": "Балаклійська громада", "alertsSlug": "izyumskij-rayon/balaklijska-terytorialna-hromada", "lat": 49.4521, "lng": 36.8398, "major": True, "keywords": ["балакл"]},
    {"id": "t_barvinkove", "raion": "r_iziumskyi", "name": "м. Барвінкове", "short": "Барвінкове", "hromada": "Барвінківська громада", "alertsSlug": "izyumskij-rayon/barvinkivska-terytorialna-hromada", "lat": 48.9030, "lng": 37.0246, "major": True, "keywords": ["барвінк", "барвенк"]},
    {"id": "t_savyntsi", "raion": "r_iziumskyi", "name": "с-ще Савинці", "short": "Савинці", "hromada": "Савинська громада", "lat": 49.3960, "lng": 37.0502, "major": False, "keywords": ["савинц"]},
    {"id": "t_donets", "raion": "r_iziumskyi", "name": "с-ще Донець", "short": "Донець", "hromada": "Донецька громада", "lat": 49.5092, "lng": 36.5696, "major": False, "keywords": ["донець", "андріївк"]},
    {"id": "t_borova", "raion": "r_iziumskyi", "name": "с-ще Борова", "short": "Борова", "hromada": "Борівська громада", "lat": 49.3799, "lng": 37.6253, "major": False, "keywords": ["боров"]},

    # --- Лозівський район (5 НП) ---
    {"id": "t_lozova", "raion": "r_lozivskyi", "name": "м. Лозова", "short": "Лозова", "hromada": "Лозівська громада", "lat": 48.8842, "lng": 36.3160, "major": True, "keywords": ["лозова", "м.лозов", "м. лозов"]},
    {"id": "t_zlatopil", "raion": "r_lozivskyi", "name": "м. Златопіль (Первомайський)", "short": "Златопіль", "hromada": "Златопільська громада", "alertsSlug": "lozivskij-rayon/pervomajska-terytorialna-hromada", "lat": 49.3896, "lng": 36.2127, "major": True, "keywords": ["первомайск", "златоп"]},
    {"id": "t_blyzniuky", "raion": "r_lozivskyi", "name": "с-ще Близнюки", "short": "Близнюки", "hromada": "Близнюківська громада", "lat": 48.8531, "lng": 36.5519, "major": True, "keywords": ["близнюк"]},
    {"id": "t_paniutyne", "raion": "r_lozivskyi", "name": "с-ще Панютине", "short": "Панютине", "hromada": "Лозівська громада", "lat": 48.9380, "lng": 36.2830, "major": False, "keywords": ["панютин"]},
    {"id": "t_krasnopavlivka", "raion": "r_lozivskyi", "name": "с-ще Краснопавлівка", "short": "Краснопавлівка", "hromada": "Лозівська громада", "lat": 49.1370, "lng": 36.3208, "major": False, "keywords": ["краснопавл"]},

    # --- Берестинський район (4 НП) ---
    {"id": "t_berestyn", "raion": "r_berestynskyi", "name": "м. Берестин (Красноград)", "short": "Берестин", "hromada": "Берестинська громада", "alertsSlug": "berestinskij-rayon/krasnogradska-terytorialna-hromada", "lat": 49.3741, "lng": 35.4494, "major": True, "keywords": ["берестин", "красноград"]},
    {"id": "t_kehychivka", "raion": "r_berestynskyi", "name": "с-ще Кегичівка", "short": "Кегичівка", "hromada": "Кегичівська громада", "lat": 49.2891, "lng": 35.7626, "major": True, "keywords": ["кегичів"]},
    {"id": "t_sakhnovshchyna", "raion": "r_berestynskyi", "name": "с-ще Сахновщина", "short": "Сахновщина", "hromada": "Сахновщинська громада", "lat": 49.1517, "lng": 35.8753, "major": True, "keywords": ["сахновщин"]},
    {"id": "t_zachepylivka", "raion": "r_berestynskyi", "name": "с-ще Зачепилівка", "short": "Зачепилівка", "hromada": "Зачепилівська громада", "lat": 49.1955, "lng": 35.2409, "major": False, "keywords": ["зачепил"]},

    # --- Куп'янський район (4 НП) ---
    {"id": "t_kupiansk", "raion": "r_kupianskyi", "name": "м. Куп'янськ", "short": "Куп'янськ", "hromada": "Куп'янська громада", "lat": 49.7114, "lng": 37.6139, "major": True, "keywords": ["куп'ян", "купян"]},
    {"id": "t_shevchenkove", "raion": "r_kupianskyi", "name": "с-ще Шевченкове", "short": "Шевченкове", "hromada": "Шевченківська громада", "lat": 49.6950, "lng": 37.1753, "major": True, "keywords": ["шевченков"]},
    {"id": "t_velykyi_burluk", "raion": "r_kupianskyi", "name": "с-ще Великий Бурлук", "short": "В. Бурлук", "hromada": "Великобурлуцька громада", "lat": 50.0597, "lng": 37.3855, "major": True, "keywords": ["великий бурлук", "бурлук"]},
    {"id": "t_dvorichna", "raion": "r_kupianskyi", "name": "с-ще Дворічна", "short": "Дворічна", "hromada": "Дворічанська громада", "lat": 49.8509, "lng": 37.6826, "major": False, "keywords": ["дворіч"]},
]

# 6 major nearby suburbs (kept for backwards compatibility)
SUBURBS = [
    {"id": "pisochyn", "name": "Пісочин", "area": "Приміська зона", "lat": 49.9540, "lng": 36.1050, "radius": 1800, "keywords": ["пісочин", "писочин", "мобіль", "квартальн"]},
    {"id": "solonytsivka", "name": "Солоницівка / Пересічне", "area": "Приміська зона", "lat": 49.9940, "lng": 36.0530, "radius": 2000, "keywords": ["солоницівк", "солоницывк", "пересічн", "подвірк"]},
    {"id": "liubotyn", "name": "Люботин", "area": "Харківський р-н", "lat": 49.9480, "lng": 35.9280, "radius": 2500, "keywords": ["люботин"]},
    {"id": "bezliudivka", "name": "Безлюдівка / Васищеве", "area": "Харківський р-н", "lat": 49.8690, "lng": 36.2690, "radius": 2000, "keywords": ["безлюдівк", "васищев"]},
    {"id": "vysokyi_merefa", "name": "Високий / Мерефа", "area": "Харківський р-н", "lat": 49.8550, "lng": 36.1150, "radius": 2800, "keywords": ["високий", "мереф", "бабаї", "покотилів"]},
    {"id": "chuhuiv", "name": "Чугуїв / Кочеток", "area": "Чугуївський р-н", "lat": 49.8350, "lng": 36.6850, "radius": 2800, "keywords": ["чугуїв", "чугуев", "кочеток", "есхар"]},
]


# --- Geometry: Sutherland-Hodgman half-plane clipping for exact Voronoi partition inside a district polygon ---
def clip_polygon_halfplane(poly: list[list[float]], ax: float, ay: float, bx: float, by: float) -> list[list[float]]:
    """Keep points closer to seed A (ax, ay) than seed B (bx, by) using cos(lat) aspect correction."""
    if not poly:
        return []
    cos_lat = math.cos(math.radians(50.0))
    # Work in metric-ish scaled coordinates: x = lng * cos_lat, y = lat
    mx = (ax + bx) * 0.5
    my = (ay + by) * 0.5
    nx = (ax - bx) * cos_lat * cos_lat
    ny = (ay - by)

    def side(pt):
        return (pt[1] - mx) * nx + (pt[0] - my) * ny

    out = []
    n = len(poly)
    for i in range(n):
        cur = poly[i]
        nxt = poly[(i + 1) % n]
        dc = side(cur)
        dn = side(nxt)
        if dc >= 0:
            out.append(cur)
            if dn < 0:
                t = dc / (dc - dn + 1e-15)
                out.append([cur[0] + t * (nxt[0] - cur[0]), cur[1] + t * (nxt[1] - cur[1])])
        elif dn >= 0:
            t = dc / (dc - dn + 1e-15)
            out.append([cur[0] + t * (nxt[0] - cur[0]), cur[1] + t * (nxt[1] - cur[1])])
    return out


def polygon_centroid(ring: list[list[float]]) -> tuple[float, float]:
    if not ring:
        return 49.9935, 36.2304
    a_sum = 0.0
    cx = 0.0
    cy = 0.0
    n = len(ring)
    for i in range(n):
        x0, y0 = ring[i][1], ring[i][0]
        x1, y1 = ring[(i + 1) % n][1], ring[(i + 1) % n][0]
        cross = x0 * y1 - x1 * y0
        a_sum += cross
        cx += (x0 + x1) * cross
        cy += (y0 + y1) * cross
    if abs(a_sum) < 1e-10:
        return sum(p[0] for p in ring) / n, sum(p[1] for p in ring) / n
    return round(cy / (3.0 * a_sum), 4), round(cx / (3.0 * a_sum), 4)


def round_ring(ring: list[list[float]]) -> list[list[float]]:
    return [[round(p[0], 4), round(p[1], 4)] for p in ring]


def tally_entries(entries, keywords, kharkiv_only: bool = False, oblast_only: bool = False):
    kw_norms = [norm(k) for k in keywords]
    queue_weights: dict[str, int] = {}
    queue_counts: dict[str, int] = {}
    sample_streets: list[str] = []
    official_hits = 0
    ref_hits = 0

    for e in entries:
        entry_settlement = e.get("s", "").strip()
        es_low = entry_settlement.lower()
        is_kharkiv_city = ("харків" in es_low) and ("район" not in es_low) and ("р-н" not in es_low) and ("област" not in es_low)
        if kharkiv_only and not is_kharkiv_city:
            continue
        if oblast_only and (is_kharkiv_city or e.get("src") == "ref_2024"):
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

    ranked = sorted(queue_weights.items(), key=lambda kv: (-kv[1], kv[0]))
    total_w = sum(queue_weights.values()) or 1
    top_queues = [
        {"q": sq, "pct": round((w / total_w) * 100), "hits": queue_counts[sq]}
        for sq, w in ranked[:6]
    ]
    return {
        "totalMatches": official_hits + ref_hits,
        "officialHits": official_hits,
        "refHits": ref_hits,
        "queues": top_queues,
        "allQueues": [sq for sq, _ in ranked],
        "samples": sample_streets,
    }


def main():
    raw = json.loads(ADDR_PATH.read_text(encoding="utf-8"))
    entries = raw.get("entries", [])
    geom_map = json.loads(GEOM_PATH.read_text(encoding="utf-8")) if GEOM_PATH.exists() else {}
    osm_micros = json.loads(OSM_MICROS_PATH.read_text(encoding="utf-8")) if OSM_MICROS_PATH.exists() else []

    # 1. Build 9 official districts
    output_districts = []
    district_by_id = {}
    for d in DISTRICTS:
        g = geom_map.get(d["id"], {})
        stats = tally_entries(entries, d["keywords"], kharkiv_only=True)
        obj = {
            "id": d["id"],
            "name": d["name"],
            "area": d["subtitle"],
            "lat": g.get("lat", 49.9935),
            "lng": g.get("lng", 36.2304),
            "polygons": g.get("polygons", []),
            **stats,
        }
        output_districts.append(obj)
        district_by_id[d["id"]] = obj

    # 2. Build 34 seamless Voronoi-clipped Kharkiv microdistrict polygons inside each parent district!
    output_micros = []
    for d in DISTRICTS:
        d_id = d["id"]
        d_obj = district_by_id[d_id]
        parent_polys = d_obj["polygons"]
        children = [m for m in MICRODISTRICTS if m["district"] == d_id]

        for m in children:
            clipped_rings = []
            for base_ring in parent_polys:
                poly = [list(p) for p in base_ring]
                for other in children:
                    if other["id"] == m["id"]:
                        continue
                    poly = clip_polygon_halfplane(poly, m["lng"], m["lat"], other["lng"], other["lat"])
                    if len(poly) < 3:
                        break
                if len(poly) >= 3:
                    clipped_rings.append(round_ring(poly))

            stats = tally_entries(entries, m["keywords"], kharkiv_only=True)
            # If a peripheral microdistrict has very few explicit street records, inherit parent district queues
            if stats["totalMatches"] < 2:
                stats["queues"] = d_obj["queues"]
                stats["allQueues"] = d_obj["allQueues"]
                if not stats["samples"]:
                    stats["samples"] = d_obj["samples"][:2]

            clat, clng = polygon_centroid(clipped_rings[0]) if clipped_rings else (m["lat"], m["lng"])
            output_micros.append({
                "id": m["id"],
                "name": m["name"],
                "short": m.get("short", m["name"]),
                "area": d["name"],
                "lat": clat,
                "lng": clng,
                "polygons": clipped_rings,
                **stats,
            })

    # 3. Build 40+ exact OSM numbered microdistricts/quarters mapped to nearest microdistrict's queues
    output_quarters = []
    for qm in osm_micros:
        # Skip Babai suburbs that sit outside city
        if "бабаї" in qm["name"].lower():
            continue
        # Find nearest microdistrict for queue stats
        nearest = min(
            output_micros,
            key=lambda m: (m["lat"] - qm["lat"]) ** 2 + ((m["lng"] - qm["lng"]) * 0.64) ** 2,
        )
        output_quarters.append({
            "id": qm["id"],
            "name": qm["name"],
            "area": f"{nearest['name']} ({nearest['area']})",
            "lat": qm["lat"],
            "lng": qm["lng"],
            "polygons": qm["polygons"],
            "totalMatches": nearest["totalMatches"],
            "queues": nearest["queues"],
            "allQueues": nearest["allQueues"],
            "samples": nearest["samples"],
        })

    # 4. Build nearby suburbs
    output_suburbs = []
    for s in SUBURBS:
        stats = tally_entries(entries, s["keywords"], oblast_only=True)
        output_suburbs.append({
            "id": s["id"],
            "name": s["name"],
            "area": s["area"],
            "lat": s["lat"],
            "lng": s["lng"],
            "radius": s["radius"],
            **stats,
        })

    # 5. Build 7 official Kharkiv Oblast Raions (real OSM polygons)
    osm_raions_list = json.loads(OBLAST_RAIONS_PATH.read_text(encoding="utf-8")) if OBLAST_RAIONS_PATH.exists() else []
    osm_raion_by_name = {norm(r["name"]): r for r in osm_raions_list}
    output_oblast_raions = []
    raion_by_id = {}
    for r in OBLAST_RAIONS:
        g = osm_raion_by_name.get(norm(r["osmName"]), {})
        stats = tally_entries(entries, r["keywords"], oblast_only=True)
        obj = {
            "id": r["id"],
            "name": r["name"],
            "short": r["short"],
            "area": r["subtitle"],
            "alertsUrl": f"https://alerts.energy/kharkivska-oblast/{r['alertsSlug']}",
            "lat": g.get("lat", 49.9),
            "lng": g.get("lng", 36.3),
            "polygons": g.get("polygons", []),
            **stats,
        }
        output_oblast_raions.append(obj)
        raion_by_id[r["id"]] = obj

    # 6. Build 59 cities, towns & key settlements across Kharkiv Oblast
    output_oblast_towns = []
    for t in OBLAST_TOWNS:
        parent = raion_by_id[t["raion"]]
        stats = tally_entries(entries, t["keywords"], oblast_only=True)
        is_estimated = False
        if stats["totalMatches"] == 0:
            is_estimated = True
            if t.get("fallbackQueues"):
                fqs = t["fallbackQueues"]
                pct = round(100 / len(fqs))
                stats["queues"] = [{"q": q, "pct": pct, "hits": 0} for q in fqs]
                stats["allQueues"] = list(fqs)
            else:
                stats["queues"] = parent["queues"]
                stats["allQueues"] = parent["allQueues"]
        alerts_slug = t.get("alertsSlug")
        alerts_url = (
            f"https://alerts.energy/kharkivska-oblast/{alerts_slug}"
            if alerts_slug
            else parent["alertsUrl"]
        )
        output_oblast_towns.append({
            "id": t["id"],
            "raionId": t["raion"],
            "raionName": parent["name"],
            "name": t["name"],
            "short": t["short"],
            "area": f"{t['hromada']} · {parent['short']}",
            "lat": t["lat"],
            "lng": t["lng"],
            "major": bool(t.get("major")),
            "isEstimated": is_estimated,
            "alertsUrl": alerts_url,
            **stats,
        })

    payload = {
        "meta": {
            "districtCount": len(output_districts),
            "microCount": len(output_micros),
            "quarterCount": len(output_quarters),
            "suburbCount": len(output_suburbs),
            "oblastRaionCount": len(output_oblast_raions),
            "oblastTownCount": len(output_oblast_towns),
        },
        "districts": output_districts,
        "microdistricts": output_micros,
        "quarters": output_quarters,
        "suburbs": output_suburbs,
        "oblastRaions": output_oblast_raions,
        "oblastTowns": output_oblast_towns,
    }
    OUT_PATH.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(
        f"Saved {OUT_PATH} ({OUT_PATH.stat().st_size} bytes) | "
        f"districts={len(output_districts)}, microdistricts={len(output_micros)}, "
        f"quarters={len(output_quarters)}, oblastRaions={len(output_oblast_raions)}, "
        f"oblastTowns={len(output_oblast_towns)}"
    )


if __name__ == "__main__":
    main()
