// 감시가 아직 필요한지 판단: 남은 여행 구간(도착 1시간 후까지) 또는 진행 중인 파업 공지가 있으면 "yes"
import fs from "node:fs";
import path from "node:path";
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const T = JSON.parse(fs.readFileSync(path.join(ROOT, "backend/data/trips.json"), "utf8"));
const now = Date.now();
const off = (d) => {
  try {
    const n = new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Rome", timeZoneName: "shortOffset" }).formatToParts(new Date(`${d}T12:00:00Z`)).find((p) => p.type === "timeZoneName").value;
    const m = n.match(/GMT([+-])(\d+)/);
    return m ? `${m[1]}${m[2].padStart(2, "0")}:00` : "+01:00";
  } catch { return "+01:00"; }
};
const seg = (T.segments || []).some((s) => new Date(`${s.date}T${s.scheduledArrival}:00${off(s.date)}`).getTime() + 3600e3 > now);
const adv = (T.advisories || []).some((a) => new Date(a.end).getTime() > now);
console.log(seg || adv ? "yes" : "no");
