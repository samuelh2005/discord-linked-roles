import { pushRoleConnection } from './discord.js';
import { NeedsReauthError } from './errors.js';
import { getDiscordToken, refreshTokens } from './logto.js';
import { computeMetadata } from './roles.js';
import { store } from './store.js';

const REQUIRED_SCOPE = 'role_connections.write';

/** Push metadata using a Logto access token we already hold (callback path). */
export async function syncWithAccessToken(userId: string, logtoAccessToken: string) {
  const metadata = await computeMetadata(userId);
  const discord = await getDiscordToken(logtoAccessToken);
  if (discord.scope && !discord.scope.split(/[ ,]/).includes(REQUIRED_SCOPE)) {
    throw new NeedsReauthError(`Stored Discord token lacks ${REQUIRED_SCOPE}`);
  }
  await pushRoleConnection(discord.access_token, metadata);
  store.recordSync(userId, JSON.stringify(metadata));
  return metadata;
}

/** Background path: refresh Logto tokens from the stored refresh token, then push. */
export async function syncUser(userId: string, opts: { force?: boolean } = {}) {
  const row = store.get(userId);
  if (!row || row.needsReauth) throw new NeedsReauthError('User must visit /linked-role again');

  // Cheap check first: skip Logto refresh + Discord call when nothing changed.
  const metadata = await computeMetadata(userId);
  if (!opts.force && JSON.stringify(metadata) === row.lastMetadata) return { skipped: true };

  try {
    const tokens = await refreshTokens(row.refreshToken);
    if (tokens.refreshToken) store.saveRefreshToken(userId, tokens.refreshToken);
    await syncWithAccessToken(userId, tokens.accessToken);
    return { skipped: false };
  } catch (err) {
    if (err instanceof NeedsReauthError) store.markNeedsReauth(userId);
    throw err;
  }
}

let running = false;

export async function syncAll() {
  if (running) return;
  running = true;
  const stats = { ok: 0, skipped: 0, failed: 0 };
  try {
    for (const userId of store.activeUserIds()) {
      try {
        const r = await syncUser(userId);
        r.skipped ? stats.skipped++ : stats.ok++;
      } catch (err) {
        stats.failed++;
        console.warn(`[sync] ${userId}:`, err instanceof Error ? err.message : err);
      }
      await new Promise((r) => setTimeout(r, 100)); // stay well under Discord rate limits
    }
  } finally {
    running = false;
  }
  console.log('[sync] done', stats);
}
