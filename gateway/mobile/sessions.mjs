import { randomUUID } from "node:crypto";
import { token, digest } from "../store.mjs";
const ACCESS_MS = 15 * 60 * 1000,
  REFRESH_MS = 30 * 24 * 3600 * 1000;
const valid = (value) =>
  typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
export class MobileSessions {
  constructor(store) {
    this.store = store;
    this.db = store.db;
    this.db.exec(`
 CREATE TABLE IF NOT EXISTS mobile_devices(id TEXT PRIMARY KEY,userId TEXT NOT NULL REFERENCES users(id),name TEXT NOT NULL,created INTEGER NOT NULL,lastSeen INTEGER NOT NULL,expires INTEGER NOT NULL,revoked INTEGER NOT NULL DEFAULT 0);
 CREATE TABLE IF NOT EXISTS mobile_access(hash TEXT PRIMARY KEY,deviceId TEXT NOT NULL REFERENCES mobile_devices(id),expires INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS mobile_refresh(hash TEXT PRIMARY KEY,deviceId TEXT NOT NULL REFERENCES mobile_devices(id),expires INTEGER NOT NULL,used INTEGER NOT NULL DEFAULT 0);
 CREATE INDEX IF NOT EXISTS mobile_devices_user ON mobile_devices(userId);
 `);
  }
  issue(user, name = "Mobile device") {
    const id = randomUUID(),
      now = Date.now();
    this.db
      .prepare("INSERT INTO mobile_devices VALUES(?,?,?,?,?,?,0)")
      .run(id, user.id, String(name).slice(0, 80), now, now, now + REFRESH_MS);
    return this.tokens(id);
  }
  tokens(deviceId) {
    const accessToken = token(),
      refreshToken = token(),
      now = Date.now();
    this.db.prepare("DELETE FROM mobile_access WHERE expires<?").run(now);
    this.db.prepare("DELETE FROM mobile_refresh WHERE expires<?").run(now);
    this.db
      .prepare("INSERT INTO mobile_access VALUES(?,?,?)")
      .run(digest(accessToken), deviceId, now + ACCESS_MS);
    this.db
      .prepare("INSERT INTO mobile_refresh VALUES(?,?,?,0)")
      .run(digest(refreshToken), deviceId, now + REFRESH_MS);
    this.db
      .prepare("UPDATE mobile_devices SET lastSeen=?,expires=? WHERE id=?")
      .run(now, now + REFRESH_MS, deviceId);
    return {
      accessToken,
      refreshToken,
      accessExpires: now + ACCESS_MS,
      refreshExpires: now + REFRESH_MS,
      deviceId,
    };
  }
  authenticate(header) {
    const raw =
      typeof header === "string" && header.startsWith("Bearer ")
        ? header.slice(7)
        : null;
    if (!valid(raw)) return;
    const row = this.db
      .prepare(
        "SELECT a.expires AS accessExpires,d.* FROM mobile_access a JOIN mobile_devices d ON d.id=a.deviceId WHERE a.hash=? AND a.expires>? AND d.revoked=0 AND d.expires>?",
      )
      .get(digest(raw), Date.now(), Date.now());
    if (!row) return;
    const user = this.store.user(row.userId);
    if (!user?.enabled) return;
    return {
      id: "mobile:" + row.id,
      deviceId: row.id,
      user,
      accessExpires: row.accessExpires,
    };
  }
  rotate(raw) {
    if (!valid(raw)) return;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const row = this.db
        .prepare(
          "SELECT r.*,d.userId,d.revoked FROM mobile_refresh r JOIN mobile_devices d ON d.id=r.deviceId WHERE r.hash=? AND r.expires>?",
        )
        .get(digest(raw), Date.now());
      if (!row || row.revoked) {
        this.db.exec("COMMIT");
        return;
      }
      if (row.used) {
        this.revoke(row.deviceId);
        this.db.exec("COMMIT");
        return;
      }
      const user = this.store.user(row.userId);
      if (!user?.enabled) {
        this.db.exec("COMMIT");
        return;
      }
      this.db
        .prepare("UPDATE mobile_refresh SET used=1 WHERE hash=?")
        .run(digest(raw));
      const result = this.tokens(row.deviceId);
      this.db.exec("COMMIT");
      return { ...result, user };
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  revoke(id) {
    this.onRevoke?.(id);
    this.db.prepare("UPDATE mobile_devices SET revoked=1 WHERE id=?").run(id);
    this.db.prepare("DELETE FROM mobile_access WHERE deviceId=?").run(id);
  }
  revokeUser(userId, except = "") {
    for (const d of this.db
      .prepare("SELECT id FROM mobile_devices WHERE userId=? AND id<>?")
      .all(userId, except))
      this.revoke(d.id);
  }
  devices(userId) {
    return this.db
      .prepare(
        "SELECT id,name,created,lastSeen,expires FROM mobile_devices WHERE userId=? AND revoked=0 AND expires>? ORDER BY lastSeen DESC",
      )
      .all(userId, Date.now());
  }
}
