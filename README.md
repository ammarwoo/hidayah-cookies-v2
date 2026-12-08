# Hidayah Cookies v2

Single-owner mobile-first web app for **Hidayah Cookies**, built on Cloudflare Workers + Hono + D1 + React, with Cloudflare Access login and full product cost management.

## Phase 1: Foundation & Login
- Cloudflare Workers + Hono API (`src/index.ts`)
- Cloudflare Access JWT verification middleware (`src/auth/access.ts`) — verifies signature via JWKS, issuer, audience, expiry, and single allowed owner email (`ALLOWED_EMAIL`).
- Public `*.workers.dev` and preview URLs disabled (`wrangler.jsonc`).
- Local D1 init migration (`migrations/0001_init.sql`).
- Mobile-first English React shell (`web/`).
- Unit tests (`test/auth.test.ts`) and GitHub Actions CI (`.github/workflows/ci.yml`).

## Local Development

```bash
cp .dev.vars.example .dev.vars
npm install
npm run db:migrate:local
npm run dev
```

## Verification

```bash
npm run typecheck
npm test
npm run build
```
