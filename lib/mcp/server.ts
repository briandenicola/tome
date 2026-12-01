import type { TokenAccess } from "@/lib/auth";
import { backlogService, BacklogError, ManualBookError } from "@/lib/services/backlog.service";
import { lookupIsbn } from "@/lib/services/isbn-lookup.service";
import { getLogger } from "@/lib/logger";
import { buildReadingReport } from "@/lib/services/reading-report.service";
import { buildYearReview } from "@/lib/services/year-review.service";
import { libraryService, LibraryError } from "@/lib/services/library.service";

/**
 * Tome's MCP server: the backlog tools, the year's reading, and the Grimmory library for recommendations, spoken over JSON-RPC as the Model Context Protocol's Streamable HTTP transport
 * describes, without sessions or streaming (every answer is a single JSON response). Tools that change anything need
 * write access; a read API token can search and list.
 */

export const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];
const SERVER_INFO = { name: "tome", title: "Tome", version: process.env.npm_package_version || "0.95.2" };

const INSTRUCTIONS =
  "Tome tracks the books a person reads. Use these tools to manage their backlog: books waiting to be read, either " +
  '"to-read" (the pile) or "read-next" (the ordered queue of what is next). Before adding a book, search_books to see ' +
  "whether Tome already has it (Calibre books are in Tome already); if it does, queue_book it instead of adding a copy. " +
  "lookup_isbn fills in a book's details from Open Library. list_reading shows what is being read now and how far " +
  "along each book is; search_books shows the same progress for any book being read. For what has been read, " +
  "books_read lists the books finished in a year and year_review sums the year up. " +
  "To recommend what to read next: reading_profile says what the person likes (authors, tags, ratings, what they " +
  "dropped); series_next finds the next book of series they're reading; search_library searches their whole " +
  "Grimmory library (all their ebooks, most of them unread), with library_facets for the genre, tag and author names " +
  "to filter by and library_book for a book's description. Library books carry `tome`: what Tome knows of them " +
  "(status, times read, rating), or null when Tome doesn't have the book. search_library hides books already read, " +
  "being read or dropped. To act on a recommendation, queue_book it when it has tome.bookId, else add_book it.";

type Json = Record<string, unknown>;

interface Tool {
  name: string;
  title: string;
  description: string;
  inputSchema: Json;
  write: boolean;
  run(args: Json): Promise<unknown>;
}

const status = {
  type: "string",
  enum: ["to-read", "read-next"],
  description: '"to-read" puts the book on the pile; "read-next" puts it at the end of the read-next queue.',
};

/** A tool's input that can't be used: the message goes back to the assistant as the tool's error. */
class ToolInputError extends Error {}

const yearInput = {
  type: "integer",
  minimum: 1900,
  maximum: 2100,
  description: "The calendar year, e.g. 2026. Default this year.",
};

function yearArg(a: Json): number {
  if (a.year === undefined || a.year === null) return new Date().getFullYear();
  const year = typeof a.year === "string" && /^\d{4}$/.test(a.year) ? Number(a.year) : a.year;
  if (typeof year !== "number" || !Number.isInteger(year) || year < 1900 || year > 2100) {
    throw new ToolInputError("year must be a year between 1900 and 2100, like 2026.");
  }
  return year;
}

/** A finished book as the tools show it: without lastSynced, which only exists to refresh cover images. */
function withoutCoverKey<T extends { lastSynced?: unknown }>(book: T): Omit<T, "lastSynced"> {
  const { lastSynced: _lastSynced, ...rest } = book;
  return rest;
}

