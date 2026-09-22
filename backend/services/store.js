// 아주 단순한 파일 기반 저장소.
// 소규모 개인용 앱이므로 DB 없이 JSON 파일 읽기/쓰기로 충분합니다.
const fs = require("fs");
const path = require("path");

const STATE_PATH = path.join(__dirname, "..", "data", "state.json");
const TRIPS_PATH = path.join(__dirname, "..", "data", "trips.json");

function readJson(filePath, fallback) {
  try {
    const raw = fs.readFileSync(filePath, "utf-8");
    return JSON.parse(raw);
  } catch (err) {
    console.error(`[store] ${filePath} 읽기 실패, 기본값 사용:`, err.message);
    return fallback;
  }
}

function writeJson(filePath, data) {
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), "utf-8");
}

function getState() {
  return readJson(STATE_PATH, { subscriptions: [], seenStrikeIds: [], lastTrainStatus: {} });
}

function saveState(state) {
  writeJson(STATE_PATH, state);
}

function getTrips() {
  const data = readJson(TRIPS_PATH, { segments: [] });
  return Array.isArray(data.segments) ? data.segments : [];
}

module.exports = { getState, saveState, getTrips };
