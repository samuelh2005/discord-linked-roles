import { config } from './config.js';
import { NeedsReauthError } from './errors.js';

const API = 'https://discord.com/api/v10';

export type RoleMetadata = Record<string, string | number | boolean>;

// Discord metadata types: 7 = BOOLEAN_EQUAL
export const metadataSchema = [
  { key: 'is_member', name: 'Member', description: 'Holds the Member role', type: 7 },
  { key: 'is_staff', name: 'Staff', description: 'Holds the Staff role', type: 7 },
];

/** One-time (re-run whenever the schema changes). Uses the bot token. */
export async function registerMetadata() {
  const res = await fetch(`${API}/applications/${config.DISCORD_APP_ID}/role-connections/metadata`, {
    method: 'PUT',
    headers: {
      Authorization: `Bot ${config.DISCORD_BOT_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(metadataSchema),
  });
  if (!res.ok) throw new Error(`Discord ${res.status}: ${await res.text()}`);
  return res.json();
}

/** Per-user update. Uses the *user's* Discord access token (scope role_connections.write). */
export async function pushRoleConnection(discordAccessToken: string, metadata: RoleMetadata) {
  const send = () =>
    fetch(`${API}/users/@me/applications/${config.DISCORD_APP_ID}/role-connection`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${discordAccessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ platform_name: config.PLATFORM_NAME, metadata }),
    });

  let res = await send();
  if (res.status === 429) {
    const { retry_after } = (await res.json().catch(() => ({}))) as { retry_after?: number };
    await new Promise((r) => setTimeout(r, Math.ceil((retry_after ?? 1) * 1000)));
    res = await send();
  }
  if (res.status === 401 || res.status === 403) {
    throw new NeedsReauthError(`Discord rejected the token (${res.status})`);
  }
  if (!res.ok) throw new Error(`Discord ${res.status}: ${await res.text()}`);
}
