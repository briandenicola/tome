import { describe, test, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { setupTestDatabase, teardownTestDatabase, clearTestDatabase } from "../../helpers/db-setup";
import { bookRepository, sessionRepository, sourceLinkRepository } from "@/lib/repositories";
import { POST } from "@/app/api/mcp/route";
import { resetGrimmoryToken } from "@/lib/sources/grimmory";
import type { GrimmoryLibraryBookRaw } from "@/lib/sources/grimmory-library";

/**
 * The library tools: Grimmory's whole library seen alongside Tome's reading, for agents recommending what to read
 * next. Grimmory is stubbed with a small library that answers search, facets and single books.
 */

beforeAll(async () => {
  await setupTestDatabase(__filename);
});

afterAll(async () => {
  await teardownTestDatabase(__filename);
});

let library: GrimmoryLibraryBookRaw[] = [];
let requests: string[] = [];

const g = (id: number, title: string, authors: string[], meta: Record<string, unknown> = {}, extra: Partial<GrimmoryLibraryBookRaw> = {}) => ({
  id,
  readStatus: "UNREAD",
  primaryFile: { bookType: "EPUB" },
  metadata: { title, authors, ...meta },
  ...extra,
});

/** A Grimmory that pages by 2, filters "series:" and "genre:" facets and free text, and serves one book by id. */
function fakeGrimmory(url: string): Response {
  const u = new URL(url);
  requests.push(u.pathname + u.search);
  if (u.pathname === "/api/v1/auth/login") return Response.json({ accessToken: "t" });
  if (u.pathname === "/api/v1/books/facets") {
    return Response.json({
      facets: [
        { metadata: { key: "genre" }, links: [{ value: "Fantasy", count: 2 }, { value: "Science Fiction", count: 5 }] },
        { metadata: { key: "author" }, links: [{ value: "Ann Leckie", count: 3 }] },
      ],
    });
  }
  const one = /^\/api\/v1\/books\/(\d+)$/.exec(u.pathname);
  if (one) {
    const b = library.find((x) => x.id === Number(one[1]));
    return b ? Response.json(b) : new Response("", { status: 404 });
  }
  if (u.pathname === "/api/v1/books/page") {
    let found = library;
    for (const f of u.searchParams.getAll("facet")) {
      const [key, value] = [f.slice(0, f.indexOf(":")), f.slice(f.indexOf(":") + 1)];
      found = found.filter((b) => (key === "series" ? b.metadata?.seriesName === value : key === "genre" ? b.metadata?.categories?.includes(value) : true));
    }
    const q = u.searchParams.get("query");
    if (q) found = found.filter((b) => b.metadata?.title?.toLowerCase().includes(q.toLowerCase()));
    const start = Number(u.searchParams.get("cursor") ?? 0);
    const page = found.slice(start, start + 2);
    const links = start + 2 < found.length ? [{ rel: "next", href: `/api/v1/books/page?cursor=${start + 2}` }] : [];
    return Response.json({ content: page, page: { totalElements: found.length }, links });
  }
  return new Response("", { status: 404 });
}

beforeEach(async () => {
  await clearTestDatabase(__filename);
  process.env.GRIMMORY_URL = "http://grimmory.test";
  process.env.GRIMMORY_USERNAME = "reader";
  process.env.GRIMMORY_PASSWORD = "secret";
  resetGrimmoryToken();
  library = [];
  requests = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string | URL) => fakeGrimmory(String(url))));
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.GRIMMORY_URL;
  delete process.env.GRIMMORY_USERNAME;
  delete process.env.GRIMMORY_PASSWORD;
});

let nextId = 1;

async function call(name: string, args: Record<string, unknown> = {}) {
  const res = await POST(
    new NextRequest("http://localhost/api/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", host: "localhost" },
      body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method: "tools/call", params: { name, arguments: args } }),
    })
  );
  const r = (await res.json()).result;
  return { isError: r.isError === true, text: r.content[0].text as string, data: r.structuredContent };
}

async function finished(title: string, authors: string[], extra: Record<string, unknown> = {}, completedDate = "2026-03-01", sessionNumber = 1) {
  const existing = (await bookRepository.findAll()).find((b) => b.title === title);
  const book = existing ?? (await bookRepository.create({ source: "manual", path: "x", title, authors, totalPages: 300, ...extra }));
  await sessionRepository.create({ bookId: book.id, status: "read", sessionNumber, isActive: false, startedDate: "2026-02-01", completedDate });
  return book;
}

