import {
  GLOBAL_SCOPE,
  cleanName,
  displayName,
  normalizeName,
  scopeKeyFor,
} from "../../src/ingredients/ingredient-names";

/** The tuple the unique key (scope_key, locale, name_normalized) compares. */
const key = (owner: string | null, locale: string, name: string) =>
  [scopeKeyFor(owner), locale, normalizeName(name)].join("|");

describe("ingredient names", () => {
  it("cleans and normalises names", () => {
    expect(cleanName("  Rote   Linsen ")).toBe("Rote Linsen");
    expect(normalizeName("  Rote   LINSEN ")).toBe("rote linsen");
    // Composed and decomposed "ö" normalise to the same string (NFC).
    expect(normalizeName("Möhre")).toBe(normalizeName("Möhre"));
  });

  it("keeps accented and unaccented names apart", () => {
    expect(normalizeName("Möhre")).not.toBe(normalizeName("Mohre"));
  });

  it("scopes uniqueness per user for private and per locale for global names", () => {
    // Private: same name, same user → clash; two users → no clash.
    expect(key("user-a", "und", "Tofu")).toBe(key("user-a", "und", " tofu"));
    expect(key("user-a", "und", "Tofu")).not.toBe(key("user-b", "und", "Tofu"));
    // Global: same name in one locale → clash; in another locale → no clash.
    expect(key(null, "en", "Butter")).toBe(key(null, "en", "BUTTER"));
    expect(key(null, "en", "Butter")).not.toBe(key(null, "de", "Butter"));
    // A private name never clashes with a global one.
    expect(scopeKeyFor(null)).toBe(GLOBAL_SCOPE);
    expect(key("user-a", "und", "Butter")).not.toBe(key(null, "en", "Butter"));
  });

  it("displays English, then German, then the private name", () => {
    const global = {
      names: [
        { locale: "de", name: "Zwiebel" },
        { locale: "en", name: "Onion" },
      ],
    };
    expect(displayName(global)).toBe("Onion");
    expect(displayName(global, "de")).toBe("Zwiebel");
    expect(displayName(global, "fr")).toBe("Onion");
    expect(displayName({ names: [{ locale: "de", name: "Zwiebel" }] })).toBe(
      "Zwiebel",
    );
    expect(
      displayName({ names: [{ locale: "und", name: "Omas Brühe" }] }),
    ).toBe("Omas Brühe");
    expect(displayName({ names: [] })).toBe("");
  });
});
