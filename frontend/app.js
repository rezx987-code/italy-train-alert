// 이탈리아 기차 알리미 — 프론트엔드 로직 (프레임워크 없이 순수 JS)

const $ = (sel) => document.querySelector(sel);

function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = atob(base64);
  return Uint8Array.from([...rawData].map((c) => c.charCodeAt(0)));
}

async function api(path, opts) {
  const res = await fetch(path, opts);
  if (!res.ok) throw new Error(`${path} 요청 실패 (${res.status})`);
  return res.json();
}

// ---- 서비스워커 & 푸시 구독 ----
async function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return null;
  try {
    return await navigator.serviceWorker.register("/service-worker.js");
  } catch (err) {
    console.error("서비스워커 등록 실패:", err);
    return null;
  }
}

async function updateNotifyUI() {
  const statusEl = $("#notify-status");
  const btn = $("#notify-btn");

  if (!("Notification" in window) || !("PushManager" in window)) {
    statusEl.textContent = "이 브라우저는 푸시 알림을 지원하지 않습니다. Android에서는 Chrome 사용을 권장합니다.";
    btn.disabled = true;
    return;
  }

  const permission = Notification.permission;
  if (permission === "granted") {
    statusEl.textContent = "✅ 알림이 켜져 있습니다.";
    btn.textContent = "알림 끄기";
  } else if (permission === "denied") {
    statusEl.textContent = "⛔ 알림이 차단되어 있습니다. 브라우저 설정에서 허용해주세요.";
    btn.disabled = true;
  } else {
    statusEl.textContent = "알림을 켜면 파업·지연·플랫폼 변경 소식을 바로 받을 수 있어요.";
    btn.textContent = "알림 켜기";
  }
}

async function subscribeToPush(registration) {
  const { key } = await api("/api/vapid-public-key");
  if (!key) {
    alert("서버에 VAPID 키가 설정되어 있지 않습니다. .env 파일을 확인해주세요.");
    return;
  }
  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(key),
  });
  await api("/api/subscribe", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(subscription),
  });
}

async function handleNotifyClick(registration) {
  if (Notification.permission === "granted") {
    // 이미 켜져 있으면 안내만 (완전한 구독 해제는 OS 설정에서 앱 알림을 끄는 것을 권장)
    alert("알림을 끄려면 기기/브라우저의 알림 설정에서 이 사이트의 알림을 꺼주세요.");
    return;
  }
  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    updateNotifyUI();
    return;
  }
  try {
    await subscribeToPush(registration);
    updateNotifyUI();
    alert("알림이 켜졌습니다! 파업·지연 소식이 오면 바로 알려드릴게요.");
  } catch (err) {
    console.error(err);
    alert("알림 구독 중 오류가 발생했습니다: " + err.message);
  }
}

// ---- 확인된 파업 공지(advisories) ----
const esc = (v) => String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const safeUrl = (u) => (/^(https:\/\/|tel:)/.test(u || "") ? u : "#");

// 이탈리아 현지 날짜·시각 → 실제 시각
function romeTime(date, hhmm) {
  let offset = "+01:00";
  try {
    const name = new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Rome", timeZoneName: "shortOffset" })
      .formatToParts(new Date(`${date}T${hhmm}:00Z`))
      .find((p) => p.type === "timeZoneName").value;
    const m = name.match(/GMT([+-])(\d+)/);
    if (m) offset = `${m[1]}${m[2].padStart(2, "0")}:00`;
  } catch (e) {}
  return new Date(`${date}T${hhmm}:00${offset}`);
}

function affectedSegments(adv, segments) {
  const start = new Date(adv.start).getTime();
  const end = new Date(adv.end).getTime();
  const ops = adv.operators || [];
  return segments.filter((s) => {
    if (ops.length && !ops.includes(s.operator)) return false;
    if ((adv.guaranteedTrains || []).includes(String(s.trainNumber))) return false; // 보장편은 제외
    const dep = romeTime(s.date, s.scheduledDeparture).getTime();
    const arr = romeTime(s.date, s.scheduledArrival || s.scheduledDeparture).getTime();
    return dep < end && arr > start;
  });
}

const fmtRome = (iso) =>
  new Date(iso).toLocaleString("ko-KR", { timeZone: "Europe/Rome", month: "numeric", day: "numeric", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false });

