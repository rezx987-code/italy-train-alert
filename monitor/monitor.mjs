// 이탈리아 기차 즉시 알림 감시기 (GitHub Actions에서 5분마다 실행)
//
// 감시 항목
//  1) Italo 보장편 목록(PDF) 발표·갱신 → 내 열차의 보장 여부
//  2) 여행 당일 출발 3시간 전 ~ 도착 30분 후: 출발 플랫폼, 지연, 시각 변경, 취소 문구
// 알림은 ntfy(휴대폰 앱)로 보냅니다. 채널 이름은 저장소 Secret(NTFY_TOPIC)에만 둡니다.
//
// 데이터 출처 (비공식이지만 Italo 공식 사이트가 쓰는 엔드포인트)
//  - https://www.italotreno.com/it                      : 파업 공지·보장편 PDF 링크
//  - https://italoinviaggio.italotreno.com/api/RicercaStazioneService : 역 출발 게시판(플랫폼·지연)
//  - https://italoinviaggio.italotreno.com/api/RicercaTrenoService    : 열차 운행 상태(지연)
// Italo 서버는 짧은 간격의 연속 요청을 차단하므로 실행당 요청 수를 최소화하고, 실패는 조용히 재시도합니다.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const TRIPS = JSON.parse(fs.readFileSync(process.env.TRIPS_FILE || path.join(ROOT, "backend/data/trips.json"), "utf8"));
const STATE_FILE = process.env.STATE_FILE || path.join(ROOT, "monitor-state/state.json");
const TOPIC = process.env.NTFY_TOPIC || "";
const NTFY_TOKEN = process.env.NTFY_TOKEN || ""; // ntfy 계정 토큰: 공용 IP 일일 한도(429) 회피
const DRY_RUN = process.env.DRY_RUN === "1";
const NOW = process.env.NOW_OVERRIDE ? new Date(process.env.NOW_OVERRIDE) : new Date();
const UA = "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36";
const ITALO_HOME = "https://www.italotreno.com/it";
const ITALO_API = "https://italoinviaggio.italotreno.com/api";
const FAIL_NOTICE_AFTER = 4; // 연속 실패 n회(약 20분)면 1회 안내

const log = (...a) => console.log(new Date().toISOString(), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- 상태 ----------
function loadState() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, "utf8")); } catch { return {}; }
}
function saveState(s) {
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(s, null, 2) + "\n");
}

// ---------- 시간 (이탈리아 현지) ----------
function romeOffset(date) {
  try {
    const name = new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Rome", timeZoneName: "shortOffset" })
      .formatToParts(date).find((p) => p.type === "timeZoneName").value;
    const m = name.match(/GMT([+-])(\d+)/);
    if (m) return `${m[1]}${m[2].padStart(2, "0")}:00`;
  } catch {}
  return "+01:00";
}
const romeTime = (date, hhmm) => new Date(`${date}T${hhmm}:00${romeOffset(new Date(`${date}T12:00:00Z`))}`);
const ddmmyyyy = (date) => date.split("-").reverse().join("/");
const shortDate = (date) => `${+date.slice(5, 7)}/${+date.slice(8, 10)}`;

// ---------- 알림 ----------
async function notify({ title, message, priority = "high", tags = "train", click }) {
  if (DRY_RUN) { log(`[알림 DRY_RUN] ${title} | ${message}`); return true; }
  if (!TOPIC) { log(`[알림 미발송: NTFY_TOPIC 없음 — 다음 실행에서 재시도] ${title}`); return false; }
  // JSON 발송: 한글 제목을 헤더 인코딩 없이 보낼 수 있습니다.
  const body = JSON.stringify({
    topic: TOPIC,
    title,
    message,
    priority: { urgent: 5, high: 4, default: 3 }[priority] || 4,
    tags: tags.split(","),
    ...(click ? { click } : {}),
  });
  for (let i = 0; i < 3; i++) {
    try {
      const headers = { "Content-Type": "application/json", ...(NTFY_TOKEN ? { Authorization: `Bearer ${NTFY_TOKEN}` } : {}) };
      const r = await fetch("https://ntfy.sh/", { method: "POST", body, headers });
      if (r.ok) return true;
      log("ntfy 응답", r.status, r.status === 429 ? "(일일 한도 초과: NTFY_TOKEN 등록 필요)" : "");
    } catch (e) { log("ntfy 오류", e.message); }
    await sleep(2000 * (i + 1));
  }
  return false;
}

