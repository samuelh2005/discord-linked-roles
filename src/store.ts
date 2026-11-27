import Database from 'better-sqlite3';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { config } from './config.js';

const key = Buffer.from(config.TOKEN_ENC_KEY, 'base64');
if (key.length !== 32) throw new Error('TOKEN_ENC_KEY must be 32 bytes, base64-encoded');

// AES-256-GCM, layout: iv(12) | tag(16) | ciphertext
function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), enc]).toString('base64');
}

function decrypt(blob: string): string {
  const buf = Buffer.from(blob, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', key, buf.subarray(0, 12));
  decipher.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString('utf8');
}

const db = new Database(config.DATABASE_PATH);
db.pragma('journal_mode = WAL');
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    logto_user_id  TEXT PRIMARY KEY,
    refresh_token  TEXT NOT NULL,          -- Logto refresh token, encrypted
    last_metadata  TEXT,                   -- JSON of last metadata pushed to Discord
    last_synced_at INTEGER,
    needs_reauth   INTEGER NOT NULL DEFAULT 0
  )
`);

const upsert = db.prepare(`
  INSERT INTO users (logto_user_id, refresh_token, needs_reauth)
  VALUES (?, ?, 0)
  ON CONFLICT(logto_user_id) DO UPDATE SET refresh_token = excluded.refresh_token, needs_reauth = 0
`);
const selectOne = db.prepare(
  'SELECT refresh_token, last_metadata, needs_reauth FROM users WHERE logto_user_id = ?'
);
const selectActive = db.prepare('SELECT logto_user_id FROM users WHERE needs_reauth = 0');
const markSynced = db.prepare(
  'UPDATE users SET last_metadata = ?, last_synced_at = ? WHERE logto_user_id = ?'
);
const markReauth = db.prepare('UPDATE users SET needs_reauth = 1 WHERE logto_user_id = ?');

type Row = { refresh_token: string; last_metadata: string | null; needs_reauth: number };

export const store = {
  saveRefreshToken(userId: string, refreshToken: string) {
    upsert.run(userId, encrypt(refreshToken));
  },
  get(userId: string) {
    const row = selectOne.get(userId) as Row | undefined;
    if (!row) return null;
    return {
      refreshToken: decrypt(row.refresh_token),
      lastMetadata: row.last_metadata as string | null,
      needsReauth: row.needs_reauth === 1,
    };
  },
  activeUserIds(): string[] {
    return (selectActive.all() as { logto_user_id: string }[]).map((r) => r.logto_user_id);
  },
  recordSync(userId: string, metadataJson: string) {
    markSynced.run(metadataJson, Date.now(), userId);
  },
  markNeedsReauth(userId: string) {
    markReauth.run(userId);
  },
};
