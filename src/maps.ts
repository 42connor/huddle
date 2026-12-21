// Maps: Google Maps and Apple Maps beyond a plain link.
//
// Without any key (always on):
//   - Directions links that open in Google Maps or Apple Maps (app or web), with travel modes.
//   - A pasted Google or Apple Maps share link becomes a place: name, address and where it is.
//     Short links (maps.app.goo.gl, maps.apple/p/…) are followed one redirect at a time, and only
//     to Google or Apple Maps.
//   - Addresses and home areas are found on OpenStreetMap (Nominatim: one lookup a second at most,
//     results kept), so Huddle can estimate travel times from straight-line distance: how far each
//     friend is from each pitch, the fairest pitch, a meet-in-the-middle search, and "leave by" in
//     the 2-hour reminder. MAPS_GEOCODER=off turns the lookups off.
// With GOOGLE_MAPS_API_KEY: places are found on Google (Places API), place_lookup adds rating,
//   price and opening hours (is it open then?), and travel times are real, with traffic (Routes API).
// With APPLE_MAPS_TEAM_ID, APPLE_MAPS_KEY_ID and APPLE_MAPS_PRIVATE_KEY: places are found and
//   travel times come from Apple (Maps Server API), when there's no Google key.
//
// What's kept: the place the host or a friend chose (name, address, link), its coordinates and
// place id. Coordinates from Google or Apple go after 30 days. Ratings, hours and travel times
// from Google or Apple are fetched when asked for and never saved; live travel times for reminders
// live in memory for 20 minutes.
import type { DB, EventRec, Pin, PlaceIdea, User } from "./store.js";
import { linkOk } from "./guard.js";
import { km, liveLocation } from "./social.js";

const MIN = 60_000;
const DAY = 86_400_000;

export type Mode = "drive" | "transit" | "walk" | "bike";
export const MODES: Mode[] = ["drive", "transit", "walk", "bike"];
export interface LatLng {
  lat: number;
  lng: number;
}
export interface Trip {
  mins: number;
  mode: Mode;
  km: number;
  /** estimate: from straight-line distance. google / apple: a real route. */
  by: "estimate" | "google" | "apple";
}

export const MAPS = {
  google: "",
  apple: undefined as { teamId: string; keyId: string; privateKey: string } | undefined,
  /** "osm" (default) looks addresses up on OpenStreetMap when there's no key; "off" never does. */
  geocoder: "osm" as "osm" | "off",
  /** Who Huddle says it is to OpenStreetMap (their policy asks for it). */
  agent: "Huddle (party planning app)",
  /** How often the background pass (filling in missing pins, live times for reminders) may run. */
  tickMs: 15_000,
  /** Gap between OpenStreetMap lookups (their policy: one a second). */
  osmGapMs: 1100,
};

export function configureMaps(env: Record<string, unknown>, publicUrl?: string) {
  const s = (k: string) => (typeof env[k] === "string" ? (env[k] as string).trim() : "");
  MAPS.google = s("GOOGLE_MAPS_API_KEY");
  const [teamId, keyId, privateKey] = [s("APPLE_MAPS_TEAM_ID"), s("APPLE_MAPS_KEY_ID"), s("APPLE_MAPS_PRIVATE_KEY").replace(/\\n/g, "\n")];
  MAPS.apple = teamId && keyId && privateKey ? { teamId, keyId, privateKey } : undefined;
  MAPS.geocoder = s("MAPS_GEOCODER") === "off" ? "off" : "osm";
  if (publicUrl) MAPS.agent = `Huddle (+${publicUrl})`;
  appleToken = undefined;
}

/** Which provider gives real travel times, if any. */
export const liveProvider = () => (MAPS.google ? "google" : MAPS.apple ? "apple" : undefined);
const providerName = { google: "Google Maps", apple: "Apple Maps", osm: "OpenStreetMap", link: "the maps link", estimate: "an estimate from distance" };

// ---------- links that open in whichever maps app the person uses ----------

type Where = { name: string; address?: string; pin?: Pin };
const GOOGLE_MODE: Record<Mode, string> = { drive: "driving", transit: "transit", walk: "walking", bike: "bicycling" };
const APPLE_MODE: Record<Mode, string> = { drive: "driving", transit: "transit", walk: "walking", bike: "cycling" };
const ll = (p: LatLng) => `${+p.lat.toFixed(6)},${+p.lng.toFixed(6)}`;
const q = (s: string) => encodeURIComponent(s);
/** What to route to: the address if there is one, else the spot on the map, else the name. */
const target = (w: Where) => (w.address ? (w.address.toLowerCase().includes(w.name.toLowerCase()) ? w.address : `${w.name}, ${w.address}`) : w.pin ? ll(w.pin) : w.name);

