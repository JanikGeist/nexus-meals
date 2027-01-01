# Changelog

All notable changes to this project are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project follows
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- Updated NestJS to 11.2.16, class-validator to 0.15, Prettier and the test tools

## [1.9.1] - 2027-01-01

### Changed

- The shared libraries come from npmjs.com as `@nexusofconstructs/*` 1.0.1 (authz, http, messaging, config, testing) instead of `@janikgeist/nexus-*` on GitHub Packages: `npm ci` and the Docker build need no token, so `.npmrc`, the `npm_token` build secret and the Dependabot registry token are gone (TKT-138)
- The shared workflows are pinned to nexus-packages v1.0.1

### Fixed

- A recipe excerpt no longer keeps the start of a broken or nested HTML tag

## [1.9.0] - 2026-12-04

### Added

- The OpenAPI document describes the response of every AI connector tool route (fields, nullability, enums), so the connector can publish each tool's result schema; the Jest specs now run the Swagger plugin as `nest build` does. Responses are unchanged
- `PATCH /recipes/{id}/details` (the AI connector's `recipe_update`, scalar fields only) and `PATCH /recipes/{id}/content` (the new `recipe_replace_content` tool: description, ingredients and steps, needs the user's approval and the `updatedAt` the caller read)
- `from` and `to` (the week's Monday and Sunday) on every week response
- `GET /plan/week` and `POST /plan/week/open`: a week picked by `date` (any day in it) or by `isoYear` + `isoWeek`; both or neither is a 400. The AI connector's `week` and `plan_open_week` use them
- `POST /recipes/text-only`: a recipe without a cover image (`imageFileId` is not accepted). The AI connector's `recipe_create` uses it
- Optional `ifUpdatedAt` on `PATCH /recipes/{id}`: a recipe changed since answers 409 (`recipe-changed`, with the current `updatedAt`) instead of being overwritten

- The AI connector can edit the meal plan: `plan_update` (`PATCH /plan/entries/{id}`: move an entry to another day or meal, change portions), `plan_remove` (`DELETE /plan/entries/{id}`) and `plan_clear` (`DELETE /plan/days/{date}/entries`, one calendar day), both of which need the user's approval, `plan_entry` and `plan_day` (`GET /plan/entries/{id}`, `GET /plan/days/{date}`: what the approval pages show), `plan_suggestions` (`GET /plan/week/suggestions`: recipes that fit a meal's remaining kcal, the week picked by `date` or `isoYear` + `isoWeek`), and `shopping_plan_candidates` / `shopping_add_from_plan` to put planned days on the shopping list
- The AI connector can tidy the shopping list: `shopping_remove` (`DELETE /shopping/lines/{id}`) and `shopping_remove_ticked` (`POST /shopping/ticked/remove`) both need the user's approval; `GET /shopping/lines/{id}` (`shopping_line`) and the new `GET /shopping/ticked` (`shopping_ticked`: how many lines are ticked and their names) are what the approval pages show
- `POST /shopping/ticked/remove` (body `expectedCount`, 0 to 1000): the AI connector's way to remove ticked lines. The approval covers the count; if the number of ticked lines differs when it runs, it answers 409 (`ticked-lines-changed`) and removes nothing. `GET /shopping/ticked`'s `count` is what to pass. The web app's `POST /shopping/remove-ticked` is unchanged and is not a tool
- `GET /shopping/plan-candidates` also takes `date` (any day in the week) instead of `isoYear` + `isoWeek`

### Changed

- `PATCH /plan/entries/{id}` answers 400 for a field sent as `null` (it used to ignore it); the web app's routes are otherwise unchanged
- The AI connector's tool descriptions name other tools as `meals_*`, `todos_*` and `nexus_*` (no dots), explain the either/or of the week and plan tools, and say exactly how shopping items merge and which lines can change their amount; id fields are marked `format: uuid` in the OpenAPI document
- `POST /recipes`, `GET`/`PUT /plan/weeks/{isoYear}/{isoWeek}` are no longer AI tools (the new AI-only routes replace them); the web app's routes are unchanged
- The approval page for deleting a recipe also shows its time
- The AI connector's recipe edit is split: `recipe_update` changes the title, portions, kcal and time only, and replacing a recipe's description, ingredients or steps is the approval-gated `recipe_replace_content`

## [1.8.0] - 2026-12-04

### Changed

