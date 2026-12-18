# Digital Takhleeq POS

**Your entire shop. One mobile app.** A mobile-first point-of-sale for Pakistani kiryana, grocery and general stores.

- Product and architecture baseline: [`scratchpad.md`](scratchpad.md)
- Decisions: [`docs/adr/`](docs/adr/README.md)
- Roadmap and status: [`docs/roadmap.md`](docs/roadmap.md)
- API reference: [identity](docs/api/identity.md) · [catalogue](docs/api/catalog.md) · [sales & stock](docs/api/sales-inventory.md)

## Repository layout

```text
apps/
  api/            NestJS modular-monolith API (TypeScript)
  android-pos/    Android POS app (Kotlin + Compose) — see its README
packages/         shared TS packages (added when needed)
docs/             ADRs, hardware matrix, roadmap
docker-compose.yml  local PostgreSQL
```

## Prerequisites

- Node.js 24+ and pnpm (`npm i -g pnpm`)
- Docker Desktop (running)
- Android Studio (for the mobile app)

## Run locally

```bash
cp .env.example .env
pnpm install
pnpm db:up                 # start PostgreSQL in Docker
pnpm db:migrate            # apply database migrations
pnpm dev:api               # http://localhost:3000/api/v1/health
```

## Checks

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm test:e2e     # needs PostgreSQL running (pnpm db:up); each test file uses its own throwaway database
pnpm build
```

CI runs the same checks on every push to `main` (`.github/workflows/api.yml`).
