import { createHash, randomBytes } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { config } from './config.js';
import { NeedsLinkError, NeedsReauthError } from './errors.js';

const issuer = `${config.LOGTO_ENDPOINT}/oidc`;
const jwks = createRemoteJWKSet(new URL(`${issuer}/jwks`));

// The Account API path. Logto's guide shows /my-account/..., its OpenAPI reference shows
// /api/my-account/.... If one 404s on a known-good user, switch the prefix here.
const ACCOUNT_API = `${config.LOGTO_ENDPOINT}/my-account`;

const basic = (id: string, secret: string) =>
  'Basic ' + Buffer.from(`${id}:${secret}`).toString('base64');

/* ------------------------- OIDC client (acts as the user) ------------------------- */

export function createAuthRequest(opts: { force: boolean }) {
  const state = randomBytes(16).toString('base64url');
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');

  const url = new URL(`${issuer}/auth`);
  url.searchParams.set('client_id', config.LOGTO_APP_ID);
  url.searchParams.set('redirect_uri', `${config.BASE_URL}/callback`);
  url.searchParams.set('response_type', 'code');
  // `identities` is needed for the Account API; `offline_access` + prompt=consent yields a refresh token.
  url.searchParams.set('scope', 'openid offline_access identities');
  url.searchParams.set('state', state);
  url.searchParams.set('code_challenge', challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  // `force` makes Logto re-run sign-in so the Discord connector re-stores tokens with current scopes.
  url.searchParams.set('prompt', opts.force ? 'login consent' : 'consent');
  if (config.LOGTO_DIRECT_SIGN_IN) {
    url.searchParams.set('direct_sign_in', config.LOGTO_DIRECT_SIGN_IN);
  }
  return { url: url.toString(), state, verifier };
}

type TokenResponse = {
  access_token: string;
  refresh_token?: string;
  id_token?: string;
};

async function tokenRequest(params: Record<string, string>): Promise<TokenResponse> {
  const res = await fetch(`${issuer}/token`, {
    method: 'POST',
    headers: {
      Authorization: basic(config.LOGTO_APP_ID, config.LOGTO_APP_SECRET),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams(params),
  });
  if (!res.ok) {
    const body = await res.text();
    // invalid_grant = refresh token revoked/expired/already rotated
    if (res.status === 400 && body.includes('invalid_grant')) {
      throw new NeedsReauthError('Logto refresh token no longer valid');
    }
    throw new Error(`Logto token endpoint ${res.status}: ${body}`);
  }
  return (await res.json()) as TokenResponse;
}

export async function exchangeCode(code: string, verifier: string) {
  const tokens = await tokenRequest({
    grant_type: 'authorization_code',
    code,
    code_verifier: verifier,
    redirect_uri: `${config.BASE_URL}/callback`,
  });
  if (!tokens.id_token) throw new Error('No id_token returned');
  const { payload } = await jwtVerify(tokens.id_token, jwks, {
    issuer,
    audience: config.LOGTO_APP_ID,
  });
  if (!payload.sub) throw new Error('id_token has no sub');
  return {
    userId: payload.sub,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
  };
}

/** No `resource` => opaque access token, which is what the Account API expects. */
export async function refreshTokens(refreshToken: string) {
  const tokens = await tokenRequest({ grant_type: 'refresh_token', refresh_token: refreshToken });
  // Logto may rotate refresh tokens; the caller must persist the new one if present.
  return { accessToken: tokens.access_token, refreshToken: tokens.refresh_token };
}

/* --------------------- Account API: Discord token from the vault --------------------- */

export async function getDiscordToken(logtoAccessToken: string) {
  const res = await fetch(`${ACCOUNT_API}/identities/${config.LOGTO_DISCORD_TARGET}/access-token`, {
    headers: { Authorization: `Bearer ${logtoAccessToken}` },
  });
  if (res.status === 404) throw new NeedsLinkError('No Discord identity or stored token');
  if (res.status === 401) throw new NeedsReauthError('Stored Discord token expired and not refreshable');
  if (!res.ok) throw new Error(`Account API ${res.status}: ${await res.text()}`);
  return (await res.json()) as { access_token: string; scope?: string; expires_in?: number };
}

/* ------------------------- Management API (M2M, reads roles) ------------------------- */

let m2m: { token: string; expiresAt: number } | null = null;

async function getM2MToken(): Promise<string> {
  if (m2m && m2m.expiresAt > Date.now() + 30_000) return m2m.token;
  const res = await fetch(`${issuer}/token`, {
    method: 'POST',
    headers: {
      Authorization: basic(config.LOGTO_M2M_ID, config.LOGTO_M2M_SECRET),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      resource: config.LOGTO_MGMT_RESOURCE,
      scope: 'all',
    }),
  });
  if (!res.ok) throw new Error(`Logto M2M token ${res.status}: ${await res.text()}`);
  const data = (await res.json()) as { access_token: string; expires_in: number };
  m2m = { token: data.access_token, expiresAt: Date.now() + data.expires_in * 1000 };
  return data.access_token;
}

export async function getUserRoleNames(userId: string): Promise<string[]> {
  const res = await fetch(`${config.LOGTO_ENDPOINT}/api/users/${userId}/roles?page_size=100`, {
    headers: { Authorization: `Bearer ${await getM2MToken()}` },
  });
  if (!res.ok) throw new Error(`Logto roles ${res.status}: ${await res.text()}`);
  return ((await res.json()) as { name: string }[]).map((r) => r.name);
}
