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
  const SUBQUEUES = ['1.1', '1.2', '2.1', '2.2', '3.1', '3.2', '4.1', '4.2', '5.1', '5.2', '6.1', '6.2'];
  const LIVE_MIRROR_URL = 'https://raw.githubusercontent.com/yaroslav2901/OE_OUTAGE_DATA/main/data/Kharkivoblenerho.json';

  const state = {
    schedule: null,
    addresses: [],
    addressMeta: null,
    favorites: [],
    selectedDay: null,
    activeTab: 'favorites',
    searchFilter: 'all',
    searchQuery: '',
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
      .toLowerCase()
      .replace(/[ііїы]/g, 'и')
      .replace(/[єэё]/g, 'е')
      .replace(/[ґ]/g, 'г')
      .replace(/[ьъ'’ʼ`"]/g, '')
      .replace(/[\-\/.,;:()]+/g, ' ')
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
    ];
    for (const [rx, rep] of aliases) s = s.replace(rx, rep);

    return s
      .split(' ')
      .map((w) => {
        if (w.length < 4) return w;
        return w
          .replace(/(ская|скую|ской|ское|ские|ских|ский|ска|ску|скои|ске|ски|ський|ська|ське|ські|ського|ської)$/g, 'ск')
          .replace(/(овая|овую|овой|овое|овые|овый|ова|ову|ове|ови)$/g, 'ов')
          .replace(/(евая|евую|евой|евое|евые|евый|ева|еву|еве|еви)$/g, 'ев')
          .replace(/(ная|ную|ной|ное|ные|ный|ний|на|ну|не|ни)$/g, 'н')
          .replace(/(ая|ую|ое|ие|ые|ий|ый)$/g, '');
      })
      .join(' ');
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
    return {
      id: f.id || fallbackId,
      emoji: f.emoji || f.e || (isManual ? '🛠️' : '🏠'),
      name: String(f.name || f.n || (isManual ? 'Мій графік' : `Черга ${queue}`)).slice(0, 40),
      address: String(f.address || f.a || '').slice(0, 120),
      mode: isManual ? 'manual' : 'queue',
      queue,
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

  function getIntervalsForFav(dateStr, fav) {
    if (fav.mode === 'manual') return fav.customIntervals || [];
    return getIntervalsFor(dateStr, fav.queue);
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
    return computeLiveStatus(fav.queue);
  }

  function findMatchingAlerts(fav) {
    const alerts = state.schedule?.emergency?.alerts || [];
    if (!fav.address) return [];
    const tokens = normSearch(fav.address)
      .split(' ')
      .filter((w) => w.length >= 4 && !['улица', 'вулиця', 'просп', 'проспект', 'провулок', 'будинок', 'харкив', 'харьков', 'район', 'область'].includes(w));
    if (!tokens.length) return [];

    return alerts.filter((a) => {
      if (a.kind === 'gav' || a.kind === 'gav_cancelled') return false;
      const hay = normSearch(`${a.title} ${a.text} ${(a.locations || []).join(' ')}`);
      return tokens.some((t) => hay.includes(t));
    }).slice(0, 2);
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
      const [schedRes, addrRes] = await Promise.all([
        fetch(`./data/schedule.json${bust}`),
        state.addresses.length ? Promise.resolve(null) : fetch(`./data/addresses.json${bust}`),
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

      await tryMergeLiveMirror();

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

    const activeAlertsCount = (em.alerts || []).filter((a) => a.date === getKyivNow().dateStr).length;
    const pill = $('#alerts-count-pill');
    if (em.gavActive || activeAlertsCount > 0) {
      pill.textContent = em.gavActive ? 'ГАВ!' : String(activeAlertsCount);
      pill.classList.remove('hidden');
    } else {
      pill.classList.add('hidden');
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
    const showBar = state.activeTab === 'favorites' || state.activeTab === 'all';
    bar.classList.toggle('hidden', !showBar);
    if (!showBar || !state.schedule) return;

    const todayStr = getKyivNow().dateStr;
    const avail = Object.keys(state.schedule.days || {}).sort();
    const switcher = $('#day-switcher');

    switcher.innerHTML = avail
      .map((d) => {
        const active = d === state.selectedDay ? 'active' : '';
        return `<button class="day-chip ${active}" data-day="${esc(d)}">${esc(formatDateHuman(d, todayStr))}</button>`;
      })
      .join('');

    switcher.querySelectorAll('.day-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedDay = btn.dataset.day;
        renderDayBar();
        renderFavorites();
        renderMatrix();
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

  function renderFavorites() {
    updateFavCountPill();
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

        const badgeHtml = isManual
          ? '<span class="queue-badge manual-badge">🛠️ Ручний</span>'
          : `<span class="queue-badge">Черга ${esc(fav.queue)}</span>`;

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
              <button class="mini-btn" data-action="share" data-id="${esc(fav.id)}">📤 Поділитися</button>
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
    const words = rawQuery
      .trim()
      .split(/\s+/)
      .filter((w) => w.length >= 2)
      .slice(0, 5);
    if (!words.length) return safe;
    const pattern = words
      .map((w) =>
        w
          .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
          .replace(/[иіїыІЇЫ]/gi, '[иіїы]')
          .replace(/[еєэёЄЭЁ]/gi, '[еєэё]')
          .replace(/[гґҐ]/gi, '[гґ]')
      )
      .join('|');
    try {
      return safe.replace(new RegExp(`(${pattern})`, 'gi'), '<mark>$1</mark>');
    } catch {
      return safe;
    }
  }

  function renderSearch() {
    const meta = state.addressMeta;
    if (meta) {
      $('#cnt-all').textContent = meta.totalCount;
      $('#cnt-official').textContent = meta.officialCount;
      $('#cnt-ref').textContent = meta.kharkivRef2024Count;
    }

    const q = normSearch(state.searchQuery);
    const tokens = q ? q.split(' ').filter(Boolean) : [];
    const filtered = state.addresses.filter((e) => {
      if (state.searchFilter !== 'all' && e.src !== state.searchFilter) return false;
      if (!tokens.length) return true;
      return tokens.every((t) => e._norm.includes(t));
    });

    const stats = $('#search-stats');
    const results = $('#search-results');

    if (!tokens.length) {
      stats.textContent = `Показано 25 із ${filtered.length} записів. Почніть вводити назву вулиці, міста, району або ТРЦ.`;
    } else {
      stats.textContent = `Знайдено збігів: ${filtered.length}${filtered.length > 60 ? ' (показано перші 60)' : ''}`;
    }

    const slice = filtered.slice(0, tokens.length ? 60 : 25);
    if (!slice.length) {
      results.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon">🤷</div>
          <h3>За запитом «${esc(state.searchQuery)}» у PDF-довідниках нічого не знайдено</h3>
          <p class="muted" style="max-width:500px">
            Спробуйте ввести лише основну частину назви вулиці (наприклад, <code>Сумськ</code>, <code>Науки</code>, <code>Полтав</code>) або перевірте точний будинок напряму на сайті «Харківобленерго».
          </p>
          <a href="https://www.oblenergo.kharkiv.ua/uk/gaoinfo" target="_blank" rel="noopener" class="btn btn-primary btn-sm">
            🌐 Перевірити будинок на oblenergo.kharkiv.ua
          </a>
        </div>
      `;
      return;
    }

    results.innerHTML = slice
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
                <strong>${esc(item.s)}</strong>
                <span class="muted">стор. ${item.p}</span>
              </div>
              <div class="result-address">${highlightMatch(item.a, state.searchQuery)}</div>
            </div>
            <div class="result-actions">
              ${qBadge}
              ${addButtons}
            </div>
          </div>
        `;
      })
      .join('');

    results.querySelectorAll('[data-add-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (state.favorites.length >= MAX_FAVORITES) {
          showToast(`Ліміт ${MAX_FAVORITES} обраних адрес досягнуто. Видаліть одну адресу у вкладці «Мої адреси».`);
          return;
        }
        const item = slice[Number(btn.dataset.addIdx)];
        const q = btn.dataset.q;
        const shortAddr = item.a.length > 90 ? item.a.slice(0, 90) + '…' : item.a;
        openFavModal({
          emoji: '🏠',
          name: item.s.replace(/\s*\(.*\)/, '').slice(0, 32),
          address: state.searchQuery.trim() ? `${item.s}, ${state.searchQuery.trim()}` : shortAddr,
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

  function renderAll() {
    $('#data-updated').textContent = state.schedule?.generatedAt
      ? `Оновлено: ${formatTimestamp(state.schedule.generatedAt)}`
      : 'Немає даних';
    renderGlobalBanner();
    renderDayBar();
    renderFavorites();
    renderSearch();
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
    const words = rawQuery
      .trim()
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !/^\d/.test(w));
    let pos = -1;
    for (const w of words) {
      const stem = w.slice(0, Math.min(w.length, 5)).toLowerCase();
      const idx = clean.toLowerCase().indexOf(stem);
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

  function computeAddressSuggestions(rawInput) {
    const trimmed = String(rawInput || '').trim();
    if (trimmed.length < 3 || !state.addresses.length) return null;

    const normFull = normSearch(trimmed);
    const allTokens = normFull.split(' ').filter(Boolean);
    const houseTokens = allTokens.filter((t) => /^\d+[а-яa-z]?$/i.test(t));
    const streetTokens = allTokens.filter((t) => t.length >= 3 && !/^\d+[а-яa-z]?$/i.test(t) && !STOP_WORDS.has(t));

    if (!streetTokens.length) return null;

    const streetMatches = state.addresses.filter((e) => streetTokens.every((t) => e._norm.includes(t)));
    if (!streetMatches.length) {
      return { found: 0, exactHouse: false, houseQuery: houseTokens[0] || null, ranked: [] };
    }

    let exactHouseMatches = [];
    if (houseTokens.length) {
      const houseNum = houseTokens[0];
      const houseRx = new RegExp(`(?:^|\\s|,|;|№|д\\.?|буд\\.?)\\s*${houseNum.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|\\s|,|;|\\/)`, 'i');
      exactHouseMatches = streetMatches.filter((e) => houseRx.test(e.a));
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
      houseQuery: houseTokens[0] || null,
      rawQuery: trimmed,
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
    const raw = $('#fav-address')?.value || '';
    const res = computeAddressSuggestions(raw);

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
    $('#fav-address').value = item?.address || '';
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

  function shareAllFavoritesUrl() {
    const base = window.location.origin + window.location.pathname;
    if (!state.favorites.length) {
      copyOrShare('Світло Харків', 'Графіки відключень світла у Харкові та області:', base);
      return;
    }
    const compact = state.favorites.map((f) =>
      f.mode === 'manual'
        ? { e: f.emoji, n: f.name, a: f.address, m: 'manual', ci: f.customIntervals || [] }
        : { e: f.emoji, n: f.name, a: f.address, q: f.queue }
    );
    const syncUrl = `${base}#fav=${encodeShareData(compact)}`;
    copyOrShare(
      'Світло Харків — Мої обрані адреси',
      `Мої збережені адреси (${compact.length}) у «Світло Харків» — відкрий посилання на телефоні чи ПК:`,
      syncUrl
    );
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

    // Modal events
    $('#btn-close-modal').addEventListener('click', closeFavModal);
    $('#btn-cancel-modal').addEventListener('click', closeFavModal);
    $('#fav-modal').addEventListener('click', (e) => {
      if (e.target.id === 'fav-modal') closeFavModal();
    });
    $('#fav-address').addEventListener('input', () => {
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
      const address = $('#fav-address').value.trim();
      const rawName = $('#fav-name').value.trim();
      const name = rawName || (address ? address.slice(0, 40) : (mode === 'manual' ? 'Мій графік' : `Черга ${queue}`));

      const record = {
        emoji,
        name,
        address,
        mode,
        queue: SUBQUEUES.includes(queue) ? queue : '1.1',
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
    const clearBtn = $('#btn-clear-search');
    searchInput.addEventListener('input', () => {
      state.searchQuery = searchInput.value;
      clearBtn.classList.toggle('hidden', !state.searchQuery);
      renderSearch();
    });
    clearBtn.addEventListener('click', () => {
      searchInput.value = '';
      state.searchQuery = '';
      clearBtn.classList.add('hidden');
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
  }

  function init() {
    initTheme();
    buildQueuePicker();
    buildManualEditor();
    loadFavorites();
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
