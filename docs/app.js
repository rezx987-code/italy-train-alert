/* 여행 환율계산기 — 위치 기반 현지 통화 자동 반영 */
(function () {
  "use strict";
  const { COUNTRY_CURRENCY, CURRENCY_FALLBACK, CURRENCY_FLAG, TZ_COUNTRY } = window.FX_DATA;
  const $ = (id) => document.getElementById(id);

  /* ---------- 저장소 ---------- */
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* 무시 */ } },
  };
  const S = Object.assign(
    { home: "KRW", foreign: "EUR", topIsForeign: true, auto: true, fee: 0, recents: [], lastCountry: null, loc: null, expr: "" },
    store.get("fx-state", {})
  );
  const save = () => store.set("fx-state", S);
  let R = store.get("fx-rates", null); // { rates, updated, fetched, source }

  /* ---------- 이름·국기 ---------- */
  let dnCur, dnReg, dnCurEn;
  try { dnCur = new Intl.DisplayNames(["ko"], { type: "currency" }); } catch (e) {}
  try { dnReg = new Intl.DisplayNames(["ko"], { type: "region" }); } catch (e) {}
  try { dnCurEn = new Intl.DisplayNames(["en"], { type: "currency" }); } catch (e) {}
  const curName = (c) => { try { return (dnCur && dnCur.of(c)) || c; } catch (e) { return c; } };
  const curNameEn = (c) => { try { return (dnCurEn && dnCurEn.of(c)) || ""; } catch (e) { return ""; } };
  const regName = (cc) => { try { return (dnReg && dnReg.of(cc)) || cc; } catch (e) { return cc; } };
  const flagOf = (cc) => (cc && cc.length === 2 ? String.fromCodePoint(...[...cc.toUpperCase()].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65)) : "💱");

  const COUNTRIES_BY_CUR = {};
  Object.entries(COUNTRY_CURRENCY).forEach(([cc, cur]) => { (COUNTRIES_BY_CUR[cur] = COUNTRIES_BY_CUR[cur] || []).push(cc); });
  const curFlag = (c) => {
    if (c in CURRENCY_FLAG) return CURRENCY_FLAG[c] ? flagOf(CURRENCY_FLAG[c]) : "💱";
    const list = COUNTRIES_BY_CUR[c];
    return list && list.length ? flagOf(list[0]) : "💱";
  };
  const digitsOf = (c) => {
    try { return new Intl.NumberFormat("en", { style: "currency", currency: c }).resolvedOptions().maximumFractionDigits; } catch (e) { return 2; }
  };
  const symbolOf = (c) => {
    try {
      const p = new Intl.NumberFormat("ko-KR", { style: "currency", currency: c, currencyDisplay: "narrowSymbol" }).formatToParts(0).find((x) => x.type === "currency");
      return p ? p.value : c;
    } catch (e) { return c; }
  };

  /* ---------- 숫자 포맷 ---------- */
  function fmt(v, code) {
    if (!isFinite(v)) return "—";
    const abs = Math.abs(v);
    if (abs !== 0 && abs < 1) return new Intl.NumberFormat("ko-KR", { maximumSignificantDigits: 4 }).format(v);
    const d = digitsOf(code);
    return new Intl.NumberFormat("ko-KR", { minimumFractionDigits: 0, maximumFractionDigits: abs >= 1e6 ? 0 : d }).format(v);
  }
  const fmtRate = (v) => new Intl.NumberFormat("ko-KR", { maximumSignificantDigits: 6 }).format(v);

  /* ---------- 환율 ---------- */
  const SOURCES = [
    {
      name: "ExchangeRate-API",
      url: "https://open.er-api.com/v6/latest/USD",
      parse: (j) => (j && j.result === "success" && j.rates ? { rates: j.rates, updated: j.time_last_update_unix * 1000 } : null),
    },
    {
      name: "Currency-API (jsDelivr)",
      url: "https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.json",
      parse: parseFawaz,
    },
    {
      name: "Currency-API (Cloudflare)",
      url: "https://latest.currency-api.pages.dev/v1/currencies/usd.json",
      parse: parseFawaz,
    },
  ];
  function parseFawaz(j) {
    if (!j || !j.usd) return null;
    const rates = {};
    Object.entries(j.usd).forEach(([k, v]) => { if (/^[a-z]{3}$/.test(k) && typeof v === "number" && v > 0) rates[k.toUpperCase()] = v; });
    return { rates, updated: Date.parse(j.date + "T00:00:00Z") || Date.now() };
  }

  async function fetchJSON(url, ms) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), ms || 9000);
    try {
      const r = await fetch(url, { signal: ctl.signal, cache: "no-store" });
      if (!r.ok) throw new Error("HTTP " + r.status);
      return await r.json();
    } finally { clearTimeout(t); }
  }

  let fetching = null;
  function refreshRates(manual) {
    if (fetching) return fetching;
    fetching = (async () => {
      for (const s of SOURCES) {
        try {
          const parsed = s.parse(await fetchJSON(s.url));
          if (parsed && parsed.rates && parsed.rates.USD) {
            R = { rates: parsed.rates, updated: parsed.updated, fetched: Date.now(), source: s.name };
            store.set("fx-rates", R);
            if (!R.rates[S.foreign]) S.foreign = resolveCur(S.foreign) || "USD";
            if (!R.rates[S.home]) S.home = resolveCur(S.home) || "KRW";
            save();
            rebuildCurrencies();
            if (S.loc) applyLocation(S.loc, false, true);
            render();
            if (manual) toast("최신 환율로 갱신했습니다");
            return true;
          }
        } catch (e) { /* 다음 제공처로 */ }
      }
      if (manual) toast(navigator.onLine ? "환율 서버에 연결할 수 없습니다" : "오프라인입니다 · 저장된 환율을 사용합니다");
      render();
      return false;
    })().finally(() => { fetching = null; });
    return fetching;
  }

  function resolveCur(c) {
    if (!R) return c;
    if (R.rates[c]) return c;
    for (const alt of CURRENCY_FALLBACK[c] || []) if (R.rates[alt]) return alt;
    return null;
  }
  const rate = (from, to) => (R && R.rates[from] && R.rates[to] ? R.rates[to] / R.rates[from] : NaN);

  let CURRENCIES = [];
  function rebuildCurrencies() {
    const known = new Set(Object.values(COUNTRY_CURRENCY));
    const codes = R ? Object.keys(R.rates) : [...known];
    CURRENCIES = codes
      .filter((c) => /^[A-Z]{3}$/.test(c))
      .filter((c) => known.has(c) || (c[0] !== "X" && curName(c) !== c))
      .map((c) => {
        const ccs = COUNTRIES_BY_CUR[c] || [];
        const countries = ccs.map(regName);
        return { code: c, name: curName(c), en: curNameEn(c), flag: curFlag(c), countries, search: [c, curName(c), curNameEn(c), ...countries, ...ccs].join(" ").toLowerCase() };
      })
      .sort((a, b) => a.name.localeCompare(b.name, "ko"));
  }

  /* ---------- 계산식 ---------- */
  const OPS = "+-*/";
  function evaluate(expr) {
    let e = expr.replace(/[+\-*/.]+$/, "");
    if (!e) return 0;
    const tok = e.match(/(\d*\.?\d+%?|\d+\.%?|[+\-*/])/g);
    if (!tok) return 0;
    let i = 0;
    const num = () => {
      let t = tok[i++];
      let neg = false;
      if (t === "-") { neg = true; t = tok[i++]; }
      if (t === undefined) return { v: 0, pct: false };
      const pct = t.endsWith("%");
      const v = parseFloat(t) || 0;
      return { v: neg ? -v : v, pct };
    };
    const term = () => {
      let f = num();
      let single = true;
      let v = f.pct ? f.v / 100 : f.v;
      const first = f;
      while (tok[i] === "*" || tok[i] === "/") {
        single = false;
        const op = tok[i++];
        const g = num();
        const gv = g.pct ? g.v / 100 : g.v;
        v = op === "*" ? v * gv : v / gv;
      }
      return { v, single, pct: single && first.pct, raw: first.v };
    };
    let acc = term().v;
    while (tok[i] === "+" || tok[i] === "-") {
      const op = tok[i++];
      const t = term();
      const tv = t.pct ? (acc * t.raw) / 100 : t.v;
      acc = op === "+" ? acc + tv : acc - tv;
    }
    return isFinite(acc) ? acc : NaN;
  }
  const hasOp = (e) => /[+*/%]|.-/.test(e);
  const lastNum = (e) => (e.match(/[\d.]*%?$/) || [""])[0];

  function press(k) {
    let e = S.expr;
    const last = e.slice(-1);
    if (k === "C") e = "";
    else if (k === "back") e = e.slice(0, -1);
    else if (k === "=") {
      const v = evaluate(e);
      e = isFinite(v) && v !== 0 ? String(+v.toFixed(8)) : "";
    } else if (OPS.includes(k)) {
      if (!e) { if (k === "-") e = "-"; }
      else if (OPS.includes(last)) e = e.length === 1 ? e : e.slice(0, -1) + k;
      else e = e.replace(/\.$/, "") + k;
    } else if (k === "%") {
      if (/\d$/.test(e)) e += "%";
    } else if (k === ".") {
      const n = lastNum(e);
      if (n.includes("%")) return;
      if (!n.includes(".")) e += n === "" ? "0." : ".";
    } else {
      // 숫자 / 00
      if (last === "%") return;
      const n = lastNum(e);
      if (k === "00" && (n === "" || n === "0")) k = "0";
      if (n === "0") e = e.slice(0, -1);
      e += k;
    }
    if (e.replace(/[^\d]/g, "").length > 15) return;
    S.expr = e;
    save();
    render();
  }

  function prettyExpr(e) {
    return e.replace(/(\d+)(\.\d*)?/g, (m, a, b) => Number(a).toLocaleString("ko-KR") + (b || "")).replace(/\*/g, " × ").replace(/\//g, " ÷ ").replace(/\+/g, " + ").replace(/(\d|%) ?-/g, "$1 − ");
  }

  /* ---------- 화면 ---------- */
  const topCur = () => (S.topIsForeign ? S.foreign : S.home);
  const botCur = () => (S.topIsForeign ? S.home : S.foreign);

  function sizeClass(el, text) {
    el.classList.toggle("small", text.length > 11 && text.length <= 15);
    el.classList.toggle("tiny", text.length > 15);
  }

  function render() {
    const tc = topCur(), bc = botCur();
    $("flagTop").textContent = curFlag(tc);
    $("codeTop").textContent = tc;
    $("nameTop").textContent = curName(tc);
    $("flagBottom").textContent = curFlag(bc);
    $("codeBottom").textContent = bc;
    $("nameBottom").textContent = curName(bc);

    const e = S.expr;
    const value = evaluate(e);
    let topText;
    if (!e) topText = "0";
    else if (hasOp(e)) topText = fmt(value, tc);
    else topText = prettyExpr(e);
    $("amountTop").textContent = topText;
    sizeClass($("amountTop"), topText);
    $("expr").textContent = e && hasOp(e) ? prettyExpr(e) : "";

    const r = rate(tc, bc);
    const out = value * r;
    const botText = isFinite(out) ? fmt(out, bc) : "—";
    $("amountBottom").textContent = botText;
    sizeClass($("amountBottom"), botText);

    const fee = +S.fee || 0;
    if (fee > 0 && isFinite(out) && value) {
      const adj = tc === S.foreign ? out * (1 + fee / 100) : out / (1 + fee / 100);
      $("feeLine").textContent = `수수료 ${fee}% 반영 시 ${symbolOf(bc)} ${fmt(adj, bc)}`;
    } else $("feeLine").textContent = "";

    if (isFinite(r)) {
      let n = digitsOf(tc) === 0 && r < 100 ? 100 : 1;
      while (r * n < 0.5 && n < 1e6) n *= 10;
      $("rateText").textContent = `${n.toLocaleString("ko-KR")} ${tc} = ${fmtRate(r * n)} ${bc}`;
      const d = new Date(R.updated);
      const age = Date.now() - R.updated;
      const meta = $("rateMeta");
      meta.textContent = `${d.getMonth() + 1}.${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")} 기준${navigator.onLine ? "" : " · 오프라인"}${age > 36 * 3600e3 ? " · 갱신 필요" : ""}`;
      meta.classList.toggle("stale", age > 36 * 3600e3 || !navigator.onLine);
    } else {
      $("rateText").textContent = R ? "이 통화의 환율 정보가 없습니다" : "환율 불러오는 중… (최초 1회 인터넷 필요)";
      $("rateMeta").textContent = "";
    }

    renderQuick(tc, bc, r);
    renderLoc();
    $("homeLabel").textContent = `${curName(S.home)} (${S.home})`;
    $("sourceLabel").textContent = R ? `${R.source} · ${new Date(R.fetched).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })} 수신` : "아직 수신된 환율 없음";
  }

  function nice(x) {
    if (!(x > 0)) return 0;
    const p = Math.pow(10, Math.floor(Math.log10(x)));
    const cands = [1, 2, 5, 10].map((m) => m * p);
    return cands.reduce((best, c) => (Math.abs(Math.log10(c / x)) < Math.abs(Math.log10(best / x)) ? c : best));
  }
  function renderQuick(tc, bc, r) {
    const box = $("quickList");
    box.innerHTML = "";
    if (!isFinite(r) || !R.rates[tc]) return;
    const perUsd = R.rates[tc];
    const amounts = [...new Set([1, 5, 10, 20, 50, 100, 200, 500].map((u) => nice(u * perUsd)))];
    const sym = symbolOf(bc);
    amounts.forEach((a) => {
      const b = document.createElement("button");
      b.className = "q";
      b.innerHTML = `<b>${a.toLocaleString("ko-KR")} ${tc}</b><span>${sym} ${fmt(a * r, bc)}</span>`;
      b.onclick = () => { S.expr = String(a); save(); render(); };
      box.appendChild(b);
    });
  }

  function renderLoc() {
    const el = $("locText");
    if (locBusy) { el.textContent = "현재 위치 확인 중…"; return; }
    if (!S.loc) { el.textContent = S.auto ? "탭하여 현재 위치 감지" : "자동 반영 꺼짐 · 탭하여 위치 감지"; return; }
    const { cc, city, method } = S.loc;
    let t = `${flagOf(cc)} ${regName(cc)}${city ? " · " + city : ""}`;
    if (method === "tz") t += " (시간대 추정)";
    if (!S.auto) t += " · 자동 꺼짐";
    el.textContent = t;
  }

  let toastTimer;
  function toast(msg) {
    const t = $("toast");
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.hidden = true), 3200);
  }

  /* ---------- 위치 ---------- */
  let locBusy = false;
  const getPos = (fresh) =>
    new Promise((res, rej) => {
      if (!navigator.geolocation) return rej({ code: -1 });
      navigator.geolocation.getCurrentPosition(res, rej, { enableHighAccuracy: false, timeout: 15000, maximumAge: fresh ? 0 : 5 * 60 * 1000 });
    });

  function distKm(a, b) {
    const rad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
    return 12742 * Math.asin(Math.sqrt(h));
  }

  async function reverseGeocode(lat, lon) {
    try {
      const j = await fetchJSON(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=ko`, 8000);
      if (j && j.countryCode) return { cc: j.countryCode.toUpperCase(), city: j.city || j.locality || j.principalSubdivision || "" };
    } catch (e) {}
    const j = await fetchJSON(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}&zoom=10&accept-language=ko`, 8000);
    const a = (j && j.address) || {};
    if (!a.country_code) throw new Error("no country");
    return { cc: a.country_code.toUpperCase(), city: a.city || a.town || a.village || a.county || a.state || "" };
  }

  function tzCountry() {
    try { return TZ_COUNTRY[Intl.DateTimeFormat().resolvedOptions().timeZone] || null; } catch (e) { return null; }
  }

  async function detectLocation(force) {
    if (locBusy) return;
    locBusy = true;
    $("locBtn").classList.add("busy");
    renderLoc();
    let loc = null, denied = false;
    try {
      const p = await getPos(force);
      const here = { lat: p.coords.latitude, lon: p.coords.longitude };
      const prev = S.loc;
      if (prev && prev.method === "gps" && prev.lat != null && distKm(prev, here) < 3) {
        loc = Object.assign({}, prev, { ts: Date.now() });
      } else {
        try {
          const g = await reverseGeocode(here.lat, here.lon);
          loc = { cc: g.cc, city: g.city, method: "gps", lat: here.lat, lon: here.lon, ts: Date.now() };
        } catch (e) { /* 오프라인 등 → 시간대 추정 */ }
      }
    } catch (err) {
      denied = err && err.code === 1;
    }
    if (!loc) {
      const cc = tzCountry();
      if (cc) loc = { cc, city: "", method: "tz", ts: Date.now() };
    }
    locBusy = false;
    $("locBtn").classList.remove("busy");
    if (loc) applyLocation(loc, force);
    else renderLoc();
    if (denied && force) toast("위치 권한이 꺼져 있어 휴대폰 시간대로 추정했습니다");
    else if (!loc && force) toast("현재 위치를 확인할 수 없습니다");
  }

  function applyLocation(loc, force, silent) {
    S.loc = loc;
    const raw = COUNTRY_CURRENCY[loc.cc];
    const cur = raw && resolveCur(raw);
    if (cur && (S.auto || force)) {
      if (cur === S.home) {
        if (force && !silent) toast(`${flagOf(loc.cc)} ${regName(loc.cc)} — 기준 통화와 같은 통화를 사용하는 지역입니다`);
        S.lastCountry = loc.cc;
      } else if (force || loc.cc !== S.lastCountry) {
        S.foreign = cur;
        S.topIsForeign = true;
        S.lastCountry = loc.cc;
        pushRecent(cur);
        if (!silent) toast(`📍 ${regName(loc.cc)} — ${curName(cur)}(${cur}) 자동 적용`);
      }
    }
    save();
    render();
  }

  function pushRecent(c) {
    S.recents = [c, ...S.recents.filter((x) => x !== c)].slice(0, 6);
  }

  /* ---------- 통화 선택 ---------- */
  let pickTarget = null; // 'foreign' | 'home'
  const POPULAR = ["USD", "EUR", "JPY", "CNY", "GBP", "THB", "VND", "TWD", "HKD", "SGD", "PHP", "AUD", "CHF", "CAD"];

  function openPicker(target) {
    pickTarget = target;
    $("pickerSearch").value = "";
    renderPicker("");
    openSheet("pickerSheet");
  }
  function itemEl(c, current) {
    const b = document.createElement("button");
    b.className = "p-item" + (c.code === current ? " on" : "");
    const sub = c.countries.length ? c.countries.slice(0, 4).join(", ") + (c.countries.length > 4 ? ` 외 ${c.countries.length - 4}곳` : "") : c.en;
    b.innerHTML = `<span class="flag">${c.flag}</span><span class="p-main"><b></b><small></small></span><span class="p-code">${c.code}</span>`;
    b.querySelector("b").textContent = c.name;
    b.querySelector("small").textContent = sub;
    b.onclick = () => pick(c.code);
    return b;
  }
  function renderPicker(q) {
    const box = $("pickerList");
    box.innerHTML = "";
    const current = pickTarget === "home" ? S.home : S.foreign;
    const byCode = Object.fromEntries(CURRENCIES.map((c) => [c.code, c]));
    const group = (title, list) => {
      list = list.filter(Boolean);
      if (!list.length) return;
      const h = document.createElement("div");
      h.className = "p-group";
      h.textContent = title;
      box.appendChild(h);
      list.forEach((c) => box.appendChild(itemEl(c, current)));
    };
    q = q.trim().toLowerCase();
    if (q) {
      const res = CURRENCIES.filter((c) => c.search.includes(q));
      res.sort((a, b) => (b.code.toLowerCase() === q) - (a.code.toLowerCase() === q));
      if (!res.length) box.innerHTML = '<div class="p-empty">검색 결과가 없습니다</div>';
      else group(`검색 결과 ${res.length}건`, res);
      return;
    }
    if (S.loc) {
      const lc = resolveCur(COUNTRY_CURRENCY[S.loc.cc]);
      if (lc) group(`📍 현재 위치 (${regName(S.loc.cc)})`, [byCode[lc]]);
    }
    group("최근 사용", S.recents.map((c) => byCode[c]));
    group("주요 여행 통화", POPULAR.map((c) => byCode[c]));
    group(`전체 통화 ${CURRENCIES.length}종 (가나다순)`, CURRENCIES);
  }
  function pick(code) {
    if (pickTarget === "home") {
      if (code === S.foreign) S.foreign = S.home;
      S.home = code;
    } else {
      if (code === S.home) S.home = S.foreign;
      S.foreign = code;
      pushRecent(code);
    }
    save();
    closeSheets();
    render();
  }

  /* ---------- 시트 ---------- */
  function openSheet(id) { $(id).hidden = false; }
  function closeSheets() { document.querySelectorAll(".sheet").forEach((s) => (s.hidden = true)); }
  document.querySelectorAll("[data-close]").forEach((el) => el.addEventListener("click", closeSheets));

  /* ---------- 이벤트 ---------- */
  $("pad").addEventListener("click", (ev) => {
    const b = ev.target.closest("button");
    if (b) { press(b.dataset.k); if (navigator.vibrate) navigator.vibrate(8); }
  });
  document.addEventListener("keydown", (ev) => {
    if (!$("pickerSheet").hidden || !$("settingsSheet").hidden) { if (ev.key === "Escape") closeSheets(); return; }
    const m = { Enter: "=", Backspace: "back", Escape: "C", Delete: "C" };
    const k = m[ev.key] || ev.key;
    if (/^[\d.+\-*/%=]$/.test(k) || ["back", "C", "="].includes(k)) { ev.preventDefault(); press(k); }
  });
  $("swapBtn").onclick = () => {
    const v = evaluate(S.expr);
    const out = v * rate(topCur(), botCur());
    S.topIsForeign = !S.topIsForeign;
    S.expr = isFinite(out) && out ? String(+out.toFixed(digitsOf(topCur()))) : "";
    save();
    render();
  };
  $("curTop").onclick = () => openPicker(S.topIsForeign ? "foreign" : "home");
  $("curBottom").onclick = () => openPicker(S.topIsForeign ? "home" : "foreign");
  $("pickerSearch").addEventListener("input", (e) => renderPicker(e.target.value));
  $("locBtn").onclick = () => detectLocation(true);
  $("settingsBtn").onclick = () => {
    $("autoToggle").checked = S.auto;
    $("feeInput").value = S.fee || "";
    render();
    openSheet("settingsSheet");
  };
  $("autoToggle").onchange = (e) => {
    S.auto = e.target.checked;
    save();
    if (S.auto) { S.lastCountry = null; detectLocation(false); }
    render();
  };
  $("feeInput").oninput = (e) => {
    const v = parseFloat(e.target.value);
    S.fee = isFinite(v) && v >= 0 && v <= 20 ? v : 0;
    save();
    render();
  };
  $("homeBtn").onclick = () => { closeSheets(); openPicker("home"); };
  $("refreshBtn").onclick = () => refreshRates(true);

  window.addEventListener("online", () => refreshRates(false));
  window.addEventListener("offline", render);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    if (!R || Date.now() - R.fetched > 3 * 3600e3) refreshRates(false);
    if (S.auto && (!S.loc || Date.now() - S.loc.ts > 20 * 60e3)) detectLocation(false);
  });

  /* ---------- 시작 ---------- */
  rebuildCurrencies();
  render();
  if (!R || Date.now() - R.fetched > 3 * 3600e3) refreshRates(false);
  if (S.auto) detectLocation(false);

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
  }
})();
