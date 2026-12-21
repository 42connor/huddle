// Local demo for eyeballing the maps pieces on event pages. Not part of the tests. Makes no
// outside calls: pins are set by hand and OpenStreetMap lookups are off.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileStore } from "../src/store-file.js";
import { connect, createUser, liveCode, newSession } from "../src/social.js";
import { planEvent, respond, sendInvites } from "../src/events.js";
import { pitch } from "../src/online.js";
import { startNode } from "../src/node.js";
import { pinOf } from "../src/maps.js";

process.env.MAPS_GEOCODER = "off";
const store = fileStore(mkdtempSync(join(tmpdir(), "huddle-demo-maps-")));
const port = Number(process.env.PORT ?? 8791);
const base = `http://127.0.0.1:${port}`;
const url = (p: string) => base + p;
const home = (lat: number, lng: number, area: string) => ({ ...pinOf({ lat, lng, by: "osm" }), area });
const out = store.tx((db) => {
  const c = createUser(db, { name: "Connor Hood", username: "connor" }).user;
  c.tz = "America/Los_Angeles"; c.homeArea = "Mission, SF"; c.homePin = home(37.76, -122.41, "Mission, SF"); c.food = "vegetarian";
  const a = createUser(db, { name: "Aiko Tanaka", username: "aiko" }).user;
  a.tz = "America/Los_Angeles"; a.homeArea = "Sunset, SF"; a.homePin = home(37.75, -122.5, "Sunset, SF");
  const m = createUser(db, { name: "Mateo Ruiz", username: "mateo" }).user;
  m.tz = "America/Los_Angeles"; m.homeArea = "Oakland"; m.homePin = home(37.8, -122.27, "Oakland");
  connect(db, a, liveCode(db, c)); connect(db, m, liveCode(db, c));
  const t = new Date(Date.now() + 2 * 86_400_000); t.setUTCHours(3, 0, 0, 0);
  const kaze = { name: "Kaze Sushi", address: "1450 Valencia St, San Francisco, CA", url: "https://maps.app.goo.gl/kaze", pin: pinOf({ lat: 37.7489, lng: -122.4206, by: "link" }) };
  const e = planEvent(db, c, { idea: "sushi dinner", title: "Sushi at Kaze", startsAt: t.toISOString(), with: ["Aiko", "Mateo"], guests: 2, place: kaze, description: "Omakase, then maybe a drink." }).ev;
  sendInvites(db, c, e.id, url);
  respond(db, a, e.id, { answer: "yes", by: "human" }, url);
  const d = planEvent(db, c, { idea: "grab food", title: "Dinner, somewhere", startsAt: t.toISOString(), with: ["Aiko", "Mateo"], guests: 2, placeTbd: { ideas: ["ramen"] } }).ev;
  sendInvites(db, c, d.id, url);
  pitch(db, d, a, { place: kaze, why: "omakase under $60" }, url);
  pitch(db, d, m, { place: { name: "Zeitgeist", address: "199 Valencia St, San Francisco", url: "https://maps.apple.com/place?coordinate=37.7699,-122.4224&name=Zeitgeist", pin: pinOf({ lat: 37.7699, lng: -122.4224, by: "link" }) }, why: "big patio" }, url);
  return { aiko: url(`/login/${newSession(db, a.id, "login")}`), event: url(`/e/${e.id}`), where: url(`/e/${d.id}`) };
});
await startNode(store, { port, host: "127.0.0.1", publicUrl: base });
console.log(JSON.stringify(out));
