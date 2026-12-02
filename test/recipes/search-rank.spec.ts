import { rankRecipeHits, titleMatchRank } from "../../src/recipes/search-rank";

describe("titleMatchRank", () => {
  it.each([
    ["tomate", "Tomate", 1],
    ["Tomaten Suppe", "tomaten suppe", 1],
    ["tomate", "Tomaten Suppe", 2],
    ["suppe", "Tomaten Suppe", 3],
    ["suppe", "Kürbis-Suppe", 3],
    ["suppe", "(Suppe) des Tages", 3],
    ["mate", "Tomaten Suppe", 4],
    ["tomate", "Caprese salad", 5],
    ["  tomate ", "Tomate", 1],
    ["", "Tomate", 5],
  ])("%j in %j is group %i", (q, title, rank) => {
    expect(titleMatchRank(q, title)).toBe(rank);
  });

  it("ignores case and accents, like the database", () => {
    expect(titleMatchRank("creme", "Crème brûlée")).toBe(2);
    expect(titleMatchRank("BRULEE", "Crème brûlée")).toBe(3);
    expect(titleMatchRank("kurbis", "Kürbissuppe")).toBe(2);
  });

  it("finds a later word start even when an earlier hit is mid-word", () => {
    // "pe" is inside "Suppe" first, then starts "Pesto".
    expect(titleMatchRank("pe", "Suppe Pesto")).toBe(3);
  });
});

describe("rankRecipeHits", () => {
  const at = (d: number) => new Date(Date.UTC(2026, 9, d));
  const hits = [
    { id: "1", title: "Caprese salad", updatedAt: at(9) },
    { id: "2", title: "Tomaten Suppe", updatedAt: at(1) },
    { id: "3", title: "Tomatensalat", updatedAt: at(5) },
    { id: "4", title: "Bolognese", updatedAt: at(8) },
    { id: "5", title: "Tomate", updatedAt: at(2) },
  ];

  it("puts title matches first, then the chosen sort (recently updated)", () => {
    expect(rankRecipeHits("tomate", hits, "updated").map((h) => h.id)).toEqual([
      "5", // exact
      "3", // starts with, updated 5th
      "2", // starts with, updated 1st
      "1", // ingredient only, updated 9th
      "4", // ingredient only, updated 8th
    ]);
  });

  it("uses A–Z within a group when sorting by title", () => {
    expect(rankRecipeHits("tomate", hits, "title").map((h) => h.id)).toEqual([
      "5",
      "2", // "Tomaten Suppe" < "Tomatensalat"
      "3",
      "4", // Bolognese < Caprese
      "1",
    ]);
  });

  it("breaks full ties by id: descending when newest first, ascending A–Z", () => {
    const same = [
      { id: "b", title: "Soup", updatedAt: at(1) },
      { id: "a", title: "Soup", updatedAt: at(1) },
      { id: "c", title: "Soup", updatedAt: at(1) },
    ];
    expect(rankRecipeHits("soup", same, "updated").map((h) => h.id)).toEqual([
      "c",
      "b",
      "a",
    ]);
    expect(rankRecipeHits("soup", same, "title").map((h) => h.id)).toEqual([
      "a",
      "b",
      "c",
    ]);
  });
});