describe("search_library", () => {
  test("tags each book with what Tome knows, and hides books already read, being read or dropped", async () => {
    library = [
      g(1, "Ancillary Justice", ["Ann Leckie"], { isbn13: "9780316246620", categories: ["Science Fiction"] }),
      g(2, "Ancillary Sword", ["Ann Leckie"], { categories: ["Science Fiction"] }),
      g(3, "Provenance", ["Ann Leckie"], { categories: ["Science Fiction"] }),
      g(4, "The Raven Tower", ["Ann Leckie"], { categories: ["Fantasy"] }, { readStatus: "READ" }),
      g(5, "Translation State", ["Ann Leckie"], { categories: ["Science Fiction"] }),
    ];
    // 1 by ISBN, read; 2 by sync link, being read; 3 by title and author, on the read-next queue; 5 not in Tome.
    await finished("Ancillary Justice", ["Ann Leckie"], { isbn: "978-0-316-24662-0", rating: 5 });
    const sword = await bookRepository.create({ source: "grimmory", path: "x", title: "Sword (Grimmory copy)", authors: ["Ann Leckie"], totalPages: 350 });
    await sessionRepository.create({ bookId: sword.id, status: "reading", sessionNumber: 1, isActive: true });
    await sourceLinkRepository.create({ source: "grimmory", externalId: "2", bookId: sword.id, title: "Ancillary Sword" });
    const prov = await bookRepository.create({ source: "calibre", calibreId: 5, path: "x", title: "Provenance", authors: ["Leckie, Ann"], totalPages: 400 });
    await sessionRepository.create({ bookId: prov.id, status: "read-next", sessionNumber: 1, isActive: true });

    const page1 = await call("search_library", { query: "a" });
    expect(page1.isError).toBe(false);
    expect(page1.data.total).toBe(5);
    expect(page1.data.books).toEqual([]);
    expect(page1.data.hidden).toBe(2);

    const all = await call("search_library", { facets: ["genre:Science Fiction"], includeRead: true });
    expect(all.data.books.map((b: { id: number; tome: unknown }) => [b.id, b.tome])).toEqual([
      [1, { bookId: expect.any(Number), status: "read", timesRead: 1, lastFinished: "2026-03-01", rating: 5, matchedBy: "isbn" }],
      [2, { bookId: sword.id, status: "reading", timesRead: 0, matchedBy: "sync" }],
    ]);

    const next = await call("search_library", { facets: ["genre:Science Fiction"], cursor: all.data.nextCursor });
    expect(next.data.books.map((b: { id: number; tome: { status: string; matchedBy: string } | null }) => [b.id, b.tome && [b.tome.status, b.tome.matchedBy]])).toEqual([
      [3, ["read-next", "title"]],
      [5, null],
    ]);
    expect(next.data.nextCursor).toBeNull();
    expect(next.data.books[0]).toMatchObject({ title: "Provenance", genres: ["Science Fiction"], format: "EPUB", readStatus: "UNREAD" });
  });

  test("bad facets are explained, and without Grimmory set up the tools say so", async () => {
    expect((await call("search_library", { facets: ["Fantasy"] })).text).toMatch(/key:value/);
    expect((await call("search_library", { facetLogic: "xor" })).isError).toBe(true);
    delete process.env.GRIMMORY_URL;
    const res = await call("search_library", { query: "x" });
    expect(res).toMatchObject({ isError: true });
    expect(res.text).toMatch(/Grimmory isn't set up/);
    expect(requests).toEqual([]);
  });

  test("Grimmory errors go back to the agent", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 500 })));
    const res = await call("search_library", { query: "x" });
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/Grimmory answered 500/);
  });
});

describe("library_facets and library_book", () => {
  test("facets come most-used first, narrowed to one kind and a limit", async () => {
    const all = await call("library_facets");
    expect(all.data.facets.genre).toEqual({ values: [{ value: "Science Fiction", count: 5 }, { value: "Fantasy", count: 2 }], total: 2 });
    const genre = await call("library_facets", { facet: "genre", limit: 1 });
    expect(genre.data.facets).toEqual({ genre: { values: [{ value: "Science Fiction", count: 5 }], total: 2 } });
    expect((await call("library_facets", { facet: "mood" })).text).toMatch(/no "mood" facet.*genre, author/);
  });

  test("a book comes with its description and Tome's view of it", async () => {
    library = [g(9, "The Left Hand of Darkness", ["Ursula K. Le Guin"], { description: "Winter." })];
    await finished("The Left Hand of Darkness", ["Ursula K. Le Guin"], { rating: 4 });
    const { data } = await call("library_book", { id: 9 });
    expect(data.book).toMatchObject({ id: 9, description: "Winter.", tome: { status: "read", timesRead: 1, rating: 4, matchedBy: "title" } });
    expect(requests).toContain("/api/v1/books/9?withDescription=true");
    expect((await call("library_book", { id: 10 })).text).toMatch(/404/);
    expect((await call("library_book", {})).isError).toBe(true);
  });
});

