import { bookRepository, sessionRepository, sourceLinkRepository } from "@/lib/repositories";
import { readingGoalRepository, type EndedRead } from "@/lib/repositories/reading-goals.repository";
import type { Book } from "@/lib/db/schema/books";
import { grimmoryConfigured } from "@/lib/sources/grimmory";
import {
  grimmoryBook,
  grimmoryFacets,
  searchGrimmoryLibrary,
  type FacetValue,
  type LibraryBook,
  type LibrarySearch,
} from "@/lib/sources/grimmory-library";
import { SourceError } from "@/lib/sources/types";
import { BookIndex, normalizeTitle } from "@/lib/services/source-sync.service";
import { effectiveFormat } from "@/lib/utils/reading-format";

/**
 * The library: every book in Grimmory, seen alongside what Tome knows of the person's reading, so an agent can
 * recommend what to read next. Grimmory is read live; Tome's history says what's been read, dropped or queued, and
 * what the person likes.
 */

/** A request that can't be answered: the message goes back to the agent as is. */
export class LibraryError extends Error {}

export type TomeStatus = "to-read" | "read-next" | "reading" | "read" | "dnf";

/** What Tome knows of a library book. */
export interface TomeView {
  bookId: number;
  /** The book's status in Tome now; null when Tome has it but no reading on it. */
  status: TomeStatus | null;
  /** Finished reads. */
  timesRead: number;
  /** The last finish (YYYY-MM-DD), when finished. */
  lastFinished?: string;
  /** 1 to 5, when rated. */
  rating?: number;
  /** How it was matched to Tome: through sync, by ISBN, or by title and author. */
  matchedBy: "sync" | "isbn" | "title";
}

/** A library book, with what Tome knows of it: null when it isn't in Tome. */
export type LibraryEntry = LibraryBook & { tome: TomeView | null };

const FACET_LOGIC = ["and", "or", "or not"] as const;

function requireGrimmory(): void {
  if (!grimmoryConfigured()) {
    throw new LibraryError("Grimmory isn't set up in Tome (GRIMMORY_URL, GRIMMORY_USERNAME and GRIMMORY_PASSWORD), so there's no library to read.");
  }
}

/** Grimmory's errors read as they are: they say what to check. */
async function fromGrimmory<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof SourceError) throw new LibraryError(error.message);
    throw error;
  }
}

const optText = (v: unknown, name: string): string | undefined => {
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v !== "string") throw new LibraryError(`${name} must be text.`);
  return v.trim() || undefined;
};

function intArg(v: unknown, name: string, min: number, max: number, fallback: number): number {
  if (v === undefined || v === null) return fallback;
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) {
    throw new LibraryError(`${name} must be a whole number from ${min} to ${max}.`);
  }
  return v;
}

/** Matches library books to Tome books: through sync links first, then ISBN, then title and an author's surname. */
class TomeMatcher {
  private constructor(
    private readonly linked: Map<string, number>,
    private readonly index: BookIndex,
    private readonly books: Map<number, Book>
  ) {}

  static async load(): Promise<TomeMatcher> {
    const all = await bookRepository.findAll();
    const linked = new Map<string, number>();
    for (const link of await sourceLinkRepository.findBySource("grimmory")) {
      if (link.bookId !== null) linked.set(link.externalId, link.bookId);
    }
    return new TomeMatcher(linked, new BookIndex(all), new Map(all.map((b) => [b.id, b])));
  }

  private readonly views = new Map<number, Promise<Omit<TomeView, "matchedBy">>>();

  async view(book: LibraryBook): Promise<TomeView | null> {
    let found: { book: Book; by: TomeView["matchedBy"] } | null = null;
    const linkedId = this.linked.get(String(book.id));
    const linkedBook = linkedId !== undefined ? this.books.get(linkedId) : undefined;
    if (linkedBook && !linkedBook.orphaned) found = { book: linkedBook, by: "sync" };
    if (!found) {
      const m = this.index.match({ externalId: String(book.id), title: book.title, authors: book.authors, isbn: book.isbn, progress: 0, finished: false });
      if (m) found = { book: m.book, by: m.by };
    }
    if (!found) return null;
    const { book: tomeBook, by } = found;
    if (!this.views.has(tomeBook.id)) this.views.set(tomeBook.id, readingOf(tomeBook));
    return { ...(await this.views.get(tomeBook.id)!), matchedBy: by };
  }
}

