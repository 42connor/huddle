// Local store: one owner-only JSON file plus a folder of uploaded images. For running on your own
// machine and for tests; production uses store-sql.ts.
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { emptyDB, upgrade, type DB, type Store } from "./store.js";

export function dataDir(): string {
  return process.env.HUDDLE_DATA_DIR ?? join(homedir(), ".huddle");
}

export function fileStore(dir: string = dataDir()): Store & { file: string } {
  const file = join(dir, "huddle.json");
  const blobs = join(dir, "blobs");
  const load = (): DB => upgrade(existsSync(file) ? { ...emptyDB(), ...JSON.parse(readFileSync(file, "utf8")) } : emptyDB());
  const save = (db: DB) => {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmp = file + ".tmp";
    writeFileSync(tmp, JSON.stringify(db), { mode: 0o600 });
    renameSync(tmp, file);
    chmodSync(file, 0o600);
  };
  const safe = (id: string) => (/^[\w-]{4,40}$/.test(id) ? id : "_bad");
  return {
    file,
    tx(fn) {
      const db = load();
      const out = fn(db);
      save(db);
      return out;
    },
    putBlob(id, b) {
      mkdirSync(blobs, { recursive: true, mode: 0o700 });
      writeFileSync(join(blobs, safe(id)), b.bytes, { mode: 0o600 });
      writeFileSync(join(blobs, safe(id) + ".type"), b.type, { mode: 0o600 });
    },
    getBlob(id) {
      const p = join(blobs, safe(id));
      if (!existsSync(p)) return undefined;
      return { type: readFileSync(p + ".type", "utf8"), bytes: new Uint8Array(readFileSync(p)) };
    },
    delBlob(id) {
      rmSync(join(blobs, safe(id)), { force: true });
      rmSync(join(blobs, safe(id) + ".type"), { force: true });
    },
  };
}
