# nexus-meals

Meals service for NexusOfConstructs: recipes, the ingredient catalog, the weekly meal plan and the shopping list.
NestJS + Prisma (MySQL), served behind Traefik at `/api/meals`.

Part of [Nexus of Constructs](https://nexusofconstructs.de), a set of
independent services behind one sign-in. Infrastructure (Traefik, Keycloak,
MySQL, RabbitMQ, networks) comes from
[nexus-infra](https://github.com/JanikGeist/nexus-infra), the shared libraries
from [nexus-packages](https://github.com/JanikGeist/nexus-packages).

Users are identified by the Keycloak access token Traefik passes on
(`X-Auth-Request-Access-Token`), verified against the realm's JWKS; every query
is scoped to its `sub`. Recipe cover images are stored in the user's files in
[nexus-files](https://github.com/JanikGeist/nexus-files). Routes marked
`@McpTool` are offered as `meals_*` tools by
[nexus-mcp](https://github.com/JanikGeist/nexus-mcp); where an AI client needs a
different shape than the web app, the tool has its own route
(`POST /recipes/text-only`, `GET /plan/week`, `POST /plan/week/open`,
`GET /plan/week/suggestions`, `GET`/`DELETE /plan/days/{date}`, `POST /shopping/ticked/remove`) and the
web route is not a tool; removing a plan entry, clearing a day, removing a shopping line or
removing the ticked lines (`GET /shopping/ticked` shows which; its `count` is the
`expectedCount` the approval is bound to, a different number is a 409) is a sensitive
tool that needs the user's approval first. Days are Europe/Berlin; week responses carry `from`
(Monday) and `to` (Sunday) next to `weekStart` and `days`.

## Ingredient data

The global ingredient catalog is seeded from `seed/ingredients.bls.json`, whose
names are adapted from the Max Rubner-Institut's Bundeslebensmittelschlüssel
(BLS) 4.0 under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). That
file is third-party data, not covered by this repo's Apache-2.0 license; see
[NOTICE](NOTICE). The app credits it wherever the catalog is shown.

## Errors

Every error is an RFC 9457 Problem Details body (`application/problem+json`) from
`@janikgeist/nexus-http`. These problem types are the ones a client tells apart
(`type` = `https://nexusofconstructs.de/problems/<slug>`):

| Slug                   | Status | When                                                                | Extensions           |
| ---------------------- | ------ | ------------------------------------------------------------------- | -------------------- |
| `no-slots`             | 409    | Opening a week plan before any meals are set up                     |                      |
| `slot-limit`           | 400    | Adding a 9th meal to a day (template or week)                       |                      |
| `slot-has-entries`     | 409    | Deleting a week's meal that still has planned items without `force` | `entries`: how many  |
| `entry-limit`          | 400    | A 21st entry in one meal on one day (added or moved there)          |                      |
| `shopping-line-limit`  | 400    | An add that would put more than 500 lines on the shopping list      |                      |
| `shopping-batch-limit` | 400    | An add-from-plan of more than 2,000 ingredient lines                |                      |
| `ingredient-limit`     | 400    | A 501st own ingredient                                              |                      |
| `recipe-changed`       | 409    | `ifUpdatedAt` on a recipe PATCH no longer matches the recipe        | `updatedAt`: current |

## Run locally

Start [nexus-infra](https://github.com/JanikGeist/nexus-infra) first (see its
README): it creates the Docker networks, MySQL with this service's database,
RabbitMQ and Keycloak. Then:

```bash
cp .env.example .env    # passwords from the nexus-infra .env
make -C ../nexus-infra keycloak-service-secret SERVICE=nexus-meals   # → OIDC_CLIENT_SECRET in .env
docker compose build    # needs ~/.npm-token, see below
docker compose run --rm --no-deps nexus-meals sh -c "npx prisma migrate deploy && node dist/src/seed/seed-ingredients.js"   # the container doesn't migrate on start
docker compose up -d
curl http://nexus.localhost/api/meals/health
```

The `@janikgeist/*` packages are installed from GitHub Packages, which needs a
token even for reading: a classic personal access token with only
`read:packages`, in `~/.npm-token` for the Docker build and in
`NODE_AUTH_TOKEN` for `npm ci`.

The migration step also seeds the ingredient catalog; running the seed again
leaves existing ingredients untouched.

## Tests

```bash
npm ci
npm run lint:check && npm run typecheck && npm run format:check && npm test
```

The same checks run in CI on every pull request. These tests need no database or
broker.

```bash
npm run test:integration
```

The integration suites in `test/integration` need Docker: they start MySQL and
RabbitMQ (the production images) with
[`@janikgeist/nexus-testing`](https://github.com/JanikGeist/nexus-packages/tree/main/packages/testing)
and run the real app against them, with nexus-files replaced by a stand-in. They
check that every route refuses another user's recipes, ingredients, slots, plan
and shopping list, and never shows them (a new route without an entry in
`ownership.int-spec.ts` fails), that the migrations apply as a production
service user and match `schema.prisma`, and the user and file cleanup consumers
with their dead-letter queues. CI runs them in their own job.

## Configuration

Environment variables (see `.env.example`):

| Variable             | Purpose                                                                                  |
| -------------------- | ---------------------------------------------------------------------------------------- |
| `PORT`               | HTTP port (default `3000`)                                                               |
| `DATABASE_URL`       | MySQL connection string for the `nexus_meals` schema                                     |
| `OIDC_ISSUER`        | Keycloak realm issuer the access tokens carry                                            |
| `OIDC_JWKS_URL`      | Where the realm's signing keys are fetched (in-network)                                  |
| `OIDC_CLIENT_SECRET` | This service's Keycloak client secret, for its calls to nexus-files                      |
| `ALLOWED_CALLERS`    | Services allowed on `/internal/*`; empty denies all (nexus-meals has no internal routes) |
| `FILES_URL`          | nexus-files, where recipe cover images live                                              |
| `AMQP_URL`           | RabbitMQ connection as broker user `meals`                                               |

## License

[Apache License 2.0](LICENSE), see also [NOTICE](NOTICE). Provided as is,
without support. Contributions are not accepted
([CONTRIBUTING.md](CONTRIBUTING.md)); security issues go through
[SECURITY.md](SECURITY.md).