async function readingOf(book: Book): Promise<Omit<TomeView, "matchedBy">> {
  const sessions = await sessionRepository.findAllByBookId(book.id);
  const current = sessions.find((s) => s.isActive) ?? [...sessions].sort((a, b) => b.sessionNumber - a.sessionNumber)[0];
  const finished = sessions.filter((s) => s.status === "read");
  const lastFinished = finished
    .map((s) => s.completedDate)
    .filter((d): d is string => !!d)
    .sort()
    .at(-1);
  return {
    bookId: book.id,
    status: (current?.status as TomeStatus | undefined) ?? null,
    timesRead: finished.length,
    ...(lastFinished && { lastFinished }),
    ...(book.rating ? { rating: book.rating } : {}),
  };
}

/** Whether a book is no candidate to read next: finished (in Tome or Grimmory), being read, or dropped. */
function alreadyRead(entry: LibraryEntry): boolean {
  if (entry.readStatus === "READ") return true;
  const t = entry.tome;
  return !!t && (t.timesRead > 0 || t.status === "reading" || t.status === "dnf");
}

const seriesKey = (s: string) => normalizeTitle(s);

const round1 = (n: number) => Math.round(n * 10) / 10;

export interface SeriesNext {
  series: string;
  /** The highest book of the series finished in Tome. */
  lastRead: { number: number; title: string; finished: string; rating?: number };
  /** The next book in Grimmory not yet read: the lowest number after lastRead. */
  next: LibraryEntry;
  /** Later unread books in Grimmory after that one. */
  laterInLibrary: number;
}

export interface SeriesGap {
  series: string;
  lastRead: { number: number; title: string; finished: string };
  /** How many books the series has, when Grimmory knows. */
  seriesTotal?: number;
}

export interface ProfileBook {
  title: string;
  authors: string[];
  series?: string;
  tags?: string[];
  rating?: number;
  finished?: string;
  pages?: number;
}

export class LibraryService {
  /**
   * One page of the library, each book with what Tome knows of it. Books already read, being read or dropped are
   * hidden unless `includeRead`, and counted in `hidden`.
   */
  async search(args: Record<string, unknown>) {
    requireGrimmory();
    const facets = args.facets;
    if (facets !== undefined && (!Array.isArray(facets) || facets.some((f) => typeof f !== "string" || !/^[a-z_]+:.+/.test(f)))) {
      throw new LibraryError('facets is a list of "key:value" filters, such as "genre:Fantasy" or "author:N. K. Jemisin". library_facets lists them.');
    }
    const facetLogic = optText(args.facetLogic, "facetLogic");
    if (facetLogic && !(FACET_LOGIC as readonly string[]).includes(facetLogic)) throw new LibraryError('facetLogic is "and", "or" or "or not".');
    const search: LibrarySearch = {
      query: optText(args.query, "query"),
      facets: facets as string[] | undefined,
      facetLogic: facetLogic as LibrarySearch["facetLogic"],
      sort: optText(args.sort, "sort"),
      cursor: optText(args.cursor, "cursor"),
    };
    const includeRead = args.includeRead === true;

    const page = await fromGrimmory(() => searchGrimmoryLibrary(search));
    const matcher = await TomeMatcher.load();
    const entries: LibraryEntry[] = [];
    for (const b of page.books) entries.push({ ...b, tome: await matcher.view(b) });
    const shown = includeRead ? entries : entries.filter((e) => !alreadyRead(e));
    return { total: page.total, books: shown, hidden: entries.length - shown.length, nextCursor: page.nextCursor };
  }

  /** The genres, tags, authors, series and other facet values in use; `facet` narrows to one kind. */
  async facets(args: Record<string, unknown>) {
    requireGrimmory();
    const query = optText(args.query, "query");
    const only = optText(args.facet, "facet");
    const limit = intArg(args.limit, "limit", 1, 1000, 100);
    const all = await fromGrimmory(() => grimmoryFacets(query));
    const out: Record<string, { values: FacetValue[]; total: number }> = {};
    for (const [key, values] of Object.entries(all)) {
      if (only && key !== only) continue;
      const sorted = values.some((v) => v.count !== undefined) ? [...values].sort((a, b) => (b.count ?? 0) - (a.count ?? 0)) : values;
      out[key] = { values: sorted.slice(0, limit), total: values.length };
    }
    if (only && !out[only]) {
      throw new LibraryError(`Grimmory has no "${only}" facet. It has: ${Object.keys(all).join(", ") || "none"}.`);
    }
    return { facets: out };
  }

