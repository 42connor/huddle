#!/usr/bin/env node
// huddle serve [--port 8787] [--url https://public.example]   run Huddle locally (site + MCP at /mcp)
// huddle add --name "Connor Hood" [--username connor] [--agent Juniper]
//                                                            make an account; prints its private MCP link
// huddle muse-plugin --url <your MCP link> [--out ./huddle-muse]
//                                                            write a Muse plugin folder for that link
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileStore } from "./store-file.js";
import { createUser, liveCode } from "./social.js";
import { lanUrl, startNode } from "./node.js";
import { musePluginFiles } from "./muse.js";

const [cmd, ...rest] = process.argv.slice(2);
const arg = (k: string) => {
  const i = rest.indexOf(`--${k}`);
  return i >= 0 ? rest[i + 1] : undefined;
};
const port = Number(arg("port") ?? process.env.PORT ?? 8787);
const publicUrl = arg("url") ?? process.env.HUDDLE_PUBLIC_URL;

if (cmd === "serve") {
  const store = fileStore();
  await startNode(store, { port, publicUrl });
  console.log(`Huddle on http://localhost:${port} (on your wifi: ${lanUrl(port)})  data: ${store.file}`);
} else if (cmd === "add") {
  const name = arg("name") ?? (console.error("--name is required"), process.exit(1));
  const store = fileStore();
  const { user, token } = store.tx((db) => {
    const r = createUser(db, { name, username: arg("username"), agentName: arg("agent"), agentPlatform: arg("platform") ?? "Muse", interests: arg("interests")?.split(",") });
    liveCode(db, r.user);
    return r;
  });
  const base = (publicUrl ?? lanUrl(port)).replace(/\/$/, "");
  console.log(`@${user.username} created.\nPrivate MCP link (shown once): ${base}/mcp/u/${token}\nConnect page: ${base}/c/${user.connectCode}`);
} else if (cmd === "muse-plugin") {
  const url = arg("url") ?? (console.error("--url is required (your private MCP link)"), process.exit(1));
  const out = resolve(arg("out") ?? "huddle-muse");
  if (existsSync(out)) (console.error(`${out} already exists`), process.exit(1));
  for (const [p, c] of Object.entries(musePluginFiles(url))) {
    mkdirSync(dirname(join(out, p)), { recursive: true, mode: 0o700 });
    writeFileSync(join(out, p), c, { mode: 0o600 });
  }
  console.log(`Wrote ${out}\nInstall: muse plugins install ${out}`);
} else {
  console.log("usage: huddle serve | add --name <name> | muse-plugin --url <link>");
}
