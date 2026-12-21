// The fun bits: drawing straws, random picks, and a lucky co-host for the night.
// Every draw is real randomness (crypto), happens once, and is posted on the event wall,
// so nobody can quietly redraw until they like the answer.
import type { DB, EventRec, Invite, Song, User } from "./store.js";
import { fail, id } from "./store.js";
import { firstName, iso, norm, queue, userById } from "./social.js";
import { LIMITS, noSecrets as noSecretsIn, postBudget, safeUrl } from "./guard.js";
import { guestOf, hostIds, isHost, notifyGuests, type PublicUrl } from "./events.js";

/** A fair pick: crypto randomness, no modulo bias worth caring about at these sizes. */
export function drawOne<T>(xs: T[]): T {
  if (!xs.length) fail("Nothing to draw from.");
  const r = new Uint32Array(1);
  crypto.getRandomValues(r);
  return xs[r[0] % xs.length];
}

/** Members going: hosts and everyone with an account who said yes. */
export function goingMembers(db: DB, ev: EventRec): User[] {
  const ids = [...hostIds(ev), ...ev.invites.filter((i) => i.status === "yes" && i.userId).map((i) => i.userId!)];
  return [...new Set(ids)].map((x) => userById(db, x));
}

const canDraw = (ev: EventRec, me: User) => isHost(ev, me.id) || ev.lucky?.userId === me.id || guestOf(ev, me.id)?.status === "yes";

/** Draw straws ("who drives?") or pick at random from options ("pizza, tacos, sushi"). Posted on the wall; everyone going hears. */
export function drawStraws(db: DB, ev: EventRec, me: User, p: { for: string; options?: string[] }, url: PublicUrl) {
  if (!canDraw(ev, me)) fail("Only people going can draw straws for this one.");
  if (ev.status === "cancelled" || ev.status === "done") fail(`${ev.title} is ${ev.status}.`);
  const what = p.for.trim().replace(/[.?!]+$/, "").slice(0, 80) || fail("What's the draw for? (\"who drives\", \"first song\")");
  postBudget(ev.posts, `u:${me.id}`);
  const options = [...new Set((p.options ?? []).map((o) => o.trim().slice(0, 60)).filter(Boolean))].slice(0, 12);
  if (options.length === 1) fail("Give at least two options, or none to draw a person.");
  let result: string;
  let winner: User | undefined;
  if (options.length) result = drawOne(options);
  else {
    if (ev.guestList === "count") fail("Who's coming is private on this one, so Huddle won't draw a person. Give options to pick from instead.");
    const pool = goingMembers(db, ev);
    if (pool.length < 2) fail("Straws need at least two people going.");
    winner = drawOne(pool);
    result = pool.filter((u) => firstName(u) === firstName(winner!)).length > 1 ? winner.name : firstName(winner);
  }
  const text = options.length ? `🎲 Random pick for ${what}: ${result} (from ${options.join(", ")})` : `🎲 Drew straws for ${what}: ${result}`;
  ev.posts.push({ id: id("po"), by: `u:${me.id}`, name: me.name, kind: "update", text, at: iso(), replies: [], reactions: {} });
  const key = `draw:${id("dr")}`;
  // Everyone going hears, except whoever drew (they just saw it) and whoever got the short straw (they get their own note).
  notifyGuests(db, ev, me, key, { title: `${ev.title}: ${what}`, text, say: `${firstName(me)} drew ${options.length ? "at random" : "straws"} for ${what} on ${ev.title}: ${result}.`, who: ["yes"], skip: [me.id, ...(winner ? [winner.id] : [])] });
  if (winner && winner.id !== me.id)
    queue(db, { userId: winner.id, key: `${key}:you`, kind: "event", urgent: false, title: `You drew the short straw: ${what}`, text, say: `You drew the short straw on ${ev.title}: ${what} is on you.`, eventId: ev.id, fromId: me.id, data: { page: url(`/e/${ev.id}`) } });
  ev.updatedAt = iso();
  return { for: what, result, from: options.length ? options : undefined, winner: winner ? { name: winner.name, username: winner.username } : undefined };
}