function renderAdvisories(advisories, segments) {
  const box = $("#advisories");
  const now = Date.now();
  const active = (advisories || [])
    .filter((a) => new Date(a.end).getTime() > now)
    .map((a) => ({ a, hit: affectedSegments(a, segments) }))
    .filter((x) => x.hit.length);
  const bySegment = new Map();
  (advisories || [])
    .filter((a) => new Date(a.end).getTime() > now)
    .forEach((a) => segments.forEach((s) => {
      if ((a.guaranteedTrains || []).includes(String(s.trainNumber))) bySegment.set(s.id, { ...a, _guaranteed: true });
    }));
  if (!active.length) { box.hidden = true; box.innerHTML = ""; return bySegment; }

  box.innerHTML = active
    .map(({ a, hit }) => {
      hit.forEach((s) => bySegment.set(s.id, a));
      return `
      <div class="advisory">
        <div class="advisory-head">🔴 ${esc(a.title)}</div>
        <div class="advisory-window">파업 시간(현지): ${esc(fmtRome(a.start))} ~ ${esc(fmtRome(a.end))}</div>
        <div class="advisory-hit">
          <b>영향받는 내 일정</b>
          ${hit.map((s) => `<div>· ${esc(s.date)} ${esc(s.originStationName)} → ${esc(s.destinationStationName)} (${s.operator === "italo" ? "Italo" : "Trenitalia"} ${esc(s.trainNumber)}편 ${esc(s.scheduledDeparture)})</div>`).join("")}
        </div>
        <p class="advisory-text">${esc(a.summary)}</p>
        <div class="advisory-guarantee"><b>보장편 현황</b><br/>${esc(a.guaranteedStatus)}</div>
        <ol class="advisory-actions">${(a.actions || []).map((t) => `<li>${esc(t)}</li>`).join("")}</ol>
        <div class="advisory-links">${(a.links || []).map((l) => `<a href="${esc(safeUrl(l.url))}" target="_blank" rel="noopener">${esc(l.label)}</a>`).join("")}</div>
        <div class="advisory-updated">정보 기준일: ${esc(a.updatedAt || "-")}</div>
      </div>`;
    })
    .join("");
  box.hidden = false;
  return bySegment;
}

// ---- 여행 일정 렌더링 ----
function dDayLabel(dateStr) {
  const today = new Date();
  const todayMid = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const target = new Date(dateStr + "T00:00:00");
  const diff = Math.round((target - todayMid) / 86400000);
  if (diff === 0) return "D-DAY";
  if (diff > 0) return `D-${diff}`;
  return `종료됨 (D+${Math.abs(diff)})`;
}

function renderTrips(segments, strikeBySegment) {
  strikeBySegment = strikeBySegment || new Map();
  const list = $("#trips-list");
  if (!segments.length) {
    list.innerHTML = '<p class="muted">등록된 여행 일정이 없습니다.</p>';
    return;
  }
  list.innerHTML = segments
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((s) => {
      const operatorLabel = s.operator === "italo" ? "Italo" : "Trenitalia";
      return `
      <div class="trip-card">
        <div class="trip-route">${s.originStationName} → ${s.destinationStationName}</div>
        <div class="trip-meta">
          ${s.date} · ${s.scheduledDeparture}~${s.scheduledArrival} · ${operatorLabel} ${s.trainNumber}편<br/>
          좌석: ${s.seatClass || "-"} · 인원: ${s.passengers || "-"}명${s.ticketCode ? ` · 티켓코드: ${s.ticketCode}` : ""}
        </div>
        <div class="trip-badges">
          <span class="badge">${dDayLabel(s.date)}</span>
          ${strikeBySegment.has(s.id) ? (strikeBySegment.get(s.id)._guaranteed ? '<span class="badge ok">✅ 파업 중 운행 보장편</span>' : '<span class="badge warn">⚠️ 파업 시간대 · 보장편 아님</span>') : ""}
          ${s.bookingRef && /예비 예약/.test(s.bookingRef) ? '<span class="badge">예비 예약</span>' : ""}
        </div>
      </div>`;
    })
    .join("");
}

