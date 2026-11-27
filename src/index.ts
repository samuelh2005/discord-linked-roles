import { timingSafeEqual } from 'node:crypto';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { deleteCookie, getSignedCookie, setSignedCookie } from 'hono/cookie';
import { config } from './config.js';
import { NeedsLinkError, NeedsReauthError } from './errors.js';
import { createAuthRequest, exchangeCode } from './logto.js';
import { store } from './store.js';
import { syncAll, syncUser, syncWithAccessToken } from './sync.js';

const app = new Hono();
const FLOW_COOKIE = 'lr_flow';
const cookieOpts = {
  httpOnly: true,
  secure: config.BASE_URL.startsWith('https'),
  sameSite: 'Lax' as const, // callback is a top-level redirect from Logto
  path: '/',
  maxAge: 600,
};

type Flow = { state: string; verifier: string; retried: boolean };

const page = (title: string, body: string) =>
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<body style="font-family:system-ui;max-width:32rem;margin:4rem auto;padding:0 1rem">
<h1>${title}</h1><p>${body}</p></body>`;

app.get('/health', (c) => c.text('ok'));

// Discord "Linked Roles Verification URL" points here.
app.get('/linked-role', async (c) => {
  const retried = c.req.query('retry') === '1';
  const { url, state, verifier } = createAuthRequest({ force: retried });
  const flow: Flow = { state, verifier, retried };
  await setSignedCookie(c, FLOW_COOKIE, JSON.stringify(flow), config.COOKIE_SECRET, cookieOpts);
  return c.redirect(url);
});

// Logto redirects back here after sign-in (which went through Discord).
app.get('/callback', async (c) => {
  const raw = await getSignedCookie(c, config.COOKIE_SECRET, FLOW_COOKIE);
  deleteCookie(c, FLOW_COOKIE, { path: '/' });
  if (!raw) return c.html(page('Session expired', 'Please start again from Discord.'), 400);
  const flow = JSON.parse(raw) as Flow;

  const { code, state, error } = c.req.query();
  if (error) return c.html(page('Sign-in cancelled', 'Return to Discord to try again.'), 400);
  if (!code || state !== flow.state) {
    return c.html(page('Invalid request', 'State mismatch. Please start again from Discord.'), 400);
  }

  try {
    const { userId, accessToken, refreshToken } = await exchangeCode(code, flow.verifier);
    if (refreshToken) store.saveRefreshToken(userId, refreshToken);
    await syncWithAccessToken(userId, accessToken);
    return c.html(page('All set', 'Your roles are linked. You can close this tab and return to Discord.'));
  } catch (err) {
    if ((err instanceof NeedsReauthError || err instanceof NeedsLinkError) && !flow.retried) {
      return c.redirect('/linked-role?retry=1'); // one forced re-auth through Discord, then give up
    }
    if (err instanceof NeedsLinkError) {
      return c.html(
        page('Discord not linked', 'Sign in with your Discord account so we can link it to your profile.'),
        400
      );
    }
    console.error('[callback]', err);
    return c.html(page('Something went wrong', 'Please try again later.'), 500);
  }
});

// Trigger a resync from your own admin tooling after changing a user's Logto roles.
app.post('/internal/resync/:userId', async (c) => {
  const given = Buffer.from(c.req.header('authorization') ?? '');
  const expected = Buffer.from(`Bearer ${config.INTERNAL_API_TOKEN}`);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return c.text('unauthorized', 401);
  }
  try {
    return c.json(await syncUser(c.req.param('userId'), { force: true }));
  } catch (err) {
    if (err instanceof NeedsReauthError) return c.json({ error: 'needs_reauth' }, 409);
    console.error('[resync]', err);
    return c.json({ error: 'sync_failed' }, 502);
  }
});

const server = serve({ fetch: app.fetch, port: config.PORT }, (info) => {
  console.log(`Listening on :${info.port}`);
});

// Roles can change in Logto without any event we can hook, so reconcile periodically.
setInterval(() => void syncAll(), config.RESYNC_INTERVAL_MIN * 60_000);

// As PID 1 in a container Node ignores SIGTERM unless we handle it; without this
// `docker stop` (and Coolify redeploys) wait out the kill timeout.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    console.log(`${signal} received, shutting down`);
    server.close();
    process.exit(0);
  });
}