/** Directions in Google Maps. No mode: the app uses the person's usual one. */
export function googleDirections(w: Where, mode?: Mode) {
  return `https://www.google.com/maps/dir/?api=1&destination=${q(target(w))}${w.pin?.googleId ? `&destination_place_id=${q(w.pin.googleId)}` : ""}${mode ? `&travelmode=${GOOGLE_MODE[mode]}` : ""}`;
}
/** Directions in Apple Maps (opens Maps on Apple devices, maps.apple.com elsewhere). */
export function appleDirections(w: Where, mode?: Mode) {
  return `https://maps.apple.com/directions?destination=${q(target(w))}${w.pin?.appleId ? `&destination-place-id=${q(w.pin.appleId)}` : ""}${mode ? `&mode=${APPLE_MODE[mode]}` : ""}`;
}
/** The place itself, in Google Maps. */
export function googlePlace(w: Where) {
  return `https://www.google.com/maps/search/?api=1&query=${q(target(w))}${w.pin?.googleId ? `&query_place_id=${q(w.pin.googleId)}` : ""}`;
}
/** The place itself, in Apple Maps: its place card. */
export function applePlace(w: Where) {
  if (w.pin?.appleId) return `https://maps.apple.com/place?place-id=${q(w.pin.appleId)}`;
  if (w.pin) return `https://maps.apple.com/place?coordinate=${ll(w.pin)}&name=${q(w.name)}${w.address ? `&address=${q(w.address)}` : ""}`;
  if (w.address) return `https://maps.apple.com/place?address=${q(w.address)}&name=${q(w.name)}`;
  return `https://maps.apple.com/search?query=${q(w.name)}`;
}
/** A search around a point: "tacos near the middle of everyone". */
export function searchNear(what: string, p: LatLng) {
  const c = `${p.lat.toFixed(3)},${p.lng.toFixed(3)}`;
  return { google: `https://www.google.com/maps/search/?api=1&query=${q(`${what} near ${c}`)}`, apple: `https://maps.apple.com/search?query=${q(what)}&center=${c}&span=0.03,0.03` };
}

/** Every link for a place, as agents and pages get them. */
export function directions(w: Where) {
  return {
    google: googleDirections(w),
    apple: appleDirections(w),
    byMode: Object.fromEntries(MODES.map((m) => [m, { google: googleDirections(w, m), apple: appleDirections(w, m) }])) as Record<Mode, { google: string; apple: string }>,
    open: { google: googlePlace(w), apple: applePlace(w) },
  };
}

// ---------- reading a pasted maps link ----------

export interface FromLink {
  name?: string;
  address?: string;
  lat?: number;
  lng?: number;
  googleId?: string;
  appleId?: string;
  /** The full link after following a short one. */
  url: string;
}

const num = (s?: string | null) => (s != null && s.trim() !== "" && Number.isFinite(Number(s)) ? Number(s) : undefined);
function coords(s?: string | null): LatLng | undefined {
  const m = s?.trim().match(/^(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)$/);
  const lat = num(m?.[1]), lng = num(m?.[2]);
  return lat !== undefined && lng !== undefined && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : undefined;
}
const words = (s?: string | null) => s?.replace(/\+/g, " ").trim().slice(0, 160) || undefined;
const isShort = (h: string) => h === "maps.app.goo.gl" || h === "goo.gl" || h === "maps.apple" || h.endsWith(".maps.apple");
const isGoogle = (h: string) => /(^|\.)google\.[a-z.]+$/.test(h) && !h.startsWith("consent.");

/** What a full Google or Apple Maps link says about the place, without fetching anything. */
export function readMapsLink(raw: string): FromLink | undefined {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return undefined;
  }
  const h = u.hostname.toLowerCase();
  const p = u.searchParams;
  const out: FromLink = { url: u.toString() };
  const put = (c?: LatLng) => c && ((out.lat = c.lat), (out.lng = c.lng));
  const text = (s?: string | null) => {
    const w = words(s);
    if (!w) return;
    if (coords(w)) return put(coords(w));
    // "Name, 123 Street, City" or just a name.
    const i = w.indexOf(",");
    if (i > 0 && /\d/.test(w.slice(i))) (out.name ??= w.slice(0, i).trim()), (out.address ??= w.slice(i + 1).trim());
    else out.name ??= w;
  };
  if (isGoogle(h) || h === "maps.google.com") {
    const path = decodeURIComponent(u.pathname);
    // /maps/place/Kaze+Sushi/@37.76,-122.42,17z/data=!3m1!4b1!4m6!3m5!1s0x…!8m2!3d37.7612!4d-122.4211
    const place = path.match(/\/maps\/place\/([^/]+)/)?.[1];
    if (place && !coords(words(place))) text(place);
    const d = path.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/) ?? u.href.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/);
    if (d) put({ lat: Number(d[1]), lng: Number(d[2]) });
    else put(coords(path.match(/@(-?\d+\.\d+,-?\d+\.\d+)/)?.[1]) ?? coords(place && words(place)));
    text(p.get("query") ?? p.get("destination") ?? p.get("q") ?? p.get("daddr"));
    put(out.lat === undefined ? coords(p.get("ll")) : undefined);
    const pid = p.get("query_place_id") ?? p.get("destination_place_id");
    if (pid) out.googleId = pid.slice(0, 120);
    return out.name || out.lat !== undefined ? out : undefined;
  }
  if (h === "maps.apple.com" || h === "maps.apple") {
    // New: /place?coordinate=&name=&address=&place-id=, /directions?destination=, /search?query=
    // Old: /?q=Name&ll=lat,lng&address=…, /?daddr=…
    out.appleId = (p.get("place-id") ?? p.get("destination-place-id") ?? p.get("auid") ?? p.get("place_id"))?.slice(0, 120) || undefined;
    if (out.appleId === "my-location" || out.appleId === "parked-car") out.appleId = undefined;
    put(coords(p.get("coordinate")) ?? coords(p.get("ll")) ?? coords(p.get("sll")) ?? coords(p.get("center")));
    out.name = words(p.get("name")) ?? (coords(p.get("q")) ? undefined : words(p.get("q")));
    out.address = words(p.get("address"));
    text(p.get("destination") ?? p.get("daddr") ?? p.get("query"));
    if (coords(p.get("q"))) put(coords(p.get("q")));
    return out.name || out.address || out.lat !== undefined || out.appleId ? out : undefined;
  }
  return undefined;
}

