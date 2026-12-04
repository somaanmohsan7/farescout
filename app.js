/*
  FareScout - app logic
  ---------------------
  1. You pick a pickup and drop-off (Google Places if you added a key,
     otherwise free OpenStreetMap search).
  2. We get the real driving route (distance + time, with traffic when Google
     is on).
  3. Every app's rate card (data.js) turns that route into a fare.
  4. Your own "I got a real price" entries tune each app's estimate.
*/
(() => {
  'use strict';

  const D = window.FARE_DATA;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  /* ------------------------------------------------------------------ */
  /* Saved data (stays on this phone/computer only)                       */
  /* ------------------------------------------------------------------ */
  const store = {
    get(k, d) { try { const v = localStorage.getItem('fs.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem('fs.' + k, JSON.stringify(v)); } catch { /* private mode */ } }
  };
  const settings = Object.assign({ key: '', provider: 'auto', hidden: {}, cc: '' }, store.get('settings', {}));
  let cal = store.get('cal', {});            // "MY/grab/justgrab" -> [{ r, t, km }]
  let overrides = store.get('overrides', {}); // "MY/grab/justgrab" -> { base, km, ... }
  let places = store.get('places', []);      // [{ name, cc, lat, lng, label, sub }]
  let recent = store.get('recent', []);      // [{ cc, from, to, t }]
  let storeLinks = store.get('storeLinks', {});
  const saveSettings = () => store.set('settings', settings);

  const state = {
    cc: '', from: null, to: null, when: 'now', at: '', seats: '1', filter: 'cheap',
    route: null, ctx: null, city: null, rows: [], extras: [], routeKey: ''
  };
  const country = () => D.countries[state.cc];

  /* ------------------------------------------------------------------ */
  /* Small helpers                                                        */
  /* ------------------------------------------------------------------ */
  let toastTimer = 0;
  function toast(html, ms = 3200) {
    const t = $('#toast');
    t.innerHTML = html; t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, ms);
  }
  function money(v, cc = state.cc, exact = false) {
    const C = D.countries[cc];
    if (v == null || !isFinite(v)) return '-';
    const step = exact ? (C.step >= 1 ? 1 : 0.01) : C.step;
    const r = Math.round(v / step) * step;
    const dec = Math.abs(r - Math.round(r)) < 1e-9 ? 0 : 2;
    return C.symbol + r.toLocaleString('en', { minimumFractionDigits: dec, maximumFractionDigits: dec });
  }
  function moneyRange(lo, hi, cc = state.cc) {
    const C = D.countries[cc];
    const a = money(lo, cc), b = money(hi, cc);
    if (a === b) return a;
    return a + '–' + b.replace(C.symbol, '');
  }
  function kmText(km) { return km < 10 ? km.toFixed(1) + ' km' : Math.round(km) + ' km'; }
  function minText(m) {
    m = Math.round(m);
    if (m < 60) return m + ' min';
    return Math.floor(m / 60) + ' h ' + (m % 60) + ' min';
  }
  function haversine(a, b) {
    const R = 6371, rad = x => x * Math.PI / 180;
    const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  async function fetchJSON(url, ms = 9000) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), ms);
    try {
      const r = await fetch(url, { signal: ctl.signal });
      if (!r.ok) throw new Error('The map service answered ' + r.status);
      return await r.json();
    } catch (e) {
      if (e.name === 'AbortError') throw new Error('The map service took too long to answer');
      if (e instanceof TypeError) throw new Error('Could not reach the map service - check your internet connection');
      throw e;
    } finally { clearTimeout(t); }
  }
  function jsonp(url, ms = 7000) {
    return new Promise((res, rej) => {
      const cb = '__fsj' + Math.random().toString(36).slice(2);
      const s = document.createElement('script');
      const done = () => { clearTimeout(t); try { delete window[cb]; } catch { window[cb] = undefined; } s.remove(); };
      const t = setTimeout(() => { done(); rej(new Error('timeout')); }, ms);
      window[cb] = d => { done(); res(d); };
      s.onerror = () => { done(); rej(new Error('blocked')); };
      s.src = url + (url.includes('?') ? '&' : '?') + 'callback=' + cb;
      document.head.appendChild(s);
    });
  }
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(navigator.userAgent);
  const median = a => { const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  function placeText(p) { return p ? (p.sub ? p.label + ', ' + p.sub : p.label) : ''; }
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch { /* fall back */ }
    try {
      const ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select(); const ok = document.execCommand('copy'); ta.remove(); return ok;
    } catch { return false; }
  }

  /* ------------------------------------------------------------------ */
  /* Time: everything is worked out in the country's own local time       */
  /* ------------------------------------------------------------------ */
  function partsInTz(ms, tz) {
    const f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    const o = {};
    for (const p of f.formatToParts(new Date(ms))) o[p.type] = p.value;
    return { y: +o.year, mo: +o.month, d: +o.day, h: (+o.hour) % 24, mi: +o.minute };
  }
  function zonedToMs(y, mo, d, h, mi, tz) {
    const guess = Date.UTC(y, mo - 1, d, h, mi);
    const p = partsInTz(guess, tz);
    const asUtc = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi);
    return guess - (asUtc - guess);
  }
  const inRange = (h, [a, b]) => (a <= b ? h >= a && h < b : h >= a || h < b);
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  function tripContext(C, city) {
    const tz = (city && C.tzByCity && C.tzByCity[city.id]) || C.tz;
    let p, whenMs = null;
    if (state.when === 'later' && state.at) {
      const m = state.at.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
      if (m) {
        p = { y: +m[1], mo: +m[2], d: +m[3], h: +m[4], mi: +m[5] };
        whenMs = zonedToMs(p.y, p.mo, p.d, p.h, p.mi, tz);
      }
    }
    if (!p) p = partsInTz(Date.now(), tz);
    const dow = new Date(Date.UTC(p.y, p.mo - 1, p.d)).getUTCDay();
    const hour = p.h + p.mi / 60;
    const weekend = C.weekend.includes(dow);
    const peak = !weekend && C.peaks.some(([a, b]) => hour >= a && hour < b);
    const night = inRange(hour, C.night);
    const label = `${DAYS[dow]} ${String(p.h).padStart(2, '0')}:${String(p.mi).padStart(2, '0')}`;
    return { tz, whenMs, dow, hour, weekend, peak, night, label, later: whenMs != null, city: city ? city.id : '', cityFactor: (city && city.factor) || 1 };
  }
  function trafficFactor(C, ctx) {
    const t = C.traffic || { off: 1.25, peak: 1.5, night: 1 };
    return ctx.peak ? t.peak : ctx.night ? t.night : t.off;
  }
  function detectCity(C, p) {
    if (!p || !C.cities) return null;
    let best = null, bd = Infinity;
    for (const c of C.cities) {
      const d = haversine(p, c);
      if (d <= c.r && d < bd) { best = c; bd = d; }
    }
    return best;
  }

  /* ------------------------------------------------------------------ */
  /* Maps: Google (with your key) or free OpenStreetMap                   */
  /* ------------------------------------------------------------------ */
  const geo = { mode: 'free', err: '', places: null };
  let gmPromise = null;

  function loadGoogleScript(key) {
    if (gmPromise) return gmPromise;
    gmPromise = new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error('Google Maps took too long to load')), 15000);
      window.__fsGmReady = () => { clearTimeout(t); res(); };
      window.gm_authFailure = () => {
        geo.authFailed = true;
        geo.mode = 'free';
        geo.err = 'Google refused the key. Check the key, that billing is on, and that this website address is allowed.';
        showProvider();
        toast('Google search stopped working - using free search instead.');
      };
      const s = document.createElement('script');
      s.src = 'https://maps.googleapis.com/maps/api/js?key=' + encodeURIComponent(key) + '&v=weekly&loading=async&callback=__fsGmReady';
      s.async = true;
      s.onerror = () => { clearTimeout(t); rej(new Error('Could not load Google Maps (no internet, or blocked)')); };
      document.head.appendChild(s);
    });
    return gmPromise;
  }
  async function initGoogle() {
    if (!settings.key || settings.provider === 'free') { geo.mode = 'free'; showProvider(); return; }
    try {
      await loadGoogleScript(settings.key);
      geo.places = await google.maps.importLibrary('places');
      if (!geo.authFailed) { geo.mode = 'google'; geo.err = ''; }
    } catch (e) {
      geo.mode = 'free';
      geo.err = e.message || String(e);
    }
    showProvider();
  }
  function showProvider() {
    const el = $('#provider');
    el.textContent = geo.mode === 'google'
      ? 'Places and traffic: Google Maps'
      : 'Places: OpenStreetMap (free) · Routes: OSRM' + (geo.err ? ' · Google is off: ' + geo.err : '');
  }

  function biasPoint(which) {
    const other = which === 'from' ? state.to : state.from;
    const C = country();
    if (other) return [other.lat, other.lng];
    const last = store.get('lastLoc', null);
    if (last && last.cc === state.cc) return [last.lat, last.lng];
    return C.center;
  }

  let gToken = null;
  async function googleSuggest(q, which) {
    const { AutocompleteSuggestion, AutocompleteSessionToken } = geo.places;
    if (!gToken) gToken = new AutocompleteSessionToken();
    const [lat, lng] = biasPoint(which);
    const { suggestions } = await AutocompleteSuggestion.fetchAutocompleteSuggestions({
      input: q,
      sessionToken: gToken,
      includedRegionCodes: [country().region],
      locationBias: { center: { lat, lng }, radius: 50000 },
      language: 'en'
    });
    return (suggestions || []).filter(s => s.placePrediction).slice(0, 7).map(s => {
      const p = s.placePrediction;
      const main = (p.mainText && p.mainText.text) || (p.text && p.text.text) || '';
      const sub = (p.secondaryText && p.secondaryText.text) || '';
      return { main, sub, g: p };
    });
  }
  async function googleResolve(item) {
    const place = item.g.toPlace();
    await place.fetchFields({ fields: ['location', 'formattedAddress'] }); // basic (cheapest) fields only
    gToken = null; // a selection ends the billing session
    const loc = place.location;
    return { lat: loc.lat(), lng: loc.lng(), label: item.main || 'Selected place', sub: item.sub || place.formattedAddress || '' };
  }
  async function photonSuggest(q, which) {
    const [lat, lng] = biasPoint(which);
    const url = 'https://photon.komoot.io/api/?q=' + encodeURIComponent(q) + '&limit=15&lang=en&lat=' + lat + '&lon=' + lng;
    const j = await fetchJSON(url, 8000);
    const cc = country().region.toUpperCase();
    const out = [], seen = new Set();
    for (const f of j.features || []) {
      const p = f.properties || {};
      if ((p.countrycode || '').toUpperCase() !== cc) continue;
      const street = [p.housenumber, p.street].filter(Boolean).join(' ');
      const main = p.name || street || p.city || '';
      if (!main) continue;
      const bits = [p.name ? street : '', p.district || p.locality, p.city, p.state].filter(Boolean);
      const sub = [...new Set(bits)].filter(x => x !== main).join(', ');
      const key = main + '|' + sub;
      if (seen.has(key)) continue;
      seen.add(key);
      const [lo, la] = f.geometry.coordinates;
      out.push({ main, sub, lat: la, lng: lo });
      if (out.length >= 7) break;
    }
    return out;
  }
  async function suggest(q, which) {
    if (geo.mode === 'google') {
      try { const items = await googleSuggest(q, which); geo.fails = 0; return { items, by: 'google' }; }
      catch (e) {
        console.warn('Google autocomplete failed, using free search', e);
        geo.fails = (geo.fails || 0) + 1;
        geo.err = 'Google search failed (' + (e.message || e) + ')';
        if (geo.fails >= 2) geo.mode = 'free';
        showProvider();
      }
    }
    return { items: await photonSuggest(q, which), by: 'osm' };
  }
  async function resolveItem(item) {
    if (item.g) return googleResolve(item);
    return { lat: item.lat, lng: item.lng, label: item.main, sub: item.sub };
  }
  async function reverseName(lat, lng) {
    try {
      const j = await fetchJSON('https://photon.komoot.io/reverse?lat=' + lat + '&lon=' + lng + '&lang=en', 7000);
      const p = j.features && j.features[0] && j.features[0].properties;
      if (p) {
        const street = [p.housenumber, p.street].filter(Boolean).join(' ');
        return {
          label: p.name || street || 'My location',
          sub: [...new Set([p.name ? street : '', p.district || p.locality, p.city, p.state].filter(Boolean))].join(', '),
          cc: (p.countrycode || '').toUpperCase()
        };
      }
    } catch { /* fine - we still have coordinates */ }
    return { label: 'My location', sub: lat.toFixed(5) + ', ' + lng.toFixed(5), cc: '' };
  }

  /* routing */
  const routeCache = new Map();
  async function googleRoute(a, b, whenMs) {
    const { Route } = await google.maps.importLibrary('routes');
    const req = {
      origin: { lat: a.lat, lng: a.lng },
      destination: { lat: b.lat, lng: b.lng },
      travelMode: 'DRIVING',
      routingPreference: 'TRAFFIC_AWARE',
      fields: ['durationMillis', 'staticDurationMillis', 'distanceMeters', 'path']
    };
    if (whenMs && whenMs > Date.now() + 60000) req.departureTime = new Date(whenMs);
    const { routes } = await Route.computeRoutes(req);
    const r = routes && routes[0];
    if (!r || !r.distanceMeters) throw new Error('Google found no driving route');
    const val = (o, k) => (typeof o[k] === 'function' ? o[k]() : o[k]);
    const path = (r.path || []).map(p => [val(p, 'lat'), val(p, 'lng')]);
    const mins = r.durationMillis / 60000;
    const free = (r.staticDurationMillis || r.durationMillis) / 60000;
    return { km: r.distanceMeters / 1000, mins, freeMins: Math.min(free, mins), path, src: 'Google', live: true, predicted: !!req.departureTime };
  }
  async function googleDirections(a, b, whenMs) {
    const { DirectionsService } = await google.maps.importLibrary('routes');
    const res = await new DirectionsService().route({
      origin: { lat: a.lat, lng: a.lng },
      destination: { lat: b.lat, lng: b.lng },
      travelMode: 'DRIVING',
      drivingOptions: { departureTime: new Date(Math.max(whenMs || 0, Date.now() + 60000)), trafficModel: 'bestguess' }
    });
    const leg = res.routes[0].legs[0];
    const mins = (leg.duration_in_traffic || leg.duration).value / 60;
    return {
      km: leg.distance.value / 1000, mins, freeMins: Math.min(leg.duration.value / 60, mins),
      path: res.routes[0].overview_path.map(p => [p.lat(), p.lng()]), src: 'Google', live: !!leg.duration_in_traffic, predicted: !!whenMs
    };
  }
  async function osrmRoute(a, b) {
    const url = 'https://router.project-osrm.org/route/v1/driving/' + a.lng + ',' + a.lat + ';' + b.lng + ',' + b.lat + '?overview=simplified&geometries=geojson&alternatives=false';
    const j = await fetchJSON(url, 12000);
    if (j.code !== 'Ok' || !j.routes || !j.routes.length) throw new Error('No driving route was found between these two places.');
    const r = j.routes[0];
    return { km: r.distance / 1000, mins: null, freeMins: r.duration / 60, path: r.geometry.coordinates.map(([x, y]) => [y, x]), src: 'OpenStreetMap', live: false };
  }
  async function getRoute(a, b, ctx) {
    const key = [a.lat, a.lng, b.lat, b.lng, geo.mode, geo.mode === 'google' ? (ctx.whenMs || Math.floor(Date.now() / 300000)) : ''].join('|');
    if (routeCache.has(key)) return { ...routeCache.get(key) };
    let r = null;
    if (geo.mode === 'google') {
      try { r = await googleRoute(a, b, ctx.whenMs); }
      catch (e) {
        console.warn('Routes API failed, trying Directions', e);
        try { r = await googleDirections(a, b, ctx.whenMs); } catch (e2) { console.warn('Directions failed, using OSRM', e2); }
      }
    }
    if (!r) r = await osrmRoute(a, b);
    routeCache.set(key, r);
    return { ...r };
  }

  /* map drawing */
  let lmap = null, lLayer = null, gmap = null, gOverlays = [];
  async function drawMap(r, a, b) {
    const el = $('#map');
    el.hidden = false;
    if (geo.mode === 'google') {
      try {
        const { Map, Polyline } = await google.maps.importLibrary('maps');
        const { Marker } = await google.maps.importLibrary('marker');
        if (!gmap) gmap = new Map(el, { disableDefaultUI: true, zoomControl: true, clickableIcons: false, gestureHandling: 'cooperative' });
        gOverlays.forEach(o => o.setMap(null));
        const path = r.path.map(([lat, lng]) => ({ lat, lng }));
        const dot = (p, c) => new Marker({ position: { lat: p.lat, lng: p.lng }, map: gmap, icon: { path: google.maps.SymbolPath.CIRCLE, scale: 7, fillColor: c, fillOpacity: 1, strokeColor: '#fff', strokeWeight: 3 } });
        gOverlays = [new Polyline({ path, map: gmap, strokeColor: '#1F6FEB', strokeWeight: 5, strokeOpacity: .9 }), dot(a, '#12B76A'), dot(b, '#F04438')];
        const bounds = new google.maps.LatLngBounds();
        path.forEach(p => bounds.extend(p));
        gmap.fitBounds(bounds, 32);
      } catch (e) { console.warn('Google map failed', e); el.hidden = true; }
      return;
    }
    if (!window.L) { el.hidden = true; return; }
    try {
      if (gmap) { gmap = null; gOverlays = []; el.innerHTML = ''; el.removeAttribute('style'); }
      if (!lmap) {
        lmap = L.map(el, { zoomControl: false, scrollWheelZoom: false, tap: false });
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors' }).addTo(lmap);
        L.control.zoom({ position: 'bottomright' }).addTo(lmap);
        lLayer = L.layerGroup().addTo(lmap);
      }
      lLayer.clearLayers();
      const line = L.polyline(r.path, { color: '#1F6FEB', weight: 5, opacity: .9 }).addTo(lLayer);
      L.circleMarker([a.lat, a.lng], { radius: 8, color: '#fff', weight: 3, fillColor: '#12B76A', fillOpacity: 1 }).addTo(lLayer);
      L.circleMarker([b.lat, b.lng], { radius: 8, color: '#fff', weight: 3, fillColor: '#F04438', fillOpacity: 1 }).addTo(lLayer);
      lmap.invalidateSize();
      lmap.fitBounds(line.getBounds(), { padding: [28, 28] });
    } catch (e) { console.warn('Map failed', e); el.hidden = true; }
  }

  /* ------------------------------------------------------------------ */
  /* Fare engine                                                          */
  /* ------------------------------------------------------------------ */
  function findSvc(cc, appId, svcId) {
    const app = D.countries[cc].apps.find(a => a.id === appId);
    const svc = app && app.services.find(s => s.id === svcId);
    return svc ? { app, svc } : null;
  }
  function rateCard(cc, appId, svcId, cityId) {
    const f = findSvc(cc, appId, svcId);
    if (!f) return null;
    const city = (f.svc.cities && f.svc.cities[cityId]) || {};
    return Object.assign({}, f.svc, city, overrides[cc + '/' + appId + '/' + svcId] || {});
  }
  function feeFor(s, fare, ctx) {
    if (ctx.peak && s.feePeak != null) return s.feePeak;
    if (s.feeTiers) { for (const [upTo, f] of s.feeTiers) if (fare <= upTo) return f; }
    return s.fee || 0;
  }
  function meterPeak(m, ctx) {
    if (!m.peaks) return ctx.peak;
    return m.peaks.some(([a, b, days]) => (days === 'all' || !ctx.weekend) && ctx.hour >= a && ctx.hour < b);
  }

  // Uncalibrated fare for one service. Returns { mid, parts, dynamic, surgeMax, minHit, meter }
  function calc(cc, appId, svcId, trip, ctx, depth = 0) {
    const s = rateCard(cc, appId, svcId, ctx.city);
    if (!s || depth > 4) return null;
    if (s.like) {
      const [a, b] = s.like.split('/');
      const base = calc(cc, a, b, trip, ctx, depth + 1);
      if (!base) return null;
      const f = s.factor ?? 1;
      const baseName = findSvc(cc, a, b).svc.name;
      return {
        mid: base.mid * f, dynamic: base.dynamic, surgeMax: s.surgeMax ?? base.surgeMax, minHit: false, meter: base.meter,
        peakMid: base.peakMid,
        parts: [{ k: 'Based on ' + baseName + ' estimate', v: base.mid }, { k: f === 1 ? 'Same price level' : (f < 1 ? 'Usually cheaper by' : 'Usually dearer by') + ' about ' + Math.round(Math.abs(1 - f) * 100) + '%', note: '×' + f.toFixed(2) }]
      };
    }
    const parts = [];
    let fare;
    if (s.meter) {
      const m = s.meter, fk = m.flagKm || 0;
      const tiers = Array.isArray(m.km) ? m.km : [[1e9, m.km]];
      let dist = 0, from = fk;
      for (const [upTo, rate] of tiers) {
        if (trip.km > from) { const seg = Math.min(trip.km, upTo) - from; if (seg > 0) dist += seg * rate; }
        from = Math.max(from, upTo);
      }
      const slow = Math.max(0, trip.mins - trip.freeMins);
      const wait = slow * (m.wait || 0);
      parts.push({ k: fk ? 'Flag fall (first ' + fk + ' km)' : 'Flag fall', v: m.flag });
      parts.push({ k: 'Distance, ' + kmText(trip.km), v: dist });
      if (wait > 0.005) parts.push({ k: 'Slow-traffic time, ' + Math.round(slow) + ' min', v: wait });
      fare = m.flag + dist + wait;
      let mult = 1;
      if (ctx.night && m.night) { mult *= m.night; parts.push({ k: 'Night tariff', note: '×' + m.night }); }
      if (m.peak && meterPeak(m, ctx)) { mult *= m.peak; parts.push({ k: 'Peak tariff', note: '×' + m.peak }); }
      fare *= mult;
    } else {
      parts.push({ k: 'Base fare', v: s.base || 0 });
      parts.push({ k: 'Distance, ' + kmText(trip.km), v: trip.km * (s.km || 0) });
      parts.push({ k: 'Time, ' + minText(trip.mins), v: trip.mins * (s.min || 0) });
      fare = (s.base || 0) + trip.km * (s.km || 0) + trip.mins * (s.min || 0);
    }
    const dynamic = !s.bid && (s.surgeMax != null || !s.meter);
    const peakMid = s.peakMid ?? 1.15;
    let mult = s.dyn || 1;
    if (mult !== 1) parts.push({ k: 'Usual demand pricing in this market', note: '×' + mult.toFixed(2) });
    if (dynamic && ctx.peak && peakMid !== 1) { mult *= peakMid; parts.push({ k: 'Peak-hour demand (typical)', note: '×' + peakMid.toFixed(2) }); }
    if (ctx.cityFactor !== 1) { mult *= ctx.cityFactor; parts.push({ k: 'City adjustment', note: '×' + ctx.cityFactor.toFixed(2) }); }
    fare *= mult;
    let minHit = false;
    if (s.minFare && fare < s.minFare) { minHit = true; fare = s.minFare; parts.push({ k: 'Minimum fare applies', v: null, note: money(s.minFare, cc, true) }); }
    const fee = feeFor(s, fare, ctx);
    if (fee) parts.push({ k: ctx.peak && s.feePeak != null ? 'Booking fee (peak)' : 'Booking / platform fee', v: fee });
    return { mid: fare + fee, parts, dynamic, surgeMax: s.surgeMax ?? 1.6, minHit, meter: !!s.meter, peakMid };
  }

  // Calibration factor learned from the user's real prices
  function calInfo(cc, appId, svcId, depth = 0) {
    const key = cc + '/' + appId + '/' + svcId;
    const list = cal[key];
    if (list && list.length) return { f: median(list.slice(-8).map(x => x.r)), n: list.length, own: true };
    const f = findSvc(cc, appId, svcId);
    if (f && f.svc.like && depth < 4) {
      const [a, b] = f.svc.like.split('/');
      const inh = calInfo(cc, a, b, depth + 1);
      if (inh) return { ...inh, own: false, from: findSvc(cc, a, b).svc.name };
    }
    return null;
  }

  function buildRows() {
    const C = country(), cc = state.cc, trip = state.route, ctx = state.ctx;
    const rows = [];
    for (const app of C.apps) {
      for (const svc of app.services) {
        const base = calc(cc, app.id, svc.id, trip, ctx);
        if (!base) continue;
        const card = rateCard(cc, app.id, svc.id, ctx.city);
        const ci = calInfo(cc, app.id, svc.id);
        const k = ci ? ci.f : 1;
        const mid = base.mid * k;
        let lo, hi;
        if (card.bid) { lo = mid * 0.85; hi = mid * 1.05; }
        else if (!base.dynamic) { lo = mid * 0.94; hi = mid * 1.15; }
        else {
          lo = mid * 0.9;
          hi = ctx.peak ? mid * base.surgeMax / (base.peakMid || 1.15) : mid * (1 + (base.surgeMax - 1) * 0.3);
        }
        if (base.minHit && !card.bid) lo = Math.max(lo, mid);
        if (hi < mid) hi = mid;
        rows.push({
          app, svc: card, appId: app.id, svcId: svc.id, mid, lo, hi, raw: base.mid, parts: base.parts,
          cal: ci, k, bid: !!card.bid, meter: base.meter, conf: card.conf || 'low', kind: card.kind, seats: card.seats || 4
        });
      }
    }
    state.rows = rows;
    // apps with no price model: priced only after the user enters a real price
    const ref = C.ref.split('/');
    const refBase = calc(cc, ref[0], ref[1], trip, ctx);
    state.extras = (C.extra || []).map(x => {
      const list = cal[cc + '/x/' + x.id];
      const f = list && list.length ? median(list.slice(-8).map(o => o.r)) : null;
      return { ...x, n: list ? list.length : 0, mid: f && refBase ? refBase.mid * f : null, raw: refBase ? refBase.mid : null };
    });
  }

  const AIRPORT = /airport|\bklia\b|\bklia2\b|terminal [0-9]|\bdxb\b|\bkkia\b|changi/i;
  const FILTERS = [
    { id: 'cheap', label: 'Cheapest options', kinds: ['eco', 'saver', 'taxi', 'bike', 'rickshaw'] },
    { id: 'car', label: 'Car & taxi', kinds: ['eco', 'saver', 'taxi'] },
    { id: 'bike', label: 'Bike & rickshaw', kinds: ['bike', 'rickshaw'] },
    { id: 'big', label: 'Bigger car', kinds: ['xl'] },
    { id: 'premium', label: 'Comfort & premium', kinds: ['comfort', 'premium'] },
    { id: 'all', label: 'Everything', kinds: null }
  ];
  function visibleRows() {
    const f = FILTERS.find(x => x.id === state.filter) || FILTERS[0];
    const need = +state.seats;
    return state.rows
      .filter(r => !settings.hidden[state.cc + '/' + r.appId])
      .filter(r => !f.kinds || f.kinds.includes(r.kind))
      .filter(r => need <= 1 ? true : r.seats >= need || (need === 4 && r.seats >= 2 && r.kind !== 'bike'))
      .sort((a, b) => a.mid - b.mid);
  }

  /* ------------------------------------------------------------------ */
  /* App links                                                            */
  /* ------------------------------------------------------------------ */
  const NOT_RIDER = /driver|partner|merchant|captain|eats|food|business|fleet/i;
  async function appStoreInfo(cc, app) {
    const key = cc + '/' + app.id;
    if (storeLinks[key]) return storeLinks[key];
    if (!app.store) return null;
    const j = await jsonp('https://itunes.apple.com/search?term=' + encodeURIComponent(app.store.term) + '&country=' + D.countries[cc].region + '&entity=software&limit=10');
    const re = new RegExp(app.store.match, 'i');
    const hit = (j.results || []).find(r => re.test(r.trackName) && !NOT_RIDER.test(r.trackName));
    if (!hit) return null;
    storeLinks[key] = { url: hit.trackViewUrl, icon: hit.artworkUrl100 || hit.artworkUrl60 || '', name: hit.trackName };
    store.set('storeLinks', storeLinks);
    return storeLinks[key];
  }
  function storeHref(cc, app) {
    if (isAndroid) {
      return app.play ? 'https://play.google.com/store/apps/details?id=' + app.play
        : 'https://play.google.com/store/search?q=' + encodeURIComponent(app.name) + '&c=apps';
    }
    const s = storeLinks[cc + '/' + app.id];
    if (s) return s.url;
    return 'https://www.google.com/search?q=' + encodeURIComponent(app.name + ' app ' + D.countries[cc].name);
  }
  function deepLink(app, a, b) {
    const n = v => encodeURIComponent(v);
    switch (app.link) {
      case 'uber':
        return 'https://m.uber.com/ul/?action=setPickup'
          + '&pickup[latitude]=' + a.lat + '&pickup[longitude]=' + a.lng + '&pickup[nickname]=' + n(a.label)
          + '&dropoff[latitude]=' + b.lat + '&dropoff[longitude]=' + b.lng + '&dropoff[nickname]=' + n(b.label);
      case 'grab': {
        const q = 'screenType=BOOKING&pickUpLatitude=' + a.lat + '&pickUpLongitude=' + a.lng + '&dropOffLatitude=' + b.lat + '&dropOffLongitude=' + b.lng;
        if (isAndroid) return 'intent://open?' + q + '#Intent;scheme=grab;package=com.grabtaxi.passenger;S.browser_fallback_url=' + n('https://play.google.com/store/apps/details?id=com.grabtaxi.passenger') + ';end';
        return 'grab://open?' + q;
      }
      case 'careem': return isAndroid ? 'intent://#Intent;scheme=careem;package=com.careem.acma;end' : 'careem://';
      case 'gojek': return isAndroid ? 'intent://#Intent;scheme=gojek;package=com.gojek.app;end' : 'gojek://';
      default: return null;
    }
  }
  const ROUTE_LINKS = ['uber', 'grab'];

  /* ------------------------------------------------------------------ */
  /* Rendering                                                            */
  /* ------------------------------------------------------------------ */
  const LIGHT_BRANDS = ['#C1F11D', '#FFD400', '#FFC400', '#FFCB05', '#34D186', '#00C3FF'];
  function logoHtml(cc, app) {
    const s = storeLinks[cc + '/' + app.id];
    const c = app.color || '#888888';
    if (s && s.icon) return '<span class="logo" style="--c:' + esc(c) + '"><img src="' + esc(s.icon) + '" alt="" loading="lazy" referrerpolicy="no-referrer"></span>';
    const light = LIGHT_BRANDS.includes(c.toUpperCase()) ? ' light' : '';
    return '<span class="logo' + light + '" style="--c:' + esc(c) + '">' + esc(app.name.charAt(0)) + '</span>';
  }

  function renderChips() {
    const C = country();
    const kinds = new Set(C.apps.flatMap(a => a.services.map(s => s.kind)));
    const box = $('#typeChips');
    const usable = FILTERS.filter(f => !f.kinds || f.kinds.some(k => kinds.has(k)));
    if (!usable.some(f => f.id === state.filter)) state.filter = 'cheap';
    box.innerHTML = usable.map(f => '<button type="button" data-f="' + f.id + '" aria-pressed="' + (f.id === state.filter) + '">' + esc(f.label) + '</button>').join('');
    $$('#seatSeg button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === state.seats)));
  }

  function renderWelcome() {
    const C = country();
    const apps = C.apps.filter(a => !a.nolink);
    $('#routeBox').hidden = true;
    $('#results').innerHTML =
      '<div class="card hello">' +
      '<h2>Every ride app in ' + esc(C.name) + ', one price list</h2>' +
      '<p>Enter where you are and where you are going. FareScout works out the real driving route, prices it on each app below, ranks them cheapest first and opens the one you pick.</p>' +
      '<div class="appgrid">' + C.apps.map(a =>
        '<div class="appcard">' + logoHtml(state.cc, a) + '<div><b>' + esc(a.name) + '</b><small>' + a.services.length + (a.services.length > 1 ? ' ride types' : ' ride type') + '</small></div></div>'
      ).join('') +
      (C.extra || []).map(x => '<div class="appcard"><span class="logo" style="--c:#9AA0A6">' + esc(x.name.charAt(0)) + '</span><div><b>' + esc(x.name) + '</b><small>Listed, add a real price to compare</small></div></div>').join('') +
      '</div>' +
      '<ol class="steps"><li>Search the pickup and drop-off, the way you would in Google Maps.</li>' +
      '<li>Tap <b>Compare fares</b>. The cheapest ride is outlined in yellow.</li>' +
      '<li>Tap <b>Open</b> to jump into that app. The drop-off address is copied so you can paste it in.</li>' +
      '<li>When an app shows you its real price, tap <b>I got a real price</b>. FareScout learns and gets closer every time.</li></ol>' +
      '</div>' + notesHtml();
    prefetchIcons(apps);
  }

  function notesHtml() {
    const C = country();
    return '<div class="card notes"><b>Good to know in ' + esc(C.name) + '</b><ul>' + C.notes.map(n => '<li>' + esc(n) + '</li>').join('') +
      '</ul><p class="muted" style="margin:8px 0 0">Prices are estimates from published rates (last checked ' + esc(D.updated) + ') plus your own real prices. Apps change prices live, so always check the final price in the app.</p></div>';
  }

  function renderResults() {
    const C = country(), r = state.route, ctx = state.ctx;
    const rows = visibleRows();
    const box = $('#results');
    const priced = rows.filter(x => !x.bid);
    const cheapest = rows[0];
    const refRow = state.rows.find(x => x.appId + '/' + x.svcId === C.ref);
    const flags = [];
    if (ctx.peak) flags.push('<span class="flag peak">Peak hours</span>');
    if (ctx.night) flags.push('<span class="flag night">Night rates</span>');
    if (ctx.weekend) flags.push('<span class="flag">Weekend</span>');
    flags.push('<span class="flag">' + esc(state.city ? state.city.name : 'Outside main cities') + '</span>');
    if (AIRPORT.test(state.from.label + ' ' + state.to.label)) flags.push('<span class="flag peak">Airport trip: airport fees or fixed airport fares may apply</span>');
    flags.push('<span class="flag">' + esc(ctx.later ? 'Pickup ' + ctx.label : 'Now, ' + ctx.label) + ' local time</span>');

    let head;
    if (!cheapest) {
      head = '<p class="big">No rides match these filters</p><p>Try "Everything" or change the number of passengers.</p>';
    } else {
      const save = refRow && refRow !== cheapest && refRow.mid - cheapest.mid > C.step ? ' That is about ' + money(refRow.mid - cheapest.mid) + ' less than ' + esc(refRow.svc.name) + '.' : '';
      const bidNote = cheapest.bid ? ' (if a driver accepts your offer)' : '';
      const firstFixed = cheapest.bid ? priced[0] : null;
      head = '<p class="big">' + esc(cheapest.svc.name) + ' looks cheapest at about ' + money(cheapest.mid) + bidNote + '.</p>' +
        '<p>' + save + (firstFixed ? ' Cheapest upfront price: ' + esc(firstFixed.svc.name) + ', about ' + money(firstFixed.mid) + '.' : '') +
        (cheapest.conf === 'low' && !cheapest.cal ? ' ' + esc(cheapest.app.name) + '\'s price is a rough estimate, so check it in the app once and tap "I got a real price".' : '') + '</p>';
    }

    const list = rows.map((x, i) => rideHtml(x, i)).join('');
    const extras = state.extras.length ? extrasHtml() : '';
    box.innerHTML = '<div class="card sum">' + head + flags.join('') + '</div>' +
      '<ol class="board" id="board">' + list + '</ol>' + extras + notesHtml();
    prefetchIcons(C.apps);
  }

  function rideHtml(x, i) {
    const C = country(), a = state.from, b = state.to;
    const tags = [];
    if (x.bid) tags.push('<span class="tag bid">You offer the price</span>');
    if (x.meter) tags.push('<span class="tag">Taxi meter</span>');
    if (x.cal) tags.push('<span class="tag good">Tuned with ' + x.cal.n + ' real price' + (x.cal.n > 1 ? 's' : '') + (x.cal.own ? '' : ' (from ' + esc(x.cal.from) + ')') + '</span>');
    else if (x.conf === 'low') tags.push('<span class="tag warn">Rough estimate</span>');
    else if (x.conf === 'high') tags.push('<span class="tag good">Published rates</span>');
    if (x.seats >= 5) tags.push('<span class="tag">' + x.seats + ' seats</span>');
    const link = x.app.nolink ? null : deepLink(x.app, a, b);
    const acts = [];
    if (!x.app.nolink) {
      if (link) acts.push('<a class="btn primary" href="' + esc(link) + '" data-open="' + esc(x.appId) + '"' + (x.app.link === 'uber' ? ' target="_blank" rel="noopener"' : '') + '>' + (ROUTE_LINKS.includes(x.app.link) ? 'Open ' + esc(x.app.name) + ' with route' : 'Open ' + esc(x.app.name)) + '</a>');
      acts.push('<a class="btn' + (link ? '' : ' primary') + '" href="' + esc(storeHref(state.cc, x.app)) + '" data-store="' + esc(x.appId) + '" target="_blank" rel="noopener">' + (link ? (isAndroid ? 'Play Store' : 'App Store') : (isAndroid ? 'Open in Play Store' : 'Open via App Store')) + '</a>');
    }
    acts.push('<button class="btn" type="button" data-cal="' + esc(x.appId + '/' + x.svcId) + '">I got a real price</button>');
    acts.push('<button class="btn ghost" type="button" data-more aria-expanded="false">Details</button>');
    const parts = x.parts.map(p => '<tr><td>' + esc(p.k) + '</td><td>' + (p.v != null ? money(p.v, state.cc, true) : esc(p.note || '')) + '</td></tr>').join('');
    const calLine = x.cal ? '<tr><td>Your real prices adjust this by</td><td>×' + x.k.toFixed(2) + '</td></tr>' : '';
    const range = x.bid ? 'offer ' + moneyRange(x.lo, x.hi) : moneyRange(x.lo, x.hi);
    return '<li class="card ride' + (i === 0 ? ' best' : '') + '" data-row="' + esc(x.appId + '/' + x.svcId) + '">' +
      '<div class="r-main">' + logoHtml(state.cc, x.app) +
      '<div class="r-name"><b>' + esc(x.svc.name) + '</b><span>' + esc(x.app.name) + '</span></div>' +
      '<div class="r-price">' + (i === 0 ? '<span class="rank">Cheapest</span>' : '') + '<b>' + money(x.mid) + '</b><span>' + range + '</span></div></div>' +
      (tags.length ? '<div class="r-tags">' + tags.join('') + '</div>' : '') +
      '<div class="r-acts">' + acts.join('') + '</div>' +
      '<div class="r-more" hidden><table>' + parts + calLine +
      '<tr class="total"><td>Estimate</td><td>' + money(x.mid, state.cc, true) + '</td></tr></table>' +
      '<p>Likely range ' + range + '. ' + (x.bid ? 'inDrive-style apps let you type your own offer; this is an offer drivers usually accept. ' : '') +
      (x.svc.note ? esc(x.svc.note) + '. ' : '') + (link && !ROUTE_LINKS.includes(x.app.link) ? 'This app opens on its home screen - paste the drop-off (already copied).' : '') + '</p></div>' +
      '</li>';
  }

  function extrasHtml() {
    const C = country();
    return '<div class="card extras"><h4>More apps in ' + esc(C.name) + '</h4>' +
      '<p>We have no published prices for these yet. Add one real price and FareScout will estimate them on every trip.</p>' +
      state.extras.map(x =>
        '<div class="ex-row"><span class="nm">' + esc(x.name) + '</span>' +
        (x.mid ? '<span class="pr">~' + money(x.mid) + '</span>' : '') +
        '<a class="btn" href="' + esc(storeHref(state.cc, x)) + '" data-store="x:' + esc(x.id) + '" target="_blank" rel="noopener">' + (isAndroid ? 'Play Store' : 'App Store') + '</a>' +
        '<button class="btn" type="button" data-cal="x/' + esc(x.id) + '">' + (x.n ? 'Add another price' : 'Add a real price') + '</button></div>'
      ).join('') + '</div>';
  }

  let prefetching = false;
  async function prefetchIcons(apps) {
    if (prefetching || isAndroid) return;
    prefetching = true;
    const cc = state.cc;
    let changed = false;
    for (const app of apps) {
      const miss = store.get('storeMiss', {})[cc + '/' + app.id];
      if (!app.store || storeLinks[cc + '/' + app.id] || (miss && Date.now() - miss < 7 * 864e5)) continue;
      try {
        const got = await appStoreInfo(cc, app);
        if (got) changed = true;
        else { const m = store.get('storeMiss', {}); m[cc + '/' + app.id] = Date.now(); store.set('storeMiss', m); }
      } catch { break; } // offline or blocked: stop trying for now
      await sleep(120);
    }
    prefetching = false;
    if (changed && cc === state.cc) {
      if (state.route) renderResults(); else renderWelcome();
    }
  }

  function renderRouteBox() {
    const r = state.route, ctx = state.ctx;
    $('#routeBox').hidden = false;
    $('#routeKm').textContent = kmText(r.km) + ' · ' + minText(r.mins);
    let src;
    if (r.live) src = r.predicted ? 'Google traffic forecast' : 'Live Google traffic';
    else src = 'Route from OpenStreetMap, typical ' + (ctx.peak ? 'peak-hour ' : '') + 'traffic added';
    $('#routeSub').textContent = src;
  }

  function renderRecent() {
    const box = $('#recentBox');
    const list = recent.filter(x => x.cc === state.cc).slice(0, 5);
    if (!list.length || state.route) { box.hidden = true; return; }
    box.hidden = false;
    box.innerHTML = '<h4>Recent trips</h4>' + list.map((x, i) =>
      '<button type="button" data-recent="' + i + '"><b>' + esc(x.from.label) + '</b> → <b>' + esc(x.to.label) + '</b></button>').join('');
  }

  function renderSaved() {
    const list = places.filter(p => p.cc === state.cc);
    $('#savedChips').innerHTML = list.map((p, i) =>
      '<button type="button" class="pill" data-place="' + places.indexOf(p) + '" title="' + esc(placeText(p)) + '">★ ' + esc(p.name) + '</button>').join('');
    for (const k of ['from', 'to']) {
      const p = state[k];
      const star = $('[data-star="' + k + '"]');
      const saved = p && places.some(s => s.cc === state.cc && Math.abs(s.lat - p.lat) < 1e-5 && Math.abs(s.lng - p.lng) < 1e-5);
      star.hidden = !p;
      star.textContent = saved ? '★' : '☆';
      star.classList.toggle('on', !!saved);
      $('[data-clear="' + k + '"]').hidden = !$('#' + k).value;
    }
  }

  function showError(msg) {
    $('#results').innerHTML = '<div class="card error"><b>Could not compare this trip</b>' + esc(msg) + '</div>' + notesHtml();
  }

  /* ------------------------------------------------------------------ */
  /* Main action                                                          */
  /* ------------------------------------------------------------------ */
  let running = 0;
  async function compare(opts = {}) {
    if (!state.from || !state.to) {
      if (!opts.quiet) {
        toast(!state.from ? 'Choose a pickup from the list first.' : 'Choose a drop-off from the list first.');
        $(!state.from ? '#from' : '#to').focus();
      }
      return;
    }
    const C = country();
    const job = ++running;
    const btn = $('#goBtn');
    btn.classList.add('busy'); btn.disabled = true;
    try {
      const city = detectCity(C, state.from) || detectCity(C, state.to);
      const ctx = tripContext(C, city);
      if (ctx.later && ctx.whenMs < Date.now() - 5 * 60000) toast('That pickup time is in the past - prices use it anyway.');
      const r = await getRoute(state.from, state.to, ctx);
      if (job !== running) return;
      if (!r.live || r.mins == null) r.mins = r.freeMins * trafficFactor(C, ctx);
      if (r.km < 0.2) throw new Error('The pickup and drop-off are the same place. Pick a different drop-off.');
      state.route = r; state.ctx = ctx; state.city = city;
      buildRows();
      renderRouteBox();
      renderResults();
      renderRecent();
      drawMap(r, state.from, state.to);
      addRecent();
      if (matchMedia('(max-width: 899px)').matches && !opts.quiet) {
        setTimeout(() => $('#routeBox').scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
      }
    } catch (e) {
      if (job !== running) return;
      console.error(e);
      state.route = null;
      $('#routeBox').hidden = true;
      showError(e.message || String(e));
    } finally {
      if (job === running) { btn.classList.remove('busy'); btn.disabled = false; }
    }
  }
  function addRecent() {
    const strip = p => ({ lat: p.lat, lng: p.lng, label: p.label, sub: p.sub });
    const item = { cc: state.cc, from: strip(state.from), to: strip(state.to), t: Date.now() };
    recent = [item, ...recent.filter(x => !(x.cc === item.cc && x.from.label === item.from.label && x.to.label === item.to.label))].slice(0, 12);
    store.set('recent', recent);
  }
  function invalidate() {
    // inputs changed: old results no longer match
    state.route = null;
    if ($('#results .ride') || $('#results .error')) renderWelcome();
    $('#routeBox').hidden = true;
    renderRecent();
  }

  /* ------------------------------------------------------------------ */
  /* Autocomplete fields                                                  */
  /* ------------------------------------------------------------------ */
  function setupField(which) {
    const input = $('#' + which);
    const list = $('#sugg-' + which);
    let items = [], active = -1, timer = 0, seq = 0, by = 'osm';

    const close = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); active = -1; };
    const open = () => { list.hidden = false; input.setAttribute('aria-expanded', 'true'); };
    const highlight = i => {
      active = i;
      $$('li[role="option"]', list).forEach((li, j) => li.setAttribute('aria-selected', String(j === i)));
      const li = $$('li[role="option"]', list)[i];
      if (li) li.scrollIntoView({ block: 'nearest' });
    };
    function quickList() {
      const saved = places.filter(p => p.cc === state.cc).map(p => ({ saved: true, main: p.name, sub: placeText(p), p }));
      const rec = [];
      for (const r of recent.filter(x => x.cc === state.cc)) {
        for (const p of [r.from, r.to]) {
          if (rec.length < 4 && !rec.some(x => x.p.label === p.label) && !saved.some(s => s.p.label === p.label)) rec.push({ recent: true, main: p.label, sub: p.sub, p });
        }
      }
      return [{ here: true, main: 'Use my current location', sub: '' }, ...saved, ...rec];
    }
    function paint(note) {
      list.innerHTML = items.map((it, i) =>
        '<li role="option" id="opt-' + which + '-' + i + '" aria-selected="false" data-i="' + i + '">' +
        '<span class="s-ico" aria-hidden="true">' + (it.here ? '◎' : it.saved ? '★' : it.recent ? '↺' : '⌖') + '</span>' +
        '<span><span class="s-main">' + esc(it.main) + '</span>' + (it.sub ? '<br><span class="s-sub">' + esc(it.sub) + '</span>' : '') + '</span></li>'
      ).join('') + (note ? '<li class="s-note">' + esc(note) + '</li>' : '') +
        (by === 'google' && items.length ? '<li class="brandline">powered by Google</li>' : '');
      open();
    }
    async function run(q) {
      const my = ++seq;
      try {
        const res = await suggest(q, which);
        if (my !== seq) return;
        items = res.items; by = res.by;
        paint(items.length ? '' : 'No matches in ' + country().name + '. Try a landmark, mall, street or postcode.');
      } catch (e) {
        if (my !== seq) return;
        items = [];
        paint(e.message || 'Search failed');
      }
    }
    async function choose(i) {
      const it = items[i];
      if (!it) return;
      close();
      if (it.here) { useMyLocation(which); return; }
      if (it.saved || it.recent) { setPlace(which, { ...it.p }); return; }
      input.value = it.main + (it.sub ? ', ' + it.sub : '');
      try {
        const p = await resolveItem(it);
        setPlace(which, p);
      } catch (e) {
        console.error(e);
        toast('Could not get that place: ' + esc(e.message || e));
      }
    }

    input.addEventListener('input', () => {
      if (state[which]) { state[which] = null; invalidate(); }
      $('[data-clear="' + which + '"]').hidden = !input.value;
      $('[data-star="' + which + '"]').hidden = true;
      clearTimeout(timer);
      const q = input.value.trim();
      if (q.length < 2) { items = quickList(); by = 'osm'; paint(); return; }
      timer = setTimeout(() => run(q), geo.mode === 'google' ? 220 : 380);
    });
    input.addEventListener('focus', () => {
      if (!input.value.trim()) { items = quickList(); by = 'osm'; paint(); }
      else if (!state[which] && items.length) open();
    });
    input.addEventListener('keydown', e => {
      if (list.hidden && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { open(); }
      const n = items.length;
      if (e.key === 'ArrowDown') { e.preventDefault(); if (n) highlight((active + 1) % n); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); if (n) highlight((active - 1 + n) % n); }
      else if (e.key === 'Enter') {
        e.preventDefault();
        if (!list.hidden && n) choose(active >= 0 ? active : (items[0].here && n > 1 && input.value.trim() ? 1 : 0));
        else if (state.from && state.to) compare();
      } else if (e.key === 'Escape') close();
    });
    input.addEventListener('blur', () => setTimeout(() => { if (!list.contains(document.activeElement)) close(); }, 180));
    list.addEventListener('mousedown', e => e.preventDefault()); // keep focus while tapping
    list.addEventListener('click', e => {
      const li = e.target.closest('li[data-i]');
      if (li) choose(+li.dataset.i);
    });
  }

  function setPlace(which, p) {
    state[which] = p;
    $('#' + which).value = placeText(p);
    renderSaved();
    invalidate();
    if (which === 'from' && !state.to) $('#to').focus();
    else if (state.from && state.to) { $('#' + which).blur(); compare(); }
  }

  async function useMyLocation(which = 'from') {
    if (!('geolocation' in navigator)) { toast('This browser cannot share your location.'); return; }
    const input = $('#' + which);
    input.value = 'Finding you…';
    try {
      const pos = await new Promise((res, rej) => navigator.geolocation.getCurrentPosition(res, rej, { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 }));
      const { latitude: lat, longitude: lng } = pos.coords;
      const info = await reverseName(lat, lng);
      if (info.cc && D.countries[info.cc] && info.cc !== state.cc) {
        setCountry(info.cc);
        toast('Switched to ' + esc(D.countries[info.cc].name) + ' to match where you are.');
      }
      store.set('lastLoc', { lat, lng, cc: info.cc || state.cc });
      setPlace(which, { lat, lng, label: info.label, sub: info.sub });
    } catch (e) {
      input.value = '';
      const denied = e && e.code === 1;
      toast(denied ? 'Location is blocked. Allow it in your browser settings, or type the address.' : 'Could not get your location. Type the address instead.');
    }
  }

  /* ------------------------------------------------------------------ */
  /* Country                                                              */
  /* ------------------------------------------------------------------ */
  function guessCountry() {
    if (settings.cc && D.countries[settings.cc]) return settings.cc;
    const tz = (Intl.DateTimeFormat().resolvedOptions().timeZone || '');
    const map = { 'Asia/Kuala_Lumpur': 'MY', 'Asia/Kuching': 'MY', 'Asia/Singapore': 'SG', 'Asia/Karachi': 'PK', 'Asia/Riyadh': 'SA', 'Asia/Dubai': 'AE' };
    if (map[tz]) return map[tz];
    if (tz.startsWith('Australia/')) return 'AU';
    return 'MY';
  }
  function setCountry(cc) {
    state.cc = cc;
    settings.cc = cc; saveSettings();
    $('#country').value = cc;
    state.from = state.to = null; state.route = null;
    $('#from').value = ''; $('#to').value = '';
    gToken = null;
    renderChips(); renderSaved(); renderRecent(); updateTzHint();
    renderWelcome();
  }
  function updateTzHint() {
    const C = country();
    const h = $('#tzHint');
    h.hidden = state.when !== 'later';
    h.textContent = 'Use local time in ' + C.name + '.';
  }

  /* ------------------------------------------------------------------ */
  /* Calibration dialog                                                   */
  /* ------------------------------------------------------------------ */
  let calTarget = null;
  function openCal(key) {
    if (!state.route) return;
    const C = country();
    let name, raw;
    if (key.startsWith('x/')) {
      const x = state.extras.find(e => 'x/' + e.id === key);
      name = x.name; raw = x.raw;
    } else {
      const row = state.rows.find(r => r.appId + '/' + r.svcId === key);
      name = row.svc.name; raw = row.raw;
    }
    if (!raw) { toast('Compare a trip first.'); return; }
    calTarget = { key, raw };
    saveCal.confirm = false;
    $('#calApp').textContent = name;
    $('#calCur').textContent = C.currency;
    $('#calVal').value = '';
    $('#calErr').hidden = true;
    $('#calDlg').showModal();
    setTimeout(() => $('#calVal').focus(), 50);
  }
  function saveCal(e) {
    e.preventDefault();
    const v = parseFloat(String($('#calVal').value).replace(/[^\d.]/g, ''));
    const err = $('#calErr');
    if (!isFinite(v) || v <= 0) { err.textContent = 'Type the price as a number, e.g. 18.50'; err.hidden = false; return; }
    const ratio = v / calTarget.raw;
    if (ratio < 0.3 || ratio > 3) {
      err.textContent = 'That is very different from the formula (' + money(calTarget.raw, state.cc, true) + '). Check the number - surge or a different trip? Save anyway by tapping again.';
      if (!saveCal.confirm) { saveCal.confirm = true; err.hidden = false; return; }
    }
    saveCal.confirm = false;
    const key = state.cc + '/' + calTarget.key;
    (cal[key] = cal[key] || []).push({ r: +ratio.toFixed(4), t: Date.now(), km: +state.route.km.toFixed(1), peak: state.ctx.peak });
    cal[key] = cal[key].slice(-20);
    store.set('cal', cal);
    $('#calDlg').close();
    buildRows(); renderResults();
    toast('Saved. Future estimates for ' + esc($('#calApp').textContent) + ' now use your real prices.');
  }

  /* ------------------------------------------------------------------ */
  /* Settings + About                                                     */
  /* ------------------------------------------------------------------ */
  function renderSettings() {
    const C = country(), cc = state.cc;
    const status = geo.mode === 'google'
      ? '<span class="status ok">Google Maps is on</span>'
      : settings.key ? '<span class="status bad">Google key saved but not working</span>' : '<span class="status off">Using free OpenStreetMap search</span>';
    const calRows = Object.keys(cal).filter(k => k.startsWith(cc + '/')).map(k => {
      const [, a, b] = k.split('/');
      const name = a === 'x' ? ((C.extra || []).find(x => x.id === b) || { name: b }).name : ((findSvc(cc, a, b) || { svc: { name: b } }).svc.name);
      return '<div class="calrow"><span>' + esc(name) + '</span><span>' + cal[k].length + ' price' + (cal[k].length > 1 ? 's' : '') + ' · ×' + median(cal[k].slice(-8).map(x => x.r)).toFixed(2) + '</span></div>';
    }).join('');
    const svcOptions = C.apps.flatMap(a => a.services.map(s => '<option value="' + esc(a.id + '/' + s.id) + '">' + esc(a.name + ' - ' + s.name) + '</option>')).join('');
    $('#setBody').innerHTML =
      '<section><h4>Place search</h4>' + status +
      '<p style="margin-top:10px">Free search works straight away. For Google-quality search (shops, buildings, exact entrances) and live traffic, paste a Google Maps API key. The guide in the download shows how, step by step.</p>' +
      (geo.err && settings.key ? '<p class="err">' + esc(geo.err) + '</p>' : '') +
      '<label class="lbl" for="keyIn">Google Maps API key</label>' +
      '<input id="keyIn" type="text" autocomplete="off" spellcheck="false" placeholder="AIza..." value="' + esc(settings.key) + '">' +
      '<label class="check"><input type="checkbox" id="freeOnly"' + (settings.provider === 'free' ? ' checked' : '') + '> Always use free search (ignore the key)</label>' +
      '<div class="btns"><button class="btn" type="button" id="keyClear">Remove key</button><button class="btn primary" type="button" id="keySave">Save and restart</button></div></section>' +

      '<section><h4>Apps to compare in ' + esc(C.name) + '</h4><p>Untick apps you don\'t have or don\'t want to see.</p><div class="grid2">' +
      C.apps.map(a => '<label class="check"><input type="checkbox" data-hide="' + esc(a.id) + '"' + (settings.hidden[cc + '/' + a.id] ? '' : ' checked') + '> ' + esc(a.name) + '</label>').join('') +
      '</div></section>' +

      '<section><h4>Saved places</h4>' + (places.filter(p => p.cc === cc).length
        ? places.map((p, i) => p.cc === cc ? '<div class="calrow"><span>★ ' + esc(p.name) + ' <span class="muted">' + esc(p.label) + '</span></span><button class="btn ghost" type="button" data-delplace="' + i + '">Delete</button></div>' : '').join('')
        : '<p>Tap the ☆ next to a pickup or drop-off to save it here.</p>') + '</section>' +

      '<section><h4>Your real prices</h4>' + (calRows || '<p>None yet. After comparing, tap "I got a real price" on any app.</p>') +
      (calRows ? '<div class="btns"><button class="btn" type="button" id="calClear">Forget real prices for ' + esc(C.name) + '</button></div>' : '') + '</section>' +

      '<section><h4>Edit a rate card (advanced)</h4><p>If you know an app\'s exact rates, type them here. Leave a box empty to keep the built-in value.</p>' +
      '<select id="rcSel">' + svcOptions + '</select><div id="rcBox"></div></section>' +

      '<section><h4>Backup</h4><p>Copy everything you saved (places, real prices, rates, settings) to move it to another phone or browser.</p>' +
      '<div class="btns" style="justify-content:flex-start;margin-top:0"><button class="btn" type="button" id="bkCopy">Copy backup</button></div>' +
      '<label class="lbl" for="bkIn">Restore from a backup</label><textarea id="bkIn" placeholder="Paste a backup here"></textarea>' +
      '<div class="btns"><button class="btn primary" type="button" id="bkLoad">Restore</button></div></section>' +

      '<section><h4>Install on your phone</h4><p>' + (isIOS
        ? 'In Safari tap the Share button, then <b>Add to Home Screen</b>. FareScout then opens full-screen like an app.'
        : 'In your browser menu choose <b>Install app</b> or <b>Add to Home screen</b>.') + '</p></section>';
    renderRateCard();
  }
  const RC_FIELDS = [['base', 'Base fare'], ['km', 'Per km'], ['min', 'Per minute'], ['minFare', 'Minimum fare'], ['fee', 'Booking / platform fee'], ['factor', 'Price vs the app it copies (1 = same)']];
  function renderRateCard() {
    const sel = $('#rcSel');
    if (!sel) return;
    const [a, b] = sel.value.split('/');
    const svc = findSvc(state.cc, a, b).svc;
    const key = state.cc + '/' + a + '/' + b;
    const ov = overrides[key] || {};
    let fields;
    if (svc.like) fields = RC_FIELDS.filter(f => f[0] === 'factor');
    else if (svc.meter) fields = RC_FIELDS.filter(f => ['minFare', 'fee'].includes(f[0]));
    else fields = RC_FIELDS.filter(f => f[0] !== 'factor');
    $('#rcBox').innerHTML = (svc.meter ? '<p>Taxi meters are fixed by the government; only the fee and minimum can be changed here.</p>' : '') +
      (svc.like ? '<p>This ride type is priced from ' + esc(findSvc(state.cc, ...svc.like.split('/')).svc.name) + '.</p>' : '') +
      fields.map(([k, l]) => '<label class="lbl" for="rc-' + k + '">' + l + ' <span class="muted">(built-in: ' + (svc[k] ?? '-') + ')</span></label>' +
        '<input id="rc-' + k + '" data-rc="' + k + '" type="text" inputmode="decimal" value="' + (ov[k] ?? '') + '">').join('') +
      '<div class="btns"><button class="btn" type="button" id="rcReset">Use built-in</button><button class="btn primary" type="button" id="rcSave">Save rates</button></div>';
  }
  function onSettingsClick(e) {
    const t = e.target;
    const cc = state.cc;
    if (t.id === 'keySave') {
      settings.key = $('#keyIn').value.trim();
      settings.provider = $('#freeOnly').checked ? 'free' : 'auto';
      saveSettings();
      location.reload();
    } else if (t.id === 'keyClear') {
      settings.key = ''; settings.provider = 'auto'; saveSettings(); location.reload();
    } else if (t.id === 'calClear') {
      for (const k of Object.keys(cal)) if (k.startsWith(cc + '/')) delete cal[k];
      store.set('cal', cal); renderSettings(); if (state.route) { buildRows(); renderResults(); }
    } else if (t.dataset.delplace != null) {
      places.splice(+t.dataset.delplace, 1); store.set('places', places); renderSaved(); renderSettings();
    } else if (t.id === 'rcSave' || t.id === 'rcReset') {
      const key = cc + '/' + $('#rcSel').value;
      if (t.id === 'rcReset') delete overrides[key];
      else {
        const o = {};
        for (const inp of $$('[data-rc]')) {
          const v = parseFloat(inp.value);
          if (inp.value.trim() !== '' && isFinite(v) && v >= 0) o[inp.dataset.rc] = v;
        }
        if (Object.keys(o).length) overrides[key] = o; else delete overrides[key];
      }
      store.set('overrides', overrides);
      renderRateCard();
      if (state.route) { buildRows(); renderResults(); }
      toast(t.id === 'rcReset' ? 'Back to built-in rates.' : 'Rates saved.');
    } else if (t.id === 'bkCopy') {
      const data = { v: 1, settings: { ...settings }, cal, overrides, places, recent };
      copyText(JSON.stringify(data)).then(ok => toast(ok ? 'Backup copied. Paste it somewhere safe.' : 'Could not copy - your browser blocked it.'));
    } else if (t.id === 'bkLoad') {
      try {
        const d = JSON.parse($('#bkIn').value);
        if (!d || d.v !== 1) throw new Error('x');
        Object.assign(settings, d.settings || {}); saveSettings();
        store.set('cal', d.cal || {}); store.set('overrides', d.overrides || {});
        store.set('places', d.places || []); store.set('recent', d.recent || []);
        location.reload();
      } catch { toast('That backup text is not valid.'); }
    }
  }
  function onSettingsChange(e) {
    const t = e.target;
    if (t.dataset.hide) {
      const k = state.cc + '/' + t.dataset.hide;
      if (t.checked) delete settings.hidden[k]; else settings.hidden[k] = true;
      saveSettings();
      if (state.route) renderResults();
    } else if (t.id === 'rcSel') renderRateCard();
  }

  function renderAbout() {
    const C = country();
    $('#aboutBody').innerHTML =
      '<section><h4>Why these are estimates</h4><p>Grab, Uber, Careem and the others don\'t let outside apps read their live prices, and their prices change minute by minute with demand. So FareScout does what a careful person would: it gets the real driving route and traffic, applies each app\'s published rate card, and then learns from the real prices you enter.</p>' +
      '<p>Each ride shows a likely range. "Rough estimate" means we couldn\'t find an official rate card. One real price fixes that.</p></section>' +
      '<section><h4>How a fare is worked out</h4><p><b>Fare = base + distance × per-km rate + time × per-minute rate</b>, then at least the minimum fare, then booking or platform fees. Taxis use the official meter (flag fall + distance + time crawling in traffic, with night and peak tariffs). Peak hours add typical surge; the top of each range allows for heavier surge.</p></section>' +
      '<section><h4>Sources for ' + esc(C.name) + ' (checked ' + esc(D.updated) + ')</h4><ul>' +
      C.sources.map(s => '<li><a href="' + esc(s.u) + '" target="_blank" rel="noopener">' + esc(s.t) + '</a></li>').join('') + '</ul></section>' +
      '<section><h4>Maps and privacy</h4><p>Without a key, places come from Photon (OpenStreetMap) and routes from OSRM - both free and run by volunteers, so please don\'t hammer them. With a Google key, Google Places and Routes are used and billed to your own Google account (free monthly allowance covers personal use). Everything you save stays in this browser.</p></section>';
  }

  /* ------------------------------------------------------------------ */
  /* Wiring                                                               */
  /* ------------------------------------------------------------------ */
  function wire() {
    const sel = $('#country');
    sel.innerHTML = Object.entries(D.countries).map(([k, c]) => '<option value="' + k + '">' + esc(c.name) + '</option>').join('');
    sel.addEventListener('change', () => setCountry(sel.value));

    setupField('from');
    setupField('to');

    $('#swap').addEventListener('click', () => {
      [state.from, state.to] = [state.to, state.from];
      $('#from').value = placeText(state.from);
      $('#to').value = placeText(state.to);
      renderSaved();
      if (state.from && state.to) compare(); else invalidate();
    });
    $$('[data-clear]').forEach(b => b.addEventListener('click', () => {
      const k = b.dataset.clear;
      state[k] = null; $('#' + k).value = ''; renderSaved(); invalidate(); $('#' + k).focus();
    }));
    $$('[data-star]').forEach(b => b.addEventListener('click', () => {
      const k = b.dataset.star, p = state[k];
      if (!p) return;
      const i = places.findIndex(s => s.cc === state.cc && Math.abs(s.lat - p.lat) < 1e-5 && Math.abs(s.lng - p.lng) < 1e-5);
      if (i >= 0) { places.splice(i, 1); store.set('places', places); renderSaved(); toast('Removed from saved places.'); return; }
      placeDlgTarget = k;
      $('#placeWhat').textContent = placeText(p);
      $('#placeName').value = '';
      $('#placeDlg').showModal();
      setTimeout(() => $('#placeName').focus(), 50);
    }));
    let placeDlgTarget = null;
    $('#placeForm').addEventListener('submit', e => {
      e.preventDefault();
      const p = state[placeDlgTarget];
      const name = $('#placeName').value.trim() || p.label.slice(0, 24);
      places.push({ name, cc: state.cc, lat: p.lat, lng: p.lng, label: p.label, sub: p.sub });
      store.set('places', places);
      $('#placeDlg').close(); renderSaved(); toast('Saved "' + esc(name) + '".');
    });
    $('#savedChips').addEventListener('click', e => {
      const b = e.target.closest('[data-place]');
      if (!b) return;
      const p = places[+b.dataset.place];
      const target = !state.from ? 'from' : 'to';
      setPlace(target, { lat: p.lat, lng: p.lng, label: p.label, sub: p.sub });
    });
    $('#locBtn').addEventListener('click', () => useMyLocation('from'));

    $('#whenSeg').addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      state.when = b.dataset.v;
      $$('#whenSeg button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
      $('#atRow').hidden = state.when !== 'later';
      if (state.when === 'later' && !state.at) {
        const p = partsInTz(Date.now() + 3600000, country().tz);
        const pad = n => String(n).padStart(2, '0');
        state.at = p.y + '-' + pad(p.mo) + '-' + pad(p.d) + 'T' + pad(p.h) + ':' + pad(Math.floor(p.mi / 5) * 5);
        $('#whenAt').value = state.at;
      }
      updateTzHint();
      if (state.route) compare({ quiet: true });
    });
    $('#whenAt').addEventListener('change', e => { state.at = e.target.value; if (state.route) compare({ quiet: true }); });
    $('#seatSeg').addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      state.seats = b.dataset.v;
      if (state.seats === '6') state.filter = 'big';
      else if (state.filter === 'big') state.filter = 'cheap';
      renderChips();
      if (state.route) renderResults();
    });
    $('#typeChips').addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      state.filter = b.dataset.f;
      renderChips();
      if (state.route) renderResults();
    });
    $('#goBtn').addEventListener('click', () => compare());

    $('#results').addEventListener('click', e => {
      const more = e.target.closest('[data-more]');
      if (more) {
        const box = more.closest('.ride').querySelector('.r-more');
        box.hidden = !box.hidden;
        more.setAttribute('aria-expanded', String(!box.hidden));
        more.textContent = box.hidden ? 'Details' : 'Hide details';
        return;
      }
      const c = e.target.closest('[data-cal]');
      if (c) { openCal(c.dataset.cal); return; }
      const open = e.target.closest('[data-open]');
      if (open) { onOpen(e, open); return; }
      const st = e.target.closest('[data-store]');
      if (st) { onStore(e, st); }
    });
    $('#recentBox').addEventListener('click', e => {
      const b = e.target.closest('[data-recent]'); if (!b) return;
      const r = recent.filter(x => x.cc === state.cc)[+b.dataset.recent];
      state.from = { ...r.from }; state.to = { ...r.to };
      $('#from').value = placeText(state.from); $('#to').value = placeText(state.to);
      renderSaved(); compare();
    });
    $('#shareBtn').addEventListener('click', () => {
      const rows = visibleRows().slice(0, 8);
      const txt = 'FareScout: ' + state.from.label + ' → ' + state.to.label + ' (' + kmText(state.route.km) + ', ' + minText(state.route.mins) + ')\n' +
        rows.map((r, i) => (i + 1) + '. ' + r.svc.name + ' (' + r.app.name + ') ~' + money(r.mid) + (r.bid ? ' offer' : '')).join('\n') +
        '\nEstimates - check the app for the final price.';
      copyText(txt).then(ok => toast(ok ? 'Summary copied - paste it in WhatsApp or anywhere.' : 'Could not copy.'));
    });

    $('#calForm').addEventListener('submit', saveCal);
    $('#settingsBtn').addEventListener('click', () => { renderSettings(); $('#setDlg').showModal(); });
    $('#aboutBtn').addEventListener('click', () => { renderAbout(); $('#aboutDlg').showModal(); });
    $('#setBody').addEventListener('click', onSettingsClick);
    $('#setBody').addEventListener('change', onSettingsChange);
    $$('dialog').forEach(d => {
      d.addEventListener('click', e => {
        if (e.target.closest('[data-close]')) d.close();
        else if (e.target === d) d.close(); // tap on the dark backdrop
      });
    });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') leftPage = true; });
  }

  /* opening apps */
  let leftPage = false;
  function onOpen(e, a) {
    const app = country().apps.find(x => x.id === a.dataset.open);
    const drop = placeText(state.to);
    copyText(drop).then(ok => { if (ok) toast('Drop-off copied: paste it in ' + esc(app.name) + "'s \"Where to?\" box."); });
    if (app.link === 'uber') return; // a normal web link: opens the app, or the Uber website if not installed
    leftPage = false;
    setTimeout(() => {
      if (!leftPage && document.visibilityState === 'visible') {
        toast(esc(app.name) + ' didn\'t open? <a href="' + esc(storeHref(state.cc, app)) + '" target="_blank" rel="noopener">Get the app</a>', 6000);
      }
    }, 1800);
  }
  function onStore(e, a) {
    const id = a.dataset.store;
    const C = country();
    const app = id.startsWith('x:') ? (C.extra || []).find(x => x.id === id.slice(2)) : C.apps.find(x => x.id === id);
    if (!app) return;
    copyText(placeText(state.to)).catch(() => {});
    if (isAndroid || storeLinks[state.cc + '/' + (id.startsWith('x:') ? id.slice(2) : app.id)]) return;
    // look up the exact App Store page first, then go there
    e.preventDefault();
    const go = url => { location.href = url; };
    appStoreInfo(state.cc, app).then(info => go(info ? info.url : storeHref(state.cc, app))).catch(() => go(storeHref(state.cc, app)));
  }

  /* ------------------------------------------------------------------ */
  /* Start                                                                */
  /* ------------------------------------------------------------------ */
  function start() {
    wire();
    state.cc = guessCountry();
    $('#country').value = state.cc;
    renderChips(); renderSaved(); renderRecent(); updateTzHint(); renderWelcome();
    showProvider();
    initGoogle();
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
  }

  // tiny test hook (used by the automated tests only)
  window.__fareScout = { state, calc: (...a) => calc(...a), tripContext, zonedToMs, partsInTz, money, buildRows, visibleRows };

  start();
})();
