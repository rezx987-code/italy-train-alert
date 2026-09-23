const webpush = require("web-push");
const { getState, saveState } = require("./store");

function configure() {
  const publicKey = process.env.VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT || "mailto:example@example.com";

  if (!publicKey || !privateKey) {
    console.warn("[push] VAPID 키가 설정되지 않았습니다. .env 파일을 확인하세요.");
    return false;
  }
  webpush.setVapidDetails(subject, publicKey, privateKey);
  return true;
}

async function addSubscription(subscription) {
  const state = await getState();
  const exists = state.subscriptions.some((s) => s.endpoint === subscription.endpoint);
  if (!exists) {
    state.subscriptions.push(subscription);
    await saveState(state);
  }
  return { total: state.subscriptions.length };
}

async function removeSubscription(endpoint) {
  const state = await getState();
  state.subscriptions = state.subscriptions.filter((s) => s.endpoint !== endpoint);
  await saveState(state);
}

// title/body/data(payload)를 모든 구독자에게 발송.
// 만료된 구독(410/404)은 자동으로 정리합니다.
async function notifyAll({ title, body, tag, url }) {
  const state = await getState();
  if (state.subscriptions.length === 0) {
    console.log("[push] 구독자가 없어 알림을 보내지 않습니다:", title);
    return;
  }

  const payload = JSON.stringify({
    title,
    body,
    tag: tag || "italy-train-alert",
    url: url || "/",
    timestamp: Date.now(),
  });

  const survivors = [];
  for (const sub of state.subscriptions) {
    try {
      await webpush.sendNotification(sub, payload);
      survivors.push(sub);
    } catch (err) {
      const code = err.statusCode;
      if (code === 404 || code === 410) {
        console.log("[push] 만료된 구독 제거:", sub.endpoint.slice(0, 60));
      } else {
        console.error("[push] 발송 실패, 구독 유지:", err.message);
        survivors.push(sub);
      }
    }
  }
  state.subscriptions = survivors;
  await saveState(state);
  console.log(`[push] "${title}" 알림을 ${survivors.length}명에게 발송 시도했습니다.`);
}

module.exports = { configure, addSubscription, removeSubscription, notifyAll };