// ---------- HTTP ----------
async function get(url, { binary = false, referer } = {}) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 20000);
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { "User-Agent": UA, Accept: binary ? "application/pdf,*/*" : "*/*", ...(referer ? { Referer: referer } : {}) } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return binary ? Buffer.from(await r.arrayBuffer()) : await r.text();
  } finally { clearTimeout(t); }
}
const getJson = async (url) => {
  const txt = await get(url);
  if (!txt.trim().startsWith("{")) throw new Error("JSON 아님(차단 가능성)");
  return JSON.parse(txt);
};

function trackFailure(state, key, ok, onNotice) {
  state.failures = state.failures || {};
  if (ok) { state.failures[key] = { n: 0, noticed: false }; return; }
  const f = (state.failures[key] = state.failures[key] || { n: 0, noticed: false });
  f.n += 1;
  if (f.n >= FAIL_NOTICE_AFTER && !f.noticed) { f.noticed = true; return onNotice(); }
}

// ---------- 1) 보장편 목록 ----------
function pdfToText(buf) {
  const tmp = path.join(process.env.RUNNER_TEMP || "/tmp", `italo-${Date.now()}.pdf`);
  fs.writeFileSync(tmp, buf);
  try {
    return execFileSync("pdftotext", ["-layout", tmp, "-"], { encoding: "utf8" });
  } catch (e) {
    if (process.env.CI) { // GitHub 러너에 없으면 그때만 설치
      execFileSync("bash", ["-c", "sudo apt-get update -qq && sudo apt-get install -y -qq poppler-utils"], { stdio: "ignore" });
      return execFileSync("pdftotext", ["-layout", tmp, "-"], { encoding: "utf8" });
    }
    throw e;
  } finally { fs.rmSync(tmp, { force: true }); }
}

function lookupTrain(text, seg) {
  const line = text.split("\n").find((l) => l.includes(ddmmyyyy(seg.date)) && new RegExp(`\\b${seg.trainNumber}\\b`).test(l));
  if (!line) return { status: "NOT_LISTED", label: "목록에 없음(파업 시간 외 운행 또는 미기재)", line: "" };
  const note = line.replace(/^.*?\d{1,2}:\d{2}\s+\d{1,2}:\d{2}/, "").trim();
  if (/FUORI FASCIA/i.test(note)) return { status: "OUTSIDE", label: "파업 시간 외 운행(FUORI FASCIA)", line, note };
  if (/GARANTIT/i.test(note)) return { status: "GUARANTEED", label: `보장편(GARANTITO)${/ DA | A /i.test(note) ? " — " + note : ""}`, line, note };
  return { status: "NOT_GUARANTEED", label: "보장편 아님(GARANTITO 표시 없음 → 취소 가능)", line, note };
}