const TOOLS: Tool[] = [
  {
    name: "search_books",
    title: "Search books",
    description:
      "Finds books already in Tome, from Calibre, reading apps or added by hand, by title, author or ISBN. Shows each book's id and reading status; for a book being read, its progress (percentage, page, date) and what Audiobookshelf or Grimmory last reported.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Part of a title or an author's name, or an ISBN." },
        limit: { type: "integer", minimum: 1, maximum: 50, description: "How many books at most (default 10)." },
      },
      required: ["query"],
    },
    write: false,
    run: async (a) => ({ books: await backlogService.search(a.query, a.limit) }),
  },
  {
    name: "list_backlog",
    title: "List the backlog",
    description: "Lists the backlog: the read-next queue in order, then the to-read pile, newest first.",
    inputSchema: {
      type: "object",
      properties: {
        status: { ...status, description: "Only this part of the backlog. Leave out for both." },
        limit: { type: "integer", minimum: 1, maximum: 200, description: "How many books at most (default 50)." },
      },
    },
    write: false,
    run: async (a) => ({ books: await backlogService.list(a.status, a.limit) }),
  },
  {
    name: "list_reading",
    title: "List what's being read",
    description:
      "Lists the books being read now, most recently updated first, with each one's start date, progress (percentage, and page when the book has a page count) and what reading apps such as Audiobookshelf last reported.",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "integer", minimum: 1, maximum: 200, description: "How many books at most (default 50)." },
      },
    },
    write: false,
    run: async (a) => ({ books: await backlogService.reading(a.limit) }),
  },
  {
    name: "lookup_isbn",
    title: "Look up an ISBN",
    description:
      "Gets a book's details (title, authors, pages, publisher, date, description, cover URL) from Open Library by ISBN, ready to pass to add_book. Adds nothing.",
    inputSchema: {
      type: "object",
      properties: { isbn: { type: "string", description: "A 10- or 13-digit ISBN; hyphens are fine." } },
      required: ["isbn"],
    },
    write: false,
    run: async (a) => lookupIsbn(a.isbn),
  },
  {
    name: "add_book",
    title: "Add a book to the backlog",
    description:
      "Adds a book that isn't in Tome yet to the backlog. If Tome already has a book with the same ISBN, or the same title by the same author, nothing is added and the matches are returned instead.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string" },
        authors: { type: "array", items: { type: "string" } },
        totalPages: { type: "integer", minimum: 1, description: "Tome needs it before the book can be started." },
        isbn: { type: "string" },
        publisher: { type: "string" },
        pubDate: { type: "string", description: "YYYY, YYYY-MM or YYYY-MM-DD." },
        series: { type: "string" },
        seriesIndex: { type: "number" },
        description: { type: "string" },
        tags: { type: "array", items: { type: "string" } },
        coverUrl: { type: "string", description: "An image URL to use as the cover, like lookup_isbn's coverUrl." },
        status: { ...status, description: `${status.description} Default "to-read".` },
        allowDuplicate: { type: "boolean", description: "Add it even if Tome seems to have it already." },
      },
      required: ["title"],
    },
    write: true,
    run: (a) => backlogService.add(a),
  },
  {
    name: "queue_book",
    title: "Queue a book",
    description:
      'Puts a book Tome already has into the backlog, or moves it between "to-read" and "read-next". Books being read, finished or dropped are left alone.',
    inputSchema: {
      type: "object",
      properties: {
        bookId: { type: "integer", description: "The book's id, from search_books." },
        status: { ...status, description: `${status.description} Default "to-read".` },
      },
      required: ["bookId"],
    },
    write: true,
    run: async (a) => ({ book: await backlogService.queue(a.bookId, a.status) }),
  },
  {
    name: "books_read",
    title: "List the books read in a year",
    description:
      "Lists the books finished in a year, oldest finish first: title, authors, series, tags, start and finish dates, " +
      "days taken, rating, pages, format (ebook, audiobook or print) and whether it was a re-read, with a summary " +
      "(count, pages, average rating and days, books per format). The same as Tome's reading report.",
    inputSchema: { type: "object", properties: { year: yearInput } },
    write: false,
    run: async (a) => {
      const report = await buildReadingReport(yearArg(a));
      return { ...report, books: report.books.map(withoutCoverKey) };
    },
  },
  {
    name: "year_review",
    title: "Sum up a year's reading",
    description:
      "Sums up a year's reading, as Tome's Year in review page does: totals (books, pages, reading days, longest run " +
      "of days in a row, average rating, re-reads, authors), books finished each month, highlights (first, last, " +
      "longest, shortest and fastest book, favourites, busiest month), top authors and tags, and books per format. " +
      "Use books_read for the full list of books.",
    inputSchema: { type: "object", properties: { year: yearInput } },
    write: false,
    run: async (a) => {
      const review = await buildYearReview(yearArg(a));
      const book = <T extends { lastSynced?: unknown } | null>(b: T) => (b ? withoutCoverKey(b) : null);
      return {
        ...review,
        // The books are listed by books_read; per month the count is enough here.
        months: review.months.map((m) => ({ month: m.month, books: m.books.length })),
        highlights: {
          ...review.highlights,
          first: book(review.highlights.first),
          last: book(review.highlights.last),
          longest: book(review.highlights.longest),
          shortest: book(review.highlights.shortest),
          fastest: book(review.highlights.fastest),
          favourites: review.highlights.favourites.map(withoutCoverKey),
        },
      };
    },
  },
  {
    name: "search_library",
    title: "Search the library",
    description:
      "Searches the person's whole Grimmory library (their ebooks, read or not) by free text and facets, about 20 books " +
      "a page: title, authors, series, genres, tags, moods, pages, published date, format, Grimmory's ratings, and " +
      "`tome`, what Tome knows of the book (bookId, status, times read, rating) or null when Tome doesn't have it. " +
      "Books already read, being read or dropped are left out (counted in `hidden`) unless includeRead is true.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Free text over title, series, author, genre, tag and ISBN." },
        facets: {
          type: "array",
          items: { type: "string" },
          description: 'Filters as "key:value", e.g. ["genre:Science Fiction", "author:Ann Leckie", "tag:space opera"]. library_facets lists the keys and values.',
        },
        facetLogic: { type: "string", enum: ["and", "or", "or not"], description: 'How facets combine (default "and").' },
        sort: { type: "string", description: 'Fields, comma-separated, "-" first for descending: e.g. "-addedOn", "seriesName,seriesNumber".' },
        cursor: { type: "string", description: "nextCursor from the previous page." },
        includeRead: { type: "boolean", description: "Also show books already read, being read or dropped." },
      },
    },
    write: false,
    run: (a) => libraryService.search(a),
  },
  {
    name: "library_facets",
    title: "List the library's facets",
    description:
      "The genres, tags, moods, authors, series, publishers and languages in the Grimmory library, with how many books " +
      "have each when Grimmory says: the exact names search_library's facets take.",
    inputSchema: {
      type: "object",
      properties: {
        facet: { type: "string", description: 'Only this kind, e.g. "genre", "tag", "author".' },
        query: { type: "string", description: "Only the values of books matching this text." },
        limit: { type: "integer", minimum: 1, maximum: 1000, description: "Values per kind at most (default 100)." },
      },
    },
    write: false,
    run: (a) => libraryService.facets(a),
  },
  {
    name: "library_book",
    title: "Get a library book",
    description: "One Grimmory book with its description, and what Tome knows of it.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "integer", description: "The Grimmory book's id, from search_library." } },
      required: ["id"],
    },
    write: false,
    run: (a) => libraryService.book(a),
  },
  {
    name: "series_next",
    title: "Find the next book in series",
    description:
      "For the series the person has been reading in Tome, most recent first: the furthest book finished and the next " +
      "one in the Grimmory library not yet read, with how many more follow. `gaps` lists series whose next book isn't " +
      "in the library (unless Grimmory knows the series is finished).",
    inputSchema: {
      type: "object",
      properties: { limit: { type: "integer", minimum: 1, maximum: 40, description: "How many series to look at (default 15)." } },
    },
    write: false,
    run: (a) => libraryService.seriesNext(a),
  },
  {
    name: "reading_profile",
    title: "Sum up the person's reading taste",
    description:
      "What the person likes, from every book finished in Tome: totals, books per year, ratings, lengths and formats; " +
      "top authors and tags with their average rating; favourites (rated 4 or 5), least liked (1 or 2), re-reads, " +
      "the latest books and the books they dropped.",
    inputSchema: {
      type: "object",
      properties: { since: { type: "integer", minimum: 1900, maximum: 2100, description: "Only reads from this year on, for recent taste." } },
    },
    write: false,
    run: (a) => libraryService.readingProfile(a),
  },
];