describe("series_next", () => {
  test("finds the next unread book of each series being read, and series whose next book isn't in the library", async () => {
    library = [
      g(1, "Leviathan Wakes", ["James S. A. Corey"], { seriesName: "The Expanse", seriesNumber: 1 }),
      g(2, "Caliban's War", ["James S. A. Corey"], { seriesName: "The Expanse", seriesNumber: 2 }),
      g(3, "Abaddon's Gate", ["James S. A. Corey"], { seriesName: "The Expanse", seriesNumber: 3 }),
      g(4, "Cibola Burn", ["James S. A. Corey"], { seriesName: "The Expanse", seriesNumber: 4 }),
      g(5, "Nemesis Games", ["James S. A. Corey"], { seriesName: "The Expanse", seriesNumber: 5 }),
      g(6, "Gideon the Ninth", ["Tamsyn Muir"], { seriesName: "The Locked Tomb", seriesNumber: 1, seriesTotal: 4 }),
      g(7, "A Wizard of Earthsea", ["Ursula K. Le Guin"], { seriesName: "Earthsea", seriesNumber: 1, seriesTotal: 1 }),
    ];
    await finished("Leviathan Wakes", ["James S. A. Corey"], { series: "The Expanse", seriesIndex: 1 }, "2026-01-10");
    await finished("Caliban's War", ["James S. A. Corey"], { series: "The Expanse", seriesIndex: 2, rating: 5 }, "2026-06-10");
    // Read out of order in Grimmory: book 4 is marked read there, so 3 is next.
    library[3]!.readStatus = "READ";
    await finished("Gideon the Ninth", ["Tamsyn Muir"], { series: "The Locked Tomb", seriesIndex: 1 }, "2026-09-01");
    await finished("A Wizard of Earthsea", ["Ursula K. Le Guin"], { series: "Earthsea", seriesIndex: 1 }, "2025-05-01");

    const { data, isError } = await call("series_next");
    expect(isError).toBe(false);
    expect(data.series).toEqual([
      {
        series: "The Expanse",
        lastRead: { number: 2, title: "Caliban's War", finished: "2026-06-10", rating: 5 },
        next: expect.objectContaining({ id: 3, title: "Abaddon's Gate", seriesNumber: 3, tome: null }),
        laterInLibrary: 1,
      },
    ]);
    expect(data.gaps).toEqual([{ series: "The Locked Tomb", lastRead: { number: 1, title: "Gideon the Ninth", finished: "2026-09-01" }, seriesTotal: 4 }]);
    // Earthsea is done by Grimmory's count. The Expanse pages through the library two at a time.
    expect(requests.filter((r) => r.includes("The+Expanse")).length).toBe(3);
  });
});

describe("reading_profile", () => {
  test("sums up taste from everything finished and dropped, needing no Grimmory", async () => {
    delete process.env.GRIMMORY_URL;
    await finished("Ancillary Justice", ["Ann Leckie"], { rating: 5, tags: ["sci-fi", "space opera"], totalPages: 400 }, "2025-04-01");
    await finished("Ancillary Justice", ["Ann Leckie"], {}, "2026-04-01", 2);
    await finished("Provenance", ["Ann Leckie"], { rating: 4, tags: ["sci-fi"], totalPages: 250 }, "2026-05-01");
    await finished("Dull Book", ["Someone Else"], { rating: 1, tags: ["thriller"], totalPages: 600 }, "2026-06-01");
    const dropped = await bookRepository.create({ source: "manual", path: "x", title: "Too Slow", authors: ["Slow Author"], tags: ["literary"], totalPages: 900 });
    await sessionRepository.create({ bookId: dropped.id, status: "dnf", sessionNumber: 1, isActive: true });

    const { data, isError } = await call("reading_profile");
    expect(isError).toBe(false);
    expect(data.totals).toEqual({ books: 3, reads: 4, pages: 1250, rated: 3, averageRating: 3.3, dropped: 1 });
    expect(data.perYear).toEqual({ "2025": 1, "2026": 3 });
    expect(data.ratings).toEqual({ "1": 1, "4": 1, "5": 1 });
    expect(data.lengths).toEqual({ medianPages: 400, under300: 1, from300to500: 1, over500: 1 });
    expect(data.topAuthors[0]).toEqual({ name: "Ann Leckie", books: 2, averageRating: 4.5 });
    expect(data.topTags[0]).toEqual({ name: "sci-fi", books: 2, averageRating: 4.5 });
    expect(data.favourites.map((b: { title: string }) => b.title)).toEqual(["Ancillary Justice", "Provenance"]);
    expect(data.leastLiked.map((b: { title: string }) => b.title)).toEqual(["Dull Book"]);
    expect(data.reread).toEqual([expect.objectContaining({ title: "Ancillary Justice", reads: 2 })]);
    expect(data.dropped).toEqual([{ title: "Too Slow", authors: ["Slow Author"], tags: ["literary"], pages: 900 }]);

    const recent = await call("reading_profile", { since: 2026 });
    expect(recent.data).toMatchObject({ since: 2026, totals: { books: 3, reads: 3 } });
  });
});
