// 저장소 모듈.
//
// ⚠️ 중요: Render 무료 플랜은 "휴면 후 재시작(15분 무활동)" 또는 "재배포"가 일어날 때마다
// 로컬 파일에 쓴 내용을 전부 잃어버립니다 (Render 공식 문서 기준). 그래서 구독 정보처럼
// 계속 남아있어야 하는 데이터를 로컬 파일에만 저장하면, 몇 분마다 조용히 사라질 수 있습니다.
//
// 이 문제를 해결하기 위해 아래 순서로 영구 저장소를 사용합니다 (둘 다 무료):
//   1순위) Firebase(Google) Firestore — FIREBASE_SERVICE_ACCOUNT_JSON 환경변수가 있으면 사용
//   2순위) Upstash(Redis) — UPSTASH_REDIS_REST_URL / TOKEN 환경변수가 있으면 사용
//   둘 다 없으면) 로컬 파일 (Render 무료 배포에서는 비영구적임을 로그로 경고)
const fs = require("fs");
const path = require("path");
const fetch = require("node-fetch");

const STATE_PATH = path.join(__dirname, "..", "data", "state.json");
const TRIPS_PATH = path.join(__dirname, "..", "data", "trips.json");

const DEFAULT_STATE = { subscriptions: [], seenStrikeIds: [], lastTrainStatus: {} };

// ---- Firebase Firestore (구글 계정 기반, 1순위) ----
let firestoreDb = null;
if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
  try {
    const admin = require("firebase-admin");
    const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
    if (!admin.apps.length) {
      admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
    }
    firestoreDb = admin.firestore();
  } catch (err) {
    console.error("[store] Firebase 초기화 실패, 다른 저장소로 폴백합니다:", err.message);
  }
}
const usingFirebase = Boolean(firestoreDb);

// ---- Upstash Redis (2순위) ----
const UPSTASH_URL = process.env.UPSTASH_REDIS_REST_URL;
const UPSTASH_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;
const usingUpstash = !usingFirebase && Boolean(UPSTASH_URL && UPSTASH_TOKEN);

const usingPersistentStorage = usingFirebase || usingUpstash;

if (!usingPersistentStorage) {
  console.warn(
    "[store] ⚠️ 영구 저장소(Firebase 또는 Upstash)가 설정되지 않았습니다. " +
      "로컬 파일에 저장하는데, Render 무료 플랜에서는 재시작·재배포 시 이 데이터가 사라집니다. " +
      "README의 '영구 저장소 설정' 안내를 참고해주세요."
  );
} else {
  console.log(`[store] 영구 저장소 사용 중: ${usingFirebase ? "Firebase" : "Upstash"}`);
}

function readJsonSync(filePath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf-8"));
  } catch (err) {
    console.error(`[store] ${filePath} 읽기 실패, 기본값 사용:`, err.message);
    return fallback;
  }
}

function writeJsonSync(filePath, data) {
  try {
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), "utf-8");
  } catch (err) {
    console.error(`[store] ${filePath} 쓰기 실패:`, err.message);
  }
}

// Upstash REST API는 "명령어 배열을 POST" 하는 방식이 값에 특수문자/한글이 있어도
// 가장 안전합니다 (URL 경로에 값을 넣는 방식은 인코딩 문제가 생길 수 있어 피합니다).
async function upstashCommand(command) {
  const res = await fetch(UPSTASH_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${UPSTASH_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(command),
  });
  if (!res.ok) throw new Error(`Upstash 오류: ${res.status}`);
  const data = await res.json();
  return data.result;
}

const FIRESTORE_COLLECTION = "italyTrainAlert";
const FIRESTORE_DOC = "state";

async function getState() {
  if (usingFirebase) {
    try {
      const doc = await firestoreDb.collection(FIRESTORE_COLLECTION).doc(FIRESTORE_DOC).get();
      return doc.exists ? { ...DEFAULT_STATE, ...doc.data() } : { ...DEFAULT_STATE };
    } catch (err) {
      console.error("[store] Firebase 상태 조회 실패, 빈 상태로 진행:", err.message);
      return { ...DEFAULT_STATE };
    }
  }
  if (usingUpstash) {
    try {
      const raw = await upstashCommand(["GET", "italy-train-alert-state"]);
      return raw ? JSON.parse(raw) : { ...DEFAULT_STATE };
    } catch (err) {
      console.error("[store] Upstash 상태 조회 실패, 빈 상태로 진행:", err.message);
      return { ...DEFAULT_STATE };
    }
  }
  return readJsonSync(STATE_PATH, { ...DEFAULT_STATE });
}

async function saveState(state) {
  if (usingFirebase) {
    try {
      await firestoreDb.collection(FIRESTORE_COLLECTION).doc(FIRESTORE_DOC).set(state);
      return;
    } catch (err) {
      console.error("[store] Firebase 상태 저장 실패 (다음 재시작 시 유실될 수 있음):", err.message);
      return;
    }
  }
  if (usingUpstash) {
    try {
      await upstashCommand(["SET", "italy-train-alert-state", JSON.stringify(state)]);
      return;
    } catch (err) {
      console.error("[store] Upstash 상태 저장 실패 (다음 재시작 시 유실될 수 있음):", err.message);
      return;
    }
  }
  writeJsonSync(STATE_PATH, state);
}

// 여행 일정은 코드와 함께 배포되는 파일이라 재시작/재배포에도 그대로 유지됩니다 (영구 저장 불필요).
function getTrips() {
  const data = readJsonSync(TRIPS_PATH, { segments: [] });
  return Array.isArray(data.segments) ? data.segments : [];
}

function getAdvisories() {
  const data = readJsonSync(TRIPS_PATH, { advisories: [] });
  return Array.isArray(data.advisories) ? data.advisories : [];
}

module.exports = { getState, saveState, getTrips, getAdvisories, usingUpstash, usingFirebase, usingPersistentStorage };
