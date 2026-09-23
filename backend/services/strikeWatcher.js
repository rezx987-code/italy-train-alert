// 이탈리아 교통부(MIT) 공식 파업 공고 RSS를 감시합니다.
// 출처: https://scioperi.mit.gov.it/mit2/public/scioperi (Osservatorio sui conflitti sindacali)
// 이 RSS는 "Ricerca Scioperi" 공식 데이터베이스와 동일한 내용을 실시간으로 반영합니다.
const fetch = require("node-fetch");
const xml2js = require("xml2js");
const { getState, saveState, getTrips } = require("./store");
const { notifyAll } = require("./push");

const RSS_URL = "http://scioperi.mit.gov.it/mit2/public/scioperi/rss";

// 제목은 "Data inizio: ... - Settore: ... - Rilevanza: ... - Regione: ..." 처럼
// " - " 로 구분된 "라벨: 값" 목록 형태입니다. split 기반으로 안전하게 분해합니다.
// (설명(description)까지 한 번에 정규식으로 훑으면 문장 중간의 하이픈 때문에
//  값이 뒤섞이는 문제가 있어, 구조화된 필드는 title에서만 추출합니다.
//  파싱에 실패해도 원문(raw)은 항상 그대로 사용자에게 보여줍니다.)
function parseTitleFields(title) {
  const fields = {};
  if (!title) return fields;
  const parts = title.split(/\s+-\s+/);
  for (const part of parts) {
    const m = part.match(/^\s*([^:：]+?)\s*[:：]\s*(.+?)\s*$/);
    if (m) fields[m[1].trim()] = m[2].trim();
  }
  return fields;
}

function extractField(text, label) {
  // 하위 호환 겸 description 등 자유 텍스트에서 "라벨: 값"을 찾을 때 사용.
  // 다음 " - " 또는 문자열 끝에서 멈춘다 (title 내부 필드 구분자 기준).
  const re = new RegExp(label + "\\s*[:：]\\s*(.+?)(?:\\s+-\\s+|$)", "i");
  const m = text.match(re);
  return m ? m[1].trim() : null;
}

function extractDates(text) {
  const matches = text.match(/\d{2}\/\d{2}\/\d{4}/g) || [];
  return matches.map((d) => {
    const [dd, mm, yyyy] = d.split("/");
    return `${yyyy}-${mm}-${dd}`; // YYYY-MM-DD
  });
}

function isRailRelevant(rawText) {
  const t = rawText.toLowerCase();
  return (
    t.includes("ferroviario") ||
    t.includes("ferrovia") ||
    t.includes("treno") ||
    t.includes("treni") ||
    t.includes("trasporti") // 전체 교통 총파업(제너럴 스트라이크)도 포함
  );
}

function mentionsOperator(rawText, operator) {
  const t = rawText.toLowerCase();
  if (operator === "italo") return t.includes("italo") || t.includes("ntv");
  if (operator === "trenitalia")
    return t.includes("trenitalia") || t.includes("fs ") || t.includes("ferrovie dello stato") || t.includes("rfi");
  return false;
}

// 여행 일정과 날짜가 겹치거나 인접(전후 1일)한지 확인 — 파업 여파(연쇄 지연)는
// 파업 당일이 아니어도 다음날 운행에 영향을 줄 수 있어 여유를 둡니다.
function overlapsTrip(strikeDates, tripDate) {
  if (strikeDates.length === 0) return false;
  const trip = new Date(tripDate + "T00:00:00Z").getTime();
  const oneDay = 24 * 60 * 60 * 1000;
  return strikeDates.some((d) => {
    const sd = new Date(d + "T00:00:00Z").getTime();
    return Math.abs(sd - trip) <= oneDay;
  });
}

async function fetchStrikes() {
  const res = await fetch(RSS_URL, { timeout: 15000 });
  if (!res.ok) throw new Error(`RSS 응답 오류: ${res.status}`);
  const xml = await res.text();
  const parsed = await xml2js.parseStringPromise(xml, { explicitArray: false, trim: true });

  const channel = parsed && parsed.rss && parsed.rss.channel;
  if (!channel || !channel.item) return [];
  const items = Array.isArray(channel.item) ? channel.item : [channel.item];

  return items.map((item) => {
    const title = typeof item.title === "string" ? item.title : "";
    const description = typeof item.description === "string" ? item.description : "";
    const rawText = `${title} ${description}`;
    const titleFields = parseTitleFields(title);
    return {
      guid: item.guid && item.guid._ ? item.guid._ : item.guid || item.link || title,
      title,
      description,
      link: item.link || "https://scioperi.mit.gov.it/mit2/public/scioperi",
      pubDate: item.pubDate || null,
      dates: extractDates(rawText),
      sector: titleFields["Settore"] || (isRailRelevant(rawText) ? "교통(추정)" : null),
      region: titleFields["Regione"] || null,
      isRailRelevant: isRailRelevant(rawText),
      mentionsItalo: mentionsOperator(rawText, "italo"),
      mentionsTrenitalia: mentionsOperator(rawText, "trenitalia"),
      raw: rawText.trim(),
    };
  });
}

async function check() {
  const trips = getTrips();
  if (trips.length === 0) {
    console.log("[strikeWatcher] 등록된 여행 일정이 없어 건너뜁니다.");
    return { relevant: [] };
  }

  let strikes = [];
  try {
    strikes = await fetchStrikes();
  } catch (err) {
    console.error("[strikeWatcher] RSS 조회 실패:", err.message);
    return { error: err.message, relevant: [] };
  }

  const railStrikes = strikes.filter((s) => s.isRailRelevant && s.dates.length > 0);

  const relevant = [];
  for (const trip of trips) {
    for (const strike of railStrikes) {
      if (overlapsTrip(strike.dates, trip.date)) {
        relevant.push({ trip, strike });
      }
    }
  }

  // 새로 발견된 파업만 알림 발송 (이미 알린 건 중복 발송 방지)
  const state = await getState();
  const seen = new Set(state.seenStrikeIds || []);
  const fresh = relevant.filter(({ strike }) => !seen.has(strike.guid));

  for (const { trip, strike } of fresh) {
    const operatorNote = strike.mentionsItalo
      ? "Italo 관련 언급이 포함되어 있습니다."
      : strike.mentionsTrenitalia
      ? "Trenitalia/RFI 관련 언급이 포함되어 있습니다. (Italo는 별도지만 인프라 영향을 받을 수 있습니다)"
      : "특정 회사 언급은 없으나 철도/교통 부문 파업입니다.";

    await notifyAll({
      title: `⚠️ ${trip.date} 여행에 영향 가능한 철도 파업 발표`,
      body: `${trip.originStationName}→${trip.destinationStationName} 구간(${trip.trainNumber}편) 근처 날짜에 파업이 공고되었습니다. ${operatorNote} 앱에서 원문을 확인하세요.`,
      tag: `strike-${strike.guid}`,
      url: "/#strikes",
    });
    seen.add(strike.guid);
  }

  state.seenStrikeIds = Array.from(seen);
  // 캐시: 프론트엔드가 /api/strikes 로 조회할 수 있도록 최신 관련 목록 저장
  state.cachedRelevantStrikes = relevant.map((r) => ({
    tripId: r.trip.id,
    ...r.strike,
  }));
  state.lastStrikeCheckAt = new Date().toISOString();
  await saveState(state);

  return { relevant, freshCount: fresh.length };
}

module.exports = {
  check,
  fetchStrikes,
  parseTitleFields,
  extractField,
  extractDates,
  isRailRelevant,
  mentionsOperator,
  overlapsTrip,
};