- The service no longer polls an outbox it never writes to (it only consumes broker messages)
- Recipe lines and steps are saved with one insert each instead of one per row
- The recipe list reads a stored excerpt instead of every description; recipes saved before are filled in once in the background after the start
- Recipes updated at the same moment are listed newest id first (`updated_at DESC, id DESC`), also in search results
- Ingredient search matches name prefixes within the caller's scope first and looks for names that only contain the text when those don't fill the list; equal names are ordered by id
- Container memory limit lowered from 256 to 192 MiB, with the V8 heap capped at 144 MiB (`NODE_OPTIONS`), and the connection pool set explicitly (`connection_limit=3`, `pool_timeout=10` in the `DATABASE_URL` of `.env.example`) so it no longer depends on the host's CPU count

## [1.7.0] - 2026-12-02

### Changed

- Broker messages are handled once: a consumer's database changes and the record that it handled the message commit in one transaction, and at most two are handled at a time
- The outbox no longer stalls on a message the broker refuses (e.g. a command no service consumes): it is retried with a growing delay and parked after 5 attempts while later messages keep flowing; two instances never publish the same message
- Releases are built once in CI and deployed by image digest: the VPS no longer builds, the migration runs before the swap, and a failed smoke test rolls back to the previous release (also by hand with the Rollback workflow)

## [1.6.1] - 2026-12-01

### Security

- Updated body-parser, multer and @nestjs/platform-express to fix denial-of-service advisories

## [1.6.0] - 2026-10-18

### Added

- Published under the Apache License 2.0, with NOTICE, SECURITY.md, CONTRIBUTING.md, a README and this changelog
- Limits: 500 shopping list lines, 500 own ingredients, 20 entries per meal and day, 2,000 ingredient lines per add-from-plan, each with its own problem type

### Changed

- Calls to other services use Keycloak service-account tokens with one audience per target, instead of a shared HMAC secret
- NestJS 11 on Express 5
- The container runs as a non-root user with tini, a healthcheck and no capabilities; migrations run once as a one-off container, not on start
- Joins `nexus-edge` and its own backend network instead of the flat `nexus-net`
- CI runs the shared workflows from nexus-packages, with a blocking dependency audit

### Fixed

- Recipe excerpts use linear patterns: a description with many unterminated brackets no longer takes seconds

### Security

- Every user request is authenticated by verifying the Keycloak access token Traefik passes on (`X-Auth-Request-Access-Token`) against the realm's keys, instead of trusting the forwarded headers

## [1.5.1] - 2026-10-09

### Fixed

- Batch the shopping list writes of add-from-plan

## [1.5.0] - 2026-10-08

### Added

- RFC 9457 Problem Details for every error

### Changed

- Lint, format and tsconfig from the shared preset

## [1.4.0] - 2026-10-06

### Added

- Delete a recipe from a chat after the user's approval

## [1.3.0] - 2026-10-06

### Added

- Recipes, week plan and shopping list as MCP tools
- Save and edit recipes from a chat

## [1.2.0] - 2026-10-03

### Added

- : continuous shopping list
- : add planned meals to the shopping list

## [1.1.0] - 2026-10-03

### Added

- : meal slot templates with kcal targets
- : week plan with entries, totals and budget status
- : recipe suggestions that fit what a meal can still take
- : recipe search ranks title matches first

## [1.0.0] - 2026-10-03

### Added

- Initial release
- Nexus-meals service skeleton
- Ingredient catalog model, unit codes and BLS seed
- Recipe API
- Ingredient API and admin catalog
- Curated ingredient catalog and curation helper
- Recipe cover image
- Description excerpt on recipe list items

[Unreleased]: https://github.com/JanikGeist/nexus-meals/compare/v1.9.1...HEAD
[1.9.1]: https://github.com/JanikGeist/nexus-meals/compare/v1.9.0...v1.9.1
[1.9.0]: https://github.com/JanikGeist/nexus-meals/compare/v1.8.0...v1.9.0
[1.8.0]: https://github.com/JanikGeist/nexus-meals/compare/v1.7.0...v1.8.0
[1.7.0]: https://github.com/JanikGeist/nexus-meals/compare/v1.6.1...v1.7.0
[1.6.1]: https://github.com/JanikGeist/nexus-meals/compare/v1.6.0...v1.6.1
[1.6.0]: https://github.com/JanikGeist/nexus-meals/compare/v1.5.1...v1.6.0
[1.5.1]: https://github.com/JanikGeist/nexus-meals/compare/v1.5.0...v1.5.1
[1.5.0]: https://github.com/JanikGeist/nexus-meals/compare/v1.4.0...v1.5.0
[1.4.0]: https://github.com/JanikGeist/nexus-meals/compare/v1.3.0...v1.4.0
[1.3.0]: https://github.com/JanikGeist/nexus-meals/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/JanikGeist/nexus-meals/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/JanikGeist/nexus-meals/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/JanikGeist/nexus-meals/releases/tag/v1.0.0
