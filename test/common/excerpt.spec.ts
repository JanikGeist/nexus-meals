import { excerpt } from "../../src/common/excerpt";

describe("excerpt", () => {
  it("strips Markdown and keeps the words", () => {
    expect(
      excerpt(
        "## Vorbereitung\n\nEin **einfaches** Blech mit *viel* Gemüse.\n\n- Kartoffeln\n- Karotten\n\n[Rezeptidee](https://example.com/ofen)",
      ),
    ).toBe(
      "Ein einfaches Blech mit viel Gemüse. Kartoffeln Karotten Rezeptidee",
    );
  });

  it("cuts long text at a word boundary with an ellipsis", () => {
    const text = "Wort ".repeat(60);
    const result = excerpt(text, 40)!;
    expect(result.endsWith("…")).toBe(true);
    expect(result.length).toBeLessThanOrEqual(41);
    expect(result).not.toMatch(/\s…$/);
    expect(
      result
        .replace("…", "")
        .trim()
        .split(" ")
        .every((w) => w === "Wort"),
    ).toBe(true);
  });

  it("drops images and HTML, and is null without text", () => {
    expect(excerpt("![photo](x.png) <b>Hi</b> there")).toBe("Hi there");
    expect(excerpt(null)).toBeNull();
    expect(excerpt("")).toBeNull();
    expect(excerpt("![only](x.png)")).toBeNull();
  });

  it("uses headings only when there is nothing else", () => {
    expect(excerpt("# Nur ein Titel")).toBe("Nur ein Titel");
    expect(excerpt("### Schritt\nText")).toBe("Text");
  });

  it("keeps short text as is", () => {
    expect(excerpt("Kurz und gut.")).toBe("Kurz und gut.");
  });
});