  /** One library book with its description and what Tome knows of it. */
  async book(args: Record<string, unknown>): Promise<{ book: LibraryEntry }> {
    requireGrimmory();
    const id = args.id;
    if (typeof id !== "number" || !Number.isInteger(id) || id < 1) throw new LibraryError("id must be a Grimmory book's id, from search_library.");
    const book = await fromGrimmory(() => grimmoryBook(id));
    if (!book) throw new LibraryError(`Grimmory has no book ${id}.`);
    return { book: { ...book, tome: await (await TomeMatcher.load()).view(book) } };
  }

  /**
   * Series the person has been reading: for each, the highest book finished in Tome and the next one in Grimmory not
   * yet read. Series most recently read come first; `gaps` are series whose next book isn't in Grimmory.
   */
  async seriesNext(args: Record<string, unknown>): Promise<{ series: SeriesNext[]; gaps: SeriesGap[] }> {
    requireGrimmory();
    const limit = intArg(args.limit, "limit", 1, 40, 15);

    // The furthest finished book per series, most recently read series first (reads come most recent first).
    const furthest = new Map<string, { name: string; read: EndedRead }>();
    for (const r of await readingGoalRepository.getEndedReads(null, "read")) {
      if (r.orphaned || !r.series?.trim() || typeof r.seriesIndex !== "number") continue;
      const key = seriesKey(r.series);
      const seen = furthest.get(key);
      if (!seen) furthest.set(key, { name: r.series.trim(), read: r });
      else if (r.seriesIndex > seen.read.seriesIndex!) seen.read = r;
    }

    const matcher = await TomeMatcher.load();
    const series: SeriesNext[] = [];
    const gaps: SeriesGap[] = [];
    for (const [key, { name, read }] of [...furthest].slice(0, limit)) {
      const books = await fromGrimmory(() => this.seriesBooks(name));
      const inSeries = books.filter((b) => b.series && seriesKey(b.series) === key && typeof b.seriesNumber === "number");
      const lastRead = { number: read.seriesIndex!, title: read.title, finished: read.completedDate! };
      const later: LibraryEntry[] = [];
      for (const b of inSeries.filter((b) => b.seriesNumber! > read.seriesIndex!)) {
        const entry = { ...b, tome: await matcher.view(b) };
        if (!alreadyRead(entry) || entry.tome?.status === "reading") later.push(entry);
      }
      later.sort((a, b) => a.seriesNumber! - b.seriesNumber!);
      if (later.length) {
        series.push({ series: name, lastRead: { ...lastRead, ...(read.rating ? { rating: read.rating } : {}) }, next: later[0]!, laterInLibrary: later.length - 1 });
        continue;
      }
      const total = inSeries.map((b) => b.seriesTotal).find((t): t is number => typeof t === "number");
      const finishedSeries = total !== undefined && read.seriesIndex! >= total;
      if (!finishedSeries) gaps.push({ series: name, lastRead, ...(total !== undefined && { seriesTotal: total }) });
    }
    return { series, gaps };
  }

  /** Every Grimmory book in a series, up to 5 pages. */
  private async seriesBooks(name: string): Promise<LibraryBook[]> {
    const out: LibraryBook[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 5; i++) {
      const page = await searchGrimmoryLibrary({ facets: [`series:${name}`], cursor });
      out.push(...page.books);
      if (!page.nextCursor) break;
      cursor = page.nextCursor;
    }
    return out;
  }