async function checkGuaranteed(state) {
  const now = NOW.getTime();
  const active = (TRIPS.advisories || []).filter((a) => new Date(a.end).getTime() > now);
  if (!active.length) return;
  const segs = TRIPS.segments.filter((s) => active.some((a) => {
    const dep = romeTime(s.date, s.scheduledDeparture).getTime();
    const arr = romeTime(s.date, s.scheduledArrival).getTime();
    return dep < new Date(a.end).getTime() && arr > new Date(a.start).getTime() && (!a.operators || a.operators.includes(s.operator));
  }));
  if (!segs.length) return;

  let home;
  try { home = await get(ITALO_HOME); trackFailure(state, "home", true); }
  catch (e) {
    log("Italo 홈 조회 실패:", e.message);
    return trackFailure(state, "home", false, () => notify({ title: "보장편 자동 확인 일시 불가", message: "Italo 홈페이지 조회가 계속 실패하고 있습니다. Italo 앱 또는 060708로 직접 확인해 주세요.", tags: "warning" }));
  }
  const links = [...new Set([...home.matchAll(/href="([^"]*lista[_-]?treni[_-]?garantit[^"]*)"/gi)].map((m) => m[1].replace(/&amp;/g, "&")))];
  if (!links.length) { log("보장편 목록 링크 없음(미발표)"); return; }

  state.guaranteed = state.guaranteed || {};
  for (const link of links) {
    const url = link.startsWith("http") ? link : new URL(link, ITALO_HOME).href;
    let buf;
    try {
      buf = await get(/\.pdf($|\?)/i.test(url) ? url : url + ".pdf", { binary: true, referer: ITALO_HOME });
      if (buf.subarray(0, 4).toString() !== "%PDF") throw new Error("PDF 아님");
    } catch (e) { log("PDF 다운로드 실패:", url, e.message); continue; }
    const hash = crypto.createHash("sha256").update(buf).digest("hex").slice(0, 16);
    if (segs.every((s) => state.guaranteed[s.id] && state.guaranteed[s.id].hash === hash)) { log("보장편 목록 변경 없음", hash); continue; }
    const text = pdfToText(buf);
    for (const seg of segs) {
      const r = lookupTrain(text, seg);
      const prev = state.guaranteed[seg.id];
      log(`보장편 ${seg.trainNumber} ${seg.date}: ${r.status} (${hash})`);
      if (prev && prev.status === r.status && prev.hash === hash) continue;
      if (prev && prev.status === r.status) { state.guaranteed[seg.id] = { ...prev, hash, checkedAt: NOW.toISOString() }; continue; }
      const good = r.status === "GUARANTEED" || r.status === "OUTSIDE";
      const sent = await notify({
        title: `${good ? "✅" : "🚨"} ${shortDate(seg.date)} ${seg.trainNumber}편 ${good ? "운행 보장" : "보장편 아님"}${prev ? " (목록 갱신)" : ""}`,
        message: `${seg.originStationName}→${seg.destinationStationName} ${seg.scheduledDeparture} 출발: ${r.label}.${good ? "" : " 대체편 확인 또는 Italo 060708 문의를 권장합니다."} [Italo 공식 보장편 목록 기준]`,
        priority: good ? "high" : "urgent",
        tags: good ? "white_check_mark" : "rotating_light",
        click: url,
      });
      if (sent) state.guaranteed[seg.id] = { status: r.status, hash, url, checkedAt: NOW.toISOString() };
    }
  }
}

// ---------- 2) 당일 실시간 상태 ----------
const CANCEL_RE = /soppress|cancellat|annullat|limitat|non effettua/i;

