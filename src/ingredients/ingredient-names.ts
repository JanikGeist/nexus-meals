/** scopeKey of global ingredients' names. */
export const GLOBAL_SCOPE = "GLOBAL";

/** Locale of a private ingredient's single name (BCP 47 "undetermined"). */
export const PRIVATE_LOCALE = "und";

/** Locales global names are maintained in. */
export const GLOBAL_LOCALES = ["de", "en"] as const;
export type GlobalLocale = (typeof GLOBAL_LOCALES)[number];

/** The UI shows English names for now, German as the fallback. */
export const DISPLAY_LOCALE_FALLBACK = ["en", "de"] as const;

export const NAME_MAX_LENGTH = 120;

export function scopeKeyFor(ownerUserId: string | null): string {
  return ownerUserId ?? GLOBAL_SCOPE;
}

/** Trims and collapses whitespace: the form a name is stored in. */
export function cleanName(name: string): string {
  return name.normalize("NFC").trim().replace(/\s+/g, " ");
}

/** The form uniqueness is checked on: cleaned and lower-cased. */
export function normalizeName(name: string): string {
  return cleanName(name).toLowerCase();
}

/**
 * Folds a name the way the default MySQL collation compares it (case- and
 * accent-insensitive), for ranking search hits in code.
 */
export function foldName(name: string): string {
  return name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/** The row to store for one name of an ingredient. */
export function nameRow(scopeKey: string, locale: string, name: string) {
  return {
    scopeKey,
    locale,
    name: cleanName(name),
    nameNormalized: normalizeName(name),
  };
}

/**
 * The name to show: the requested locale, then English, then German, then a
 * private ingredient's single name, then whatever there is.
 */
export function displayName(
  ingredient: { names: { locale: string; name: string }[] },
  locale: string = DISPLAY_LOCALE_FALLBACK[0],
): string {
  const order = [locale, ...DISPLAY_LOCALE_FALLBACK, PRIVATE_LOCALE];
  for (const wanted of order) {
    const hit = ingredient.names.find((n) => n.locale === wanted);
    if (hit) return hit.name;
  }
  return ingredient.names[0]?.name ?? "";
}
