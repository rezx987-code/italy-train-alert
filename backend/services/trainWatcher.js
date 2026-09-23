// 실시간 열차 지연/플랫폼 정보를 "best-effort"로 조회합니다.
//
// ⚠️ 중요한 한계 (README에도 명시):
// - ViaggiaTreno는 Trenitalia/RFI가 운영하는 "비공식" 데이터로, 공식 공개 API가 아닙니다.
// - Italo(NTV)는 이 시스템의 공식 지원 대상이 아닙니다. 다만 Italo 열차도 RFI가 관리하는
//   동일한 철도 인프라(선로)를 사용하기 때문에, 역 출/도착 게시판(partenze/arrivi)에는
//   함께 표시되는 경우가 있다고 알려져 있습니다 — 그러나 100% 보장되지 않습니다.
// - 따라서 이 서비스가 정보를 찾지 못하면 "확인 불가"로 처리하고, 항상 공식 채널
//   (Italo In Viaggio, 고객센터) 링크를 함께 제공합니다. 절대 추측값을 알림으로 보내지 않습니다.
const fetch = require("node-fetch");
const { getState, saveState, getTrips } = require("./store");
const { notifyAll } = require("./push");

const BASE = "http://www.viaggiatreno.it/infomobilita/resteasy/viaggiatreno";
const stationCodeCache = {};

function todayInItaly() {
  // 이탈리아 표준시(CET/CEST) 기준 날짜 문자열(YYYY-MM-DD)을 정확히 계산합니다.
  // 주의: `new Date(date.toLocaleString(..., {timeZone}))` 방식은 서버의 기본
  // 타임존에 따라 자정 근처에서 날짜가 하루 어긋나는 버그가 있어 사용하지 않습니다.
  // Intl.DateTimeFormat.formatToParts로 타임존 변환 없이 필드값만 직접 읽습니다.
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Rome",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const map = {};
  for (const p of parts) map[p.type] = p.value;
  return `${map.year}-${map.month}-${map.day}`;
}

async function findStationCode(italianName) {
  if (stationCodeCache[italianName]) return stationCodeCache[italianName];
  const url = `${BASE}/cercaStazione/${encodeURIComponent(italianName)}`;
  const res = await fetch(url, { timeout: 10000 });
  if (!res.ok) throw new Error(`cercaStazione 실패: ${res.status}`);
  const list = await res.json();
  if (!Array.isArray(list) || list.length === 0) throw new Error("역 코드 없음");
  const code = list[0].id;
  stationCodeCache[italianName] = code;
  return code;
}

function midnightTimestamp(dateStr) {
  // ViaggiaTreno는 "그 날 자정(이탈리아 현지)"의 epoch ms를 요구합니다.
  // 이탈리아는 서머타임(CEST, UTC+2)과 표준시(CET, UTC+1)를 계절에 따라 오가므로,
  // 서버의 기본 타임존에 의존하지 않고 Intl API로 그 날짜의 실제 오프셋을 계산합니다.
  const asUTCMidnight = new Date(dateStr + "T00:00:00Z").getTime();
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Rome",
    timeZoneName: "shortOffset",
  }).formatToParts(new Date(asUTCMidnight));
  const offsetPart = parts.find((p) => p.type === "timeZoneName");
  const match = offsetPart && offsetPart.value.match(/GMT([+-]\d+)/);
  const offsetHours = match ? parseInt(match[1], 10) : 1; // 실패 시 CET(+1) 가정
  return asUTCMidnight - offsetHours * 3600 * 1000;
}

