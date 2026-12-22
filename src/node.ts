// Run Huddle under Node: a plain http server that hands each request to the shared app, with the
// data in a JSON file (fileStore) and PNGs drawn by the WebAssembly renderer.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { createRequire } from "node:module";
import { makeApp } from "./app.js";
import { makeRenderer } from "./render.js";
import { meetingConfig, type MeetingConfig } from "./meetings.js";
import { stripeConfig, type StripeConfig } from "./stripe.js";
import type { Store } from "./store.js";

const require = createRequire(import.meta.url);
const FONTS = ["Syne_700Bold.ttf", "Syne_800ExtraBold.ttf", "Onest_400Regular.ttf", "Onest_600SemiBold.ttf"];

export const nodePng = makeRenderer(async () => ({
  wasm: readFileSync(require.resolve("@resvg/resvg-wasm/index_bg.wasm")),
  fonts: FONTS.map((f) => new Uint8Array(readFileSync(new URL(`../assets/fonts/${f}`, import.meta.url)))),
}));

/** The address a phone on the same wifi can reach: a private-range address on a real interface, not a VPN tunnel. */
export function lanUrl(port: number) {
  const candidates = Object.entries(networkInterfaces())
    .flatMap(([name, list]) => (list ?? []).map((n) => ({ name, ...n })))
    .filter((n) => n.family === "IPv4" && !n.internal && !/^(utun|tun|tap|wg|ppp|ipsec|bridge|vmnet|docker)/.test(n.name));
  const isPrivate = (a: string) => /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a);
  const best = candidates.find((n) => /^en\d/.test(n.name) && isPrivate(n.address)) ?? candidates.find((n) => isPrivate(n.address)) ?? candidates[0];
  return `http://${best?.address ?? "localhost"}:${port}`;
}

const MAX = 7 * 1024 * 1024;

export function startNode(store: Store, opts: { port: number; host?: string; publicUrl?: string; meetings?: MeetingConfig; stripe?: StripeConfig }) {
  const app = makeApp({ store, png: nodePng, publicUrl: opts.publicUrl, limits: process.env, meetings: opts.meetings ?? meetingConfig(process.env), stripe: opts.stripe ?? stripeConfig(process.env) });
  const http = createServer(async (req, res) => {
    try {
      const chunks: Buffer[] = [];
      let size = 0;
      if (req.method !== "GET" && req.method !== "HEAD")
        for await (const c of req) {
          size += (c as Buffer).length;
          if (size > MAX) {
            res.writeHead(413).end("Too big");
            return;
          }
          chunks.push(c as Buffer);
        }
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(", ") : v);
      const request = new Request(`http://${req.headers.host ?? "localhost"}${req.url ?? "/"}`, { method: req.method, headers, body: chunks.length ? Buffer.concat(chunks) : undefined });
      const r = await app(request, { ip: req.socket.remoteAddress });
      const out: Record<string, string | string[]> = {};
      r.headers.forEach((v, k) => k !== "set-cookie" && (out[k] = v));
      const sc = r.headers.getSetCookie();
      if (sc.length) out["set-cookie"] = sc;
      res.writeHead(r.status, out);
      res.end(r.body ? Buffer.from(await r.arrayBuffer()) : undefined);
    } catch (e) {
      console.error(e);
      if (!res.headersSent) res.writeHead(500).end("Server error");
    }
  });
  return new Promise<{ close: () => void }>((resolve) => http.listen(opts.port, opts.host ?? "0.0.0.0", () => resolve({ close: () => http.close() })));
}