async function checkLive(state) {
  const now = NOW.getTime();
  const live = TRIPS.segments.filter((s) => s.operator === "italo" && s.originItaloCode).filter((s) => {
    const dep = romeTime(s.date, s.scheduledDeparture).getTime();
    const arr = romeTime(s.date, s.scheduledArrival).getTime();
    return now >= dep - 3 * 3600e3 && now <= arr + 30 * 60e3;
  });
  state.live = state.live || {};
  for (const seg of live) {
    const prev = state.live[seg.id] || {};
    const cur = { checkedAt: NOW.toISOString() };
    let ok = false;

    // (a) 출발역 게시판: 플랫폼·지연·변경 시각·안내 문구
    try {
      const board = await getJson(`${ITALO_API}/RicercaStazioneService?&CodiceStazione=${seg.originItaloCode}`);
      const row = (board.ListaTreniPartenza || []).find((x) => String(x.Numero) === String(seg.trainNumber));
      ok = true;
      if (row) {
        cur.onBoard = true;
        cur.platform = (row.Binario || "").trim() || null;
        cur.delay = typeof row.Ritardo === "number" ? row.Ritardo : null;
        cur.newTime = row.NuovoOrario || null;
        cur.info = [row.Informazioni, row.Descrizione].filter(Boolean).join(" ").trim();
        cur.cancelled = CANCEL_RE.test(cur.info);
      } else cur.onBoard = false;
    } catch (e) { log(`게시판 조회 실패 ${seg.originItaloCode}:`, e.message); }

    await sleep(4000); // Italo 차단 회피

    // (b) 열차 운행 상태(운행 중일 때만 데이터 있음)
    try {
      const tr = await getJson(`${ITALO_API}/RicercaTrenoService?&TrainNumber=${seg.trainNumber}`);
      ok = true;
      if (!tr.IsEmpty && tr.TrainSchedule) {
        const d = tr.TrainSchedule.Distruption || {};
        if (typeof d.DelayAmount === "number" && cur.delay == null) cur.delay = d.DelayAmount;
        cur.running = true;
        if (d.Warning) cur.warning = true;
      }
    } catch (e) { log(`열차 조회 실패 ${seg.trainNumber}:`, e.message); }

    const label = `${shortDate(seg.date)} ${seg.trainNumber}편 ${seg.originStationName}→${seg.destinationStationName}`;
    if (!ok) {
      trackFailure(state, `live-${seg.id}`, false, () => notify({ title: `ℹ️ ${seg.trainNumber}편 자동 조회 일시 불가`, message: `${label}: Italo 실시간 조회가 계속 실패합니다. Italo 앱·역 안내판을 직접 확인해 주세요.`, tags: "warning" }));
      continue;
    }
    trackFailure(state, `live-${seg.id}`, true);

    const msgs = [];
    let urgent = false;
    if (!prev.started) msgs.push(`감시 시작 — 현재 ${cur.onBoard ? `${cur.delay ? cur.delay + "분 지연" : "정시"}, 플랫폼 ${cur.platform || "미배정"}` : "출발 게시판 표시 전(보통 출발 1시간 전부터 표시)"}`);
    if (cur.cancelled && !prev.cancelled) { msgs.push(`⚠️ 취소/운행 제한 안내 감지: "${cur.info}"`); urgent = true; }
    if (cur.platform && cur.platform !== prev.platform) msgs.push(prev.platform ? `플랫폼 변경: ${prev.platform} → ${cur.platform}번` : `플랫폼 배정: ${cur.platform}번`), (urgent = urgent || !!prev.platform);
    if (typeof cur.delay === "number" && (prev.delay == null ? cur.delay >= 5 : Math.abs(cur.delay - prev.delay) >= 5)) msgs.push(cur.delay > 0 ? `지연 ${cur.delay}분${cur.newTime ? ` (예상 출발 ${cur.newTime})` : ""}` : "지연 해소 — 정시 운행");
    else if (cur.newTime && prev.newTime && cur.newTime !== prev.newTime && cur.newTime !== seg.scheduledDeparture) msgs.push(`예상 출발 시각 변경: ${cur.newTime}`);
    // 출발 30분 전까지 게시판에 없으면 1회 안내 (취소로 단정하지 않음)
    const dep = romeTime(seg.date, seg.scheduledDeparture).getTime();
    if (cur.onBoard === false && now >= dep - 30 * 60e3 && now <= dep + 15 * 60e3 && !prev.missingNoticed) {
      msgs.push("출발 30분 전인데 Italo 출발 게시판에 열차가 보이지 않습니다. 취소 여부를 Italo 앱·역 안내판으로 확인하세요.");
      cur.missingNoticed = true;
      urgent = true;
    }

    if (msgs.length) {
      const sent = await notify({
        title: `${urgent ? "🚨" : "🚆"} ${label}`,
        message: msgs.join(" / "),
        priority: urgent ? "urgent" : "high",
        tags: urgent ? "rotating_light" : "train",
        click: "https://italoinviaggio.italotreno.com/it",
      });
      if (!sent) continue; // 다음 실행에서 다시 시도
    }
    state.live[seg.id] = { ...prev, ...cur, started: true, missingNoticed: prev.missingNoticed || cur.missingNoticed || false };
  }
}

// ---------- 실행 ----------
const state = loadState();
const before = JSON.stringify(state);
try {
  await checkGuaranteed(state);
  await checkLive(state);
} finally {
  saveState(state);
  log("완료", JSON.stringify(state) === before ? "(변경 없음)" : "(상태 갱신)");
}