/** Tools that read Grimmory, outside Tome. */
const LIBRARY_TOOLS = new Set(["search_library", "library_facets", "library_book", "series_next"]);

/** A JSON-RPC message, as far as this server reads one. */
interface Message {
  jsonrpc?: unknown;
  id?: unknown;
  method?: unknown;
  params?: unknown;
}

const result = (id: unknown, value: unknown) => ({ jsonrpc: "2.0", id, result: value });
const failure = (id: unknown, code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

const toolResult = (value: unknown, isError = false) => ({
  content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }],
  ...(isError ? { isError: true } : { structuredContent: value as Json }),
});

async function callTool(params: Json, access: TokenAccess) {
  const tool = TOOLS.find((t) => t.name === params.name);
  if (!tool) return { error: [-32602, `There's no tool called "${String(params.name)}".`] as const };
  if (tool.write && access !== "write") {
    return { value: toolResult(`${tool.name} changes Tome, and this API token can only read. Use a token with write access.`, true) };
  }
  const args = params.arguments && typeof params.arguments === "object" ? (params.arguments as Json) : {};
  try {
    return { value: toolResult(await tool.run(args)) };
  } catch (error) {
    if (error instanceof BacklogError || error instanceof ManualBookError || error instanceof ToolInputError || error instanceof LibraryError) return { value: toolResult(error.message, true) };
    getLogger().error({ err: error, tool: tool.name }, "MCP tool failed");
    return { value: toolResult(`${tool.name} failed. Tome's log says why.`, true) };
  }
}

