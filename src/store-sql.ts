// Production store: SQLite inside one Durable Object. Every record is a row (users, friendships,
// events, inbox items, sessions, connected accounts), kept in memory and written back after each tx, only the rows
// that changed. The Durable Object runs one request at a time, so this is as safe as the file store.
import { emptyDB, upgrade, type DB, type Store } from "./store.js";

// The slice of Cloudflare's SqlStorage this needs (typed here so Node's tsc doesn't need workers types).
export interface Sql {
  exec(query: string, ...bindings: unknown[]): { toArray(): Record<string, unknown>[] };
}

type Kind = "users" | "friendships" | "events" | "inbox" | "sessions" | "accounts";
const KINDS: Kind[] = ["users", "friendships", "events", "inbox", "sessions", "accounts"];
const keyOf = (k: Kind, x: any): string =>
  k === "friendships" ? `${k}:${x.a}:${x.b}` : k === "sessions" ? `${k}:${x.hash}` : `${k}:${x.id}`;

export function sqlStore(sql: Sql): Store {
  sql.exec("CREATE TABLE IF NOT EXISTS docs (k TEXT PRIMARY KEY, kind TEXT NOT NULL, v TEXT NOT NULL)");
  sql.exec("CREATE TABLE IF NOT EXISTS blobs (id TEXT PRIMARY KEY, type TEXT NOT NULL, data BLOB NOT NULL, at TEXT NOT NULL)");

  let snap = new Map<string, string>();
  const load = (): DB => {
    const db = emptyDB();
    snap = new Map();
    for (const row of sql.exec("SELECT k, kind, v FROM docs").toArray()) {
      const kind = row.kind as Kind;
      if (!KINDS.includes(kind)) continue;
      (db[kind] as unknown[]).push(JSON.parse(row.v as string));
      snap.set(row.k as string, row.v as string);
    }
    db.events.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    db.inbox.sort((a, b) => a.at.localeCompare(b.at));
    return upgrade(db);
  };
  let db = load();

  const persist = () => {
    const seen = new Set<string>();
    for (const kind of KINDS)
      for (const x of db[kind] as unknown[]) {
        const k = keyOf(kind, x);
        const v = JSON.stringify(x);
        seen.add(k);
        if (snap.get(k) !== v) {
          sql.exec("INSERT INTO docs (k, kind, v) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", k, kind, v);
          snap.set(k, v);
        }
      }
    for (const k of [...snap.keys()])
      if (!seen.has(k)) {
        sql.exec("DELETE FROM docs WHERE k = ?", k);
        snap.delete(k);
      }
  };

  return {
    tx(fn) {
      try {
        const out = fn(db);
        persist();
        return out;
      } catch (e) {
        db = load(); // drop the half-done changes
        throw e;
      }
    },
    putBlob(id, b) {
      sql.exec("INSERT OR REPLACE INTO blobs (id, type, data, at) VALUES (?, ?, ?, ?)", id, b.type, b.bytes, new Date().toISOString());
    },
    getBlob(id) {
      const row = sql.exec("SELECT type, data FROM blobs WHERE id = ?", id).toArray()[0];
      if (!row) return undefined;
      return { type: row.type as string, bytes: new Uint8Array(row.data as ArrayBuffer) };
    },
    delBlob(id) {
      sql.exec("DELETE FROM blobs WHERE id = ?", id);
    },
  };
}
