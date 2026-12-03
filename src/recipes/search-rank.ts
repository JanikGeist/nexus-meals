import { foldName } from "../ingredients/ingredient-names";
import type { RecipeSort } from "./dto/query-recipes.dto";

/**
 * Orders recipe search hits by relevance. A search matches the title or any
 * ingredient name; title matches come first:
 *   1 title equals the text, 2 starts with it, 3 a word in it starts with it,
 *   4 contains it, 5 only an ingredient matched.
 * Within a group the chosen sort applies, then the id (descending with the
 * newest first, like the list without a search text). Case and accents are
 * ignored, like the database match.
 */
export interface RecipeHit {
  id: string;
  title: string;
  updatedAt: Date;
}

export function titleMatchRank(query: string, title: string): number {
  const q = foldName(query.trim());
  const t = foldName(title);
  if (!q) return 5;
  if (t === q) return 1;
  if (t.startsWith(q)) return 2;
  if (startsAWord(t, q)) return 3;
  if (t.includes(q)) return 4;
  return 5;
}

export function rankRecipeHits<T extends RecipeHit>(
  query: string,
  hits: T[],
  sort: RecipeSort,
): T[] {
  return hits
    .map((hit) => ({ hit, rank: titleMatchRank(query, hit.title) }))
    .sort(
      (a, b) =>
        a.rank - b.rank ||
        (sort === "title"
          ? foldName(a.hit.title).localeCompare(foldName(b.hit.title)) ||
            compareIds(a.hit.id, b.hit.id)
          : b.hit.updatedAt.getTime() - a.hit.updatedAt.getTime() ||
            compareIds(b.hit.id, a.hit.id)),
    )
    .map((r) => r.hit);
}

/** Whether `q` occurs where a word of `t` begins (after a non-letter/digit). */
function startsAWord(t: string, q: string): boolean {
  for (let i = t.indexOf(q, 1); i > 0; i = t.indexOf(q, i + 1)) {
    if (!/[\p{L}\p{N}]/u.test(t[i - 1]!)) return true;
  }
  return false;
}

function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
