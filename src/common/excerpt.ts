/** Longest excerpt shown on a recipe card. */
export const EXCERPT_LENGTH = 160;

/**
 * A short plain-text preview of a Markdown description for list cards:
 * formatting stripped, links reduced to their text, whitespace collapsed,
 * cut at a word boundary. Null when there is nothing to show.
 */
export function excerpt(
  markdown: string | null,
  max = EXCERPT_LENGTH,
): string | null {
  if (!markdown) return null;
  // Headings are structure, not content: skip them unless nothing else is left.
  const body = markdown.replace(/^\s{0,3}#{1,6}\s.*$/gm, "");
  const text = plain(body) || plain(markdown);
  if (!text) return null;
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,.;:!?-]+$/, "")}…`;
}

function plain(markdown: string): string {
  return markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "") // images
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1") // links → their text
    .replace(/<[^>]+>/g, "") // inline HTML
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, "") // headings, quotes, list markers
    .replace(/(\*\*|__|\*|_|~~|`)/g, "") // emphasis, code
    .replace(/\s+/g, " ")
    .trim();
}
