# discord-linked-roles

Discord Linked Roles backed by Logto roles (Member / Staff). Hono + TypeScript + pnpm.

```sh
pnpm install
pnpm approve-builds      # allow better-sqlite3's native build if pnpm blocked it
cp .env.example .env     # fill in
pnpm register            # one-time: push the metadata schema to Discord
pnpm dev
```

Set the Discord "Linked Roles Verification URL" to `${BASE_URL}/linked-role`.
Add `role_connections.write` to the Logto Discord connector's scopes and enable
"Store tokens for persistent API access".

Trigger a resync after changing roles:

```sh
curl -X POST -H "Authorization: Bearer $INTERNAL_API_TOKEN" $BASE_URL/internal/resync/<logtoUserId>
```

## Deploying on Coolify

1. Push this project to a Git repository.
2. In Coolify: **New Resource -> Docker Compose**, pointing at the repo (build pack: Docker Compose).
3. Set the `app` service's domain **with the port**, e.g. `https://linked-roles.example.com:3000`,
   and set `BASE_URL` to the same URL without the port.
4. Fill in the environment variables Coolify detects from `docker-compose.yml`.
5. Add `${BASE_URL}/callback` as a redirect URI on the Logto web app, and set the Discord
   "Linked Roles Verification URL" to `${BASE_URL}/linked-role`.
6. Deploy, then register the metadata schema once from a shell with the same env
   (locally: `pnpm register`).

SQLite lives in the `linked-roles-data` volume. Run a single replica only.
