import { grimmoryGet } from "./grimmory";

/**
 * Grimmory's library, for agents choosing what to read next: search with facets, the facet values in use, and one
 * book's full metadata. Read live from Grimmory each time; nothing here is kept in Tome.
 *
 * The endpoints (`/api/v1/books/page`, `/api/v1/books/facets`, `/api/v1/books/{id}`) are the ones Grimmory 3.5 serves
 * its web app. Grimmory calls its API unstable, so every field is read as optional and left out when missing.
 */

/** A Grimmory book as /api/v1/books/page and /api/v1/books/{id} send it, as far as Tome reads it. */
export interface GrimmoryLibraryBookRaw {
  id?: number;
  title?: string;
  libraryName?: string | null;
  readStatus?: string | null;
  shelves?: Array<{ name?: string | null }> | null;
  primaryFile?: { bookType?: string | null } | null;
  metadata?: (Record<string, unknown> & {
    title?: string | null;
    subtitle?: string | null;
    authors?: string[] | null;
    seriesName?: string | null;
    seriesNumber?: number | null;
    seriesTotal?: number | null;
    categories?: string[] | null;
    tags?: string[] | null;
    moods?: string[] | null;
    publisher?: string | null;
    publishedDate?: string | null;
    language?: string | null;
    isbn13?: string | null;
    isbn10?: string | null;
    pageCount?: number | null;
    narrator?: string | null;
    description?: string | null;
  }) | null;
  [key: string]: unknown;
}

/** A library book as the tools show it. Empty fields are left out. */
export interface LibraryBook {
  id: number;
  title: string;
  subtitle?: string;
  authors: string[];
  series?: string;
  seriesNumber?: number;
  seriesTotal?: number;
  genres?: string[];
  tags?: string[];
  moods?: string[];
  publisher?: string;
  publishedDate?: string;
  language?: string;
  isbn?: string;
  pageCount?: number;
  narrator?: string;
  /** EPUB, PDF, CBZ, AUDIOBOOK... */
  format?: string;
  library?: string;
  shelves?: string[];
  /** Grimmory's own read status (UNREAD, READING, READ...). */
  readStatus?: string;
  /** Every rating Grimmory has for the book, by where it came from: { goodreads: 4.1, personal: 5 }. */
  ratings?: Record<string, number>;
  description?: string;
}

export interface LibraryPage {
  /** Books matching, in all pages; null when Grimmory doesn't say. */
  total: number | null;
  books: LibraryBook[];
  /** Pass back as `cursor` for the next page; null on the last. */
  nextCursor: string | null;
}

export interface FacetValue {
  value: string;
  /** Books with this value, when Grimmory says. */
  count?: number;
}

const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const list = (v: unknown): string[] | undefined => {
  if (!Array.isArray(v)) return undefined;
  const out = v.filter((x): x is string => typeof x === "string" && !!x.trim()).map((x) => x.trim());
  return out.length ? out : undefined;
};

/** Ratings from fields named like `goodreadsRating` or `personalRating`, on the book or its metadata. */
function ratings(...sources: Array<Record<string, unknown> | null | undefined>): Record<string, number> | undefined {
  const out: Record<string, number> = {};
  for (const src of sources) {
    for (const [key, value] of Object.entries(src ?? {})) {
      const m = /^(.+)Rating$/.exec(key);
      const n = num(value);
      if (m && n !== undefined && n > 0) out[m[1]!] = n;
    }
  }
  return Object.keys(out).length ? out : undefined;
}

/** A Grimmory book as the tools show it; null when it has no id. Pure, for tests. */
export function mapLibraryBook(raw: GrimmoryLibraryBookRaw, { withDescription = false } = {}): LibraryBook | null {
  const id = num(raw.id);
  if (id === undefined) return null;
  const m = raw.metadata ?? {};
  const book: LibraryBook = {
    id,
    title: text(m.title) ?? text(raw.title) ?? "Untitled",
    subtitle: text(m.subtitle),
    authors: list(m.authors) ?? [],
    series: text(m.seriesName),
    seriesNumber: num(m.seriesNumber),
    seriesTotal: num(m.seriesTotal),
    genres: list(m.categories),
    tags: list(m.tags),
    moods: list(m.moods),
    publisher: text(m.publisher),
    publishedDate: text(m.publishedDate),
    language: text(m.language),
    isbn: text(m.isbn13) ?? text(m.isbn10),
    pageCount: num(m.pageCount) && num(m.pageCount)! > 0 ? num(m.pageCount) : undefined,
    narrator: text(m.narrator),
    format: text(raw.primaryFile?.bookType),
    library: text(raw.libraryName),
    shelves: list((raw.shelves ?? []).map((s) => s?.name)),
    readStatus: text(raw.readStatus),
    ratings: ratings(raw, m),
    description: withDescription ? text(m.description) : undefined,
  };
  return Object.fromEntries(Object.entries(book).filter(([, v]) => v !== undefined)) as unknown as LibraryBook;
}