/** Lucky co-host: the day before (once people are in), Huddle draws someone going to co-host the night. */
export function sweepLucky(db: DB, url: PublicUrl) {
  const t = Date.now();
  for (const ev of db.events) {
    if (!ev.luckyCohost || ev.lucky || ev.dateTbd || !["inviting", "locked"].includes(ev.status)) continue;
    const left = +new Date(ev.startsAt) - t;
    if (left > 24 * 3_600_000 || left < 0) continue;
    const pool = goingMembers(db, ev).filter((u) => !isHost(ev, u.id));
    if (!pool.length) continue;
    const u = drawOne(pool);
    ev.lucky = { userId: u.id, at: iso() };
    const line = `🎲 Huddle drew ${u.name} as co-host of the night`;
    // A private guest list stays private: then only the host and the co-host hear.
    queue(db, { userId: ev.hostId, key: `event:${ev.id}:lucky:host`, kind: "event", urgent: false, title: `${ev.title}: co-host of the night`, text: `${line}.`, say: `Huddle drew ${firstName(u)} as co-host of the night for ${ev.title}.`, eventId: ev.id });
    if (ev.guestList !== "count") ev.posts.push({ id: id("po"), by: `u:${ev.hostId}`, name: "Huddle", kind: "update", text: `${line}.`, at: iso(), replies: [], reactions: {} });
    if (ev.guestList !== "count") notifyGuests(db, ev, userById(db, ev.hostId), "lucky", { title: `${ev.title}: co-host of the night`, text: `${line}.`, say: `Huddle drew ${firstName(u)} as co-host of the night for ${ev.title}.`, who: ["yes", "maybe"] });
    queue(db, {
      userId: u.id,
      key: `event:${ev.id}:lucky`,
      kind: "event",
      urgent: false,
      title: `You're co-host of the night: ${ev.title}`,
      text: "You can draw straws, run random picks and add to the playlist for everyone.",
      say: `You got drawn as co-host of the night for ${ev.title}! Pick the first song, give the toast, and you can draw straws for anything that needs deciding.`,
      eventId: ev.id,
      data: { page: url(`/e/${ev.id}`) },
    });
  }
}

// ---------- the night's playlist ----------
// Everyone going adds songs (by name or a Spotify / Apple Music / YouTube link) and upvotes.
// Each song opens in whichever app a guest uses; the host's agent can copy the list into the
// host's linked playlist with its own music tools, or anyone can paste the text export into
// a playlist importer.

const songKey = (title: string, artist?: string) => norm(`${title} ${artist ?? ""}`);

/** Search links, so a song opens in whichever app someone uses. */
export function openIn(s: Pick<Song, "title" | "artist">) {
  const q = encodeURIComponent([s.title, s.artist].filter(Boolean).join(" "));
  return { spotify: `https://open.spotify.com/search/${q}`, apple: `https://music.apple.com/search?term=${q}`, youtube: `https://music.youtube.com/search?q=${q}` };
}

/** Reads "Song – Artist", "Song by Artist", or a pasted music link's title words. */
function readSong(p: { title?: string; artist?: string; url?: string }) {
  const url = safeUrl(p.url, ["music"], "song link");
  let title = (p.title ?? "").trim();
  let artist = p.artist?.trim() || undefined;
  if (title && !artist) {
    const m = title.match(/^(.+?)\s+(?:[-–—]|by)\s+(.+)$/i);
    if (m) [title, artist] = [m[1].trim(), m[2].trim()];
  }
  if (!title && url) title = "A song (link)";
  if (!title) fail("Which song? Give a title (and artist) or a music link.");
  return { title: title.slice(0, 80), artist: artist?.slice(0, 60), url };
}

const canAddSongs = (ev: EventRec, a: { host: boolean; guest?: Invite }) => a.host || (!!a.guest && ["yes", "maybe"].includes(a.guest.status));

