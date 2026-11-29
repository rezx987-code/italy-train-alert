require("dotenv").config();
const path = require("path");
const express = require("express");
const cors = require("cors");
const cron = require("node-cron");

const push = require("./services/push");
const strikeWatcher = require("./services/strikeWatcher");
const trainWatcher = require("./services/trainWatcher");
const store = require("./services/store");
const { getState, saveState, getTrips, getAdvisories } = store;
const advisories = require("./services/advisories");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, "..", "frontend")));

const vapidReady = push.configure();

// ---- API ----

app.get("/api/vapid-public-key", (req, res) => {
  res.json({ key: process.env.VAPID_PUBLIC_KEY || null, ready: vapidReady });
});

app.get("/api/trips", (req, res) => {
  res.json({ segments: getTrips(), advisories: getAdvisories() });
});

app.post("/api/subscribe", async (req, res) => {
  try {
    const subscription = req.body;
    if (!subscription || !subscription.endpoint) {
      return res.status(400).json({ error: "유효하지 않은 구독 정보입니다." });
    }
    const result = await push.addSubscription(subscription);
    res.json({ ok: true, ...result });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "구독 저장 실패" });
  }
});

app.post("/api/unsubscribe", async (req, res) => {
  try {
    const { endpoint } = req.body || {};
    if (endpoint) await push.removeSubscription(endpoint);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: "구독 해제 실패" });
  }
});

app.get("/api/strikes", async (req, res) => {
  const state = await getState();
  res.json({
    lastCheckedAt: state.lastStrikeCheckAt || null,
    relevant: state.cachedRelevantStrikes || [],
  });
});

app.get("/api/status", async (req, res) => {
  const state = await getState();
  res.json({
    lastTrainStatus: state.lastTrainStatus || {},
    subscriberCount: (state.subscriptions || []).length,
    today: trainWatcher.todayInItaly(),
    persistentStorage: store.usingPersistentStorage,
  });
});

// 배포 직후 동작 확인 및 수동 재확인용 (버튼 등에서 호출 가능)
app.post("/api/check-now", async (req, res) => {
  const [strikeResult, trainResult] = await Promise.allSettled([strikeWatcher.check(), trainWatcher.check()]);
  res.json({
    strike: strikeResult.status === "fulfilled" ? strikeResult.value : { error: String(strikeResult.reason) },
    train: trainResult.status === "fulfilled" ? trainResult.value : { error: String(trainResult.reason) },
  });
});

// 알림이 실제로 폰까지 도착하는지 즉시 확인해보는 테스트용 엔드포인트
app.post("/api/test-notification", async (req, res) => {
  try {
    await push.notifyAll({
      title: "✅ 테스트 알림",
      body: "이 알림이 보이면 푸시 설정이 정상적으로 완료된 것입니다.",
      tag: "test-notification",
      url: "/",
    });
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "테스트 알림 발송 실패" });
  }
});

app.get("/api/health", (req, res) => {
  res.json({
    ok: true,
    vapidReady,
    persistentStorage: store.usingPersistentStorage,
    persistentStorageBackend: store.usingFirebase ? "firebase" : store.usingUpstash ? "upstash" : "local-file",
    persistentStorageNote: store.usingPersistentStorage
      ? `${store.usingFirebase ? "Firebase" : "Upstash"}에 저장 중 — 재시작/재배포해도 구독 정보가 유지됩니다.`
      : "⚠️ 로컬 파일에만 저장 중 — Render 무료 플랜에서는 재시작/재배포 시 구독 정보가 사라집니다. README의 영구 저장소 설정을 확인하세요.",
    time: new Date().toISOString(),
  });
});

// ---- 정기 스케줄 ----

const strikeCron = process.env.STRIKE_CHECK_CRON || "0 */6 * * *";
const trainCron = process.env.TRAIN_CHECK_CRON || "*/5 * * * *";

cron.schedule(strikeCron, () => {
  strikeWatcher.check().catch((err) => console.error("[cron:strike]", err.message));
  advisories.notifyNew().catch((err) => console.error("[cron:advisory]", err.message));
});

cron.schedule(trainCron, () => {
  trainWatcher.check().catch((err) => console.error("[cron:train]", err.message));
});

// 서버 시작 시 1회 즉시 확인 (배포 확인용)
strikeWatcher.check().catch((err) => console.error("[startup:strike]", err.message));
trainWatcher.check().catch((err) => console.error("[startup:train]", err.message));
advisories.notifyNew().catch((err) => console.error("[startup:advisory]", err.message));

app.listen(PORT, () => {
  console.log(`이탈리아 기차 알리미 서버 실행 중 : http://localhost:${PORT}`);
  console.log(`파업 확인 주기: ${strikeCron} / 열차상태 확인 주기: ${trainCron}`);
  if (!vapidReady) console.warn("⚠️  VAPID 키 미설정 — 푸시 알림이 동작하지 않습니다. .env 파일을 확인하세요.");
});
