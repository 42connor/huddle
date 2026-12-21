// Local demo for eyeballing the online + open-plan event pages. Not part of the tests.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileStore } from "../src/store-file.js";
import { connect, createUser, liveCode, newSession } from "../src/social.js";
import { planEvent, sendInvites } from "../src/events.js";
import { pitch } from "../src/online.js";
import { startNode } from "../src/node.js";

const store = fileStore(mkdtempSync(join(tmpdir(), "huddle-demo-")));
const port = 8790;
const base = `http://127.0.0.1:${port}`;
const url = (p: string) => base + p;
const out = store.tx((db) => {
  const c = createUser(db, { name: "Connor Hood", username: "connor" }).user;
  c.tz = "America/Los_Angeles"; c.rooms = { discord: "https://discord.gg/huddlecrew" }; c.food = "vegetarian";
  const a = createUser(db, { name: "Aiko Tanaka", username: "aiko" }).user; a.tz = "Asia/Tokyo";
  const m = createUser(db, { name: "Mateo Ruiz", username: "mateo" }).user; m.tz = "Europe/Madrid";
  connect(db, a, liveCode(db, c)); connect(db, m, liveCode(db, c));
  const t = new Date(Date.now() + 2 * 86_400_000); t.setUTCHours(2, 0, 0, 0);
  const g = planEvent(db, c, { idea: "game sesh", title: "Game sesh", startsAt: t.toISOString(), with: ["Aiko", "Mateo"], guests: 2, online: { platform: "discord", how: "Voice channel #lobby, bring a controller" }, description: "Mario Kart, then whatever." }).ev;
  sendInvites(db, c, g.id, url);
  const d = planEvent(db, c, { idea: "grab food", title: "Dinner, somewhere", startsAt: t.toISOString(), with: ["Aiko", "Mateo"], guests: 2, placeTbd: { ideas: ["sushi"] } }).ev;
  sendInvites(db, c, d.id, url);
  pitch(db, d, a, { pitch: "Z&Y", place: { name: "Z&Y", url: "https://www.yelp.com/biz/z-and-y-san-francisco", rating: 4.4, price: "$$", cuisine: "Sichuan" }, why: "best mapo tofu" }, url);
  pitch(db, d, m, { pitch: "tacos", vote: ["sushi"], veto: ["Z&Y"] }, url);
  return { login: url(`/login/${newSession(db, c.id, "login")}`), aiko: url(`/login/${newSession(db, a.id, "login")}`), game: g.id, dinner: d.id };
});
await startNode(store, { port, host: "127.0.0.1", publicUrl: base });
console.log(JSON.stringify(out));