// ---- 오늘의 열차 상태 ----
function renderToday(segments, statusData) {
  const today = statusData.today;
  const todaySegments = segments.filter((s) => s.date === today);
  const card = $("#today-card");
  const content = $("#today-content");

  if (todaySegments.length === 0) {
    card.hidden = true;
    return;
  }
  card.hidden = false;

  content.innerHTML = todaySegments
    .map((s) => {
      const st = (statusData.lastTrainStatus || {})[s.id];
      if (!st || st.found === false) {
        return `
        <div class="today-status">
          <div>
            <div class="trip-route">${s.trainNumber}편 (${s.originStationName}→${s.destinationStationName})</div>
            <div class="muted">자동 확인 불가 — 아래 실시간 확인 허브를 이용해주세요.</div>
          </div>
        </div>`;
      }
      const delay = typeof st.delayMinutes === "number" ? st.delayMinutes : 0;
      const badgeClass = st.cancelled ? "warn" : delay >= 10 ? "warn" : "ok";
      const delayText = st.cancelled ? "운행 취소" : delay > 0 ? `${delay}분 지연` : "정시 운행";
      return `
      <div class="today-status">
        <div>
          <div class="trip-route">${s.trainNumber}편 (${s.originStationName}→${s.destinationStationName})</div>
          <div class="muted">플랫폼: ${st.platform || "정보 없음"} · 갱신: ${st.checkedAt ? new Date(st.checkedAt).toLocaleTimeString("ko-KR") : "-"}</div>
        </div>
        <div>
          <span class="badge ${badgeClass}">${delayText}</span>
        </div>
      </div>`;
    })
    .join("");
}

// ---- 파업 알림 렌더링 ----
function renderStrikes(data) {
  const list = $("#strikes-list");
  const updated = $("#strikes-updated");
  updated.textContent = data.lastCheckedAt
    ? `마지막 확인: ${new Date(data.lastCheckedAt).toLocaleString("ko-KR")}`
    : "아직 확인 전입니다.";

  if (!data.relevant || data.relevant.length === 0) {
    list.innerHTML = '<p class="muted">확인된 관련 파업이 없습니다. (좋은 소식입니다!)</p>';
    return;
  }

  list.innerHTML = data.relevant
    .map((s) => {
      const opTag = s.mentionsItalo ? "Italo 언급" : s.mentionsTrenitalia ? "Trenitalia/RFI 언급" : "회사 미상";
      return `
      <div class="strike-item">
        <div class="strike-summary">${s.dates.join(", ") || "날짜 미상"} · ${s.sector || "철도/교통"} ${s.region ? "· " + s.region : ""} (${opTag})</div>
        <div class="strike-raw">${(s.raw || "").slice(0, 300)}</div>
      </div>`;
    })
    .join("");
}

// ---- 초기화 ----
async function init() {
  const registration = await registerServiceWorker();
  updateNotifyUI();

  $("#notify-btn").addEventListener("click", () => handleNotifyClick(registration));
  $("#test-notify-btn").addEventListener("click", async () => {
    const btn = $("#test-notify-btn");
    btn.disabled = true;
    btn.textContent = "보내는 중...";
    try {
      await api("/api/test-notification", { method: "POST" });
      alert("테스트 알림을 발송했습니다. 몇 초 안에 폰으로 알림이 도착하는지 확인해주세요. (화면이 꺼져 있거나 앱을 완전히 닫아둔 상태에서 확인하는 것이 가장 정확합니다)");
    } catch (err) {
      alert("테스트 알림 발송에 실패했습니다: " + err.message);
    }
    btn.disabled = false;
    btn.textContent = "🔔 테스트 알림 보내보기";
  });
  $("#refresh-btn").addEventListener("click", async () => {
    const btn = $("#refresh-btn");
    btn.disabled = true;
    btn.textContent = "확인 중...";
    try {
      await api("/api/check-now", { method: "POST" });
    } catch (err) {
      console.error(err);
    }
    await loadData();
    btn.disabled = false;
    btn.textContent = "지금 새로고침";
  });

  await loadData();
}

async function loadData() {
  try {
    const [{ segments, advisories }, statusData, strikeData] = await Promise.all([
      api("/api/trips"),
      api("/api/status"),
      api("/api/strikes"),
    ]);
    const strikeBySegment = renderAdvisories(advisories, segments);
    renderTrips(segments, strikeBySegment);
    renderToday(segments, statusData);
    renderStrikes(strikeData);
    renderStorageStatus(statusData);
  } catch (err) {
    console.error("데이터 로드 실패:", err);
  }
}

function renderStorageStatus(statusData) {
  const el = $("#storage-status");
  if (!el) return;
  if (statusData.persistentStorage) {
    el.textContent = "✅ 알림 구독 정보가 영구 저장소에 안전하게 보관되고 있습니다.";
  } else {
    el.textContent =
      "⚠️ 영구 저장소가 설정되지 않았습니다. 서버가 재시작되면 알림 구독이 초기화될 수 있습니다. (README 4장 참고)";
  }
}

init();