/** The cursor in a page's "next" link, or null. */
export function nextCursor(links: unknown): string | null {
  if (!Array.isArray(links)) return null;
  for (const link of links as Array<{ rel?: unknown; href?: unknown }>) {
    if (link?.rel !== "next" || typeof link.href !== "string") continue;
    try {
      return new URL(link.href, "http://grimmory.invalid").searchParams.get("cursor");
    } catch {
      return null;
    }
  }
  return null;
}

/** Facet groups that aren't about what a book is: sorting and numeric ranges. */
const NOT_FACETS = new Set(["sort", "match_score", "file_size", "page_count"]);

/** The facet values in use, per facet key (genre, author, tag, series...). Pure, for tests. */
export function mapFacets(body: unknown): Record<string, FacetValue[]> {
  const groups = (body as { facets?: unknown })?.facets;
  const out: Record<string, FacetValue[]> = {};
  if (!Array.isArray(groups)) return out;
  for (const group of groups as Array<{ metadata?: { key?: unknown }; links?: unknown }>) {
    const key = text(group?.metadata?.key);
    if (!key || NOT_FACETS.has(key) || key.endsWith("_rating") || !Array.isArray(group.links)) continue;
    const values: FacetValue[] = [];
    for (const link of group.links as Array<Record<string, unknown>>) {
      const value = text(link?.value);
      if (!value) continue;
      const props = link.properties as Record<string, unknown> | undefined;
      const count = num(link.count) ?? num(props?.numberOfItems);
      values.push(count === undefined ? { value } : { value, count });
    }
    if (values.length) out[key] = values;
  }
  return out;
}

export interface LibrarySearch {
  /** Free text over title, series, author, genre, tag and ISBN. */
  query?: string;
  /** "key:value" filters, such as "genre:Fantasy" or "author:Ursula K. Le Guin". */
  facets?: string[];
  facetLogic?: "and" | "or" | "or not";
  /** Field names, comma-separated; "-" first for descending, e.g. "-addedOn". */
  sort?: string;
  cursor?: string;
}

/** One page of the library (Grimmory decides the page size, about 20). */
export async function searchGrimmoryLibrary(search: LibrarySearch): Promise<LibraryPage> {
  const params = new URLSearchParams();
  if (search.query) params.append("query", search.query);
  for (const f of search.facets ?? []) params.append("facet", f);
  if (search.facets?.length && search.facetLogic) params.append("facet_logic", search.facetLogic);
  if (search.sort) params.append("sort", search.sort);
  if (search.cursor) params.append("cursor", search.cursor);
  const qs = params.toString();
  const body = await grimmoryGet<{ content?: GrimmoryLibraryBookRaw[]; page?: { totalElements?: number }; links?: unknown }>(
    `/api/v1/books/page${qs ? `?${qs}` : ""}`
  );
  return {
    total: num(body?.page?.totalElements) ?? null,
    books: (body?.content ?? []).map((b) => mapLibraryBook(b)).filter((b): b is LibraryBook => b !== null),
    nextCursor: nextCursor(body?.links),
  };
}

/** The facet values in use, narrowed by a query when given. */
export async function grimmoryFacets(query?: string): Promise<Record<string, FacetValue[]>> {
  return mapFacets(await grimmoryGet<unknown>(`/api/v1/books/facets${query ? `?query=${encodeURIComponent(query)}` : ""}`));
}

/** One book with its description; null when Grimmory sends something without an id. */
export async function grimmoryBook(id: number): Promise<LibraryBook | null> {
  return mapLibraryBook(await grimmoryGet<GrimmoryLibraryBookRaw>(`/api/v1/books/${id}?withDescription=true`), { withDescription: true });
}