async function fetchTrainStatus(segment) {
  const stationCode = await findStationCode(segment.originStationItalianName);
  const ts = midnightTimestamp(segment.date);
  const url = `${BASE}/andamentoTreno/${stationCode}/${segment.trainNumber}/${ts}`;
  const res = await fetch(url, { timeout: 10000 });

  if (res.status === 204) return { found: false, reason: "NO_DATA" };
  if (!res.ok) return { found: false, reason: `HTTP_${res.status}` };

  const data = await res.json();
  if (!data) return { found: false, reason: "EMPTY" };

  // 필드명은 비공식 API 문서 기준이며, 응답에 없을 수도 있어 모두 방어적으로 읽습니다.
  const delayMinutes = typeof data.ritardoPartenza === "number" ? data.ritardoPartenza : data.ritardo ?? null;
  const platform =
    data.binarioEffettivoPartenzaDescrizione ||
    data.binarioProgrammatoPartenzaDescrizione ||
    null;
  const cancelled = data.provvedimento === 1 || data.soppresso === true;
  const partiallyCancelled = data.provvedimento === 2;

  return {
    found: true,
    delayMinutes,
    platform,
    cancelled,
    partiallyCancelled,
    lastUpdateStation: data.stazioneUltimoRilevamento || null,
    raw: data,
  };
}

function hasChanged(prev, curr) {
  if (!prev) return true;
  if (curr.cancelled && !prev.cancelled) return true;
  if (curr.partiallyCancelled && !prev.partiallyCancelled) return true;
  if (curr.platform && curr.platform !== prev.platform) return true;
  if (typeof curr.delayMinutes === "number" && curr.delayMinutes !== prev.delayMinutes) {
    // 5분 미만 변동은 노이즈로 간주하고 알리지 않음
    if (prev.delayMinutes == null || Math.abs(curr.delayMinutes - prev.delayMinutes) >= 5) return true;
  }
  return false;
}

async function check() {
  const today = todayInItaly();
  const trips = getTrips().filter((t) => t.date === today);
  if (trips.length === 0) {
    return { skipped: true, reason: "오늘은 예정된 여행 구간이 없습니다." };
  }

  const state = await getState();
  state.lastTrainStatus = state.lastTrainStatus || {};

  for (const segment of trips) {
    let result;
    try {
      result = await fetchTrainStatus(segment);
    } catch (err) {
      console.error(`[trainWatcher] ${segment.id} 조회 실패:`, err.message);
      result = { found: false, reason: "FETCH_ERROR", error: err.message };
    }

    const prev = state.lastTrainStatus[segment.id];

    if (!result.found) {
      // 자동 조회 실패는 "조용히" 기록만 하고, 연속 실패가 누적되면 한 번만 안내 알림을 보냅니다.
      const failCount = ((prev && prev._failCount) || 0) + 1;
      state.lastTrainStatus[segment.id] = { ...(prev || {}), found: false, _failCount: failCount, checkedAt: new Date().toISOString() };
      if (failCount === 3 && (!prev || prev._notifiedFallback !== true)) {
        await notifyAll({
          title: `ℹ️ ${segment.trainNumber}편 자동 상태 확인 불가`,
          body: `자동 조회로는 확인되지 않습니다. Italo 공식 실시간 조회 페이지나 역 안내판에서 직접 확인해주세요.`,
          tag: `fallback-${segment.id}`,
          url: "/#hub",
        });
        state.lastTrainStatus[segment.id]._notifiedFallback = true;
      }
      continue;
    }

    if (hasChanged(prev, result)) {
      let body;
      if (result.cancelled) {
        body = `${segment.trainNumber}편이 운행 취소(soppresso)로 확인되었습니다. 대체편을 확인해주세요.`;
      } else if (result.partiallyCancelled) {
        body = `${segment.trainNumber}편이 부분 운행 취소로 확인되었습니다. 세부 구간을 확인해주세요.`;
      } else {
        const delayText =
          typeof result.delayMinutes === "number" && result.delayMinutes > 0
            ? `약 ${result.delayMinutes}분 지연`
            : "정시 운행 중";
        const platformText = result.platform ? `, 플랫폼 ${result.platform}` : "";
        body = `${segment.trainNumber}편: ${delayText}${platformText}`;
      }

      await notifyAll({
        title: `🚆 ${segment.originStationName}→${segment.destinationStationName} 열차 상태 변경`,
        body,
        tag: `train-${segment.id}`,
        url: "/#today",
      });
    }

    state.lastTrainStatus[segment.id] = {
      ...result,
      _failCount: 0,
      _notifiedFallback: false,
      checkedAt: new Date().toISOString(),
    };
  }

  await saveState(state);
  return { checked: trips.map((t) => t.id) };
}

module.exports = { check, fetchTrainStatus, todayInItaly };
