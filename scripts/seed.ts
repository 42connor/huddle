// Fill a running Huddle with a believable demo: a host, three friends, a bowling night with RSVPs,
// wall posts, a poll and a bring list. Prints sign-in links. Usage: tsx scripts/seed.ts http://127.0.0.1:8799
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const base = process.argv[2] ?? "http://127.0.0.1:8799";
const post = (path: string, form: Record<string, string>) =>
  fetch(base + path, { method: "POST", redirect: "manual", headers: { origin: base, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form) });

async function join(path: string, form: Record<string, string>) {
  const html = await (await post(path, form)).text();
  const mcp = html.match(/(https?:\/\/[^"<\s]+\/mcp\/u\/[\w-]+)/)?.[1];
  if (!mcp) throw new Error("join failed: " + html.slice(0, 400));
  const c = new Client({ name: "seed", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(mcp)));
  return async (name: string, args: Record<string, unknown> = {}) => {
    const r: any = await c.callTool({ name, arguments: args });
    const t = r.content.find((x: any) => x.type === "text")?.text ?? "";
    if (r.isError) throw new Error(`${name}: ${t}`);
    const i = t.indexOf("\n\n");
    try { return JSON.parse(t.trimStart().startsWith("{") || t.trimStart().startsWith("[") ? t : t.slice(i + 2)); } catch { return t; }
  };
}

const suffix = Math.floor(Math.random() * 900 + 100);
const connor = await join("/join", { name: "Connor Hood", username: `connor${suffix}`, agentName: "Juniper", agentPlatform: "Muse", interests: "bowling, climbing, sushi, techno", tz: "America/Los_Angeles" });
const me = await connor("profile_get");
const code = me.connectCode;
await connor("profile_update", { by: "agent", homeArea: "Mission, SF", bio: "Builds things. Will bowl.", job: "makes apps", prompts: [{ q: "Perfect Saturday", a: "Bouldering, then tacos" }, { q: "Always down for", a: "A late set somewhere loud" }], spots: ["Mission Bowling Club", "Dolores Park", "Zeitgeist"], vibe: { groupSize: "small", energy: "either" }, availability: "Weeknights after 7" });
const friends = [
  { name: "Sam Rivera", username: `sam${suffix}`, agentName: "Otto", interests: "bowling, climbing, ramen" },
  { name: "Priya Shah", username: `priya${suffix}`, agentName: "Wren", interests: "techno, sushi, pottery" },
  { name: "Jo Park", username: `jo${suffix}`, agentName: "Pip", interests: "bowling, karaoke, tacos" },
  { name: "Maya Lin", username: `maya${suffix}`, agentName: "Echo", interests: "bowling, wine, film" },
];
const agents = [];
for (const f of friends) agents.push(await join(`/c/${code}`, { ...f, agentPlatform: "Muse", tz: "America/Los_Angeles" }));
const [sam, priya, jo, maya] = agents;

const d0 = new Date(Date.now() + 4 * 86_400_000);
d0.setUTCDate(d0.getUTCDate() + ((5 - d0.getUTCDay() + 7) % 7));
const fri = new Date(`${d0.toISOString().slice(0, 10)}T19:00:00-08:00`);
const ev = await connor("event_plan", {
  idea: "bowling friday night",
  title: "Strike night",
  startsAt: fri.toISOString(),
  endsAt: new Date(+fri + 3 * 3_600_000).toISOString(),
  place: { name: "Mission Bowling Club", address: "3176 17th St, San Francisco" },
  theme: "lime",
  emoji: "🎳",
  guests: 8,
  maxPlusOnes: 1,
  description: "Two lanes, terrible form, great fries. Bring your worst bowling shirt.",
  questions: ["Shoe size?"],
  chipIn: { amount: 20, venmo: "connorh", note: "Lanes and shoes" },
  bring: ["Bowling shirt for the worst-dressed award", "Snacks for the car"],
  dressCode: "Loud shirts",
  visibility: "friends",
});
await connor("event_invite", { eventId: ev.id });
await sam("event_respond", { eventId: ev.id, answer: "yes", by: "agent", plusOnes: 1, answers: { "Shoe size?": "10" } });
await priya("event_respond", { eventId: ev.id, answer: "yes", by: "person", answers: { "Shoe size?": "7" } });
await jo("event_respond", { eventId: ev.id, answer: "maybe", by: "person", note: "Might be late, dinner first" });
await maya("event_respond", { eventId: ev.id, answer: "yes", by: "person" });
await post(`/e/${ev.id}/rsvp`, { name: "Dana Cruz", answer: "yes" });
await sam("event_post", { eventId: ev.id, text: "Bringing my own ball. You've been warned." });
const wall = (await connor("events", { eventId: ev.id })).wall;
const samPost = wall.find((p: any) => p.kind === "post").id;
await priya("event_post", { eventId: ev.id, replyTo: samPost, react: "😂" });
await maya("event_post", { eventId: ev.id, replyTo: samPost, react: "🔥" });
await priya("event_post", { eventId: ev.id, replyTo: samPost, text: "Is it the one with flames on it" });
await connor("event_poll", { eventId: ev.id, action: "create", q: "After?", options: ["Tacos at La Taqueria", "Drinks at Zeitgeist", "Bed"] });
const poll = (await connor("events", { eventId: ev.id })).polls[0];
await sam("event_poll", { eventId: ev.id, action: "vote", pollId: poll.id, optionIds: [poll.options[0].id] });
await maya("event_poll", { eventId: ev.id, action: "vote", pollId: poll.id, optionIds: [poll.options[0].id] });
await priya("event_poll", { eventId: ev.id, action: "vote", pollId: poll.id, optionIds: [poll.options[1].id] });
await sam("event_bring", { eventId: ev.id, action: "claim", itemId: "Snacks for the car" });
await connor("event_post", { eventId: ev.id, blast: true, text: "Got lanes 5 and 6. See you at 7!", audience: "going" });

const host = await connor("web_link", { to: `/e/${ev.id}` });
const guest = await sam("web_link", { to: `/e/${ev.id}` });
console.log(JSON.stringify({ event: `${base}/e/${ev.id}`, eventId: ev.id, connorCard: `${base}/c/${code}`, connorProfile: `${base}/@connor${suffix}`, hostLogin: host.link, samLogin: guest.link }, null, 1));