/** A redirect may only lead to Google or Apple Maps (or Google's cookie wall in front of it). */
const okHop = (u: string) => {
  try {
    const x = new URL(u);
    const h = x.hostname.toLowerCase();
    if (x.protocol !== "https:") return false;
    return h === "consent.google.com" || ((isShort(h) || isGoogle(h) || h === "maps.google.com" || h === "maps.apple.com") && linkOk(u, ["place"]));
  } catch {
    return false;
  }
};

/** A pasted maps link, short or full: follows up to four redirects, staying on Google or Apple Maps. */
export async function readLink(raw: string): Promise<FromLink | undefined> {
  let at = raw.trim();
  for (let hop = 0; hop < 5; hop++) {
    let x: URL;
    try {
      x = new URL(at);
    } catch {
      return undefined;
    }
    const h = x.hostname.toLowerCase();
    // Cookie walls in some countries: the place is in the "continue" link.
    if (h === "consent.google.com") {
      const next = x.searchParams.get("continue");
      if (!next || !okHop(next)) return undefined;
      at = next;
      continue;
    }
    if (!isShort(h) || (h === "goo.gl" && !x.pathname.startsWith("/maps"))) {
      const r = readMapsLink(at);
      return r && { ...r, url: hop ? r.url : raw.trim() };
    }
    if (hop === 4) return undefined;
    try {
      const res = await fetch(at, { redirect: "manual", headers: { "user-agent": MAPS.agent }, signal: AbortSignal.timeout(4000) });
      const loc = res.headers.get("location");
      if (!loc || res.status < 300 || res.status > 399) return undefined;
      const next = new URL(loc, at).toString();
      if (!okHop(next)) return undefined;
      at = next;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

// ---------- finding places ----------

export interface Found extends LatLng {
  by: "osm" | "google" | "apple";
  name?: string;
  address?: string;
  googleId?: string;
  appleId?: string;
}

const cache = new Map<string, { at: number; v: Found | undefined }>();
const remember = (k: string, v: Found | undefined) => {
  if (cache.size > 1000) cache.delete(cache.keys().next().value!);
  cache.set(k, { at: Date.now(), v });
  return v;
};
let osmNext = 0;

/** Find an address, a neighbourhood or a named place. near: prefer results around there. */
export async function geocode(text: string, near?: LatLng): Promise<Found | undefined> {
  const query = text.trim().slice(0, 200);
  if (!query) return undefined;
  const key = `${liveProvider() ?? MAPS.geocoder}:${query.toLowerCase()}:${near ? ll({ lat: +near.lat.toFixed(1), lng: +near.lng.toFixed(1) }) : ""}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < (hit.v ? 25 * DAY : DAY)) return hit.v;
  let v: Found | undefined;
  try {
    if (MAPS.google) v = await googleFind(query, near);
    else if (MAPS.apple) v = await appleFind(query, near);
    else if (MAPS.geocoder === "osm") {
      // Nominatim's policy: at most one request a second. Too soon: try again on a later pass.
      if (Date.now() < osmNext) return undefined;
      osmNext = Date.now() + MAPS.osmGapMs;
      v = await osmFind(query);
    } else return undefined;
  } catch (e) {
    console.error("maps lookup failed:", (e as Error).message);
    return undefined;
  }
  // A "near" hint that lands across the world is a different place with the same name.
  if (v && near && (km(near, v) ?? 0) > 150) v = undefined;
  return remember(key, v);
}

async function osmFind(query: string): Promise<Found | undefined> {
  const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&addressdetails=0&q=${q(query)}`, { headers: { "user-agent": MAPS.agent, accept: "application/json" }, signal: AbortSignal.timeout(5000) });
  if (!r.ok) throw new Error(`OpenStreetMap ${r.status}`);
  const [x] = (await r.json()) as Array<{ lat: string; lon: string; name?: string; display_name?: string }>;
  if (!x || num(x.lat) === undefined || num(x.lon) === undefined) return undefined;
  return { lat: Number(x.lat), lng: Number(x.lon), by: "osm", name: x.name || undefined, address: x.display_name };
}

// Google Places API (New). Field masks pick the SKU: find (Pro) vs details (Enterprise).
const FIND_FIELDS = "places.id,places.displayName,places.formattedAddress,places.location";
const DETAIL_FIELDS = `${FIND_FIELDS},places.googleMapsUri,places.rating,places.userRatingCount,places.priceLevel,places.regularOpeningHours,places.utcOffsetMinutes,places.primaryTypeDisplayName,places.businessStatus`;
interface GPlace {
  id: string;
  displayName?: { text: string };
  formattedAddress?: string;
  location?: { latitude: number; longitude: number };
  googleMapsUri?: string;
  rating?: number;
  userRatingCount?: number;
  priceLevel?: string;
  regularOpeningHours?: { periods?: Array<{ open: { day: number; hour: number; minute: number }; close?: { day: number; hour: number; minute: number } }>; weekdayDescriptions?: string[] };
  utcOffsetMinutes?: number;
  primaryTypeDisplayName?: { text: string };
  businessStatus?: string;
}
async function googleSearch(query: string, fields: string, near?: LatLng): Promise<GPlace | undefined> {
  const r = await fetch("https://places.googleapis.com/v1/places:searchText", {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": MAPS.google, "x-goog-fieldmask": fields },
    body: JSON.stringify({ textQuery: query, pageSize: 1, ...(near ? { locationBias: { circle: { center: { latitude: near.lat, longitude: near.lng }, radius: 30000 } } } : {}) }),
    signal: AbortSignal.timeout(6000),
  });
  if (!r.ok) throw new Error(`Google Places ${r.status}`);
  return ((await r.json()) as { places?: GPlace[] }).places?.[0];
}
async function googleFind(query: string, near?: LatLng): Promise<Found | undefined> {
  const x = await googleSearch(query, FIND_FIELDS, near);
  if (!x?.location) return undefined;
  return { lat: x.location.latitude, lng: x.location.longitude, by: "google", name: x.displayName?.text, address: x.formattedAddress, googleId: x.id };
}

// Apple Maps Server API: a JWT signed with the team's Maps key buys a 30-minute access token.
let appleToken: { token: string; until: number } | undefined;
const b64url = (b: Uint8Array | string) => {
  const bytes = typeof b === "string" ? new TextEncoder().encode(b) : b;
  let s = "";
  for (const x of bytes) s += String.fromCharCode(x);
  return btoa(s).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
};
async function appleAuth() {
  const a = MAPS.apple!;
  if (appleToken && Date.now() < appleToken.until) return appleToken.token;
  const der = Uint8Array.from(atob(a.privateKey.replace(/-----[^-]+-----|\s/g, "")), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const now = Math.floor(Date.now() / 1000);
  const head = `${b64url(JSON.stringify({ alg: "ES256", kid: a.keyId, typ: "JWT" }))}.${b64url(JSON.stringify({ iss: a.teamId, iat: now, exp: now + 1800 }))}`;
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(head)));
  const r = await fetch("https://maps-api.apple.com/v1/token", { headers: { authorization: `Bearer ${head}.${b64url(sig)}` }, signal: AbortSignal.timeout(5000) });
  if (!r.ok) throw new Error(`Apple Maps token ${r.status}`);
  const t = (await r.json()) as { accessToken: string; expiresInSeconds?: number };
  appleToken = { token: t.accessToken, until: Date.now() + Math.max((t.expiresInSeconds ?? 1800) - 120, 60) * 1000 };
  return t.accessToken;
}
async function apple<T>(path: string): Promise<T> {
  const r = await fetch(`https://maps-api.apple.com${path}`, { headers: { authorization: `Bearer ${await appleAuth()}` }, signal: AbortSignal.timeout(6000) });
  if (!r.ok) throw new Error(`Apple Maps ${r.status}`);
  return (await r.json()) as T;
}
async function appleFind(query: string, near?: LatLng): Promise<Found | undefined> {
  type R = { results?: Array<{ id?: string; name?: string; coordinate?: { latitude: number; longitude: number }; formattedAddressLines?: string[] }> };
  const x = (await apple<R>(`/v1/search?q=${q(query)}${near ? `&searchLocation=${ll(near)}` : ""}`)).results?.[0];
  if (!x?.coordinate) return undefined;
  return { lat: x.coordinate.latitude, lng: x.coordinate.longitude, by: "apple", name: x.name, address: x.formattedAddressLines?.join(", "), appleId: x.id };
}

export const pinOf = (f: { lat: number; lng: number; by: Pin["by"]; googleId?: string; appleId?: string }): Pin => ({
  lat: +f.lat.toFixed(6),
  lng: +f.lng.toFixed(6),
  by: f.by,
  at: new Date().toISOString(),
  ...(f.googleId ? { googleId: f.googleId } : {}),
  ...(f.appleId ? { appleId: f.appleId } : {}),
});
const pinOk = (p?: Pin) => !!p && Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180;
/** Provider coordinates are dropped after 30 days; links and OpenStreetMap ones are kept. */
export const pinFresh = (p?: Pin): p is Pin => pinOk(p) && (p!.by === "link" || p!.by === "osm" || Date.now() - +new Date(p!.at) < 30 * DAY);
/** A pin as a stored field: only valid, fresh ones. */
export const keepPin = (p?: Pin) => (pinFresh(p) ? p : undefined);

export interface PlaceIn {
  name?: string;
  address?: string;
  url?: string;
  pin?: Pin;
}

/**
 * Before a place is saved: fill in what a pasted maps link says (name, address, where it is), and
 * find it on the map if the link didn't say. Never fails: whatever can't be found is filled in later.
 */
export async function resolvePlace<T extends PlaceIn>(p: T | undefined, hint: { area?: string; near?: LatLng } = {}): Promise<T | undefined> {
  if (!p) return p;
  const out: T = { ...p };
  if (out.url) {
    const l = await readLink(out.url);
    if (l) {
      if (!out.name?.trim() && l.name) out.name = l.name.slice(0, 80);
      if (!out.address?.trim() && l.address) out.address = l.address.slice(0, 160);
      if (l.lat !== undefined && l.lng !== undefined) out.pin = pinOf({ lat: l.lat, lng: l.lng, by: "link", googleId: l.googleId, appleId: l.appleId });
      // A short link is kept as given; the long one it pointed to is what's read.
    }
  }
  if (!out.pin && (out.address?.trim() || out.name?.trim())) {
    const f = await geocode(placeQuery(out, hint.area), hint.near);
    if (f) {
      out.pin = pinOf(f);
      if (!out.address?.trim() && f.address && f.by !== "osm") out.address = f.address.slice(0, 160);
    }
  }
  return out;
}
/** What to search for: the address (with the area when it doesn't name a town), else the name in the area. */
function placeQuery(p: PlaceIn, area?: string) {
  const a = p.address?.trim();
  if (a) return area && !/,/.test(a) ? `${a}, ${area}` : a;
  return `${p.name?.trim() ?? ""}${area ? `, ${area}` : ""}`;
}

/** Is this pitch a maps link? Then it's a place, named from the link. */
export const looksLikeMapsLink = (s?: string) => !!s && /^https:\/\/\S+$/.test(s.trim()) && (() => {
  try {
    const h = new URL(s.trim()).hostname.toLowerCase();
    return isShort(h) || isGoogle(h) || h === "maps.google.com" || h === "maps.apple.com";
  } catch {
    return false;
  }
})();

// ---------- travel times ----------

/** Rough door-to-door minutes from straight-line distance. Honest about being rough. */
export function estimate(a: LatLng, b: LatLng, mode?: Mode): Trip {
  const d = km(a, b) ?? 0;
  const m = mode ?? (d <= 1.6 ? "walk" : "drive");
  const road = d * (m === "walk" || m === "bike" ? 1.25 : 1.35);
  let mins: number;
  if (m === "walk") mins = (road / 4.8) * 60;
  else if (m === "bike") mins = (road / 15) * 60 + 2;
  else if (m === "transit") mins = (road / 18) * 60 + 10;
  else mins = (Math.min(road, 8) / 24 + Math.max(road - 8, 0) / 55) * 60 + 4; // city streets, then faster roads, then parking
  return { mins: roundMins(mins), mode: m, km: Math.round(d * 10) / 10, by: "estimate" };
}
const roundMins = (m: number) => (m < 20 ? Math.max(2, Math.round(m)) : Math.round(m / 5) * 5);

/** Real routes from each origin to one place, from Google (traffic-aware) or Apple. undefined where it fails. */
export async function liveTrips(origins: LatLng[], dest: LatLng, mode: Mode, departAt?: Date): Promise<Array<Trip | undefined>> {
  const p = liveProvider();
  if (!p || !origins.length) return origins.map(() => undefined);
  const when = departAt && +departAt > Date.now() + MIN ? departAt : undefined;
  try {
    if (p === "google") {
      const wp = (x: LatLng) => ({ waypoint: { location: { latLng: { latitude: x.lat, longitude: x.lng } } } });
      const travelMode = { drive: "DRIVE", transit: "TRANSIT", walk: "WALK", bike: "BICYCLE" }[mode];
      const r = await fetch("https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix", {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": MAPS.google, "x-goog-fieldmask": "originIndex,destinationIndex,duration,distanceMeters,condition" },
        body: JSON.stringify({ origins: origins.slice(0, 25).map(wp), destinations: [wp(dest)], travelMode, ...(mode === "drive" ? { routingPreference: "TRAFFIC_AWARE" } : {}), ...(when && mode !== "walk" && mode !== "bike" ? { departureTime: when.toISOString() } : {}) }),
        signal: AbortSignal.timeout(8000),
      });
      if (!r.ok) throw new Error(`Google Routes ${r.status}`);
      const rows = (await r.json()) as Array<{ originIndex?: number; duration?: string; distanceMeters?: number; condition?: string }>;
      const out: Array<Trip | undefined> = origins.map(() => undefined);
      for (const x of rows) {
        const s = num(x.duration?.replace(/s$/, ""));
        if (x.condition === "ROUTE_EXISTS" && s !== undefined) out[x.originIndex ?? 0] = { mins: Math.max(1, Math.round(s / 60)), mode, km: Math.round((x.distanceMeters ?? 0) / 100) / 10, by: "google" };
      }
      return out;
    }
    const type = { drive: "Automobile", transit: "Transit", walk: "Walking", bike: "Cycling" }[mode];
    return await Promise.all(
      origins.slice(0, 10).map(async (o) => {
        type R = { etas?: Array<{ expectedTravelTimeSeconds?: number; distanceMeters?: number }> };
        const x = (await apple<R>(`/v1/etas?origin=${ll(o)}&destinations=${ll(dest)}&transportType=${type}${when ? `&departureDate=${q(when.toISOString())}` : ""}`)).etas?.[0];
        return x?.expectedTravelTimeSeconds ? { mins: Math.max(1, Math.round(x.expectedTravelTimeSeconds / 60)), mode, km: Math.round((x.distanceMeters ?? 0) / 100) / 10, by: "apple" as const } : undefined;
      }),
    );
  } catch (e) {
    console.error("maps travel failed:", (e as Error).message);
    return origins.map(() => undefined);
  }
}

/** Where someone starts from: the location they're sharing right now, else their home area. */
export function originOf(u: User): (LatLng & { from: string }) | undefined {
  const loc = liveLocation(u);
  if (loc?.lat !== undefined && loc.lng !== undefined) return { lat: loc.lat, lng: loc.lng, from: loc.area };
  if (u.homePin && u.homeArea && u.homePin.area === u.homeArea && pinFresh(u.homePin)) return { lat: u.homePin.lat, lng: u.homePin.lng, from: u.homeArea };
  return undefined;
}

const span = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`);
export const tripWords = (t: Trip) => `${t.by === "estimate" ? "about " : ""}${span(t.mins)} ${{ drive: "drive", transit: "by transit", walk: "walk", bike: "by bike" }[t.mode]}`;

/** Live times worked out ahead of the 2-hour reminder, in memory only. */
const leaveCache = new Map<string, { trip: Trip; at: number }>();

/** "Leave by 6:20 (about 25 min drive)" for someone going in person, or nothing. */
export function leaveBy(ev: EventRec, u: User, tz: string) {
  const dest = ev.place?.pin;
  const from = originOf(u);
  if (!pinFresh(dest) || !from || ev.placeTbd) return undefined;
  const cached = leaveCache.get(`${ev.id}:${u.id}`);
  const trip = cached && Date.now() - cached.at < 20 * MIN ? cached.trip : estimate(from, dest);
  if (trip.mins < 5) return undefined;
  const leave = new Date(+new Date(ev.startsAt) - (trip.mins + 5) * MIN);
  const time = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(leave);
  return { time, trip, line: `Leave by ${time} (${tripWords(trip)} from ${from.from}).`, directions: googleDirections({ ...ev.place!, pin: dest }, trip.mode), appleDirections: appleDirections({ ...ev.place!, pin: dest }, trip.mode) };
}

// ---------- open plans: who's far from what ----------

type Crew = Array<{ id: string; name: string; user: User }>;

/** For a "where" tally: each person's trip to each pitched place, the fairest one, and the middle of everyone. */
export function whereTravel(crew: Crew, options: Array<{ id: string; label: string; place?: PlaceIdea }>) {
  const from = crew.map((c) => ({ ...c, o: originOf(c.user) })).filter((c) => c.o);
  const byOption: Record<string, { trips: Array<{ name: string; trip: string; mins: number }>; longest: number } | undefined> = {};
  let fairest: { id: string; label: string; longest: number } | undefined;
  for (const o of options) {
    const pin = o.place?.pin;
    if (!pinFresh(pin) || !from.length) continue;
    const trips = from.map((c) => {
      const t = estimate(c.o!, pin);
      return { name: c.name.split(" ")[0], trip: tripWords(t), mins: t.mins };
    });
    const longest = Math.max(...trips.map((t) => t.mins));
    byOption[o.id] = { trips, longest };
    if (!fairest || longest < fairest.longest) fairest = { id: o.id, label: o.label, longest };
  }
  const placed = Object.keys(byOption).length;
  // Only a clear winner is "fairest": a tie isn't.
  if (fairest && Object.values(byOption).filter((x) => x && x.longest <= fairest!.longest).length > 1) fairest = undefined;
  const mid = from.length >= 2 ? { lat: from.reduce((s, c) => s + c.o!.lat, 0) / from.length, lng: from.reduce((s, c) => s + c.o!.lng, 0) / from.length } : undefined;
  const craving = options.find((o) => !o.place?.pin)?.label;
  return {
    byOption,
    fairest: placed >= 2 ? fairest : undefined,
    middle: mid ? { ...searchNear(craving ?? "restaurants", mid), for: craving ?? "restaurants", note: `The middle of where ${from.map((c) => c.name.split(" ")[0]).join(", ")} are coming from` } : undefined,
  };
}

/** The "getting there" block for one viewer: directions links and, if Huddle knows where they start, a rough time. */
export function gettingThere(place: { name: string; address?: string; pin?: Pin; hidden?: string } | undefined, viewer?: User) {
  if (!place || place.hidden) return undefined;
  const pin = keepPin(place.pin);
  const w = { name: place.name, address: place.address, pin };
  const from = viewer && pin ? originOf(viewer) : undefined;
  const trip = from && pin ? estimate(from, pin) : undefined;
  return {
    ...directions(w),
    fromYou: trip && from ? `${tripWords(trip)} from ${from.from}` : undefined,
    fromYouByMode: from && pin ? (Object.fromEntries(MODES.map((m) => [m, `${tripWords(estimate(from, pin, m))} from ${from.from}`])) as Record<Mode, string>) : undefined,
  };
}

// ---------- place details (with a key), fetched when asked and never saved ----------

const PRICE: Record<string, string> = { PRICE_LEVEL_FREE: "free", PRICE_LEVEL_INEXPENSIVE: "$", PRICE_LEVEL_MODERATE: "$$", PRICE_LEVEL_EXPENSIVE: "$$$", PRICE_LEVEL_VERY_EXPENSIVE: "$$$$" };

/** Is a place with these weekly hours open at this moment? Periods are in the place's local time. */
export function openAt(periods: NonNullable<GPlace["regularOpeningHours"]>["periods"], utcOffsetMinutes: number, when: Date): boolean | undefined {
  if (!periods?.length) return undefined;
  const local = new Date(+when + utcOffsetMinutes * MIN);
  const t = local.getUTCDay() * 1440 + local.getUTCHours() * 60 + local.getUTCMinutes();
  const W = 7 * 1440;
  for (const p of periods) {
    if (!p.close) return true; // open 24 hours
    const s = p.open.day * 1440 + p.open.hour * 60 + p.open.minute;
    let e = p.close.day * 1440 + p.close.hour * 60 + p.close.minute;
    if (e <= s) e += W;
    if ((t >= s && t < e) || (t + W >= s && t + W < e)) return true;
  }
  return false;
}

export interface Lookup {
  name: string;
  address?: string;
  found: string;
  directions: ReturnType<typeof directions>;
  kind?: string;
  rating?: number;
  ratings?: number;
  price?: string;
  openThen?: boolean;
  hoursThatDay?: string;
  closedForGood?: boolean;
  mapsPage?: string;
  pin?: Pin;
}

/** Look a place up: from a pasted link, a name or an address. With a Google key: rating, price and hours too. */
export async function lookup(p: { query?: string; url?: string }, ctx: { at?: Date; near?: LatLng; area?: string } = {}): Promise<Lookup | undefined> {
  let base: PlaceIn | undefined = p.url ? await resolvePlace<PlaceIn>({ name: p.query ?? "", url: p.url }, ctx) : undefined;
  const query = base?.address?.trim() ? `${base.name ?? ""} ${base.address}`.trim() : base?.name?.trim() || p.query?.trim();
  if (!query && !base?.pin) return undefined;
  if (MAPS.google && query) {
    try {
      const x = await googleSearch(`${query}${ctx.area && !p.url ? `, ${ctx.area}` : ""}`, DETAIL_FIELDS, base?.pin ?? ctx.near);
      if (x?.location) {
        const pin = pinOf({ lat: x.location.latitude, lng: x.location.longitude, by: "google", googleId: x.id });
        const w = { name: x.displayName?.text ?? query, address: x.formattedAddress, pin };
        const local = ctx.at && x.utcOffsetMinutes !== undefined ? new Date(+ctx.at + x.utcOffsetMinutes * MIN) : undefined;
        return {
          ...w,
          found: providerName.google,
          directions: directions(w),
          kind: x.primaryTypeDisplayName?.text,
          rating: x.rating,
          ratings: x.userRatingCount,
          price: x.priceLevel ? PRICE[x.priceLevel] : undefined,
          openThen: ctx.at && x.utcOffsetMinutes !== undefined ? openAt(x.regularOpeningHours?.periods, x.utcOffsetMinutes, ctx.at) : undefined,
          hoursThatDay: local ? x.regularOpeningHours?.weekdayDescriptions?.[(local.getUTCDay() + 6) % 7] : undefined,
          closedForGood: x.businessStatus === "CLOSED_PERMANENTLY" || undefined,
          mapsPage: x.googleMapsUri,
        };
      }
    } catch (e) {
      console.error("maps details failed:", (e as Error).message);
    }
  }
  if (!base?.pin && query) base = await resolvePlace({ name: base?.name ?? p.query ?? "", address: base?.address }, ctx);
  if (!base?.name && !base?.address) return undefined;
  const w = { name: base.name || base.address!, address: base.address, pin: base.pin };
  return { ...w, found: providerName[(base.pin?.by ?? "link") as keyof typeof providerName], directions: directions(w) };
}

// ---------- the background pass ----------

let lastTick = 0;
let ticking: Promise<void> | undefined;
const tried = new Map<string, number>();
const tryLater = (k: string) => {
  const t = tried.get(k);
  return t !== undefined && Date.now() - t < 6 * 3_600_000;
};

type Job = { kind: "home"; userId: string; area: string } | { kind: "event"; eventId: string; name: string; address?: string; area?: string; near?: LatLng } | { kind: "pitch"; eventId: string; optionId: string; name: string; address?: string; area?: string; near?: LatLng };

/**
 * Runs before requests, at most every MAPS.tickMs: finds missing pins (home areas, event places,
 * pitched places), drops provider coordinates older than 30 days, and with a key works out live
 * travel times for reminders about to go out. Never throws.
 */
export async function mapsTick(store: { tx<T>(fn: (db: DB) => T): T }) {
  if (Date.now() - lastTick < MAPS.tickMs) return;
  if (ticking) return ticking;
  lastTick = Date.now();
  // .finally runs after the assignment, even when the pass has nothing to wait for.
  ticking = (async () => {
    try {
      const { jobs, soon } = store.tx((db) => plan(db));
      const done: Array<{ job: Job; f: Found | undefined }> = [];
      for (const job of jobs.slice(0, MAPS.google || MAPS.apple ? 4 : 1)) {
        const k = JSON.stringify(job);
        const f = await geocode(job.kind === "home" ? job.area : placeQuery(job, job.area), job.kind === "home" ? undefined : job.near);
        if (!f) tried.set(k, Date.now());
        done.push({ job, f });
      }
      if (done.some((d) => d.f)) store.tx((db) => apply(db, done));
      for (const s of soon) {
        const trips = await liveTrips(s.from, s.dest, "drive", new Date(Date.now() + 15 * MIN));
        trips.forEach((t, i) => t && leaveCache.set(`${s.eventId}:${s.userIds[i]}`, { trip: t, at: Date.now() }));
      }
    } catch (e) {
      console.error("maps pass failed:", (e as Error).message);
    }
  })().finally(() => {
    ticking = undefined;
  });
  return ticking;
}

function plan(db: DB) {
  const jobs: Job[] = [];
  const homeOf = (id: string) => {
    const u = db.users.find((x) => x.id === id);
    return u ? originOf(u) : undefined;
  };
  for (const u of db.users) {
    if (u.homePin && !pinFresh(u.homePin)) u.homePin = undefined;
    if (u.homeArea && u.homePin?.area !== u.homeArea && !tryLater(JSON.stringify({ kind: "home", userId: u.id, area: u.homeArea }))) jobs.push({ kind: "home", userId: u.id, area: u.homeArea });
  }
  const soon: Array<{ eventId: string; dest: LatLng; from: LatLng[]; userIds: string[] }> = [];
  for (const ev of db.events) {
    if (ev.place?.pin && !pinFresh(ev.place.pin)) ev.place.pin = undefined;
    for (const p of ev.polls) for (const o of p.options) if (o.place?.pin && !pinFresh(o.place.pin)) o.place.pin = undefined;
    if (ev.status === "cancelled" || ev.status === "done") continue;
    const host = db.users.find((u) => u.id === ev.hostId);
    const near = homeOf(ev.hostId);
    const area = ev.area ?? host?.homeArea;
    const job = (j: Job) => !tryLater(JSON.stringify(j)) && jobs.push(j);
    if (ev.place && !ev.place.pin && !ev.placeTbd && (ev.place.address || ev.place.url)) job({ kind: "event", eventId: ev.id, name: ev.place.name, address: ev.place.address, area, near });
    for (const p of ev.polls) if (p.kind === "where" && !p.closed) for (const o of p.options) if (o.place && !o.place.pin && (o.place.address || o.place.url)) job({ kind: "pitch", eventId: ev.id, optionId: o.id, name: o.place.name, address: o.place.address, area, near });
    // Live times for the 2-hour reminder, worked out just before it goes out.
    const left = +new Date(ev.startsAt) - Date.now();
    if (liveProvider() && ev.place?.pin && !ev.dateTbd && left > 20 * MIN && left < 2 * 3_600_000 + 10 * MIN && ["inviting", "locked"].includes(ev.status)) {
      const ids = [ev.hostId, ...ev.cohosts, ...ev.invites.filter((i) => i.status === "yes" && i.userId).map((i) => i.userId!)].filter((id) => !db.inbox.some((x) => x.userId === id && x.key === `remind:${ev.id}:2h`) && !leaveCache.has(`${ev.id}:${id}`));
      const withFrom = ids.map((id) => ({ id, o: homeOf(id) })).filter((x) => x.o);
      if (withFrom.length) soon.push({ eventId: ev.id, dest: ev.place.pin, from: withFrom.map((x) => x.o!), userIds: withFrom.map((x) => x.id) });
    }
  }
  return { jobs, soon };
}

function apply(db: DB, done: Array<{ job: Job; f: Found | undefined }>) {
  for (const { job, f } of done) {
    if (!f) continue;
    if (job.kind === "home") {
      const u = db.users.find((x) => x.id === job.userId);
      // About 1 km: an area, not a front door.
      if (u && u.homeArea === job.area) u.homePin = { ...pinOf({ lat: +f.lat.toFixed(2), lng: +f.lng.toFixed(2), by: f.by }), area: job.area };
      continue;
    }
    const ev = db.events.find((e) => e.id === job.eventId);
    if (job.kind === "event" && ev?.place && ev.place.name === job.name && !ev.place.pin) ev.place.pin = pinOf(f);
    if (job.kind === "pitch") {
      const o = ev?.polls.flatMap((p) => p.options).find((x) => x.id === job.optionId);
      if (o?.place && !o.place.pin) o.place.pin = pinOf(f);
    }
  }
}

/** For tests: forget lookups, timers and live times. */
export function resetMaps() {
  cache.clear();
  tried.clear();
  leaveCache.clear();
  lastTick = 0;
  osmNext = 0;
  appleToken = undefined;
}