  /**
   * What the person likes, from everything Tome has: favourite authors and tags (with their average rating), the
   * books rated highest and lowest, re-reads, what was dropped, the lengths read, and formats. `since` keeps reads
   * from that year on.
   */
  async readingProfile(args: Record<string, unknown>) {
    const since = args.since === undefined || args.since === null ? null : intArg(args.since, "since", 1900, 2100, 0);
    const inRange = (date: string | null) => since === null || (!!date && Number(date.slice(0, 4)) >= since);
    const reads = (await readingGoalRepository.getEndedReads(null, "read")).filter((r) => !r.orphaned && inRange(r.completedDate));
    const dropped = (await readingGoalRepository.getEndedReads(null, "dnf")).filter((r) => !r.orphaned && (since === null || inRange(r.completedDate)));

    // One entry per book (its latest read), so a re-read doesn't count twice for authors and tags.
    const books = new Map<number, EndedRead & { reads: number }>();
    for (const r of reads) {
      const seen = books.get(r.id);
      if (seen) seen.reads++;
      else books.set(r.id, { ...r, reads: 1 });
    }
    const unique = [...books.values()];
    const rated = unique.filter((b) => b.rating);

    const tally = (keys: (b: EndedRead) => string[], top: number) => {
      const acc = new Map<string, { books: number; ratingSum: number; rated: number }>();
      for (const b of unique) {
        for (const k of new Set(keys(b).map((x) => x.trim()).filter(Boolean))) {
          const t = acc.get(k) ?? { books: 0, ratingSum: 0, rated: 0 };
          t.books++;
          if (b.rating) {
            t.ratingSum += b.rating;
            t.rated++;
          }
          acc.set(k, t);
        }
      }
      return [...acc]
        .map(([name, t]) => ({ name, books: t.books, ...(t.rated ? { averageRating: round1(t.ratingSum / t.rated) } : {}) }))
        .sort((a, b) => b.books - a.books || (b.averageRating ?? 0) - (a.averageRating ?? 0) || a.name.localeCompare(b.name))
        .slice(0, top);
    };

    const view = (b: EndedRead): ProfileBook => ({
      title: b.title,
      authors: b.authors ?? [],
      ...(b.series ? { series: typeof b.seriesIndex === "number" ? `${b.series} #${b.seriesIndex}` : b.series } : {}),
      ...(b.tags?.length ? { tags: b.tags } : {}),
      ...(b.rating ? { rating: b.rating } : {}),
      ...(b.completedDate ? { finished: b.completedDate } : {}),
      ...(b.totalPages ? { pages: b.totalPages } : {}),
    });

    const pages = unique.map((b) => b.totalPages).filter((p): p is number => typeof p === "number" && p > 0).sort((a, b) => a - b);
    const perYear: Record<string, number> = {};
    for (const r of reads) perYear[r.completedDate!.slice(0, 4)] = (perYear[r.completedDate!.slice(0, 4)] ?? 0) + 1;
    const formats: Record<string, number> = { ebook: 0, audiobook: 0, print: 0, unknown: 0 };
    for (const r of reads) formats[effectiveFormat(r.format as never, r.source) ?? "unknown"]++;
    const ratings: Record<string, number> = {};
    for (const b of rated) ratings[String(b.rating)] = (ratings[String(b.rating)] ?? 0) + 1;

    return {
      ...(since !== null && { since }),
      totals: {
        books: unique.length,
        reads: reads.length,
        pages: unique.reduce((n, b) => n + (b.totalPages ?? 0), 0),
        rated: rated.length,
        averageRating: rated.length ? round1(rated.reduce((n, b) => n + b.rating!, 0) / rated.length) : null,
        dropped: dropped.length,
      },
      perYear,
      ratings,
      lengths: pages.length
        ? {
            medianPages: pages[Math.floor(pages.length / 2)]!,
            under300: pages.filter((p) => p < 300).length,
            from300to500: pages.filter((p) => p >= 300 && p <= 500).length,
            over500: pages.filter((p) => p > 500).length,
          }
        : null,
      formats,
      topAuthors: tally((b) => b.authors ?? [], 15),
      topTags: tally((b) => b.tags ?? [], 20),
      // Highest rated, most recent first within a rating.
      favourites: rated.filter((b) => b.rating! >= 4).sort((a, b) => b.rating! - a.rating! || (b.completedDate ?? "").localeCompare(a.completedDate ?? "")).slice(0, 20).map(view),
      leastLiked: rated.filter((b) => b.rating! <= 2).slice(0, 10).map(view),
      reread: unique.filter((b) => b.reads > 1).slice(0, 10).map((b) => ({ ...view(b), reads: b.reads })),
      recent: unique.slice(0, 10).map(view),
      dropped: dropped.slice(0, 15).map(view),
    };
  }
}

export const libraryService = new LibraryService();