/** The answer to one JSON-RPC message, or null for a notification (which gets none). */
export async function handleMessage(message: Message, access: TokenAccess): Promise<Json | null> {
  if (!message || typeof message !== "object" || message.jsonrpc !== "2.0" || typeof message.method !== "string") {
    return failure(message?.id, -32600, "Not a JSON-RPC 2.0 request.");
  }
  const isNotification = !("id" in message) || message.id === undefined;
  if (isNotification) return null;
  const { id } = message;
  const params = (message.params && typeof message.params === "object" ? message.params : {}) as Json;

  switch (message.method) {
    case "initialize": {
      const asked = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
      return result(id, {
        protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: INSTRUCTIONS,
      });
    }
    case "ping":
      return result(id, {});
    case "tools/list":
      return result(id, {
        tools: TOOLS.map(({ name, title, description, inputSchema, write }) => ({
          name,
          title,
          description,
          inputSchema,
          annotations: { readOnlyHint: !write, destructiveHint: false, idempotentHint: name === "queue_book" || !write, openWorldHint: name === "lookup_isbn" || LIBRARY_TOOLS.has(name) },
        })),
      });
    case "tools/call": {
      const called = await callTool(params, access);
      return "error" in called && called.error ? failure(id, called.error[0], called.error[1]) : result(id, called.value);
    }
    default:
      return failure(id, -32601, `Tome's MCP server doesn't do "${message.method}".`);
  }
}

/**
 * Whether a request may come from where it says: no Origin (not a browser) or an Origin on this host. Browsers send
 * Origin on cross-site POSTs, so a page elsewhere can't use a signed-in person's cookie, or a rebound DNS name, to
 * reach the server.
 */
export function sameSite(origin: string | null, host: string | null, forwardedHost: string | null = null): boolean {
  if (!origin) return true;
  try {
    const { host: from } = new URL(origin);
    return from === host || from === forwardedHost;
  } catch {
    return false;
  }
}

export const TOOL_NAMES = TOOLS.map((t) => t.name);
