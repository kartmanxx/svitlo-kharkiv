/* =========================================================
   Світло Харків — App Logic (PWA, 5 Обраних, Таймери,
   Пошук UA/RU, Аварійні сповіщення, Синхронізація URL)
   ========================================================= */

(() => {
  'use strict';

  const MAX_FAVORITES = 5;
  const STORAGE_FAVS = 'svitlo_kharkiv_favs_v1';
  const STORAGE_THEME = 'svitlo_kharkiv_theme_v1';
  const STORAGE_NOTIFY = 'svitlo_kharkiv_notify_v1';
  const STORAGE_FACTS = 'svitlo_kharkiv_facts_v1';
  const STORAGE_SEEN_TMR = 'svitlo_kharkiv_seen_tmr_v1';
  const STORAGE_SEEN_ALERT = 'svitlo_kharkiv_seen_alert_v1';
  const SUBQUEUES = ['1.1', '1.2', '2.1', '2.2', '3.1', '3.2', '4.1', '4.2', '5.1', '5.2', '6.1', '6.2'];
  const LIVE_MIRROR_URL = 'https://raw.githubusercontent.com/yaroslav2901/OE_OUTAGE_DATA/main/data/Kharkivoblenerho.json';

  const state = {
    schedule: null,
    addresses: [],
    addressMeta: null,
    mapDistricts: [],
    mapMicrodistricts: [],
    mapQuarters: [],
    mapSuburbs: [],
    mapOblastRaions: [],
    mapOblastTowns: [],
    mapScope: 'city', // 'city' | 'oblast'
    mapLayer: 'microdistricts', // city: 'microdistricts' | 'districts' | 'quarters'
    mapOblastLayer: 'towns', // oblast: 'towns' | 'kharkiv_raion' | 'raions'
    mapOblastRaionFilter: 'all', // 'all' or raionId ('r_kharkivskyi', etc.)
    showOblastBorders: true,
    showAllOblastLabels: false,
    show1562OnMap: true,
    selectedMapZoneId: null,
    showAllMapCards: false,
    mapFilter: 'live',
    mapTimeMin: null, // null = live current Kyiv time; integer 0..1410 = scrubbed time
    mapPlayTimer: null,
    leafletMap: null,
    leafletLayerGroup: null,
    favorites: [],
    facts: [],
    selectedDay: null,
    activeTab: 'favorites',
    searchFilter: 'all',
    searchQuery: '',
    searchHouse: '',
    alertQuery: '',
    notifyEnabled: false,
    notifiedKeys: new Set(),
    deferredInstallPrompt: null,
    modalManualQueuePicked: false,
    manualSlots: new Array(48).fill(false),
    manualDragPaintValue: null,
  };

  // ---------- Utilities ----------
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // Smart UK <-> RU phonetic & suffix normalizer for Kharkiv street/town search
  function normSearch(str) {
    let s = String(str ?? '')
      .replace(/[\u200b-\u200d\ufeff]/g, '')
      .replace(/\u00a0/g, ' ')
      .toLowerCase()
      .replace(/[iііїы]/g, 'и')
      .replace(/[єэё]/g, 'е')
      .replace(/[ґ]/g, 'г')
      .replace(/[ьъ'’ʼ`"]/g, '')
      .replace(/[\-–—\/.,;:()]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    const aliases = [
      [/песоч/g, 'писоч'],
      [/балакле/g, 'балакли'],
      [/алексее?в/g, 'олексиив'],
      [/олексиив/g, 'олексиив'],
      [/змеев/g, 'змиив'],
      [/змиив/g, 'змиив'],
      [/перемог/g, 'перемог'],
      [/побед/g, 'перемог'],
      [/героев/g, 'героив'],
      [/золочев/g, 'золочив'],
      [/харьков/g, 'харкив'],
      [/харков/g, 'харкив'],
      [/салтов/g, 'салтив'],
      [/клочков/g, 'клочкив'],
      [/чугуев/g, 'чугуив'],
      [/лозова[яеюи]?/g, 'лозов'],
      [/\bч\s+лозов/g, 'черкаск лозов'],
      [/черкасск/g, 'черкаск'],
      [/безлюдов/g, 'безлюдив'],
      [/богодухов/g, 'богодухив'],
      [/солоницев/g, 'солоницив'],
      [/кегичев/g, 'кегичив'],
      [/волчан/g, 'вовчан'],
      [/златопол/g, 'златопил'],
      [/красноград/g, 'берестин'],
      [/ольшан/g, 'вильшан'],
      [/ольхов/g, 'вильхив'],
      [/двуреч/g, 'дворич'],
      [/данилов/g, 'данилив'],
      [/покотилов/g, 'покотилив'],
      [/барвенк/g, 'барвинк'],
      [/малинов/g, 'малинив'],
      [/зачепилов/g, 'зачепилив'],
      [/печенег/g, 'печениг'],
      [/гварде[йи]?ц/g, 'гвардийц'],
      [/гвардийц/g, 'гвардийц'],
      [/широнинц/g, 'широнинц'],
      [/юбиле[йи]?н/g, 'ювилейн'],
      [/ювиле[йи]?н/g, 'ювилейн'],
      [/тракторостроит/g, 'тракторобуд'],
      [/защитник/g, 'захисник'],
      [/валентинов/g, 'валентинив'],
    ];
    for (const [rx, rep] of aliases) s = s.replace(rx, rep);

    return s
      .split(' ')
      .map((w) => {
        if (w.length < 4) return w;
        return w
          .replace(/(ская|скую|ской|ское|ские|ских|ский|ска|ску|скои|ске|ски|ський|ська|ське|ські|ського|ської)$/g, 'ск')
          .replace(/(овая|овую|овой|овое|овые|овый|ова|ову|ове|ови|ово)$/g, 'ов')
          .replace(/(евая|евую|евой|евое|евые|евый|ева|еву|еве|еви|ево)$/g, 'ев')
          .replace(/(ная|ную|ной|ное|ные|ный|ний|на|ну|не|ни)$/g, 'н')
          .replace(/(цев|цив)$/g, 'цив')
          .replace(/(ая|ую|ое|ие|ые|ий|ый)$/g, '');
      })
      .join(' ');
  }

  function normalizeHouseQuery(raw) {
    return String(raw ?? '')
      .replace(/[\u200b-\u200d\ufeff]/g, '')
      .trim()
      .replace(/^(?:буд\.?|б\.?|д\.?|дом\.?|№)\s*/i, '')
      .replace(/\s+/g, '')
      .replace(/–|—/g, '-')
      .trim();
  }

  function splitAddressAndHouse(fullAddress) {
    const raw = String(fullAddress || '').trim();
    if (!raw) return { street: '', house: '' };
    // Explicit ", буд. 52А" or ", д. 52" or ", №52"
    const mExplicit = raw.match(/^(.*?)(?:,|\s)+(?:буд\.?|д\.?|дом\.?|№)\s*(\d[\dа-яіїєґa-z\/\-]*)$/i);
    if (mExplicit) {
      return { street: mExplicit[1].replace(/[,\s]+$/, '').trim(), house: mExplicit[2].trim() };
    }
    // Trailing house number like "Гвардійців-Широнінців, 52А" or "Сумська 45/1"
    const mTrail = raw.match(/^(.*?)(?:,\s*|\s+)(\d+[а-яіїєґa-z]?(?:\/\d+[а-яіїєґa-z]?)?)$/i);
    if (mTrail && mTrail[1].trim().length >= 3 && !/(?:серпня|травня|квітня|м-н|мкрн|район|р-н|черга)$/i.test(mTrail[1].trim())) {
      return { street: mTrail[1].replace(/[,\s]+$/, '').trim(), house: mTrail[2].trim() };
    }
    return { street: raw, house: '' };
  }

  function combineAddressAndHouse(street, house) {
    const s = String(street || '').trim();
    const h = normalizeHouseQuery(house);
    if (!s && !h) return '';
    if (!h) return s;
    if (!s) return `буд. ${h}`;
    // Avoid duplicating house if user already typed it at the end of street
    const rxDup = new RegExp(`(?:,|\\s|буд\\.?|д\\.?|№)\\s*${h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
    if (rxDup.test(s)) return s;
    return `${s}, буд. ${h}`;
  }

  function matchHouseInClause(clauseText, houseRaw) {
    const hNorm = normalizeHouseQuery(houseRaw).toLowerCase().replace(/[iіії]/g, 'і');
    if (!hNorm) return false;
    const clause = String(clauseText || '').toLowerCase().replace(/[iіії]/g, 'і');
    // 1. Exact house match (allowing optional hyphen before letter like 50-а vs 50а)
    const compactH = hNorm.replace(/-/g, '');
    const mParts = compactH.match(/^(\d+)([а-яіїєґa-z]?)(?:\/(\d+[а-яіїєґa-z]?))?$/i);
    if (mParts) {
      const num = mParts[1];
      const letter = mParts[2] || '';
      const slash = mParts[3] || '';
      const escPart = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const body = slash
        ? `${escPart(num)}${letter ? `\\-?${escPart(letter)}` : ''}\\/${escPart(slash)}`
        : `${escPart(num)}${letter ? `\\-?${escPart(letter)}` : ''}`;
      const rx = new RegExp(`(?:^|[\\s,;№:\\.\\(]|буд\\.?|д\\.?)${body}(?=$|[\\s,;\\)\\.]|\\/(?!\\d))`, 'i');
      if (rx.test(clause)) return true;

      // 2. Also match numeric ranges in PDF like "6-46" or "1-25а" when plain number entered
      if (!slash) {
        const nVal = Number(num);
        const rangeRx = /(\d+)\s*-\s*(\d+)/g;
        let rm;
        while ((rm = rangeRx.exec(clause)) !== null) {
          const a = Number(rm[1]);
          const b = Number(rm[2]);
          if (nVal >= a && nVal <= b && (b - a) <= 200) return true;
        }
      }
      return false;
    }
    const rxFallback = new RegExp(`(?:^|[\\s,;№:\\.\\(])${hNorm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|[\\s,;\\)\\.])`, 'i');
    return rxFallback.test(clause);
  }

  function matchHouseOnStreet(entry, streetTokens, houseRaw) {
    if (!houseRaw) return false;
    const text = String(entry.a || '');
    // Split multi-street entries by ";" so house numbers on another street in the same row don't false-match!
    const clauses = text.split(';').map((c) => c.trim()).filter(Boolean);
    if (clauses.length > 1 && streetTokens.length) {
      const matchingClauses = clauses.filter((c) => {
        const nc = normSearch(c);
        return streetTokens.every((t) => nc.includes(t));
      });
      if (matchingClauses.length) {
        return matchingClauses.some((c) => matchHouseInClause(c, houseRaw));
      }
    }
    return matchHouseInClause(text, houseRaw);
  }

  function getKyivNow() {
    const now = new Date();
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Kyiv',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).formatToParts(now);
    const map = {};
    for (const p of parts) map[p.type] = p.value;
    const hour = map.hour === '24' ? 0 : Number(map.hour);
    const minute = Number(map.minute);
    const second = Number(map.second);
    return {
      dateStr: `${map.year}-${map.month}-${map.day}`,
      hour,
      minute,
      second,
      totalMinutes: hour * 60 + minute,
      totalSeconds: hour * 3600 + minute * 60 + second,
      timeStr: `${String(hour).padStart(2, '0')}:${map.minute}:${map.second}`,
    };
  }

  function timeToMin(t) {
    const [h, m] = t.split(':').map(Number);
    return h * 60 + m;
  }

  function minToTime(m) {
    const hh = String(Math.floor(m / 60)).padStart(2, '0');
    const mm = String(m % 60).padStart(2, '0');
    return `${hh}:${mm}`;
  }

  function formatDurationSec(sec) {
    if (sec < 0) sec = 0;
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = Math.floor(sec % 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function formatHoursUk(mins) {
    const h = mins / 60;
    if (Number.isInteger(h)) return `${h} год`;
    return `${h.toFixed(1).replace('.0', '')} год`;
  }

  function formatDateHuman(dateStr, todayStr) {
    if (!dateStr) return '';
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
    const months = ['січ', 'лют', 'бер', 'кві', 'тра', 'чер', 'лип', 'сер', 'вер', 'жов', 'лис', 'гру'];
    const days = ['нд', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
    const base = `${d} ${months[m - 1]} (${days[dt.getUTCDay()]})`;
    if (dateStr === todayStr) return `Сьогодні, ${base}`;
    const [ty, tm, td] = todayStr.split('-').map(Number);
    const diff = Math.round((Date.UTC(y, m - 1, d) - Date.UTC(ty, tm - 1, td)) / 86400000);
    if (diff === 1) return `Завтра, ${base}`;
    if (diff === -1) return `Вчора, ${base}`;
    return base;
  }

  function formatTimestamp(iso) {
    if (!iso) return '—';
    try {
      const dt = new Date(iso);
      return new Intl.DateTimeFormat('uk-UA', {
        timeZone: 'Europe/Kyiv',
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      }).format(dt);
    } catch {
      return iso;
    }
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
  }

  // ---------- Base64 UTF-8 URL Share Encoding ----------
  function encodeShareData(obj) {
    const json = JSON.stringify(obj);
    const bytes = new TextEncoder().encode(json);
    let bin = '';
    bytes.forEach((b) => (bin += String.fromCharCode(b)));
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function decodeShareData(b64) {
    const pad = b64.length % 4 ? '='.repeat(4 - (b64.length % 4)) : '';
    const bin = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + pad);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  }

  // ---------- Storage & URL Sync ----------
  function normalizeFavorite(f, fallbackId) {
    const isManual = f.mode === 'manual' || f.m === 'manual';
    const rawCi = f.customIntervals || f.ci || [];
    const customIntervals = Array.isArray(rawCi)
      ? rawCi.filter((p) => Array.isArray(p) && p.length === 2 && /^\d{2}:\d{2}$/.test(p[0]) && /^\d{2}:\d{2}$/.test(p[1]))
      : [];
    const queue = SUBQUEUES.includes(f.queue || f.q) ? (f.queue || f.q) : '1.1';
    const rawOff = Number(f.offsetMin ?? f.o ?? 0);
    const offsetMin = [-30, -15, 0, 15, 30, 60].includes(rawOff) ? rawOff : 0;
    return {
      id: f.id || fallbackId,
      emoji: f.emoji || f.e || (isManual ? '🛠️' : '🏠'),
      name: String(f.name || f.n || (isManual ? 'Мій графік' : `Черга ${queue}`)).slice(0, 40),
      address: String(f.address || f.a || '').slice(0, 120),
      mode: isManual ? 'manual' : 'queue',
      queue,
      offsetMin,
      customIntervals,
    };
  }

  function loadFavorites() {
    try {
      const raw = localStorage.getItem(STORAGE_FAVS);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          state.favorites = parsed
            .slice(0, MAX_FAVORITES)
            .filter((f) => f && (f.mode === 'manual' || SUBQUEUES.includes(f.queue)))
            .map((f, idx) => normalizeFavorite(f, `fav-load-${idx}`));
        }
      }
    } catch {
      state.favorites = [];
    }

    const hash = window.location.hash || '';
    const params = new URLSearchParams(window.location.search);

    if (hash.startsWith('#fav=')) {
      try {
        const imported = decodeShareData(hash.slice(5));
        if (Array.isArray(imported) && imported.length > 0) {
          const valid = imported
            .slice(0, MAX_FAVORITES)
            .filter((f) => f && (f.m === 'manual' || f.mode === 'manual' || SUBQUEUES.includes(f.q || f.queue)))
            .map((f, idx) => normalizeFavorite(f, `imp-${Date.now()}-${idx}`));
          if (valid.length) {
            if (state.favorites.length === 0 || confirm(`Завантажити ${valid.length} обраних адрес із посилання? (Поточний список буде замінено)`)) {
              state.favorites = valid;
              saveFavorites();
              showToast(`Завантажено адрес: ${valid.length}`);
            }
            history.replaceState(null, '', window.location.pathname + window.location.search);
          }
        }
      } catch {
        // ignore invalid hash
      }
    } else if (params.get('q') && SUBQUEUES.includes(params.get('q'))) {
      const q = params.get('q');
      const name = (params.get('name') || `Черга ${q}`).slice(0, 40);
      const addr = (params.get('addr') || '').slice(0, 120);
      const exists = state.favorites.some((f) => f.mode !== 'manual' && f.queue === q && f.name === name);
      if (!exists && state.favorites.length < MAX_FAVORITES) {
        state.favorites.unshift(normalizeFavorite({ emoji: '📍', name, address: addr, queue: q, mode: 'queue' }, `url-${Date.now()}`));
        saveFavorites();
        showToast(`Додано за посиланням: ${name} (${q})`);
      }
    }
  }

  function saveFavorites() {
    localStorage.setItem(STORAGE_FAVS, JSON.stringify(state.favorites));
    updateFavCountPill();
  }

  function updateFavCountPill() {
    const count = state.favorites.length;
    $('#fav-count-pill').textContent = `${count}/${MAX_FAVORITES}`;
    const addBtn = $('#btn-add-fav');
    const manualBtn = $('#btn-add-manual');
    if (addBtn) {
      addBtn.disabled = count >= MAX_FAVORITES;
      addBtn.textContent = count >= MAX_FAVORITES ? 'Макс. 5 із 5' : `+ Додати (${count}/${MAX_FAVORITES})`;
    }
    if (manualBtn) {
      manualBtn.disabled = count >= MAX_FAVORITES;
    }
    renderQuickQueueBar();
  }

  function renderQuickQueueBar() {
    const addedQueues = new Set(state.favorites.filter((f) => f.mode !== 'manual').map((f) => f.queue));

    const html = SUBQUEUES.map((sq) => {
      const added = addedQueues.has(sq);
      return `<button type="button" class="qq-pill ${added ? 'is-added' : ''}" data-qq="${sq}" title="${added ? `Черга ${sq} уже в обраних` : `Додати чергу ${sq} в обрані`}">${added ? '★ ' : '+ '}${sq}</button>`;
    }).join('');

    const bindPills = (container, openModalAfter) => {
      if (!container) return;
      container.innerHTML = html;
      container.querySelectorAll('.qq-pill').forEach((btn) => {
        btn.addEventListener('click', () => {
          const sq = btn.dataset.qq;
          if (state.favorites.length >= MAX_FAVORITES) {
            showToast(`Ліміт ${MAX_FAVORITES} із ${MAX_FAVORITES}. Видаліть зайву картку в «Мої адреси».`);
            return;
          }
          if (openModalAfter) {
            openFavModal({ emoji: '🏠', name: '', address: '', queue: sq, isNew: true });
            return;
          }
          state.favorites.push({
            id: `fav-${Date.now()}`,
            emoji: '⚡',
            name: `Черга ${sq}`,
            address: '',
            queue: sq,
          });
          saveFavorites();
          renderFavorites();
          renderMatrix();
          showToast(`Додано чергу ${sq} (можна підписати кнопкою ✏️)`);
        });
      });
    };

    bindPills($('#quick-queue-pills'), false);
    bindPills($('#search-quick-queue-pills'), true);
  }

  // ---------- Schedule Math ----------
  function getIntervalsFor(dateStr, queue) {
    const day = state.schedule?.days?.[dateStr];
    if (!day || !day.queues) return null;
    return day.queues[queue] || [];
  }

  function build48Slots(intervals) {
    const slots = new Array(48).fill(false);
    if (!intervals) return slots;
    for (const [s, e] of intervals) {
      const sm = timeToMin(s);
      const em = timeToMin(e);
      for (let i = 0; i < 48; i++) {
        const slotStart = i * 30;
        const slotEnd = slotStart + 30;
        if (slotStart < em && slotEnd > sm) {
          slots[i] = true;
        }
      }
    }
    return slots;
  }

  function totalOffMinutes(intervals) {
    if (!intervals) return 0;
    return intervals.reduce((acc, [s, e]) => acc + Math.max(0, timeToMin(e) - timeToMin(s)), 0);
  }

  function slotsToIntervals(slots) {
    const out = [];
    let start = null;
    for (let i = 0; i < 48; i++) {
      if (slots[i] && start === null) start = i * 30;
      else if (!slots[i] && start !== null) {
        out.push([minToTime(start), minToTime(i * 30)]);
        start = null;
      }
    }
    if (start !== null) out.push([minToTime(start), '24:00']);
    return out;
  }

  function parseManualIntervalsText(text) {
    const matches = [...String(text || '').matchAll(/(\d{1,2}):(\d{2})\s*[\-–—−]\s*(\d{1,2}):(\d{2})/g)];
    const raw = [];
    for (const m of matches) {
      const sm = Number(m[1]) * 60 + Number(m[2]);
      let em = Number(m[3]) * 60 + Number(m[4]);
      if (em === 0 && sm > 0) em = 1440;
      if (sm >= 0 && em > sm && em <= 1440) raw.push([sm, em]);
    }
    raw.sort((a, b) => a[0] - b[0]);
    const merged = [];
    for (const [s, e] of raw) {
      if (merged.length && s <= merged[merged.length - 1][1]) {
        merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], e);
      } else {
        merged.push([s, e]);
      }
    }
    return merged.map(([s, e]) => [minToTime(s), minToTime(e)]);
  }

  function shiftIntervals(intervals, offsetMin) {
    if (intervals === null || !offsetMin) return intervals;
    const raw = [];
    for (const [s, e] of intervals) {
      const sm = Math.max(0, Math.min(1440, timeToMin(s) + offsetMin));
      const em = Math.max(0, Math.min(1440, timeToMin(e) + offsetMin));
      if (em > sm) raw.push([sm, em]);
    }
    raw.sort((a, b) => a[0] - b[0]);
    const merged = [];
    for (const [s, e] of raw) {
      if (merged.length && s <= merged[merged.length - 1][1]) {
        merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], e);
      } else {
        merged.push([s, e]);
      }
    }
    return merged.map(([s, e]) => [minToTime(s), minToTime(e)]);
  }

  function getIntervalsForFav(dateStr, fav) {
    if (fav.mode === 'manual') return fav.customIntervals || [];
    const base = getIntervalsFor(dateStr, fav.queue);
    return shiftIntervals(base, fav.offsetMin || 0);
  }

  function computeLiveStatusForIntervals(todayIntervals, tomorrowIntervals) {
    const now = getKyivNow();
    if (todayIntervals === null) {
      return { known: false, isOff: false, nextEventText: 'Немає даних на сьогодні', secondsLeft: null };
    }

    const nowSec = now.totalSeconds;
    for (const [s, e] of todayIntervals) {
      const sSec = timeToMin(s) * 60;
      const eSec = timeToMin(e) * 60;
      if (nowSec >= sSec && nowSec < eSec) {
        let targetSec = eSec;
        let targetTime = e;
        if (e === '24:00' && tomorrowIntervals && tomorrowIntervals.length && tomorrowIntervals[0][0] === '00:00') {
          targetSec = 86400 + timeToMin(tomorrowIntervals[0][1]) * 60;
          targetTime = `завтра ${tomorrowIntervals[0][1]}`;
        }
        return {
          known: true,
          isOff: true,
          currentInterval: `${s}–${e}`,
          nextEventText: `Увімкнення о ${targetTime}`,
          secondsLeft: targetSec - nowSec,
        };
      }
    }

    for (const [s] of todayIntervals) {
      const sSec = timeToMin(s) * 60;
      if (sSec > nowSec) {
        return {
          known: true,
          isOff: false,
          nextEventText: `Відключення о ${s}`,
          secondsLeft: sSec - nowSec,
        };
      }
    }

    if (tomorrowIntervals && tomorrowIntervals.length) {
      const firstStart = tomorrowIntervals[0][0];
      const secLeft = (86400 - nowSec) + timeToMin(firstStart) * 60;
      return {
        known: true,
        isOff: false,
        nextEventText: `Відключення завтра о ${firstStart}`,
        secondsLeft: secLeft,
      };
    }

    return {
      known: true,
      isOff: false,
      nextEventText: 'До кінця доби за графіком зі світлом',
      secondsLeft: null,
    };
  }

  function computeLiveStatus(queue) {
    const now = getKyivNow();
    const todayIntervals = getIntervalsFor(now.dateStr, queue);
    const tmrStr = state.schedule?.tomorrow;
    const tmrIntervals = tmrStr ? getIntervalsFor(tmrStr, queue) : null;
    return computeLiveStatusForIntervals(todayIntervals, tmrIntervals);
  }

  function computeLiveStatusForFav(fav) {
    if (fav.mode === 'manual') {
      const ci = fav.customIntervals || [];
      return computeLiveStatusForIntervals(ci, ci);
    }
    const now = getKyivNow();
    const todayIntervals = getIntervalsForFav(now.dateStr, fav);
    const tmrStr = state.schedule?.tomorrow;
    const tmrIntervals = tmrStr ? getIntervalsForFav(tmrStr, fav) : null;
    return computeLiveStatusForIntervals(todayIntervals, tmrIntervals);
  }

  function findMatchingAlerts(fav) {
    const alerts = state.schedule?.emergency?.alerts || [];
    const o1562 = state.schedule?.emergency?.outages1562 || [];
    if (!fav.address) return [];
    const tokens = normSearch(fav.address)
      .split(' ')
      .filter((w) => w.length >= 4 && !['улица', 'вулиця', 'просп', 'проспект', 'провулок', 'будинок', 'харкив', 'харьков', 'район', 'область'].includes(w));
    if (!tokens.length) return [];

    const matched = [];
    for (const o of o1562) {
      const hay = normSearch(`${o.addresses} ${o.area}`);
      if (tokens.some((t) => hay.includes(t))) {
        matched.push({
          title: `🛠️ 1562: ${o.isEmergency ? 'Аварійне' : 'Планове'} відкл. (${o.start} → ${o.plannedEnd})`,
          url: o.url,
        });
      }
    }
    for (const a of alerts) {
      if (a.kind === 'gav' || a.kind === 'gav_cancelled') continue;
      const hay = normSearch(`${a.title} ${a.text} ${(a.locations || []).join(' ')}`);
      if (tokens.some((t) => hay.includes(t))) {
        matched.push({ title: a.title, url: a.url });
      }
    }
    return matched.slice(0, 2);
  }

  // ---------- Data Loading + Live Mirror Fallback ----------
  function convertMirrorDay(qMap) {
    const queues = {};
    for (const sq of SUBQUEUES) {
      const hours = qMap[`GPV${sq}`];
      if (!hours) {
        queues[sq] = [];
        continue;
      }
      const raw = [];
      for (let h = 1; h <= 24; h++) {
        const st = hours[String(h)];
        const hh = h - 1;
        if (st === 'no') raw.push([hh * 60, (hh + 1) * 60]);
        else if (st === 'first') raw.push([hh * 60, hh * 60 + 30]);
        else if (st === 'second') raw.push([hh * 60 + 30, (hh + 1) * 60]);
      }
      raw.sort((a, b) => a[0] - b[0]);
      const merged = [];
      for (const [s, e] of raw) {
        if (merged.length && s <= merged[merged.length - 1][1]) {
          merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], e);
        } else {
          merged.push([s, e]);
        }
      }
      queues[sq] = merged.map(([s, e]) => [minToTime(s), minToTime(e)]);
    }
    return queues;
  }

  async function tryMergeLiveMirror() {
    try {
      const res = await fetch(LIVE_MIRROR_URL, { cache: 'no-store' });
      if (!res.ok) return false;
      const mirror = await res.json();
      const factData = mirror?.fact?.data;
      if (!factData || !state.schedule) return false;

      let changed = false;
      for (const [tsStr, qMap] of Object.entries(factData)) {
        const dt = new Date(Number(tsStr) * 1000);
        const parts = new Intl.DateTimeFormat('en-CA', {
          timeZone: 'Europe/Kyiv',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).format(dt);
        if (!state.schedule.days[parts]) {
          state.schedule.days[parts] = {
            date: parts,
            queues: convertMirrorDay(qMap),
            source: 'Live-дзеркало Харківобленерго (OE_OUTAGE_DATA)',
            sourceUrl: 'https://oblenergo.kharkiv.ua/uk',
            updatedAt: mirror.lastUpdated || new Date().toISOString(),
            note: `Оновлено автоматично (${mirror.fact?.update || ''})`,
          };
          changed = true;
        }
      }
      return changed;
    } catch {
      return false;
    }
  }

  async function loadAllData(manual = false) {
    try {
      const bust = `?t=${Date.now()}`;
      const [schedRes, addrRes, mapRes] = await Promise.all([
        fetch(`./data/schedule.json${bust}`),
        state.addresses.length ? Promise.resolve(null) : fetch(`./data/addresses.json${bust}`),
        state.mapMicrodistricts.length ? Promise.resolve(null) : fetch(`./data/map_zones.json${bust}`),
      ]);

      if (schedRes.ok) {
        state.schedule = await schedRes.json();
      }
      if (addrRes && addrRes.ok) {
        const addrJson = await addrRes.json();
        state.addressMeta = addrJson.meta;
        state.addresses = (addrJson.entries || []).map((e) => ({
          ...e,
          _norm: normSearch(`${e.s} ${e.a} ${e.q}`),
        }));
      }
      if (mapRes && mapRes.ok) {
        const mapJson = await mapRes.json();
        const tagNorm = (arr) =>
          (arr || []).map((z) => ({
            ...z,
            _norm: normSearch(`${z.name || ''} ${z.short || ''} ${z.area || ''} ${z.raionName || ''}`),
          }));
        state.mapDistricts = tagNorm(mapJson.districts);
        state.mapMicrodistricts = tagNorm(mapJson.microdistricts);
        state.mapQuarters = tagNorm(mapJson.quarters);
        state.mapSuburbs = tagNorm(mapJson.suburbs || mapJson.zones);
        state.mapOblastRaions = tagNorm(mapJson.oblastRaions);
        state.mapOblastTowns = tagNorm(mapJson.oblastTowns);
      }

      await tryMergeLiveMirror();

      // Notify once if tomorrow's schedule has just been published
      const tmrKey = state.schedule?.tomorrow;
      if (tmrKey && state.schedule?.days?.[tmrKey]) {
        const seenTmr = localStorage.getItem(STORAGE_SEEN_TMR);
        if (seenTmr !== tmrKey) {
          localStorage.setItem(STORAGE_SEEN_TMR, tmrKey);
          if (state.notifyEnabled && 'Notification' in window && Notification.permission === 'granted') {
            new Notification('✨ Світло Харків: зʼявився графік на завтра!', {
              body: `Графік на ${formatDateHuman(tmrKey, getKyivNow().dateStr)} вже доступний.`,
              icon: './assets/icon-192.png',
            });
          }
        }
      }

      const now = getKyivNow();
      const availDays = Object.keys(state.schedule?.days || {}).sort();
      if (!state.selectedDay || !availDays.includes(state.selectedDay)) {
        state.selectedDay = availDays.includes(now.dateStr)
          ? now.dateStr
          : availDays[availDays.length - 1] || now.dateStr;
      }

      if (state.schedule?.officialPdfUrl) {
        $('#footer-pdf-link').href = state.schedule.officialPdfUrl;
      }

      renderAll();
      if (manual) showToast('Графіки оновлено');
    } catch (err) {
      console.error('Data load error:', err);
      $('#data-updated').textContent = 'Помилка завантаження даних';
      if (manual) showToast('Не вдалося оновити дані');
    }
  }

  // ---------- Rendering ----------
  function renderGlobalBanner() {
    const banner = $('#global-banner');
    const em = state.schedule?.emergency;
    if (!em) {
      banner.classList.add('hidden');
      return;
    }

    const alertsArr = em.alerts || [];
    const latestAlert = alertsArr[0] || null;
    const seenAlertId = localStorage.getItem(STORAGE_SEEN_ALERT) || '';
    const hasUnreadAlert = Boolean(latestAlert && seenAlertId && latestAlert.id !== seenAlertId);
    const pill = $('#alerts-count-pill');
    const alertsTabBtn = document.querySelector('[data-tab="alerts"]');

    pill.classList.remove('hidden', 'pill-warn', 'pill-ok', 'pill-new');
    if (em.gavActive) {
      pill.classList.add('pill-warn');
      pill.textContent = '🔴 ГАВ!';
      if (alertsTabBtn) alertsTabBtn.title = `Діють аварійні відключення (ГАВ) від ${formatTimestamp(em.latestGav?.datetime)}`;
    } else if (hasUnreadAlert) {
      pill.classList.add('pill-new');
      const shortDt = formatTimestamp(latestAlert.datetime).split(',')[0];
      pill.textContent = `🆕 ${shortDt}`;
      if (alertsTabBtn) alertsTabBtn.title = `Нове сповіщення: ${latestAlert.title}`;
    } else {
      pill.classList.add('pill-ok');
      const lastDt = latestAlert ? formatTimestamp(latestAlert.datetime).split(',')[0] : 'немає';
      pill.textContent = `🟢 ${lastDt}`;
      if (alertsTabBtn) {
        alertsTabBtn.title = latestAlert
          ? `Аварійних зараз немає. Останнє: ${formatTimestamp(latestAlert.datetime)} — ${latestAlert.title}`
          : 'Аварійних відключень зараз немає';
      }
      // First visit baseline so future new alerts trigger 🆕
      if (latestAlert && !seenAlertId) {
        localStorage.setItem(STORAGE_SEEN_ALERT, latestAlert.id);
      }
    }

    banner.classList.remove('hidden', 'banner-gav', 'banner-ok');
    if (em.gavActive) {
      banner.classList.add('banner-gav');
      banner.innerHTML = `
        <div>
          <strong>⚡ УВАГА: У Харкові та області діють графіки аварійних відключень (ГАВ)!</strong>
          <div class="muted">Опубліковано ${esc(formatTimestamp(em.latestGav?.datetime))}. Планові графіки ГПВ можуть тимчасово не збігатися.</div>
        </div>
        <button class="btn btn-secondary btn-sm" id="banner-goto-alerts">Детальніше →</button>
      `;
    } else {
      banner.classList.add('banner-ok');
      const dayObj = state.schedule?.days?.[state.selectedDay];
      const gopBadge = dayObj?.gopActive ? ' · Для бізнесу діють ГОП' : '';
      banner.innerHTML = `
        <div>
          <strong>✅ Плановий режим (ГПВ)</strong>
          <span class="muted"> — екстрених аварійних (ГАВ) на сьогодні не оголошено${gopBadge}</span>
        </div>
        <button class="btn btn-ghost btn-sm" id="banner-goto-alerts">Історія ГАВ та аварій →</button>
      `;
    }

    $('#banner-goto-alerts')?.addEventListener('click', () => switchTab('alerts'));
  }

  function renderDayBar() {
    const bar = $('#day-bar');
    const showBar = state.activeTab === 'favorites' || state.activeTab === 'all' || state.activeTab === 'map';
    bar.classList.toggle('hidden', !showBar);
    if (!showBar || !state.schedule) return;

    const todayStr = getKyivNow().dateStr;
    const avail = Object.keys(state.schedule.days || {}).sort();
    const switcher = $('#day-switcher');

    const tmrStr = state.schedule.tomorrow;
    switcher.innerHTML = avail
      .map((d) => {
        const active = d === state.selectedDay ? 'active' : '';
        const newTag = d === tmrStr ? '<span class="day-new-badge">✨ Є!</span>' : '';
        return `<button class="day-chip ${active}" data-day="${esc(d)}">${esc(formatDateHuman(d, todayStr))}${newTag}</button>`;
      })
      .join('');

    switcher.querySelectorAll('.day-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedDay = btn.dataset.day;
        renderDayBar();
        renderFavorites();
        renderMatrix();
        if (state.activeTab === 'map') renderMapTab();
      });
    });

    const cur = state.schedule.days?.[state.selectedDay];
    if (cur) {
      $('#day-meta').innerHTML = `Джерело: <a href="${esc(cur.sourceUrl)}" target="_blank" rel="noopener">${esc(cur.source)}</a> · допис від ${esc(formatTimestamp(cur.updatedAt))}`;
    } else {
      $('#day-meta').textContent = '';
    }
  }

  function renderTimelineHTML(intervals, showNowMarker) {
    const slots = build48Slots(intervals);
    const now = getKyivNow();
    const nowPct = ((now.totalMinutes / 1440) * 100).toFixed(2);

    const slotsHtml = slots
      .map((isOff, idx) => {
        const t1 = minToTime(idx * 30);
        const t2 = minToTime((idx + 1) * 30);
        const title = `${t1}–${t2}: ${isOff ? 'Відключення' : 'Світло є'}`;
        return `<div class="slot ${isOff ? 'slot-off' : 'slot-on'}" title="${title}"></div>`;
      })
      .join('');

    const marker = showNowMarker
      ? `<div class="now-marker" style="left:${nowPct}%" title="Зараз ${now.timeStr.slice(0, 5)}"></div>`
      : '';

    return `
      <div class="timeline-wrap">
        <div class="timeline-bar">${slotsHtml}${marker}</div>
        <div class="timeline-ticks">
          <span>00</span><span>03</span><span>06</span><span>09</span><span>12</span><span>15</span><span>18</span><span>21</span><span>24</span>
        </div>
      </div>
    `;
  }

  function renderFavPowerSummary() {
    const box = $('#fav-power-summary');
    if (!box) return;
    if (!state.schedule || state.favorites.length < 2) {
      box.classList.add('hidden');
      return;
    }

    const items = state.favorites.map((fav) => ({ fav, live: computeLiveStatusForFav(fav) }));
    const onOnes = items.filter((x) => x.live.known && !x.live.isOff);
    const offOnes = items.filter((x) => x.live.known && x.live.isOff);

    let headline = '🔋 Статус усіх обраних адрес зараз:';
    if (onOnes.length && offOnes.length) {
      headline = `💡 Зараз світло є тут: ${onOnes.map((x) => `${x.fav.emoji} ${x.fav.name}`).join(', ')}`;
    } else if (onOnes.length === items.length) {
      headline = '🟢 Зараз світло є за всіма вашими адресами!';
    } else if (offOnes.length === items.length) {
      headline = '🔴 Зараз за графіком відключення за всіма обраними адресами';
    }

    const chips = items
      .map(({ fav, live }) => {
        const cls = !live.known ? '' : live.isOff ? 'off' : 'on';
        const dot = !live.known ? '⚪' : live.isOff ? '🔴' : '🟢';
        const shortLeft = live.secondsLeft !== null ? ` · ${formatDurationSec(live.secondsLeft).slice(0, 5)}` : '';
        return `<button type="button" class="power-chip ${cls}" data-jump-fav="${esc(fav.id)}">${dot} ${esc(fav.name)}${shortLeft}</button>`;
      })
      .join('');

    box.classList.remove('hidden');
    box.innerHTML = `<div class="fav-power-headline">${esc(headline)}</div><div class="fav-power-chips">${chips}</div>`;
    box.querySelectorAll('[data-jump-fav]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const card = document.querySelector(`[data-fav-id="${CSS.escape(btn.dataset.jumpFav)}"]`);
        card?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    });
  }

  function renderFavorites() {
    updateFavCountPill();
    renderFavPowerSummary();
    const grid = $('#favorites-grid');
    if (!state.schedule) {
      grid.innerHTML = '<div class="empty-state"><div class="muted">Завантаження графіків...</div></div>';
      return;
    }

    if (state.favorites.length === 0) {
      grid.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon">⭐</div>
          <h3>Поки нічого не додано</h3>
          <p class="muted" style="max-width:480px">
            Просто натисніть на потрібну чергу вище (наприклад, <strong>+ 2.1</strong>) — графік з'явиться миттєво без введення адреси! Або додайте до <strong>5 адрес</strong> із назвами (Дім, Робота, Батьки).
          </p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center;margin-top:6px">
            <button class="btn btn-primary" id="empty-add-fav">+ Обрати чергу / адресу</button>
            <button class="btn btn-secondary" id="empty-goto-search">🔎 Знайти чергу за адресою</button>
          </div>
        </div>
      `;
      $('#empty-add-fav')?.addEventListener('click', () => openFavModal());
      $('#empty-goto-search')?.addEventListener('click', () => switchTab('search'));
      return;
    }

    const now = getKyivNow();
    const isViewingToday = state.selectedDay === now.dateStr;
    const gavActive = Boolean(state.schedule?.emergency?.gavActive);

    grid.innerHTML = state.favorites
      .map((fav) => {
        const isManual = fav.mode === 'manual';
        const intervals = getIntervalsForFav(state.selectedDay, fav);
        const live = computeLiveStatusForFav(fav);
        const offMins = totalOffMinutes(intervals);
        const onMins = 1440 - offMins;
        const matchedAlerts = findMatchingAlerts(fav);

        const cardStateClass = gavActive && !isManual
          ? 'state-gav'
          : !live.known
          ? ''
          : live.isOff
          ? 'state-off'
          : 'state-on';

        const statusBoxClass = !live.known ? 'is-unknown' : live.isOff ? 'is-off' : 'is-on';
        const statusTitle = !live.known
          ? '⚪ Немає графіка на сьогодні'
          : live.isOff
          ? (isManual ? '🔴 Немає світла (ручний)' : '🔴 Немає світла (ГПВ)')
          : '🟢 Зараз світло є';

        const countdownHtml =
          live.secondsLeft !== null
            ? `<div style="text-align:right">
                 <div class="countdown" data-countdown-fav="${esc(fav.id)}">${formatDurationSec(live.secondsLeft)}</div>
                 <div class="countdown-sub">${esc(live.nextEventText)}</div>
               </div>`
            : `<div class="countdown-sub">${esc(live.nextEventText || '')}</div>`;

        const chipsHtml =
          intervals === null
            ? '<span class="muted">Немає даних на обраний день</span>'
            : intervals.length === 0
            ? '<span class="interval-chip no-outages">Без відключень увесь день</span>'
            : intervals
                .map(([s, e]) => {
                  const isCur = isViewingToday && live.isOff && live.currentInterval === `${s}–${e}`;
                  return `<span class="interval-chip ${isCur ? 'is-current' : ''}">${s}–${e}</span>`;
                })
                .join('');

        const alertMatchHtml = matchedAlerts.length
          ? `<div class="fav-alert-match">
               ⚠️ <strong>Згадка у новинах:</strong>
               <a href="${esc(matchedAlerts[0].url)}" target="_blank" rel="noopener">${esc(matchedAlerts[0].title)}</a>
             </div>`
          : '';

        const offsetTag = !isManual && fav.offsetMin
          ? `<span class="offset-tag" title="Зсув перемикання">⏱️ ${fav.offsetMin > 0 ? '+' : ''}${fav.offsetMin} хв</span>`
          : '';
        const badgeHtml = isManual
          ? '<span class="queue-badge manual-badge">🛠️ Ручний</span>'
          : `<div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px"><span class="queue-badge">Черга ${esc(fav.queue)}</span>${offsetTag}</div>`;

        return `
          <article class="fav-card ${cardStateClass}" data-fav-id="${esc(fav.id)}">
            <div class="fav-card-head">
              <div class="fav-title-wrap">
                <div class="fav-emoji">${esc(fav.emoji || '🏠')}</div>
                <div>
                  <div class="fav-name">${esc(fav.name)}</div>
                  ${fav.address ? `<div class="fav-addr">${esc(fav.address)}</div>` : ''}
                </div>
              </div>
              ${badgeHtml}
            </div>

            <div class="status-box ${statusBoxClass}">
              <div class="status-label">${statusTitle}</div>
              ${countdownHtml}
            </div>

            ${renderTimelineHTML(intervals, isViewingToday)}

            <div class="intervals-row">${chipsHtml}</div>

            <div class="fav-stats">
              <span>Без світла: <strong>${formatHoursUk(offMins)}</strong></span>
              <span>Зі світлом: <strong>${formatHoursUk(onMins)}</strong></span>
            </div>

            ${alertMatchHtml}

            <div class="fav-card-actions">
              <div style="display:flex;gap:6px;flex-wrap:wrap">
                <button class="mini-btn" data-action="share" data-id="${esc(fav.id)}">📤 Поділитися</button>
                <button class="mini-btn" data-action="png" data-id="${esc(fav.id)}" title="Зберегти або поділитися картинкою PNG">🖼️ PNG</button>
              </div>
              <div style="display:flex;gap:6px">
                <button class="mini-btn" data-action="edit" data-id="${esc(fav.id)}">✏️ Змінити</button>
                <button class="mini-btn danger" data-action="delete" data-id="${esc(fav.id)}">🗑️</button>
              </div>
            </div>
          </article>
        `;
      })
      .join('');

    grid.querySelectorAll('[data-action]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.id;
        const fav = state.favorites.find((f) => f.id === id);
        if (!fav) return;
        if (btn.dataset.action === 'edit') openFavModal(fav);
        else if (btn.dataset.action === 'delete') deleteFavorite(id);
        else if (btn.dataset.action === 'share') shareSingleFavorite(fav);
        else if (btn.dataset.action === 'png') exportFavoritePNG(fav);
      });
    });
  }

  function renderMatrix() {
    const wrap = $('#all-queues-matrix');
    if (!state.schedule) return;
    const now = getKyivNow();
    const isViewingToday = state.selectedDay === now.dateStr;
    const favQueues = new Set(state.favorites.filter((f) => f.mode !== 'manual').map((f) => f.queue));

    wrap.innerHTML = SUBQUEUES.map((sq) => {
      const intervals = getIntervalsFor(state.selectedDay, sq);
      const live = computeLiveStatus(sq);
      const offMins = totalOffMinutes(intervals);
      const isFav = favQueues.has(sq);
      const intText =
        intervals === null
          ? 'Немає даних'
          : intervals.length === 0
          ? 'Без відключень'
          : intervals.map(([s, e]) => `${s}–${e}`).join(', ');

      return `
        <div class="matrix-row ${isFav ? 'is-fav-queue' : ''}">
          <div class="matrix-q-col">
            <span class="queue-badge">${sq}</span>
            <span class="matrix-now-dot ${live.isOff ? 'off' : 'on'}">
              ${live.known ? (live.isOff ? '● Немає' : '● Є') : '—'}
            </span>
          </div>
          ${renderTimelineHTML(intervals, isViewingToday)}
          <div class="matrix-intervals">
            <div>${esc(intText)}</div>
            <div style="opacity:0.75">Без світла: ${formatHoursUk(offMins)}</div>
          </div>
          <button class="icon-btn" data-quick-fav="${sq}" title="Додати чергу ${sq} в обрані">
            ${isFav ? '⭐' : '☆'}
          </button>
        </div>
      `;
    }).join('');

    wrap.querySelectorAll('[data-quick-fav]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sq = btn.dataset.quickFav;
        if (state.favorites.length >= MAX_FAVORITES) {
          showToast(`Уже збережено ${MAX_FAVORITES} із ${MAX_FAVORITES} адрес. Видаліть зайву в «Мої адреси».`);
          return;
        }
        openFavModal({ name: `Черга ${sq}`, address: '', queue: sq, emoji: '📍', isNew: true });
      });
    });
  }

  function highlightMatch(text, rawQuery) {
    const safe = esc(text);
    const words = String(rawQuery || '')
      .trim()
      .split(/[\s\-–—,]+/)
      .filter((w) => w.length >= 2 || /^\d+$/.test(w))
      .slice(0, 6);
    if (!words.length) return safe;
    const pattern = words
      .map((w) =>
        w
          .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
          .replace(/(?:цев|ців|цiв)$/i, 'ц\u0001в')
          .replace(/[iиіїыІЇЫI]/gi, '[iиіїыІЇЫI]')
          .replace(/[еєэёЄЭЁ]/gi, '[еєэёЄЭЁ]')
          .replace(/[гґҐ]/gi, '[гґҐ]')
          .replace(/\u0001/g, '[еіiи]')
      )
      .join('|');
    try {
      return safe.replace(new RegExp(`(${pattern})`, 'gi'), '<mark>$1</mark>');
    } catch {
      return safe;
    }
  }

  function findMatchingOblastZones(rawQuery) {
    const qNorm = normSearch(rawQuery);
    if (!qNorm || qNorm.length < 2) return [];
    const tokens = qNorm.split(' ').filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
    if (!tokens.length) return [];

    const scoreZone = (z) => {
      const nameNorm = normSearch(`${z.name || ''} ${z.short || ''}`);
      if (tokens.every((tok) => nameNorm.includes(tok))) {
        return nameNorm.startsWith(tokens[0]) ? 0 : 1;
      }
      return 2;
    };

    const townHits = (state.mapOblastTowns || [])
      .filter((t) => tokens.every((tok) => t._norm && t._norm.includes(tok)))
      .sort((a, b) => scoreZone(a) - scoreZone(b) || (b.major ? 1 : 0) - (a.major ? 1 : 0))
      .map((t) => ({ kind: 'town', zone: t }));

    const raionHits = (state.mapOblastRaions || [])
      .filter((r) => tokens.every((tok) => r._norm && r._norm.includes(tok)))
      .sort((a, b) => scoreZone(a) - scoreZone(b))
      .map((r) => ({ kind: 'raion', zone: r }));

    return [...townHits, ...raionHits];
  }

  function jumpToMapZone(scope, zoneId, kind = 'town') {
    state.mapScope = scope;
    if (scope === 'oblast') {
      state.mapOblastLayer = kind === 'raion' ? 'raions' : 'towns';
      state.mapOblastRaionFilter = 'all';
    } else if (kind === 'district') {
      state.mapLayer = 'districts';
    } else {
      state.mapLayer = 'microdistricts';
    }
    state.selectedMapZoneId = zoneId;
    switchTab('map');
    renderMapTab(false);
    setTimeout(() => {
      state.leafletMap?.invalidateSize();
      const activeItems = getActiveMapItems();
      const zone = activeItems.find((x) => x.id === zoneId);
      if (zone && state.leafletMap && zone._layer) {
        if (zone._layer.getBounds) {
          state.leafletMap.fitBounds(zone._layer.getBounds(), { padding: [30, 30], maxZoom: 12, animate: true });
        } else {
          state.leafletMap.setView([zone.lat, zone.lng], 12, { animate: true });
        }
        zone._layer.openPopup();
      }
      $('#kharkiv-map')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 90);
  }

  function renderMapZoneSearch(rawQuery) {
    const host = $('#map-zone-search-hits');
    if (!host) return;
    const qNorm = normSearch(rawQuery);
    const tokens = qNorm ? qNorm.split(' ').filter((t) => t.length >= 2 && !STOP_WORDS.has(t)) : [];
    if (!tokens.length) {
      host.classList.add('hidden');
      host.innerHTML = '';
      return;
    }

    const candidates = [
      ...(state.mapOblastTowns || []).map((z) => ({ scope: 'oblast', kind: 'town', badge: '🌍', z })),
      ...(state.mapMicrodistricts || []).map((z) => ({ scope: 'city', kind: 'micro', badge: '🏘️', z })),
      ...(state.mapOblastRaions || []).map((z) => ({ scope: 'oblast', kind: 'raion', badge: '🏛️', z })),
      ...(state.mapDistricts || []).map((z) => ({ scope: 'city', kind: 'district', badge: '🏛️', z })),
    ];

    const matches = candidates
      .filter((c) => tokens.every((tok) => c.z._norm && c.z._norm.includes(tok)))
      .slice(0, 8);

    host.classList.remove('hidden');
    if (!matches.length) {
      host.innerHTML = `<span class="muted" style="font-size:0.8rem">На карті не знайдено «${esc(rawQuery.trim())}». Спробуйте назву міста чи мікрорайону (напр. Дергачі, Чугуїв, Ч. Лозова, Олексіївка).</span>`;
      return;
    }

    host.innerHTML = matches
      .map(
        (m, i) => `
          <button type="button" class="map-search-hit-btn" data-mhit-idx="${i}">
            <span>${m.badge} ${esc(m.z.name)}</span>
            <span class="map-search-hit-sub">${esc(m.scope === 'oblast' ? (m.z.raionName || 'Область') : 'м. Харків')}</span>
          </button>
        `
      )
      .join('');

    host.querySelectorAll('[data-mhit-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const picked = matches[Number(btn.dataset.mhitIdx)];
        if (!picked) return;
        const inp = $('#map-zone-search');
        if (inp) inp.value = picked.z.short || picked.z.name;
        host.classList.add('hidden');
        jumpToMapZone(picked.scope, picked.z.id, picked.kind);
      });
    });
  }

  function renderSearch() {
    const meta = state.addressMeta;
    if (meta) {
      $('#cnt-all').textContent = meta.totalCount;
      $('#cnt-official').textContent = meta.officialCount;
      $('#cnt-ref').textContent = meta.kharkivRef2024Count;
    }

    const q = normSearch(state.searchQuery);
    const allTokens = q ? q.split(' ').filter(Boolean) : [];
    const explicitHouse = normalizeHouseQuery(state.searchHouse);
    const inlineHouse = !explicitHouse ? allTokens.find((t) => /^\d+[а-яіїєґa-z]?$/i.test(t)) || '' : '';
    const houseQuery = explicitHouse || inlineHouse;
    const streetTokens = allTokens.filter((t) => !/^\d+[а-яіїєґa-z]?$/i.test(t) && !STOP_WORDS.has(t));

    // Also match across all 59 Kharkiv Oblast settlements + 7 Raions!
    const oblastMatches = streetTokens.length ? findMatchingOblastZones(state.searchQuery) : [];

    const streetFiltered = state.addresses.filter((e) => {
      if (state.searchFilter !== 'all' && e.src !== state.searchFilter) return false;
      if (!streetTokens.length && !houseQuery) return true;
      if (streetTokens.length && !streetTokens.every((t) => e._norm.includes(t))) return false;
      return true;
    });

    let exactHouseMatches = [];
    if (houseQuery && streetFiltered.length) {
      exactHouseMatches = streetFiltered.filter((e) => matchHouseOnStreet(e, streetTokens, houseQuery));
    }

    const hasExactHouse = exactHouseMatches.length > 0;
    const filtered = hasExactHouse ? exactHouseMatches : streetFiltered;
    const highlightQuery = [state.searchQuery.trim(), houseQuery].filter(Boolean).join(' ');

    const stats = $('#search-stats');
    const results = $('#search-results');

    const totalHits = oblastMatches.length + filtered.length;
    if (!streetTokens.length && !houseQuery) {
      stats.textContent = `Показано 25 із ${filtered.length} записів (+ 59 міст і НП області). Введіть вулицю або НП (напр. Дергачі, Чугуїв, Ч. Лозова).`;
    } else if (hasExactHouse) {
      stats.innerHTML = `🎯 <strong>Знайдено точний збіг із будинком №${esc(houseQuery)}</strong>: ${filtered.length} зап.${oblastMatches.length ? ` · + ${oblastMatches.length} НП області` : ''}`;
    } else if (houseQuery && streetFiltered.length) {
      stats.innerHTML = `💡 Будинку <strong>№${esc(houseQuery)}</strong> у PDF немає — показано всі записи для цієї вулиці (${filtered.length} зап.):`;
    } else {
      stats.textContent = `Знайдено збігів: ${totalHits}${oblastMatches.length ? ` (НП області: ${oblastMatches.length}, у PDF: ${filtered.length})` : ''}${filtered.length > 60 ? ' · показано перші 60' : ''}`;
    }

    const slice = filtered.slice(0, streetTokens.length || houseQuery ? 60 : 25);
    if (!slice.length && !oblastMatches.length) {
      results.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon">🤷</div>
          <h3>За запитом «${esc(highlightQuery)}» у довідниках нічого не знайдено</h3>
          <p class="muted" style="max-width:500px">
            Спробуйте ввести лише основну частину назви (наприклад, <code>Дергач</code>, <code>Чугуїв</code>, <code>Широнінц</code>, <code>Сумськ</code>) або перевірте точний будинок на сайті «Харківобленерго» чи Alerts.Energy.
          </p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center">
            <a href="https://alerts.energy/find-queue" target="_blank" rel="noopener" class="btn btn-primary btn-sm">
              ⚡ Пошук по області (Alerts.Energy) ↗
            </a>
            <a href="https://www.oblenergo.kharkiv.ua/uk/gaoinfo" target="_blank" rel="noopener" class="btn btn-secondary btn-sm">
              🌐 Перевірити на oblenergo.kharkiv.ua ↗
            </a>
          </div>
        </div>
      `;
      return;
    }

    const oblastHtml = oblastMatches
      .slice(0, 6)
      .map(({ kind, zone }, oIdx) => {
        const topQs = (zone.queues || []).slice(0, 4);
        const qBtns = topQs
          .map((qObj) => `<button class="btn btn-secondary btn-sm" data-add-oblast="${oIdx}" data-q="${esc(qObj.q)}">⭐ ${esc(qObj.q)} (${qObj.pct}%)</button>`)
          .join('');
        const sampleLine = (zone.samples || [])[0]
          ? `<div class="muted" style="font-size:0.8rem;margin-top:4px">Приклад із довідника: ${esc(zone.samples[0])}</div>`
          : `<div class="muted" style="font-size:0.8rem;margin-top:4px">Орієнтовні черги за громадою/районом — точну вулицю можна перевірити на Alerts.Energy</div>`;
        return `
          <div class="result-card">
            <div class="result-main">
              <div class="result-meta">
                <span class="source-tag oblast">🌍 Харківська область</span>
                <strong>${highlightMatch(zone.name, highlightQuery)}</strong>
                <span class="muted">${esc(zone.area)}</span>
              </div>
              <div class="result-address">
                Основні черги: ${topQs.map((x) => `<strong>${esc(x.q)}</strong> (${x.pct}%)`).join(', ') || 'уточніть за адресою'}
              </div>
              ${sampleLine}
              <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">
                <button type="button" class="btn btn-primary btn-sm" data-jump-oblast="${oIdx}">🗺️ Показати на карті</button>
                ${zone.alertsUrl ? `<a href="${esc(zone.alertsUrl)}" target="_blank" rel="noopener" class="btn btn-secondary btn-sm">🌐 Alerts.Energy ↗</a>` : ''}
                <a href="https://alerts.energy/find-queue" target="_blank" rel="noopener" class="btn btn-ghost btn-sm">🔎 Вулиця й будинок ↗</a>
              </div>
            </div>
            <div class="result-actions">
              <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end">${qBtns}</div>
            </div>
          </div>
        `;
      })
      .join('');

    const pdfHtml = slice
      .map((item, idx) => {
        const isOfficial = item.src === 'official_26_27';
        const tagHtml = isOfficial
          ? '<span class="source-tag official">Офіційно 2026–27</span>'
          : '<span class="source-tag archive">Довідка 2024 (уточніть .1/.2)</span>';

        const qBadge = isOfficial
          ? `<span class="queue-badge">Підчерга ${esc(item.q)}</span>`
          : `<span class="queue-badge">Черга ${esc(item.q)} (${esc(item.q)}.1 / ${esc(item.q)}.2)</span>`;

        const addButtons = isOfficial
          ? `<button class="btn btn-primary btn-sm" data-add-idx="${idx}" data-q="${esc(item.queues[0])}">⭐ В обрані (${esc(item.queues[0])})</button>`
          : `<div style="display:flex;gap:6px;flex-wrap:wrap">
               <button class="btn btn-secondary btn-sm" data-add-idx="${idx}" data-q="${esc(item.q)}.1">⭐ ${esc(item.q)}.1</button>
               <button class="btn btn-secondary btn-sm" data-add-idx="${idx}" data-q="${esc(item.q)}.2">⭐ ${esc(item.q)}.2</button>
             </div>`;

        return `
          <div class="result-card">
            <div class="result-main">
              <div class="result-meta">
                ${tagHtml}
                <strong>${highlightMatch(item.s, highlightQuery)}</strong>
                <span class="muted">стор. ${item.p}</span>
              </div>
              <div class="result-address">${highlightMatch(item.a, highlightQuery)}</div>
            </div>
            <div class="result-actions">
              ${qBadge}
              ${addButtons}
            </div>
          </div>
        `;
      })
      .join('');

    results.innerHTML = oblastHtml + pdfHtml;

    results.querySelectorAll('[data-jump-oblast]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const hit = oblastMatches[Number(btn.dataset.jumpOblast)];
        if (hit) jumpToMapZone('oblast', hit.zone.id, hit.kind);
      });
    });

    results.querySelectorAll('[data-add-oblast]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (state.favorites.length >= MAX_FAVORITES) {
          showToast(`Ліміт ${MAX_FAVORITES} обраних адрес досягнуто. Видаліть одну адресу у вкладці «Мої адреси».`);
          return;
        }
        const hit = oblastMatches[Number(btn.dataset.addOblast)];
        const q = btn.dataset.q;
        if (!hit) return;
        openFavModal({
          emoji: '📍',
          name: (hit.zone.short || hit.zone.name).slice(0, 36),
          address: combineAddressAndHouse(hit.zone.name, houseQuery),
          queue: q,
          isNew: true,
        });
      });
    });

    results.querySelectorAll('[data-add-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (state.favorites.length >= MAX_FAVORITES) {
          showToast(`Ліміт ${MAX_FAVORITES} обраних адрес досягнуто. Видаліть одну адресу у вкладці «Мої адреси».`);
          return;
        }
        const item = slice[Number(btn.dataset.addIdx)];
        const q = btn.dataset.q;
        const shortAddr = item.a.length > 90 ? item.a.slice(0, 90) + '…' : item.a;
        const baseStreet = state.searchQuery.trim() ? state.searchQuery.trim() : shortAddr;
        openFavModal({
          emoji: '🏠',
          name: state.searchQuery.trim() ? combineAddressAndHouse(state.searchQuery.trim(), houseQuery).slice(0, 36) : item.s.replace(/\s*\(.*\)/, '').slice(0, 32),
          address: combineAddressAndHouse(baseStreet, houseQuery),
          queue: q,
          isNew: true,
        });
      });
    });
  }

  function renderAlerts() {
    const em = state.schedule?.emergency;
    const summary = $('#emergency-summary-card');
    const list = $('#alerts-list');
    const newsList = $('#site-news-list');

    if (!em) return;

    summary.classList.toggle('active-gav', Boolean(em.gavActive));
    if (em.gavActive) {
      summary.innerHTML = `
        <h3>🚨 Зараз діють Графіки аварійних відключень (ГАВ)</h3>
        <p style="margin-top:6px">${esc(em.latestGav?.text || '')}</p>
        <div class="muted" style="margin-top:8px">
          Оголошено: ${esc(formatTimestamp(em.latestGav?.datetime))} ·
          <a href="${esc(em.latestGav?.url || 'https://t.me/kharkivenergy')}" target="_blank" rel="noopener">Відкрити допис у Telegram ↗</a>
        </div>
      `;
    } else {
      const lastGav = (em.alerts || []).find((a) => a.kind === 'gav');
      summary.innerHTML = `
        <h3>✅ Активних аварійних відключень (ГАВ) на сьогодні не зафіксовано</h3>
        <p class="muted" style="margin-top:4px">
          Працюють планові графіки погодинних відключень (ГПВ).
          ${lastGav ? `Останнє оголошення ГАВ було ${esc(formatTimestamp(lastGav.datetime))}.` : ''}
        </p>
      `;
    }

    const q = normSearch(state.alertQuery);
    const kindLabels = {
      gav: '🚨 Аварійні (ГАВ)',
      gav_cancelled: '✅ ГАВ скасовано',
      local_outage: '🛠️ Локальні аварії / обстріли',
      schedule_update: '🔄 Оновлення графіка',
      info: 'ℹ️ Інформація',
    };

    const filteredAlerts = (em.alerts || []).filter((a) => {
      if (!q) return true;
      return normSearch(`${a.title} ${a.text} ${(a.locations || []).join(' ')}`).includes(q);
    });

    // Render 1562 Kharkivoblenergo planned & emergency works
    const list1562 = $('#outages-1562-list');
    const cnt1562 = $('#cnt-1562');
    const raw1562 = em.outages1562 || [];
    const filtered1562 = raw1562.filter((o) => {
      if (!q) return true;
      return normSearch(`${o.title} ${o.addresses} ${o.area}`).includes(q);
    });
    if (cnt1562) cnt1562.textContent = String(filtered1562.length);
    if (list1562) {
      list1562.innerHTML = filtered1562.length
        ? filtered1562
            .map((o) => `
              <article class="card-1562 ${o.isEmergency ? 'is-emerg' : ''}">
                <div class="card-1562-head">
                  <strong>${o.isEmergency ? '🚨 Аварійне (1562)' : '🛠️ Планове (1562)'}</strong>
                  <span class="loc-tag">📍 ${esc(o.area)}</span>
                </div>
                <div class="muted" style="font-size:0.78rem">⏱️ ${esc(o.start)} → ${esc(o.plannedEnd)}</div>
                <div class="card-1562-addr">${esc(o.addresses)}</div>
                <div>
                  <a href="${esc(o.url)}" target="_blank" rel="noopener" style="font-size:0.78rem">Портал 1562 ↗</a>
                </div>
              </article>
            `)
            .join('')
        : '<div class="muted">Активних або запланованих робіт 1562 за цим фільтром не знайдено.</div>';
    }

    list.innerHTML = filteredAlerts.length
      ? filteredAlerts
          .map((a) => {
            const locHtml = (a.locations || []).length
              ? `<div class="loc-tags">${a.locations.map((l) => `<span class="loc-tag">📍 ${esc(l)}</span>`).join('')}</div>`
              : '';
            return `
              <article class="alert-card kind-${esc(a.kind)}">
                <div class="alert-head">
                  <strong>${kindLabels[a.kind] || 'ℹ️ Повідомлення'}</strong>
                  <span>${esc(formatTimestamp(a.datetime))}</span>
                </div>
                ${locHtml}
                <div class="alert-body">${esc(a.text)}</div>
                <div>
                  <a href="${esc(a.url)}" target="_blank" rel="noopener" style="font-size:0.82rem">Відкрити в ${esc(a.source)} ↗</a>
                </div>
              </article>
            `;
          })
          .join('')
      : '<div class="muted">Відповідних сповіщень не знайдено.</div>';

    const filteredNews = (em.siteNews || []).filter((n) => {
      if (!q) return true;
      return normSearch(`${n.title} ${(n.locations || []).join(' ')}`).includes(q);
    });

    newsList.innerHTML = filteredNews.length
      ? filteredNews
          .map((n) => {
            const locHtml = (n.locations || []).length
              ? `<div class="loc-tags" style="margin-top:6px">${n.locations.map((l) => `<span class="loc-tag">📍 ${esc(l)}</span>`).join('')}</div>`
              : '';
            return `
              <a class="news-item" href="${esc(n.url)}" target="_blank" rel="noopener">
                <div>${esc(n.title)} ↗</div>
                ${locHtml}
              </a>
            `;
          })
          .join('')
      : '<div class="muted">Немає новин за фільтром.</div>';
  }

  // ---------- PNG Card Generator (Canvas) ----------
  function drawRoundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  async function exportFavoritePNG(fav) {
    const intervals = getIntervalsForFav(state.selectedDay, fav) || [];
    const dayTitle = formatDateHuman(state.selectedDay, getKyivNow().dateStr);
    const slots = build48Slots(intervals);
    const offMins = totalOffMinutes(intervals);
    const onMins = 1440 - offMins;

    const W = 900;
    const H = 500;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    // Background
    const bgGrad = ctx.createLinearGradient(0, 0, W, H);
    bgGrad.addColorStop(0, '#0f172a');
    bgGrad.addColorStop(1, '#1e293b');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);

    // Inner card
    drawRoundRect(ctx, 28, 28, W - 56, H - 56, 24);
    ctx.fillStyle = '#141d31';
    ctx.fill();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Header
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 34px "Segoe UI", Arial, sans-serif';
    ctx.fillText(`${fav.emoji || '⚡'} ${fav.name}`, 60, 92);

    ctx.fillStyle = '#94a3b8';
    ctx.font = '20px "Segoe UI", Arial, sans-serif';
    ctx.fillText(fav.address ? `${fav.address} · ${dayTitle}` : dayTitle, 60, 128);

    // Queue badge on right
    const badgeText = fav.mode === 'manual' ? 'Ручний графік' : `Черга ${fav.queue}${fav.offsetMin ? ` (${fav.offsetMin > 0 ? '+' : ''}${fav.offsetMin}хв)` : ''}`;
    ctx.font = 'bold 24px "Segoe UI", Arial, sans-serif';
    const bw = ctx.measureText(badgeText).width + 38;
    drawRoundRect(ctx, W - 60 - bw, 56, bw, 46, 23);
    ctx.fillStyle = fav.mode === 'manual' ? 'rgba(168, 85, 247, 0.25)' : 'rgba(245, 158, 11, 0.22)';
    ctx.fill();
    ctx.fillStyle = fav.mode === 'manual' ? '#d8b4fe' : '#fbbf24';
    ctx.fillText(badgeText, W - 60 - bw + 19, 87);

    // 24h Timeline Bar (48 half-hour slots)
    const barX = 60;
    const barY = 175;
    const barW = W - 120;
    const barH = 54;
    const slotW = (barW - 47 * 2) / 48;
    for (let i = 0; i < 48; i++) {
      const sx = barX + i * (slotW + 2);
      drawRoundRect(ctx, sx, barY, slotW, barH, 4);
      ctx.fillStyle = slots[i] ? '#ef4444' : '#10b981';
      ctx.fill();
    }

    // Hour ticks
    ctx.fillStyle = '#94a3b8';
    ctx.font = '18px "Segoe UI", Arial, sans-serif';
    for (let h = 0; h <= 24; h += 3) {
      const tx = barX + (h / 24) * barW - (h === 24 ? 22 : h === 0 ? 0 : 10);
      ctx.fillText(String(h).padStart(2, '0'), tx, barY + barH + 26);
    }

    // Outage Intervals text
    ctx.fillStyle = '#f1f5f9';
    ctx.font = 'bold 22px "Segoe UI", Arial, sans-serif';
    ctx.fillText('Години відключень:', 60, 305);

    const listText = intervals.length ? intervals.map(([s, e]) => `${s}–${e}`).join('   ·   ') : 'Без відключень увесь день ✅';
    ctx.fillStyle = intervals.length ? '#fca5a5' : '#34d399';
    ctx.font = 'bold 28px "Segoe UI", Arial, sans-serif';
    ctx.fillText(listText, 60, 348, W - 120);

    // Totals & Footer
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '20px "Segoe UI", Arial, sans-serif';
    ctx.fillText(`Без світла: ${formatHoursUk(offMins)}   |   Зі світлом: ${formatHoursUk(onMins)}`, 60, 405);

    ctx.fillStyle = '#64748b';
    ctx.font = '17px "Segoe UI", Arial, sans-serif';
    ctx.fillText('⚡ Світло Харків · kartmanxx.github.io/svitlo-kharkiv', 60, 448);

    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) return;
    const filename = `svitlo-${fav.mode === 'manual' ? 'manual' : fav.queue}-${state.selectedDay}.png`;
    const file = new File([blob], filename, { type: 'image/png' });

    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ title: `Графік світла — ${fav.name}`, files: [file] });
        return;
      } catch {
        // fallback to download
      }
    }

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    showToast(`Картинку збережено: ${filename}`);
  }

  // ---------- Fact-Based Queue Detector ----------
  function loadFacts() {
    try {
      const raw = localStorage.getItem(STORAGE_FACTS);
      state.facts = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(state.facts)) state.facts = [];
    } catch {
      state.facts = [];
    }
  }

  function saveFacts() {
    localStorage.setItem(STORAGE_FACTS, JSON.stringify(state.facts.slice(-12)));
  }

  function isQueueOffAt(dateStr, timeStr, queue) {
    const intervals = getIntervalsFor(dateStr, queue);
    if (intervals === null) return null;
    const mins = timeToMin(timeStr);
    return intervals.some(([s, e]) => mins >= timeToMin(s) && mins < timeToMin(e));
  }

  function addFact(dateStr, timeStr, isOff) {
    if (!dateStr || !timeStr) return;
    state.facts.push({ id: `f-${Date.now()}`, date: dateStr, time: timeStr, isOff });
    saveFacts();
    renderDetector();
    showToast(`Додано факт: ${timeStr} — ${isOff ? 'немає світла' : 'світло є'}`);
  }

  function renderDetector() {
    const daySel = $('#fact-day');
    const factsList = $('#detector-facts-list');
    const resultsBox = $('#detector-results');
    const clearBtn = $('#btn-detector-clear');
    if (!daySel || !state.schedule) return;

    const todayStr = getKyivNow().dateStr;
    const avail = Object.keys(state.schedule.days || {}).sort().reverse();
    const prevVal = daySel.value;
    daySel.innerHTML = avail.map((d) => `<option value="${esc(d)}">${esc(formatDateHuman(d, todayStr))}</option>`).join('');
    if (prevVal && avail.includes(prevVal)) daySel.value = prevVal;
    else if (avail.includes(todayStr)) daySel.value = todayStr;

    // Keep only facts whose date exists in schedule.days
    const validFacts = state.facts.filter((f) => Boolean(state.schedule.days?.[f.date]));
    clearBtn?.classList.toggle('hidden', validFacts.length === 0);

    if (!validFacts.length) {
      factsList.innerHTML = '';
      resultsBox.innerHTML = '<div class="muted" style="font-size:0.84rem">Поки немає спостережень. Натисніть одну з кнопок вище, щоб почати підбір черги.</div>';
      return;
    }

    factsList.innerHTML = validFacts
      .map(
        (f) => `
          <span class="fact-chip">
            ${f.isOff ? '🔴' : '🟢'} ${esc(formatDateHuman(f.date, todayStr))} о ${esc(f.time)} — ${f.isOff ? 'Немає' : 'Є'}
            <button type="button" data-del-fact="${esc(f.id)}" aria-label="Видалити">✕</button>
          </span>
        `
      )
      .join('');

    factsList.querySelectorAll('[data-del-fact]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.facts = state.facts.filter((x) => x.id !== btn.dataset.delFact);
        saveFacts();
        renderDetector();
      });
    });

    const scored = SUBQUEUES.map((sq) => {
      let matched = 0;
      for (const f of validFacts) {
        const actualOff = isQueueOffAt(f.date, f.time, sq);
        if (actualOff === f.isOff) matched += 1;
      }
      return { sq, matched, total: validFacts.length, pct: Math.round((matched / validFacts.length) * 100) };
    }).sort((a, b) => b.matched - a.matched || a.sq.localeCompare(b.sq));

    const bestMatches = scored.filter((s) => s.matched === scored[0].matched);
    const perfectCount = scored.filter((s) => s.matched === s.total).length;

    const noteHtml =
      perfectCount === 0
        ? '<div class="muted" style="width:100%">⚠️ Жодна черга не збігається на 100% (можливо діє зсув часу ±15–30 хв, ГАВ або ручний режим). Показано найближчі:</div>'
        : perfectCount <= 2
        ? `<div style="width:100%;font-size:0.86rem;font-weight:700;color:#34d399">🎯 Знайдено точний збіг! Ваша підчерга: ${bestMatches.map((x) => x.sq).join(' або ')}</div>`
        : `<div class="muted" style="width:100%">Збігається черг: <strong>${perfectCount}</strong>. Додайте ще 1 факт у інший час дня, щоб звузити до 1–2 підчерг:</div>`;

    resultsBox.innerHTML =
      noteHtml +
      bestMatches
        .map(
          (m) => `
            <div class="det-match-card ${m.matched === m.total ? 'perfect' : ''}">
              <div>
                <strong>Черга ${m.sq}</strong>
                <div class="muted" style="font-size:0.76rem">${m.pct}% (${m.matched}/${m.total})</div>
              </div>
              <button type="button" class="btn btn-primary btn-sm" data-det-add="${m.sq}">⭐ Додати</button>
            </div>
          `
        )
        .join('');

    resultsBox.querySelectorAll('[data-det-add]').forEach((btn) => {
      btn.addEventListener('click', () => {
        openFavModal({ emoji: '🏠', name: 'Мій дім', address: '', queue: btn.dataset.detAdd, isNew: true });
      });
    });
  }

  // ---------- Interactive Kharkiv Queue Map (Leaflet) ----------
  function ensureLeafletMap() {
    if (state.leafletMap || typeof window.L === 'undefined') return;
    const el = $('#kharkiv-map');
    if (!el) return;
    state.leafletMap = L.map(el, { zoomControl: true }).setView([49.985, 36.245], 11);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 17,
      attribution: '&copy; OpenStreetMap',
    }).addTo(state.leafletMap);
    state.leafletLayerGroup = L.layerGroup().addTo(state.leafletMap);
  }

  function getMapEvalContext() {
    const now = getKyivNow();
    const dateStr = state.selectedDay || now.dateStr;
    const isLiveNow = state.mapTimeMin === null && dateStr === now.dateStr;
    const evalMin = state.mapTimeMin !== null ? state.mapTimeMin : now.totalMinutes;
    const evalTimeStr = minToTime(Math.floor(evalMin));
    return { dateStr, isLiveNow, evalMin, evalTimeStr, todayStr: now.dateStr };
  }

  function isQueueOffAtMin(dateStr, mins, queue) {
    const intervals = getIntervalsFor(dateStr, queue);
    if (intervals === null) return null;
    return intervals.some(([s, e]) => mins >= timeToMin(s) && mins < timeToMin(e));
  }

  function evaluateZoneStatus(zone) {
    const ctx = getMapEvalContext();

    if (state.mapFilter === 'live' || state.mapFilter === 'my') {
      const myQueues = new Set(state.favorites.filter((f) => f.mode !== 'manual').map((f) => f.queue));
      const pool = state.mapFilter === 'my'
        ? (zone.queues || []).filter((qObj) => myQueues.has(qObj.q))
        : (zone.queues || []).slice(0, 5);

      if (state.mapFilter === 'my' && !pool.length) {
        return { status: 'none', color: '#475569', label: 'Немає ваших черг', lightPct: 0, matchPct: 0 };
      }

      let offWeight = 0;
      let totalWeight = 0;
      for (const qObj of pool) {
        const isOff = isQueueOffAtMin(ctx.dateStr, ctx.evalMin, qObj.q);
        const w = qObj.pct || 1;
        totalWeight += w;
        if (isOff === true) offWeight += w;
      }
      const lightPct = totalWeight ? Math.round(((totalWeight - offWeight) / totalWeight) * 100) : 50;
      if (lightPct <= 35) return { status: 'off', color: '#ef4444', label: `🔴 Зі світлом ~${lightPct}%`, lightPct, matchPct: pool.reduce((a, b) => a + b.pct, 0) };
      if (lightPct < 68) return { status: 'mixed', color: '#f97316', label: `🟠 Змішано · зі світлом ~${lightPct}%`, lightPct, matchPct: pool.reduce((a, b) => a + b.pct, 0) };
      return { status: 'on', color: '#10b981', label: `🟢 Зі світлом ~${lightPct}%`, lightPct, matchPct: pool.reduce((a, b) => a + b.pct, 0) };
    }

    const q = state.mapFilter;
    const match = (zone.queues || []).find((x) => x.q === q);
    const inAll = (zone.allQueues || []).includes(q);
    const isOff = isQueueOffAtMin(ctx.dateStr, ctx.evalMin, q);
    if (!match && !inAll) return { status: 'none', color: '#475569', label: 'Не входить', lightPct: 0, matchPct: 0 };
    const pct = match ? match.pct : 5;
    const color = isOff ? '#ef4444' : '#10b981';
    const label = isOff ? `🔴 Черга ${q} (БЕЗ світла о ${ctx.evalTimeStr} · ${pct}%)` : `🟢 Черга ${q} (ЗІ світлом о ${ctx.evalTimeStr} · ${pct}%)`;
    return { status: isOff ? 'off' : 'on', color, label, lightPct: isOff ? 0 : 100, matchPct: pct };
  }

  function renderMapControls() {
    const wrap = $('#map-queue-pills');
    const hint = $('#map-mode-hint');
    if (!wrap) return;

    const ctx = getMapEvalContext();
    const slider = $('#map-time-slider');
    if (slider) slider.value = String(Math.min(47, Math.floor(ctx.evalMin / 30)));
    const timeLbl = $('#map-time-label');
    if (timeLbl) timeLbl.textContent = ctx.isLiveNow ? `Зараз (${ctx.evalTimeStr})` : `${minToTime(Math.floor(ctx.evalMin / 30) * 30)}–${minToTime((Math.floor(ctx.evalMin / 30) + 1) * 30)}`;
    const dayLbl = $('#map-day-label');
    if (dayLbl) dayLbl.textContent = `· ${formatDateHuman(ctx.dateStr, ctx.todayStr)}`;
    $('#btn-map-now')?.classList.toggle('active-mini', ctx.isLiveNow);
    const playBtn = $('#btn-map-play');
    if (playBtn) playBtn.textContent = state.mapPlayTimer ? '⏸ Пауза' : '▶ Програти добу';

    const hasMyQueues = state.favorites.some((f) => f.mode !== 'manual');
    const pills = [
      `<button type="button" class="qq-pill ${state.mapFilter === 'live' ? 'is-added' : ''}" data-map-q="live">⚡ Усі черги</button>`,
      ...(hasMyQueues
        ? [`<button type="button" class="qq-pill ${state.mapFilter === 'my' ? 'is-added' : ''}" data-map-q="my">⭐ Мої черги</button>`]
        : []),
      ...SUBQUEUES.map((sq) => {
        const isOff = isQueueOffAtMin(ctx.dateStr, ctx.evalMin, sq);
        const dot = isOff === null ? '' : isOff ? '🔴' : '🟢';
        return `<button type="button" class="qq-pill ${state.mapFilter === sq ? 'is-added' : ''}" data-map-q="${sq}">${dot} ${sq}</button>`;
      }),
    ];
    wrap.innerHTML = pills.join('');

    wrap.querySelectorAll('[data-map-q]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.mapFilter = btn.dataset.mapQ;
        renderMapTab();
      });
    });

    if (state.mapFilter === 'live') {
      hint.textContent = `Прогноз освітлення по районах на ${ctx.isLiveNow ? 'зараз' : ctx.evalTimeStr} (${formatDateHuman(ctx.dateStr, ctx.todayStr)}). Тягніть повзунок вище або натисніть «▶ Програти добу»!`;
    } else if (state.mapFilter === 'my') {
      hint.textContent = 'Підсвічені райони, де зустрічаються ваші збережені черги з вкладки «Мої адреси».';
    } else {
      const isOff = isQueueOffAtMin(ctx.dateStr, ctx.evalMin, state.mapFilter);
      const stText = isOff === null ? 'немає даних' : isOff ? `о ${ctx.evalTimeStr} НЕМАЄ світла` : `о ${ctx.evalTimeStr} СВІТЛО Є`;
      hint.textContent = `Райони з чергою ${state.mapFilter} (${stText}). Яскравість і розмір показують частку вулиць цієї черги.`;
    }
  }

  function getActiveMapItems() {
    if (state.mapScope === 'oblast') {
      if (state.mapOblastLayer === 'raions' && state.mapOblastRaions.length) {
        return state.mapOblastRaions;
      }
      const allTowns = state.mapOblastTowns || [];
      if (state.mapOblastLayer === 'kharkiv_raion') {
        return allTowns.filter((t) => t.raionId === 'r_kharkivskyi');
      }
      if (state.mapOblastRaionFilter && state.mapOblastRaionFilter !== 'all') {
        return allTowns.filter((t) => t.raionId === state.mapOblastRaionFilter);
      }
      return allTowns;
    }
    if (state.mapLayer === 'districts' && state.mapDistricts.length) return state.mapDistricts;
    if (state.mapLayer === 'quarters' && state.mapQuarters.length) return state.mapQuarters;
    return state.mapMicrodistricts.length ? state.mapMicrodistricts : state.mapDistricts;
  }

  function renderOblastRaionFilterRow() {
    const row = $('#map-oblast-raion-row');
    if (!row) return;
    const showRow = state.mapScope === 'oblast' && state.mapOblastLayer === 'towns' && state.mapOblastRaions.length > 0;
    row.classList.toggle('hidden', !showRow);
    if (!showRow) return;

    const counts = new Map();
    for (const t of state.mapOblastTowns) {
      counts.set(t.raionId, (counts.get(t.raionId) || 0) + 1);
    }

    const chips = [
      `<button type="button" class="raion-chip ${state.mapOblastRaionFilter === 'all' ? 'active' : ''}" data-raion-filter="all">🌍 Уся область (${state.mapOblastTowns.length})</button>`,
      ...state.mapOblastRaions.map((r) => {
        const isKh = r.id === 'r_kharkivskyi';
        const cnt = counts.get(r.id) || 0;
        const active = state.mapOblastRaionFilter === r.id;
        return `<button type="button" class="raion-chip ${isKh ? 'is-kharkiv' : ''} ${active ? 'active' : ''}" data-raion-filter="${esc(r.id)}">${isKh ? '🔵 ' : ''}${esc(r.short || r.name)} (${cnt})</button>`;
      }),
    ];
    row.innerHTML = chips.join('');
    row.querySelectorAll('[data-raion-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.mapOblastRaionFilter = btn.dataset.raionFilter;
        state.selectedMapZoneId = null;
        renderMapTab(true);
      });
    });
  }

  function fitMapForCurrentView() {
    if (!state.leafletMap || typeof window.L === 'undefined') return;
    if (state.mapScope === 'city') {
      state.leafletMap.setView([49.985, 36.245], 11, { animate: true });
      return;
    }
    const targetRaionId =
      state.mapOblastLayer === 'kharkiv_raion'
        ? 'r_kharkivskyi'
        : state.mapOblastLayer === 'towns' && state.mapOblastRaionFilter !== 'all'
        ? state.mapOblastRaionFilter
        : null;
    if (targetRaionId) {
      const rObj = state.mapOblastRaions.find((r) => r.id === targetRaionId);
      if (rObj && Array.isArray(rObj.polygons) && rObj.polygons.length) {
        const bounds = L.polygon(rObj.polygons).getBounds();
        state.leafletMap.fitBounds(bounds, { padding: [24, 24], maxZoom: 11, animate: true });
        return;
      }
    }
    if (state.mapOblastRaions.length) {
      const allPts = [];
      for (const r of state.mapOblastRaions) {
        for (const ring of r.polygons || []) {
          for (const pt of ring) allPts.push(pt);
        }
      }
      if (allPts.length) {
        state.leafletMap.fitBounds(L.latLngBounds(allPts), { padding: [18, 18], maxZoom: 9, animate: true });
        return;
      }
    }
    state.leafletMap.setView([49.62, 36.45], 8, { animate: true });
  }

  function renderSelectedZoneCard(visibleZones, ctx) {
    const cardHost = $('#map-selected-zone-card');
    const selectEl = $('#map-zone-select');
    if (!cardHost || !selectEl) return;

    if (!visibleZones.length) {
      selectEl.innerHTML = '<option value="">Немає зон за цим фільтром</option>';
      cardHost.innerHTML = '';
      return;
    }

    // Keep currently selected zone if still present, otherwise pick first
    const validIds = new Set(visibleZones.map(({ z }) => z.id));
    if (!state.selectedMapZoneId || !validIds.has(state.selectedMapZoneId)) {
      state.selectedMapZoneId = visibleZones[0].z.id;
    }

    // Build dropdown (grouped by raion in Oblast towns mode)
    const isOblastTowns = state.mapScope === 'oblast' && state.mapOblastLayer !== 'raions';
    if (isOblastTowns) {
      const byRaion = new Map();
      for (const item of visibleZones) {
        const rName = item.z.raionName || 'Харківська область';
        if (!byRaion.has(rName)) byRaion.set(rName, []);
        byRaion.get(rName).push(item);
      }
      selectEl.innerHTML = Array.from(byRaion.entries())
        .map(([rName, items]) => {
          const opts = items
            .map(({ z, ev }) => `<option value="${esc(z.id)}" ${z.id === state.selectedMapZoneId ? 'selected' : ''}>${esc(z.name)} · ${ev.lightPct}% 💡</option>`)
            .join('');
          return `<optgroup label="${esc(rName)}">${opts}</optgroup>`;
        })
        .join('');
    } else {
      selectEl.innerHTML = visibleZones
        .map(({ z, ev }) => `<option value="${esc(z.id)}" ${z.id === state.selectedMapZoneId ? 'selected' : ''}>${esc(z.name)} · ${ev.lightPct}% 💡</option>`)
        .join('');
    }

    const picked = visibleZones.find(({ z }) => z.id === state.selectedMapZoneId) || visibleZones[0];
    if (!picked || state.showAllMapCards) {
      cardHost.innerHTML = '';
      return;
    }

    const { z, ev } = picked;
    const barColor = ev.lightPct >= 68 ? '#10b981' : ev.lightPct > 35 ? '#f97316' : '#ef4444';
    const qPills = (z.queues || [])
      .slice(0, 6)
      .map((qObj) => {
        const isOff = isQueueOffAtMin(ctx.dateStr, ctx.evalMin, qObj.q);
        return `<span class="zone-q-pill ${isOff ? 'is-off-now' : ''}">${isOff ? '🔴' : '🟢'} ${qObj.q} (${qObj.pct}%)</span>`;
      })
      .join('');
    const topQ = z.queues?.[0]?.q || null;
    const samplesHtml = (z.samples || []).length
      ? `<div class="selected-zone-samples">${z.samples.slice(0, 3).map((s) => `<div>• ${esc(s)}</div>`).join('')}</div>`
      : z.isEstimated
      ? `<div class="muted" style="font-size:0.78rem">ℹ️ Черги оцінено за громадою/районом — точну чергу вашого будинку перевірте на Alerts.Energy або oblenergo.kharkiv.ua.</div>`
      : '';
    const alertsLinkHtml = z.alertsUrl
      ? `<a href="${esc(z.alertsUrl)}" target="_blank" rel="noopener" class="btn btn-secondary btn-sm">🌐 Alerts.Energy ↗</a>
         <a href="https://alerts.energy/find-queue" target="_blank" rel="noopener" class="btn btn-ghost btn-sm">🔎 Перевірити вулицю ↗</a>`
      : '';

    cardHost.innerHTML = `
      <div class="selected-zone-card zone-${ev.status}">
        <div class="zone-card-head">
          <div>
            <strong style="font-size:1.02rem">${esc(z.name)}</strong>
            <div class="muted" style="font-size:0.8rem">${esc(z.area)}${z.totalMatches ? ` · ${z.totalMatches} записів у довіднику` : ''}</div>
          </div>
          <span style="font-size:0.95rem;font-weight:800;color:${barColor}">${ev.lightPct}% 💡</span>
        </div>
        <div class="zone-light-bar"><div class="zone-light-fill" style="width:${ev.lightPct}%;background:${barColor}"></div></div>
        <div class="zone-queues-row">${qPills}</div>
        ${samplesHtml}
        <div class="selected-zone-actions">
          <button type="button" class="btn btn-secondary btn-sm" id="btn-focus-selected-zone">🎯 Показати на карті</button>
          ${topQ ? `<button type="button" class="btn btn-primary btn-sm" id="btn-add-selected-zone-q" data-q="${esc(topQ)}">⭐ Додати чергу ${esc(topQ)}</button>` : ''}
          ${alertsLinkHtml}
        </div>
      </div>
    `;

    $('#btn-focus-selected-zone')?.addEventListener('click', () => {
      if (state.leafletMap && z._layer) {
        if (z._layer.getBounds) {
          state.leafletMap.fitBounds(z._layer.getBounds(), { padding: [30, 30], maxZoom: 13 });
        } else {
          state.leafletMap.setView([z.lat, z.lng], 12, { animate: true });
        }
        z._layer.openPopup();
        $('#kharkiv-map')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    });

    $('#btn-add-selected-zone-q')?.addEventListener('click', () => {
      openFavModal({ emoji: '📍', name: z.short || z.name, address: z.name, queue: topQ, isNew: true });
    });
  }

  function renderMapTab(autoFit = false) {
    const activeItems = getActiveMapItems();
    if (!state.schedule || !activeItems.length) return;
    renderMapControls();

    const ctx = getMapEvalContext();
    const isOblast = state.mapScope === 'oblast';
    const isOblastTowns = isOblast && state.mapOblastLayer !== 'raions';

    // Toggle scope & layer UI controls
    $$('[data-map-scope]').forEach((b) => b.classList.toggle('active', b.dataset.mapScope === state.mapScope));
    $('#map-city-layers')?.classList.toggle('hidden', isOblast);
    $('#map-oblast-layers')?.classList.toggle('hidden', !isOblast);
    $('#btn-toggle-1562')?.classList.toggle('hidden', isOblast);
    $('#wrap-oblast-borders')?.classList.toggle('hidden', !isOblastTowns);
    $('#wrap-oblast-labels')?.classList.toggle('hidden', !isOblastTowns);

    $$('[data-map-layer]').forEach((b) => b.classList.toggle('active', b.dataset.mapLayer === state.mapLayer));
    $$('[data-oblast-layer]').forEach((b) => b.classList.toggle('active', b.dataset.oblastLayer === state.mapOblastLayer));
    renderOblastRaionFilterRow();

    const o1562 = state.schedule?.emergency?.outages1562 || [];
    const cnt1562El = $('#map-1562-cnt');
    if (cnt1562El) cnt1562El.textContent = String(o1562.length);
    $('#btn-toggle-1562')?.classList.toggle('active-mini', state.show1562OnMap);

    const listEl = $('#map-zones-list');
    const countEl = $('#map-zones-count');
    const meterEl = $('#map-city-meter');
    const visibleZones = [];

    if (state.activeTab === 'map') {
      ensureLeafletMap();
      state.leafletLayerGroup?.clearLayers();

      // In Oblast Towns mode, draw 7 raion boundaries underneath in distinct colors (Kharkiv Raion highlighted!)
      if (isOblastTowns && state.showOblastBorders && state.leafletLayerGroup && typeof window.L !== 'undefined') {
        const activeRaionId =
          state.mapOblastLayer === 'kharkiv_raion'
            ? 'r_kharkivskyi'
            : state.mapOblastRaionFilter !== 'all'
            ? state.mapOblastRaionFilter
            : null;
        for (const r of state.mapOblastRaions) {
          if (!Array.isArray(r.polygons) || !r.polygons.length) continue;
          const isKh = r.id === 'r_kharkivskyi';
          const isFocused = activeRaionId === r.id;
          const isDimmed = activeRaionId && !isFocused;
          L.polygon(r.polygons, {
            color: isKh ? '#38bdf8' : isFocused ? '#a78bfa' : '#818cf8',
            fillColor: isKh ? '#0ea5e9' : '#6366f1',
            fillOpacity: isDimmed ? 0.015 : isKh ? 0.08 : isFocused ? 0.09 : 0.035,
            weight: isFocused ? 2.8 : isKh ? 2.2 : 1.4,
            dashArray: isKh || isFocused ? null : '5 5',
            interactive: false,
          }).addTo(state.leafletLayerGroup);
        }
      }
    }

    let sumLight = 0;
    let cntLight = 0;

    for (const z of activeItems) {
      const ev = evaluateZoneStatus(z);
      const hasPolygons = Array.isArray(z.polygons) && z.polygons.length > 0;
      const isMatch = state.mapFilter === 'live' || ev.status !== 'none';
      if (isMatch) {
        visibleZones.push({ z, ev });
        sumLight += ev.lightPct;
        cntLight += 1;
      }

      if (state.activeTab === 'map' && state.leafletLayerGroup && typeof window.L !== 'undefined') {
        const topQHtml = (z.queues || [])
          .slice(0, 4)
          .map((qObj) => {
            const isOff = isQueueOffAtMin(ctx.dateStr, ctx.evalMin, qObj.q);
            return `<strong>${qObj.q}</strong> (${qObj.pct}% ${isOff ? '🔴' : '🟢'})`;
          })
          .join(', ');
        const sampleHtml = (z.samples || []).slice(0, 2).map((s) => `<div style="margin-top:3px;font-size:11px;opacity:0.85">• ${esc(s)}</div>`).join('');
        const alertsLinkPopup = z.alertsUrl
          ? `<div style="margin-top:6px"><a href="${esc(z.alertsUrl)}" target="_blank" rel="noopener">Alerts.Energy ↗</a> · <a href="https://alerts.energy/find-queue" target="_blank" rel="noopener">Пошук адреси ↗</a></div>`
          : '';
        const popupHtml = `
          <div style="min-width:225px;font-family:Segoe UI,Arial,sans-serif">
            <div style="font-weight:700;font-size:14px">${esc(z.name)}</div>
            <div style="font-size:11.5px;opacity:0.78;margin-bottom:5px">${esc(z.area)}${z.totalMatches ? ` · ${z.totalMatches} записів` : ''}</div>
            <div style="font-size:12px;margin-bottom:5px;font-weight:600">${esc(ev.label)}</div>
            <div style="font-size:12px">Основні черги: ${topQHtml}</div>
            ${sampleHtml}
            ${alertsLinkPopup}
          </div>
        `;

        let layer = null;
        if (hasPolygons) {
          const fillOpacity = !isMatch
            ? 0.06
            : state.mapFilter === 'live'
            ? (state.mapScope === 'city' && state.mapLayer === 'quarters' ? 0.45 : 0.34)
            : Math.min(0.68, 0.22 + (ev.matchPct || 10) / 100);
          layer = L.polygon(z.polygons, {
            color: isMatch ? ev.color : '#475569',
            fillColor: isMatch ? ev.color : '#334155',
            fillOpacity,
            weight: (state.mapScope === 'city' && state.mapLayer === 'districts') || (isOblast && state.mapOblastLayer === 'raions') ? 2.4 : 1.7,
          }).addTo(state.leafletLayerGroup);

          const shortLabel = z.short || z.name
            .replace(/\s*район$/i, '')
            .replace(/\s*\(.*?\)/g, '')
            .split('/')[0]
            .trim();
          const suffix = state.mapFilter === 'live'
            ? ` · ${ev.lightPct}%`
            : isMatch
            ? ` (${ev.matchPct}%)`
            : '';

          const showPermanent = isOblast || state.mapLayer === 'districts' || state.mapLayer === 'microdistricts';
          layer.bindTooltip(`${shortLabel}${suffix}`, {
            permanent: showPermanent,
            direction: 'center',
            className: (state.mapScope === 'city' && state.mapLayer === 'districts') || isOblast ? 'district-label-tooltip' : 'micro-label-tooltip',
          });
        } else if (isMatch) {
          // Oblast settlement / town marker
          const isSingleRaion = state.mapOblastLayer === 'kharkiv_raion' || state.mapOblastRaionFilter !== 'all';
          const haloRadius = isSingleRaion ? 1700 : z.major ? 3200 : 1900;
          L.circle([z.lat, z.lng], {
            radius: haloRadius,
            color: ev.color,
            fillColor: ev.color,
            fillOpacity: 0.20,
            weight: 1.3,
            interactive: false,
          }).addTo(state.leafletLayerGroup);

          layer = L.circleMarker([z.lat, z.lng], {
            radius: z.major ? 8 : 6,
            color: '#ffffff',
            fillColor: ev.color,
            fillOpacity: 0.95,
            weight: 2,
          }).addTo(state.leafletLayerGroup);

          const townShort = z.short || z.name;
          const showTownPermanent = state.showAllOblastLabels || Boolean(z.major);
          layer.bindTooltip(`${townShort} · ${ev.lightPct}%`, {
            permanent: showTownPermanent,
            direction: 'top',
            offset: [0, -8],
            className: 'oblast-town-tooltip',
          });
        }

        if (layer) {
          layer.bindPopup(popupHtml);
          layer.on('click', () => {
            state.selectedMapZoneId = z.id;
            renderSelectedZoneCard(visibleZones, ctx);
          });
          z._layer = layer;
        }
      }
    }

    // Overlay live 1562 Kharkivoblenergo repair/emergency pins in City mode
    if (!isOblast && state.activeTab === 'map' && state.show1562OnMap && o1562.length && state.leafletLayerGroup && typeof window.L !== 'undefined') {
      const byCoord = new Map();
      for (const o of o1562) {
        const key = `${o.lat},${o.lng}`;
        if (!byCoord.has(key)) byCoord.set(key, []);
        byCoord.get(key).push(o);
      }
      for (const [, group] of byCoord) {
        const first = group[0];
        const hasEmerg = group.some((x) => x.isEmergency);
        const icon = L.divIcon({
          className: `pin-1562-icon ${hasEmerg ? 'is-emerg' : ''}`,
          html: group.length > 1 ? String(group.length) : '🛠️',
          iconSize: [24, 24],
          iconAnchor: [12, 12],
        });
        const m = L.marker([first.lat, first.lng], { icon }).addTo(state.leafletLayerGroup);
        const groupHtml = group
          .map(
            (o) => `
              <div style="margin-top:6px;padding-top:6px;border-top:1px solid rgba(148,163,184,0.25)">
                <div style="font-weight:700;font-size:12px">${o.isEmergency ? '🚨 Аварійне' : '🛠️ Планове'} (${esc(o.start)} → ${esc(o.plannedEnd)})</div>
                <div style="font-size:11.5px;margin-top:2px">${esc(o.addresses.slice(0, 220))}${o.addresses.length > 220 ? '…' : ''}</div>
              </div>
            `
          )
          .join('');
        m.bindPopup(`
          <div style="max-width:280px;font-family:Segoe UI,Arial,sans-serif">
            <div style="font-weight:800;font-size:13px">🛠️ Роботи 1562 · ${esc(first.area)} (${group.length})</div>
            ${groupHtml}
            <div style="margin-top:6px"><a href="${esc(first.url)}" target="_blank" rel="noopener">Портал 1562 ↗</a></div>
          </div>
        `);
      }
    }

    if (autoFit && state.activeTab === 'map') {
      fitMapForCurrentView();
    }

    if (meterEl) {
      const avg = cntLight ? Math.round(sumLight / cntLight) : 0;
      const emoji = avg >= 65 ? '🟢' : avg >= 35 ? '🟠' : '🔴';
      meterEl.textContent = `${emoji} Зі світлом: ~${avg}%`;
    }

    if (countEl) countEl.textContent = String(visibleZones.length);
    renderSelectedZoneCard(visibleZones, ctx);

    if (listEl) {
      listEl.classList.toggle('hidden', !state.showAllMapCards);
      if (state.showAllMapCards) {
        listEl.innerHTML = visibleZones
          .map(({ z, ev }) => {
            const qPills = (z.queues || [])
              .slice(0, 5)
              .map((qObj) => {
                const isOff = isQueueOffAtMin(ctx.dateStr, ctx.evalMin, qObj.q);
                return `<span class="zone-q-pill ${isOff ? 'is-off-now' : ''}">${qObj.q} (${qObj.pct}%)</span>`;
              })
              .join('');
            const barColor = ev.lightPct >= 68 ? '#10b981' : ev.lightPct > 35 ? '#f97316' : '#ef4444';
            return `
              <div class="zone-card zone-${ev.status}" data-zone-id="${esc(z.id)}">
                <div class="zone-card-head">
                  <div>
                    <strong>${esc(z.name)}</strong>
                    <div class="muted" style="font-size:0.78rem">${esc(z.area)}${z.totalMatches ? ` · ${z.totalMatches} зб.` : ''}</div>
                  </div>
                  <span style="font-size:0.8rem;font-weight:800;color:${barColor}">${ev.lightPct}% 💡</span>
                </div>
                <div class="zone-light-bar"><div class="zone-light-fill" style="width:${ev.lightPct}%;background:${barColor}"></div></div>
                <div class="zone-queues-row">${qPills}</div>
              </div>
            `;
          })
          .join('');

        listEl.querySelectorAll('[data-zone-id]').forEach((card) => {
          card.addEventListener('click', () => {
            const zone = activeItems.find((x) => x.id === card.dataset.zoneId);
            if (zone) {
              state.selectedMapZoneId = zone.id;
              if (state.leafletMap && zone._layer) {
                if (zone._layer.getBounds) {
                  state.leafletMap.fitBounds(zone._layer.getBounds(), { padding: [30, 30], maxZoom: 13 });
                } else {
                  state.leafletMap.setView([zone.lat, zone.lng], 12, { animate: true });
                }
                zone._layer.openPopup();
                $('#kharkiv-map')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
              }
            }
          });
        });
      } else {
        listEl.innerHTML = '';
      }
    }
  }

  function stopMapTimelapse() {
    if (state.mapPlayTimer) {
      clearInterval(state.mapPlayTimer);
      state.mapPlayTimer = null;
      const playBtn = $('#btn-map-play');
      if (playBtn) playBtn.textContent = '▶ Програти добу';
    }
  }

  function toggleMapTimelapse() {
    if (state.mapPlayTimer) {
      stopMapTimelapse();
      return;
    }
    if (state.mapTimeMin === null) state.mapTimeMin = 0;
    state.mapPlayTimer = setInterval(() => {
      state.mapTimeMin = (state.mapTimeMin + 30) % 1440;
      renderMapTab();
    }, 550);
    renderMapTab();
  }

  function renderAll() {
    $('#data-updated').textContent = state.schedule?.generatedAt
      ? `Оновлено: ${formatTimestamp(state.schedule.generatedAt)}`
      : 'Немає даних';
    renderGlobalBanner();
    renderDayBar();
    renderFavorites();
    renderDetector();
    renderSearch();
    renderMapTab();
    renderMatrix();
    renderAlerts();
  }

  // ---------- Live 1-Second Clock & Countdown Ticker ----------
  function tickClock() {
    const now = getKyivNow();
    $('#live-clock').textContent = `${now.timeStr} (Київ)`;

    if (!state.schedule) return;

    $$('[data-countdown-fav]').forEach((el) => {
      const fav = state.favorites.find((f) => f.id === el.dataset.countdownFav);
      if (!fav) return;
      const live = computeLiveStatusForFav(fav);
      if (live.secondsLeft !== null) {
        el.textContent = formatDurationSec(live.secondsLeft);
      }
    });

    if (state.notifyEnabled && 'Notification' in window && Notification.permission === 'granted') {
      for (const fav of state.favorites) {
        const live = computeLiveStatusForFav(fav);
        if (live.secondsLeft !== null && live.secondsLeft <= 900 && live.secondsLeft > 840) {
          const key = `${now.dateStr}-${fav.id}-${live.nextEventText}`;
          if (!state.notifiedKeys.has(key)) {
            state.notifiedKeys.add(key);
            const tag = fav.mode === 'manual' ? 'ручний графік' : `черга ${fav.queue}`;
            new Notification(`${fav.emoji} ${fav.name} (${tag})`, {
              body: `Через ~15 хв: ${live.nextEventText}`,
              icon: './assets/icon-192.png',
            });
          }
        }
      }
    }

    if (now.second === 0) {
      renderFavorites();
      renderMatrix();
    }
  }

  // ---------- Smart Queue Suggestion While Typing Address ----------
  const STOP_WORDS = new Set([
    'вул', 'вулиця', 'ул', 'улица', 'пр', 'прт', 'просп', 'проспект',
    'пров', 'провулок', 'пер', 'переулок', 'вд', 'визд', 'въезд',
    'бр', 'бульвар', 'буд', 'дом', 'д', 'м', 'г', 'с', 'смт', 'сел',
    'рн', 'район', 'харкив', 'харьков', 'кв', 'корп', 'корпус', 'шосе', 'майдан', 'пл'
  ]);

  function extractMatchSnippet(fullText, rawQuery) {
    const clean = String(fullText || '').trim();
    if (clean.length <= 105) return highlightMatch(clean, rawQuery);
    const words = String(rawQuery || '')
      .trim()
      .split(/[\s\-–—,]+/)
      .filter((w) => w.length >= 3 && !/^\d/.test(w));
    const cleanNorm = clean.toLowerCase().replace(/[iііїы]/g, 'и');
    let pos = -1;
    for (const w of words) {
      const stem = w.slice(0, Math.min(w.length, 5)).toLowerCase().replace(/[iііїы]/g, 'и');
      const idx = cleanNorm.indexOf(stem);
      if (idx !== -1) {
        pos = idx;
        break;
      }
    }
    if (pos === -1) pos = 0;
    const start = Math.max(0, pos - 24);
    const end = Math.min(clean.length, start + 105);
    const slice = (start > 0 ? '…' : '') + clean.slice(start, end) + (end < clean.length ? '…' : '');
    return highlightMatch(slice, rawQuery);
  }

  function computeAddressSuggestions(rawStreet, rawHouse = '') {
    const trimmed = String(rawStreet || '').trim();
    const explicitHouse = normalizeHouseQuery(rawHouse);
    if (trimmed.length < 3 || !state.addresses.length) return null;

    const normFull = normSearch(trimmed);
    const allTokens = normFull.split(' ').filter(Boolean);
    const inlineHouse = !explicitHouse ? allTokens.find((t) => /^\d+[а-яіїєґa-z]?$/i.test(t)) || '' : '';
    const houseQuery = explicitHouse || inlineHouse || null;
    const streetTokens = allTokens.filter((t) => t.length >= 3 && !/^\d+[а-яіїєґa-z]?$/i.test(t) && !STOP_WORDS.has(t));

    if (!streetTokens.length) return null;

    const streetMatches = state.addresses.filter((e) => streetTokens.every((t) => e._norm.includes(t)));
    if (!streetMatches.length) {
      // Fallback: check our 59 Kharkiv Oblast settlements + 7 Raions directory!
      const oblastHits = findMatchingOblastZones(trimmed);
      if (oblastHits.length) {
        const z = oblastHits[0].zone;
        const ranked = (z.queues || []).slice(0, 4).map((qObj, idx) => ({
          key: qObj.q,
          isExactSubqueue: qObj.q.includes('.'),
          subqueues: qObj.q.includes('.') ? [qObj.q] : [`${qObj.q}.1`, `${qObj.q}.2`],
          count: qObj.hits || 1,
          weight: qObj.pct || 1,
          officialCount: z.isEstimated ? 0 : 1,
          samples: [{ s: `🌍 ${z.name}`, a: `${z.area}${z.samples?.[0] ? ' · ' + z.samples[0] : ' (орієнтовні черги громади)'}`, src: 'official_26_27' }],
          rank: idx + 1,
          pct: qObj.pct || 0,
        }));
        return {
          found: oblastHits.length,
          totalStreetFound: oblastHits.length,
          exactHouse: false,
          houseQuery,
          rawQuery: [trimmed, houseQuery || ''].filter(Boolean).join(' '),
          ranked,
        };
      }
      return { found: 0, exactHouse: false, houseQuery, ranked: [] };
    }

    let exactHouseMatches = [];
    if (houseQuery) {
      exactHouseMatches = streetMatches.filter((e) => matchHouseOnStreet(e, streetTokens, houseQuery));
    }

    const exactHouse = exactHouseMatches.length > 0;
    const pool = exactHouse ? exactHouseMatches : streetMatches;

    const buckets = new Map();
    let totalWeight = 0;

    for (const item of pool) {
      const isOfficial = item.src === 'official_26_27';
      const weight = isOfficial ? 3 : 1;
      const keys = isOfficial ? item.queues : [item.q];

      for (const key of keys) {
        if (!buckets.has(key)) {
          buckets.set(key, {
            key,
            isExactSubqueue: key.includes('.'),
            subqueues: key.includes('.') ? [key] : [`${key}.1`, `${key}.2`],
            count: 0,
            weight: 0,
            officialCount: 0,
            samples: [],
          });
        }
        const b = buckets.get(key);
        b.count += 1;
        b.weight += weight;
        if (isOfficial) b.officialCount += 1;
        if (b.samples.length < 8) {
          b.samples.push({ s: item.s, a: item.a, src: item.src });
        }
        totalWeight += weight;
      }
    }

    const ranked = Array.from(buckets.values())
      .sort((a, b) => b.weight - a.weight || b.count - a.count)
      .slice(0, 4)
      .map((b, idx) => ({
        ...b,
        rank: idx + 1,
        pct: totalWeight ? Math.round((b.weight / totalWeight) * 100) : 0,
      }));

    return {
      found: pool.length,
      totalStreetFound: streetMatches.length,
      exactHouse,
      houseQuery,
      rawQuery: [trimmed, houseQuery || ''].filter(Boolean).join(' '),
      ranked,
    };
  }

  function highlightSuggestedQueues(ranked) {
    const topSet = new Set();
    const otherSet = new Set();
    if (ranked && ranked.length) {
      ranked[0].subqueues.forEach((sq) => topSet.add(sq));
      ranked.slice(1).forEach((r) => r.subqueues.forEach((sq) => otherSet.add(sq)));
    }
    $$('#queue-picker .q-opt').forEach((btn) => {
      const q = btn.dataset.q;
      btn.classList.toggle('is-suggested-top', topSet.has(q));
      btn.classList.toggle('is-suggested', !topSet.has(q) && otherSet.has(q));
    });
  }

  function updateModalAddressSuggestions(autoSelectTop = true) {
    const box = $('#addr-suggest-box');
    const rawStreet = $('#fav-address')?.value || '';
    const rawHouse = $('#fav-house')?.value || '';
    const res = computeAddressSuggestions(rawStreet, rawHouse);

    if (!res) {
      box.classList.add('hidden');
      box.innerHTML = '';
      highlightSuggestedQueues([]);
      return;
    }

    box.classList.remove('hidden');
    if (res.found === 0 || !res.ranked.length) {
      highlightSuggestedQueues([]);
      box.innerHTML = `
        <div class="addr-suggest-head">
          🤷 Цієї вулиці немає в локальних PDF-довідниках. Оберіть чергу вручну нижче, перемкніться на <strong>🛠️ Ручний графік</strong> або
          <a href="https://www.oblenergo.kharkiv.ua/uk/gaoinfo" target="_blank" rel="noopener">перевірте на сайті Харківобленерго ↗</a>.
        </div>
      `;
      return;
    }

    if (autoSelectTop && !state.modalManualQueuePicked) {
      const topQueue = res.ranked[0].subqueues[0];
      if (SUBQUEUES.includes(topQueue)) {
        selectModalQueue(topQueue, false);
      }
    }

    const currentQ = $('#fav-queue').value;
    highlightSuggestedQueues(res.ranked);

    const headText = res.exactHouse
      ? `🎯 <strong>Знайдено збіг із будинком ${esc(res.houseQuery)}</strong> (${res.found} зап.):`
      : res.houseQuery
      ? `💡 <strong>Будинку №${esc(res.houseQuery)} у списку немає</strong> — показано найчастіші черги по цій вулиці (${res.totalStreetFound} зап.):`
      : `💡 <strong>Знайдені вулиці та ймовірні черги</strong> (${res.found} зап., від найчастішої):`;

    const rankTitles = ['Найчастіша', 'Ймовірна #2', 'Можлива #3', 'Рідша #4'];

    const rowsHtml = res.ranked
      .map((r, i) => {
        const label = r.isExactSubqueue ? `Підчерга ${r.key}` : `Черга ${r.key} (${r.key}.1 / ${r.key}.2)`;
        const srcHint = r.officialCount > 0 ? 'офіц. 26–27' : 'довідка 2024';
        const btns = r.subqueues
          .map(
            (sq) =>
              `<button type="button" class="suggest-pick-btn ${currentQ === sq ? 'picked' : ''}" data-instant-q="${sq}" title="Одразу обрати чергу ${sq} і зберегти">✓ ${sq}</button>`
          )
          .join('');

        const firstSamples = r.samples.slice(0, 2);
        const restSamples = r.samples.slice(2);
        const renderSample = (smp) =>
          `<div class="addr-sample-line" data-row-q="${esc(r.subqueues[0])}" title="Натисніть, щоб обрати цю чергу (${esc(r.subqueues[0])})">📍 <strong>${esc(smp.s)}:</strong> ${extractMatchSnippet(smp.a, res.rawQuery)}</div>`;

        const moreHtml = restSamples.length
          ? `<details class="addr-more-details"><summary>Показати ще ${restSamples.length} зб.…</summary>${restSamples.map(renderSample).join('')}</details>`
          : '';

        return `
          <div class="addr-suggest-row ${i === 0 ? 'rank-1' : ''}" data-row-q="${esc(r.subqueues[0])}">
            <div class="addr-suggest-row-top">
              <div class="addr-suggest-info">
                <span class="rank-badge">${rankTitles[i] || `#${r.rank}`}</span>
                <strong>${esc(label)}</strong>
                <span class="muted">${r.pct}% · ${r.count} зб. (${srcHint})</span>
              </div>
              <div class="addr-suggest-btns">${btns}</div>
            </div>
            <div class="addr-suggest-samples">
              ${firstSamples.map(renderSample).join('')}
              ${moreHtml}
            </div>
          </div>
        `;
      })
      .join('');

    box.innerHTML = `
      <div class="addr-suggest-head">${headText}<div class="muted" style="font-size:0.75rem;margin-top:2px">Натисніть <strong>✓ X.X</strong>, щоб одразу додати з цією чергою, або клікніть по рядку, щоб просто вибрати її</div></div>
      <div class="addr-suggest-list">${rowsHtml}</div>
    `;

    // Clicking "✓ 6.1" button -> immediately picks that queue AND saves the card in 1 click!
    box.querySelectorAll('[data-instant-q]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const sq = btn.dataset.instantQ;
        state.modalManualQueuePicked = true;
        selectModalQueue(sq, true);
        $('#fav-form').requestSubmit();
      });
    });

    // Clicking anywhere on a suggestion row or street snippet selects its queue cleanly
    box.querySelectorAll('.addr-suggest-row').forEach((row) => {
      row.addEventListener('click', (e) => {
        if (e.target.closest('summary, details a, [data-instant-q]')) return;
        const sq = row.dataset.rowQ;
        if (!sq) return;
        state.modalManualQueuePicked = true;
        selectModalQueue(sq, true);
        updateModalAddressSuggestions(false);
        showToast(`Обрано чергу ${sq} — натисніть «Зберегти» або ✓ ${sq}`);
      });
    });
  }

  // ---------- Interactive Manual Schedule Editor ----------
  function buildManualEditor() {
    const grid = $('#manual-slots-grid');
    if (!grid) return;
    grid.innerHTML = Array.from({ length: 48 }, (_, i) => {
      const t1 = minToTime(i * 30);
      const t2 = minToTime((i + 1) * 30);
      const label = i % 2 === 0 ? String(i / 2).padStart(2, '0') : '·';
      return `<button type="button" class="m-slot" data-slot="${i}" title="${t1}–${t2}">${label}</button>`;
    }).join('');

    const applySlot = (idx, val) => {
      state.manualSlots[idx] = val;
      syncManualEditorUI(true);
    };

    grid.querySelectorAll('.m-slot').forEach((btn) => {
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        const idx = Number(btn.dataset.slot);
        state.manualDragPaintValue = !state.manualSlots[idx];
        applySlot(idx, state.manualDragPaintValue);
      });
      btn.addEventListener('pointerenter', () => {
        if (state.manualDragPaintValue !== null) {
          applySlot(Number(btn.dataset.slot), state.manualDragPaintValue);
        }
      });
    });

    window.addEventListener('pointerup', () => {
      state.manualDragPaintValue = null;
    });

    const copySel = $('#manual-copy-queue');
    if (copySel) {
      copySel.innerHTML =
        '<option value="">📋 Взяти за основу чергу...</option>' +
        SUBQUEUES.map((sq) => `<option value="${sq}">Скопіювати графік черги ${sq}</option>`).join('');
      copySel.addEventListener('change', () => {
        const sq = copySel.value;
        if (!sq) return;
        const intervals = getIntervalsFor(state.selectedDay || getKyivNow().dateStr, sq) || [];
        state.manualSlots = build48Slots(intervals);
        syncManualEditorUI(true);
        copySel.value = '';
        showToast(`Скопійовано графік черги ${sq} — тепер можна підправити`);
      });
    }

    $('#btn-manual-clear')?.addEventListener('click', () => {
      state.manualSlots = new Array(48).fill(false);
      syncManualEditorUI(true);
    });

    $('#manual-intervals-input')?.addEventListener('input', (e) => {
      const parsed = parseManualIntervalsText(e.target.value);
      state.manualSlots = build48Slots(parsed);
      syncManualEditorUI(false);
    });
  }

  function syncManualEditorUI(updateTextInput) {
    const intervals = slotsToIntervals(state.manualSlots);
    $$('#manual-slots-grid .m-slot').forEach((btn) => {
      const idx = Number(btn.dataset.slot);
      btn.classList.toggle('is-off', Boolean(state.manualSlots[idx]));
    });
    if (updateTextInput) {
      $('#manual-intervals-input').value = intervals.map(([s, e]) => `${s}-${e}`).join(', ');
    }
    const offMins = totalOffMinutes(intervals);
    const sumEl = $('#manual-summary');
    if (sumEl) {
      sumEl.textContent = intervals.length
        ? `Відключення: ${intervals.map(([s, e]) => `${s}–${e}`).join(', ')} (разом без світла: ${formatHoursUk(offMins)})`
        : 'Зараз обрано: без відключень увесь день (натисніть на години вище, щоб додати відключення)';
    }
  }

  function setModalMode(mode) {
    const isManual = mode === 'manual';
    $('#fav-mode').value = isManual ? 'manual' : 'queue';
    $$('.mode-btn').forEach((b) => b.classList.toggle('active', b.dataset.mode === (isManual ? 'manual' : 'queue')));
    $('#modal-queue-section').classList.toggle('hidden', isManual);
    $('#modal-manual-section').classList.toggle('hidden', !isManual);
    if (isManual) {
      // If manual slots are completely empty, seed from currently selected official queue for convenience
      if (!state.manualSlots.some(Boolean) && !$('#fav-edit-id').value) {
        const curQ = $('#fav-queue').value;
        const seed = getIntervalsFor(state.selectedDay || getKyivNow().dateStr, curQ) || [];
        if (seed.length) state.manualSlots = build48Slots(seed);
      }
      syncManualEditorUI(true);
    }
  }

  // ---------- Favorites Modal CRUD ----------
  function buildQueuePicker() {
    const picker = $('#queue-picker');
    picker.innerHTML = SUBQUEUES.map(
      (sq) => `<button type="button" class="q-opt" data-q="${sq}">${sq}</button>`
    ).join('');
    picker.querySelectorAll('.q-opt').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.modalManualQueuePicked = true;
        selectModalQueue(btn.dataset.q, true);
        updateModalAddressSuggestions(false);
      });
    });
  }

  function selectModalQueue(q) {
    $('#fav-queue').value = q;
    $$('#queue-picker .q-opt').forEach((b) => b.classList.toggle('active', b.dataset.q === q));
  }

  function selectModalEmoji(emoji) {
    $$('#emoji-picker .emoji-opt').forEach((b) => b.classList.toggle('active', b.dataset.emoji === emoji));
  }

  function openFavModal(item = null) {
    const isEdit = Boolean(item && item.id && !item.isNew);
    if (!isEdit && state.favorites.length >= MAX_FAVORITES) {
      showToast(`Можна зберегти максимум ${MAX_FAVORITES} обраних адрес.`);
      return;
    }

    const mode = item?.mode === 'manual' ? 'manual' : 'queue';
    state.modalManualQueuePicked = Boolean(item && item.queue);
    $('#fav-modal-title').textContent = isEdit
      ? 'Редагувати'
      : mode === 'manual'
      ? 'Створити ручний графік'
      : 'Додати чергу або адресу';
    $('#fav-edit-id').value = isEdit ? item.id : '';
    $('#fav-name').value = item?.name || '';
    const splitAddr = splitAddressAndHouse(item?.address || '');
    $('#fav-address').value = splitAddr.street;
    if ($('#fav-house')) $('#fav-house').value = splitAddr.house;
    if ($('#fav-offset')) $('#fav-offset').value = String(item?.offsetMin || 0);
    selectModalEmoji(item?.emoji || (mode === 'manual' ? '🏠' : '⚡'));
    selectModalQueue(item?.queue && SUBQUEUES.includes(item.queue) ? item.queue : '1.1');

    if (mode === 'manual' && Array.isArray(item?.customIntervals)) {
      state.manualSlots = build48Slots(item.customIntervals);
    } else {
      state.manualSlots = new Array(48).fill(false);
    }

    setModalMode(mode);
    $('#fav-modal').classList.remove('hidden');
    if (mode === 'queue') {
      updateModalAddressSuggestions(false);
      setTimeout(() => $('#fav-address').focus(), 40);
    }
  }

  function closeFavModal() {
    $('#fav-modal').classList.add('hidden');
  }

  function deleteFavorite(id) {
    state.favorites = state.favorites.filter((f) => f.id !== id);
    saveFavorites();
    renderFavorites();
    renderMatrix();
    showToast('Видалено з обраних');
  }

  // ---------- Sharing & Syncing ----------
  async function copyOrShare(title, text, url) {
    if (navigator.share) {
      try {
        await navigator.share({ title, text, url });
        return;
      } catch {
        // user cancelled or unsupported
      }
    }
    try {
      await navigator.clipboard.writeText(url ? `${text}\n${url}` : text);
      showToast('Скопійовано в буфер обміну!');
    } catch {
      prompt('Скопіюйте посилання:', url || text);
    }
  }

  function shareSingleFavorite(fav) {
    const intervals = getIntervalsForFav(state.selectedDay, fav) || [];
    const dayTitle = formatDateHuman(state.selectedDay, getKyivNow().dateStr);
    const listStr = intervals.length ? intervals.map(([s, e]) => `• ${s}–${e}`).join('\n') : '• Без відключень';
    const base = window.location.origin + window.location.pathname;
    const isManual = fav.mode === 'manual';
    const url = isManual
      ? `${base}#fav=${encodeShareData([{ e: fav.emoji, n: fav.name, a: fav.address, m: 'manual', ci: fav.customIntervals || [] }])}`
      : `${base}?q=${encodeURIComponent(fav.queue)}&name=${encodeURIComponent(fav.name)}${fav.address ? `&addr=${encodeURIComponent(fav.address)}` : ''}`;
    const labelLine = isManual ? 'Ручний графік:' : `Черга ${fav.queue}:`;
    const text = `⚡ Графік світла (${dayTitle})\n${fav.emoji} ${fav.name}${fav.address ? ` — ${fav.address}` : ''}\n${labelLine}\n${listStr}`;
    copyOrShare(`Світло Харків — ${fav.name}`, text, url);
  }

  async function shareAllFavoritesUrl() {
    const base = window.location.origin + window.location.pathname;
    if (!state.favorites.length) {
      copyOrShare('Світло Харків', 'Графіки відключень світла у Харкові та області:', base);
      return;
    }
    const compact = state.favorites.map((f) =>
      f.mode === 'manual'
        ? { e: f.emoji, n: f.name, a: f.address, m: 'manual', ci: f.customIntervals || [] }
        : { e: f.emoji, n: f.name, a: f.address, q: f.queue, ...(f.offsetMin ? { o: f.offsetMin } : {}) }
    );
    const syncUrl = `${base}#fav=${encodeShareData(compact)}`;
    try {
      await navigator.clipboard.writeText(syncUrl);
      showToast('Посилання скопійовано! Відкрийте на телефоні або в треї: ПКМ → Імпортувати з буфера');
      return;
    } catch {
      copyOrShare(
        'Світло Харків — Мої обрані адреси',
        `Мої збережені адреси (${compact.length}) у «Світло Харків»:`,
        syncUrl
      );
    }
  }

  // ---------- Theme, Tabs, Notifications & PWA ----------
  function switchTab(tabName) {
    state.activeTab = tabName;
    $$('.tab-btn').forEach((b) => {
      const active = b.dataset.tab === tabName;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', String(active));
    });
    $$('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${tabName}`));
    renderDayBar();
    if (tabName === 'alerts') {
      const latestAlert = state.schedule?.emergency?.alerts?.[0];
      if (latestAlert?.id) {
        localStorage.setItem(STORAGE_SEEN_ALERT, latestAlert.id);
        renderGlobalBanner();
      }
    }
    if (tabName === 'map') {
      renderMapTab();
      setTimeout(() => state.leafletMap?.invalidateSize(), 60);
    } else {
      stopMapTimelapse();
    }
  }

  function initTheme() {
    const saved = localStorage.getItem(STORAGE_THEME) || 'dark';
    applyTheme(saved);
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem(STORAGE_THEME, theme);
    $('#btn-theme').textContent = theme === 'dark' ? '☀️' : '🌙';
  }

  async function toggleNotifications() {
    if (!('Notification' in window)) {
      showToast('Браузер не підтримує сповіщення');
      return;
    }
    if (state.notifyEnabled) {
      state.notifyEnabled = false;
      localStorage.setItem(STORAGE_NOTIFY, '0');
      $('#btn-notify').classList.remove('active-toggle');
      showToast('Сповіщення вимкнено');
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm === 'granted') {
      state.notifyEnabled = true;
      localStorage.setItem(STORAGE_NOTIFY, '1');
      $('#btn-notify').classList.add('active-toggle');
      showToast('Сповіщення увімкнено (за 15 хв до перемикання)');
    } else {
      showToast('Дозвіл на сповіщення не надано');
    }
  }

  function initPWA() {
    if ('serviceWorker' in navigator && window.location.protocol !== 'file:') {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      state.deferredInstallPrompt = e;
      $('#btn-install').classList.remove('hidden');
    });
    $('#btn-install').addEventListener('click', async () => {
      if (!state.deferredInstallPrompt) return;
      state.deferredInstallPrompt.prompt();
      await state.deferredInstallPrompt.userChoice;
      state.deferredInstallPrompt = null;
      $('#btn-install').classList.add('hidden');
    });
  }

  // ---------- Event Wiring & Boot ----------
  function bindEvents() {
    $$('.tab-btn').forEach((btn) => btn.addEventListener('click', () => switchTab(btn.dataset.tab)));

    $('#btn-add-fav').addEventListener('click', () => openFavModal());
    $('#btn-add-manual')?.addEventListener('click', () => openFavModal({ mode: 'manual', emoji: '🏠', isNew: true }));
    $('#btn-manual-from-search')?.addEventListener('click', () => openFavModal());
    $$('.mode-btn').forEach((btn) => btn.addEventListener('click', () => setModalMode(btn.dataset.mode)));
    $('#btn-sync-fav').addEventListener('click', shareAllFavoritesUrl);
    $('#btn-share-all').addEventListener('click', shareAllFavoritesUrl);
    $('#btn-refresh').addEventListener('click', () => loadAllData(true));
    $('#btn-notify').addEventListener('click', toggleNotifications);
    $('#btn-theme').addEventListener('click', () => {
      const cur = document.documentElement.getAttribute('data-theme');
      applyTheme(cur === 'dark' ? 'light' : 'dark');
    });

    // Modal events — only close on backdrop click if pointerdown ALSO started on the backdrop
    // (prevents closing the modal when dragging mouse outside the box to select text inside an input!)
    $('#btn-close-modal').addEventListener('click', closeFavModal);
    $('#btn-cancel-modal').addEventListener('click', closeFavModal);
    let modalDownOnBackdrop = false;
    $('#fav-modal').addEventListener('pointerdown', (e) => {
      modalDownOnBackdrop = e.target.id === 'fav-modal';
    });
    $('#fav-modal').addEventListener('click', (e) => {
      if (modalDownOnBackdrop && e.target.id === 'fav-modal') {
        closeFavModal();
      }
      modalDownOnBackdrop = false;
    });
    $('#fav-address').addEventListener('input', () => {
      if (!$('#fav-edit-id').value) state.modalManualQueuePicked = false;
      updateModalAddressSuggestions(true);
    });
    $('#fav-house')?.addEventListener('input', () => {
      if (!$('#fav-edit-id').value) state.modalManualQueuePicked = false;
      updateModalAddressSuggestions(true);
    });
    $$('#emoji-picker .emoji-opt').forEach((btn) =>
      btn.addEventListener('click', () => selectModalEmoji(btn.dataset.emoji))
    );

    $('#fav-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const editId = $('#fav-edit-id').value;
      const mode = $('#fav-mode').value === 'manual' ? 'manual' : 'queue';
      const emoji = $('#emoji-picker .emoji-opt.active')?.dataset.emoji || (mode === 'manual' ? '🏠' : '⚡');
      const queue = $('#fav-queue').value;
      if (mode === 'queue' && !SUBQUEUES.includes(queue)) return;

      const customIntervals = mode === 'manual' ? slotsToIntervals(state.manualSlots) : [];
      const streetVal = $('#fav-address').value.trim();
      const houseVal = $('#fav-house')?.value.trim() || '';
      const address = combineAddressAndHouse(streetVal, houseVal);
      const rawName = $('#fav-name').value.trim();
      const name = rawName || (address ? address.slice(0, 40) : (mode === 'manual' ? 'Мій графік' : `Черга ${queue}`));

      const offsetMin = mode === 'queue' ? Number($('#fav-offset')?.value || 0) : 0;

      const record = {
        emoji,
        name,
        address,
        mode,
        queue: SUBQUEUES.includes(queue) ? queue : '1.1',
        offsetMin,
        customIntervals,
      };

      if (editId) {
        const idx = state.favorites.findIndex((f) => f.id === editId);
        if (idx !== -1) state.favorites[idx] = { ...state.favorites[idx], ...record };
        showToast('Оновлено');
      } else {
        if (state.favorites.length >= MAX_FAVORITES) {
          showToast(`Ліміт ${MAX_FAVORITES} адрес досягнуто`);
          return;
        }
        state.favorites.push({ id: `fav-${Date.now()}`, ...record });
        showToast(mode === 'manual' ? `Додано ручний графік: ${name}` : `Додано: ${name} (${queue})`);
      }
      saveFavorites();
      closeFavModal();
      renderFavorites();
      renderMatrix();
      switchTab('favorites');
    });

    // Search events
    const searchInput = $('#address-search-input');
    const searchHouseInput = $('#search-house-input');
    const clearBtn = $('#btn-clear-search');
    const syncClearBtn = () => {
      clearBtn.classList.toggle('hidden', !state.searchQuery && !state.searchHouse);
    };
    searchInput.addEventListener('input', () => {
      state.searchQuery = searchInput.value;
      syncClearBtn();
      renderSearch();
    });
    searchHouseInput?.addEventListener('input', () => {
      state.searchHouse = searchHouseInput.value;
      syncClearBtn();
      renderSearch();
    });
    clearBtn.addEventListener('click', () => {
      searchInput.value = '';
      if (searchHouseInput) searchHouseInput.value = '';
      state.searchQuery = '';
      state.searchHouse = '';
      syncClearBtn();
      renderSearch();
      searchInput.focus();
    });
    $$('.filter-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        state.searchFilter = chip.dataset.filter;
        $$('.filter-chip').forEach((c) => c.classList.toggle('active', c === chip));
        renderSearch();
      });
    });

    // Alert filter
    $('#alert-search-input').addEventListener('input', (e) => {
      state.alertQuery = e.target.value;
      renderAlerts();
    });

    // Map scope toggle (City Kharkiv <-> Kharkiv Oblast)
    $$('[data-map-scope]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.mapScope = btn.dataset.mapScope;
        state.selectedMapZoneId = null;
        renderMapTab(true);
      });
    });

    // City map layer switcher (34 microdistricts / 9 districts / 40 OSM quarters)
    $$('[data-map-layer]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.mapLayer = btn.dataset.mapLayer;
        state.selectedMapZoneId = null;
        renderMapTab(false);
      });
    });

    // Oblast map layer switcher (towns / kharkiv_raion / 7 raions)
    $$('[data-oblast-layer]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.mapOblastLayer = btn.dataset.oblastLayer;
        if (state.mapOblastLayer === 'towns') state.mapOblastRaionFilter = 'all';
        state.selectedMapZoneId = null;
        renderMapTab(true);
      });
    });

    $('#chk-oblast-borders')?.addEventListener('change', (e) => {
      state.showOblastBorders = e.target.checked;
      renderMapTab(false);
    });
    $('#chk-oblast-labels')?.addEventListener('change', (e) => {
      state.showAllOblastLabels = e.target.checked;
      renderMapTab(false);
    });
    $('#btn-toggle-1562')?.addEventListener('click', () => {
      state.show1562OnMap = !state.show1562OnMap;
      renderMapTab(false);
    });

    // Instant Town / District search under the map (searches both Kharkiv & all 59 Oblast towns!)
    $('#map-zone-search')?.addEventListener('input', (e) => {
      renderMapZoneSearch(e.target.value);
    });
    $('#map-zone-search')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const firstBtn = $('#map-zone-search-hits .map-search-hit-btn');
        if (firstBtn) firstBtn.click();
      }
    });

    // Compact zone picker dropdown & show-all checkbox under the map
    $('#map-zone-select')?.addEventListener('change', (e) => {
      const id = e.target.value;
      if (!id) return;
      state.selectedMapZoneId = id;
      const activeItems = getActiveMapItems();
      const zone = activeItems.find((x) => x.id === id);
      const visibleZones = activeItems
        .map((z) => ({ z, ev: evaluateZoneStatus(z) }))
        .filter(({ ev }) => state.mapFilter === 'live' || ev.status !== 'none');
      renderSelectedZoneCard(visibleZones, getMapEvalContext());
      if (zone && state.leafletMap && zone._layer) {
        if (zone._layer.getBounds) {
          state.leafletMap.fitBounds(zone._layer.getBounds(), { padding: [30, 30], maxZoom: 13 });
        } else {
          state.leafletMap.setView([zone.lat, zone.lng], 12, { animate: true });
        }
        zone._layer.openPopup();
      }
    });
    $('#chk-map-show-all')?.addEventListener('change', (e) => {
      state.showAllMapCards = e.target.checked;
      renderMapTab(false);
    });

    // Map 24h time scrubber & timelapse controls
    $('#map-time-slider')?.addEventListener('input', (e) => {
      stopMapTimelapse();
      state.mapTimeMin = Number(e.target.value) * 30;
      renderMapTab();
    });
    $('#btn-map-now')?.addEventListener('click', () => {
      stopMapTimelapse();
      state.mapTimeMin = null;
      state.selectedDay = getKyivNow().dateStr;
      renderDayBar();
      renderMapTab();
    });
    $('#btn-map-play')?.addEventListener('click', toggleMapTimelapse);

    // Fact-based Queue Detector events
    $('#btn-fact-now-off')?.addEventListener('click', () => {
      const now = getKyivNow();
      addFact(now.dateStr, now.timeStr.slice(0, 5), true);
    });
    $('#btn-fact-now-on')?.addEventListener('click', () => {
      const now = getKyivNow();
      addFact(now.dateStr, now.timeStr.slice(0, 5), false);
    });
    $('#btn-fact-add')?.addEventListener('click', () => {
      const d = $('#fact-day')?.value;
      const t = $('#fact-time')?.value;
      const isOff = $('#fact-state')?.value === 'off';
      addFact(d, t, isOff);
    });
    $('#btn-detector-clear')?.addEventListener('click', () => {
      state.facts = [];
      saveFacts();
      renderDetector();
      showToast('Факти очищено');
    });
  }

  function init() {
    initTheme();
    buildQueuePicker();
    buildManualEditor();
    loadFavorites();
    loadFacts();
    state.notifyEnabled = localStorage.getItem(STORAGE_NOTIFY) === '1' && 'Notification' in window && Notification.permission === 'granted';
    if (state.notifyEnabled) $('#btn-notify').classList.add('active-toggle');
    bindEvents();
    initPWA();
    loadAllData(false);

    tickClock();
    setInterval(tickClock, 1000);
    setInterval(() => loadAllData(false), 10 * 60 * 1000);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
