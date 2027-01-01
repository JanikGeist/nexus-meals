/** Longest excerpt shown on a recipe card. */
export const EXCERPT_LENGTH = 160;

/**
 * How much of a description is read for an excerpt. The card needs 160
 * characters, so the rest of a description (up to 20,000) is never looked at.
 */
const SOURCE_LENGTH = 4000;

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
  markdown = markdown.slice(0, SOURCE_LENGTH);
  // Headings are structure, not content: skip them unless nothing else is left.
  const body = markdown.replace(/^\s{0,3}#{1,6}\s.*$/gm, "");
  const text = plain(body) || plain(markdown);
  if (!text) return null;
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,.;:!?-]+$/, "")}…`;
}

// The bracket classes exclude the opening character too: with `[^\]]*` an
// unterminated run of `[` (or `<`) made every start position scan to the end,
// which is quadratic (1.37 s for 20,000 `<`, TKT-128).
function plain(markdown: string): string {
  return (
    markdown
      .replace(/!\[[^[\]]*\]\([^()]*\)/g, "") // images
      .replace(/\[([^[\]]*)\]\([^()]*\)/g, "$1") // links → their text
      .replace(/<[^<>]+>/g, "") // inline HTML
      .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, "") // headings, quotes, list markers
      .replace(/(\*\*|__|\*|_|~~|`)/g, "") // emphasis, code
      // Removing a tag or a marker can join up a new tag opening
      // ("<scr<b>ipt>"), so this runs after them; a plain "<" stays.
      .replace(/<(?=[a-z/!?])/gi, "")
      .replace(/\s+/g, " ")
      .trim()
  );
}
