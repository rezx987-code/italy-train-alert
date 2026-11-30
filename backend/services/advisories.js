// 확인된 파업 공지(trips.json의 advisories)를 여행 일정과 대조해,
// 일정에 영향을 주는 공지는 서버 시작 시 1회 푸시 알림으로 보냅니다.
// (공식 RSS 자동 감시가 실패하거나 서버가 휴면 중이었던 경우를 보완)
const { getState, saveState, getTrips, getAdvisories } = require("./store");
const { notifyAll } = require("./push");

// 이탈리아 현지 날짜·시각(HH:mm) → 실제 시각(Date)
function romeTime(date, hhmm) {
  const guess = new Date(`${date}T${hhmm}:00Z`);
  let offset = "+01:00";
  try {
    const name = new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Rome", timeZoneName: "shortOffset" })
      .formatToParts(guess)
      .find((p) => p.type === "timeZoneName").value; // 예: "GMT+1"
    const m = name.match(/GMT([+-])(\d+)/);
    if (m) offset = `${m[1]}${m[2].padStart(2, "0")}:00`;
  } catch (e) { /* 기본값 사용 */ }
  return new Date(`${date}T${hhmm}:00${offset}`);
}

function affectedSegments(advisory, segments) {
  const start = new Date(advisory.start).getTime();
  const end = new Date(advisory.end).getTime();
  const ops = advisory.operators || [];
  return segments.filter((s) => {
    if (ops.length && !ops.includes(s.operator)) return false;
    if ((advisory.guaranteedTrains || []).includes(String(s.trainNumber))) return false; // 보장편은 제외
    const dep = romeTime(s.date, s.scheduledDeparture).getTime();
    const arr = romeTime(s.date, s.scheduledArrival || s.scheduledDeparture).getTime();
    return dep < end && arr > start; // 운행 시간이 파업 시간과 겹치면 영향
  });
}

async function notifyNew() {
  const list = getAdvisories();
  if (!list.length) return;
  const segments = getTrips();
  const state = await getState();
  // 구독자가 없으면 보내지 않고 "발송 완료"로 기록하지도 않음 → 알림을 켠 뒤 다음 확인 때 발송
  if (!state.subscriptions || state.subscriptions.length === 0) return;
  const seen = new Set(state.seenAdvisoryIds || []);
  const now = Date.now();
  const sent = [];

  for (const adv of list) {
    if (seen.has(adv.id) || new Date(adv.end).getTime() < now) continue;
    const hit = affectedSegments(adv, segments);
    if (!hit.length) continue;
    const trains = hit.map((s) => `${s.date.slice(5).replace("-", "/")} ${s.originStationName}→${s.destinationStationName} ${s.trainNumber}편`).join(", ");
    await notifyAll({
      title: `🔴 ${adv.title}`,
      body: `${trains}이(가) 파업 시간대에 포함됩니다. 보장편 여부 미확정 — 앱에서 대응 방법을 확인하세요.`,
      tag: `advisory-${adv.id}`,
      url: "/#advisories",
    });
    sent.push(adv.id);
  }

  if (sent.length) {
    const latest = await getState(); // notifyAll이 구독 목록을 갱신했을 수 있어 다시 읽음
    latest.seenAdvisoryIds = [...new Set([...(latest.seenAdvisoryIds || []), ...sent])];
    await saveState(latest);
  }
}

module.exports = { notifyNew, affectedSegments, romeTime };
