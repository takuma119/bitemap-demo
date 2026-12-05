# BiteMap

BiteMap is a real app built from the v5 prototype: fictional places and people on a real map,
with meals, intents and creatures. The full spec lives in `.claude/spec/`.

## Development

Prerequisites: Node 22 and pnpm 12.

```bash
pnpm install
```

### Dev servers

```bash
pnpm dev
```

Runs the Vite web app on `http://127.0.0.1:5180` and the Fastify API server on
`http://127.0.0.1:5181` (health check: `curl -s http://127.0.0.1:5181/healthz`).
Override the ports with `WEB_PORT` / `PORT`; check that they are free first with `ss -ltn`.
Ports are strict, so a busy port fails rather than silently shifting.

### Checks

```bash
pnpm check   # prettier --check, eslint, tsc, Vitest, build
pnpm e2e     # Playwright smoke tests (Chromium)
```

Playwright's Chromium is already cached on this VM for the pinned `@playwright/test` version.
Only if it is missing, install it once with
`pnpm --filter @bitemap/e2e exec playwright install chromium`.

### Environment

The server and Vite read their settings from the process environment; nothing loads a `.env`
file yet. For example: `PORT=5191 WEB_PORT=5190 pnpm dev`. `.env.example` documents every key
and the WP that starts using it. Real secrets live in `~/.config/bitemap/env` (mode 600), which
the systemd service loads from WP6.3. They never go in git.

### Database

`pnpm db:generate`, `pnpm db:migrate` and `pnpm db:reset` arrive in WP0.6 (they exit 1 until then).

### Layout

| Path              | Package           | Purpose                                             |
| ----------------- | ----------------- | --------------------------------------------------- |
| `apps/web`        | `@bitemap/web`    | React 19 + Vite SPA                                 |
| `apps/server`     | `@bitemap/server` | Fastify 5 API, jobs, mock driver                    |
| `packages/shared` | `@bitemap/shared` | zod schemas, catalogs, constants, pure domain logic |
| `e2e`             | `@bitemap/e2e`    | Playwright journeys and visual parity               |
| `design/`         | —                 | v5 prototype (read-only reference)                  |
| `.claude/spec/`   | —                 | the spec                                            |
