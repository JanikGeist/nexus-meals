/**
 * Escapes LIKE wildcards so user input matches literally. Prisma's `contains`
 * passes the value into `LIKE CONCAT('%', ?, '%')` unescaped, so a search for
 * "50%" or "a_b" would otherwise match far more than it says.
 */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}
