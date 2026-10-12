# nexus-meals

Meals service for NexusOfConstructs: recipes, the ingredient catalog, the weekly meal plan and the shopping list.
NestJS + Prisma (MySQL), served behind Traefik at `/api/meals`.

## Errors

Every error is an RFC 9457 Problem Details body (`application/problem+json`) from
`@janikgeist/nexus-http`. These problem types are the ones a client tells apart
(`type` = `https://nexusofconstructs.de/problems/<slug>`):

| Slug | Status | When | Extensions |
|---|---|---|---|
| `no-slots` | 409 | Opening a week plan before any meals are set up | |
| `slot-limit` | 400 | Adding a 9th meal to a day (template or week) | |
| `slot-has-entries` | 409 | Deleting a week's meal that still has planned items without `force` | `entries`: how many |
| `entry-limit` | 400 | A 21st entry in one meal on one day (added or moved there) | |
| `shopping-line-limit` | 400 | An add that would put more than 500 lines on the shopping list | |
| `shopping-batch-limit` | 400 | An add-from-plan of more than 2,000 ingredient lines | |
| `ingredient-limit` | 400 | A 501st own ingredient | |