export function addSongs(db: DB, ev: EventRec, a: { actor: string; name: string; host: boolean; guest?: Invite; userId?: string }, songs: Array<{ title?: string; artist?: string; url?: string }>) {
  if (!canAddSongs(ev, a)) fail("Say yes (or maybe) to add songs.");
  if (ev.status === "cancelled") fail(`${ev.title} is cancelled.`);
  ev.songs ??= [];
  const lucky = ev.lucky?.userId && a.actor === `u:${ev.lucky.userId}`;
  const mine = ev.songs.filter((s) => s.by === a.actor).length;
  const room = a.host || lucky ? LIMITS.songsPerEvent : LIMITS.songsPerPerson - mine;
  if (room <= 0) fail(`That's ${LIMITS.songsPerPerson} songs from ${firstName({ name: a.name })} already. Upvote others instead.`);
  if (a.userId) noSecretsIn(db, songs.map((s) => `${s.title ?? ""} ${s.artist ?? ""}`).join(" "));
  const added: Song[] = [];
  const dupes: string[] = [];
  for (const raw of songs.slice(0, Math.min(room, 30))) {
    const s = readSong(raw);
    if (ev.songs.length >= LIMITS.songsPerEvent) fail("The playlist is full.");
    const twin = ev.songs.find((x) => songKey(x.title, x.artist) === songKey(s.title, s.artist) || (s.url && x.url === s.url));
    if (twin) {
      if (!twin.ups.includes(a.actor) && twin.by !== a.actor) twin.ups.push(a.actor);
      dupes.push(twin.title);
      continue;
    }
    const song: Song = { id: id("sg"), ...s, by: a.actor, name: a.name, at: iso(), ups: [] };
    ev.songs.push(song);
    added.push(song);
  }
  ev.updatedAt = iso();
  return { added: added.map((s) => s.title), alreadyOn: dupes.length ? dupes : undefined };
}

export function upSong(ev: EventRec, a: { actor: string; host: boolean; guest?: Invite }, songId: string, up = true) {
  if (!canAddSongs(ev, a)) fail("Say yes (or maybe) to vote on songs.");
  const s = findSong(ev, songId);
  s.ups = s.ups.filter((x) => x !== a.actor);
  if (up && s.by !== a.actor) s.ups.push(a.actor);
  ev.updatedAt = iso();
  return { title: s.title, ups: s.ups.length };
}

/** The person who added it, a host, or the lucky co-host (the night's DJ) can take a song off. */
export function removeSong(ev: EventRec, a: { actor: string; host: boolean }, songId: string) {
  const s = findSong(ev, songId);
  const dj = ev.lucky?.userId && a.actor === `u:${ev.lucky.userId}`;
  if (s.by !== a.actor && !a.host && !dj) fail("Only whoever added it, or a host, can take it off.");
  ev.songs = ev.songs!.filter((x) => x.id !== s.id);
  ev.updatedAt = iso();
  return { removed: s.title };
}

function findSong(ev: EventRec, songId: string) {
  return (ev.songs ?? []).find((s) => s.id === songId || norm(s.title) === norm(songId)) ?? fail("That song isn't on the playlist.");
}

/** Most upvoted first, then in the order added. */
export function songList(ev: EventRec) {
  return [...(ev.songs ?? [])].sort((x, y) => y.ups.length - x.ups.length || x.at.localeCompare(y.at));
}

export function songsView(ev: EventRec, viewerActor?: string, showNames = false) {
  return {
    vibe: ev.music,
    link: ev.links.playlist,
    songs: songList(ev).map((s) => ({ id: s.id, title: s.title, artist: s.artist, addedBy: showNames || s.by === viewerActor ? firstName({ name: s.name }) : undefined, ups: s.ups.length, mine: viewerActor ? s.by === viewerActor : undefined, upvoted: viewerActor ? s.ups.includes(viewerActor) : undefined, url: s.url, openIn: openIn(s) })),
  };
}

/** Plain text, one "Title – Artist" a line: pastes into any playlist importer. */
export function songsText(ev: EventRec) {
  return songList(ev).map((s) => [s.title, s.artist].filter(Boolean).join(" – ")).join("\n") + "\n";
}
