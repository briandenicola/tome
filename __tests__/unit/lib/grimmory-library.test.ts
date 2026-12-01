import { describe, test, expect } from "vitest";
import { mapFacets, mapLibraryBook, nextCursor } from "@/lib/sources/grimmory-library";

describe("Grimmory library mapping", () => {
  test("a book keeps what an agent needs and drops empty fields", () => {
    const book = mapLibraryBook({
      id: 7,
      libraryName: "Books",
      readStatus: "UNREAD",
      personalRating: 5,
      shelves: [{ name: "Kobo" }, { name: null }],
      primaryFile: { bookType: "EPUB" },
      metadata: {
        title: "Ancillary Justice",
        subtitle: "",
        authors: ["Ann Leckie"],
        seriesName: "Imperial Radch",
        seriesNumber: 1,
        categories: ["Science Fiction"],
        tags: [],
        isbn13: "9780316246620",
        pageCount: 0,
        goodreadsRating: 4.0,
        amazonRating: null,
        description: "Breq was once a ship.",
      },
    });
    expect(book).toEqual({
      id: 7,
      title: "Ancillary Justice",
      authors: ["Ann Leckie"],
      series: "Imperial Radch",
      seriesNumber: 1,
      genres: ["Science Fiction"],
      isbn: "9780316246620",
      format: "EPUB",
      library: "Books",
      shelves: ["Kobo"],
      readStatus: "UNREAD",
      ratings: { personal: 5, goodreads: 4 },
    });
  });

  test("the description only when asked for; no id, no book", () => {
    expect(mapLibraryBook({ id: 1, metadata: { description: "Hi" } }, { withDescription: true })?.description).toBe("Hi");
    expect(mapLibraryBook({ id: 1, metadata: { description: "Hi" } })?.description).toBeUndefined();
    expect(mapLibraryBook({ metadata: { title: "x" } })).toBeNull();
  });

  test("the cursor comes from the next link", () => {
    expect(nextCursor([{ rel: "self", href: "/api/v1/books/page" }, { rel: "next", href: "/api/v1/books/page?query=x&cursor=abc%3D" }])).toBe("abc=");
    expect(nextCursor([{ rel: "self", href: "/x" }])).toBeNull();
    expect(nextCursor(undefined)).toBeNull();
  });

  test("facets keep what a book is, with counts when Grimmory gives them", () => {
    expect(
      mapFacets({
        facets: [
          { metadata: { key: "genre" }, links: [{ value: "Fantasy", properties: { numberOfItems: 12 } }, { value: "Horror", count: 3 }] },
          { metadata: { key: "author" }, links: [{ value: "Ann Leckie" }, { value: "" }] },
          { metadata: { key: "sort" }, links: [{ value: "title" }] },
          { metadata: { key: "goodreads_rating" }, links: [{ value: "4+" }] },
          { metadata: { key: "tag" }, links: [] },
        ],
      })
    ).toEqual({ genre: [{ value: "Fantasy", count: 12 }, { value: "Horror", count: 3 }], author: [{ value: "Ann Leckie" }] });
    expect(mapFacets(null)).toEqual({});
  });
});
