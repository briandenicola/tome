import { describe, test, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { setupTestDatabase, teardownTestDatabase, clearTestDatabase } from "../../helpers/db-setup";
import { bookRepository, sessionRepository } from "@/lib/repositories";
import { POST as BULK_FORMAT } from "@/app/api/books/bulk-format/route";
import { GET as IDS } from "@/app/api/books/ids/route";
import { GET as LIST } from "@/app/api/books/route";
import { buildReadingReport } from "@/lib/services/reading-report.service";

/**
 * Finding and fixing reads without a format: the library's noFormat filter (what the year review's "Not set" links
 * to), and setting the format on many books at once.
 */

beforeAll(async () => {
  await setupTestDatabase(__filename);
});

afterAll(async () => {
  await teardownTestDatabase(__filename);
});

beforeEach(async () => {
  await clearTestDatabase(__filename);
});

let calibreId = 1;

type Source = "calibre" | "manual" | "audiobookshelf" | "grimmory";
type Read = { completed?: string; format?: "ebook" | "audiobook" | "print" | null; status?: "read" | "reading" | "dnf" };

/** A book with its reads, in order: each finished one inactive, the last one active unless finished. */
async function book(title: string, source: Source, reads: Read[]) {
  const b = await bookRepository.create({
    calibreId: source === "calibre" ? calibreId++ : null,
    source,
    path: source === "calibre" ? "x" : "",
    title,
    authors: ["Someone"],
  });
  for (const [i, r] of reads.entries()) {
    const status = r.status ?? "read";
    await sessionRepository.create({
      bookId: b.id,
      sessionNumber: i + 1,
      status,
      isActive: status === "reading",
      startedDate: r.completed ? `${r.completed.slice(0, 4)}-01-01` : null,
      completedDate: status === "reading" ? null : r.completed ?? null,
      format: r.format ?? null,
    });
  }
  return b;
}

const ids = async (query: string) =>
  (await (await IDS(new NextRequest(`http://localhost/api/books/ids?${query}`))).json()).ids as number[];

const bulkFormat = (body: unknown) =>
  BULK_FORMAT(
    new NextRequest("http://localhost/api/books/bulk-format", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    })
  );

describe("noFormat filter", () => {
  test("a year finds the same books the year's report counts as 'Not set'", async () => {
    const unset = await book("Unset 2025", "calibre", [{ completed: "2025-03-01" }]);
    const manual = await book("Manual unset 2025", "manual", [{ completed: "2025-06-01" }]);
    await book("Set 2025", "calibre", [{ completed: "2025-04-01", format: "print" }]);
    await book("Unset 2024", "calibre", [{ completed: "2024-04-01" }]);
    // Their source says how they were read, so they're never "Not set"
    await book("Audiobookshelf", "audiobookshelf", [{ completed: "2025-05-01" }]);
    await book("Grimmory", "grimmory", [{ completed: "2025-05-01" }]);
    // Not finished: not in the report
    await book("Dropped", "calibre", [{ completed: "2025-05-01", status: "dnf" }]);
    await book("Reading", "calibre", [{ status: "reading" }]);

    const found = await ids("noFormat=2025");
    expect(found.sort()).toEqual([unset.id, manual.id].sort());

    const report = await buildReadingReport(2025);
    expect(report.summary.formats.unknown).toBe(found.length);
  });

  test("a re-read counts when the read that year has no format, whatever the other read has", async () => {
    const reread = await book("Re-read", "calibre", [
      { completed: "2024-01-10", format: "ebook" },
      { completed: "2025-02-10" },
    ]);
    await book("Re-read, set this year", "calibre", [{ completed: "2024-01-10" }, { completed: "2025-02-10", format: "audiobook" }]);

    expect(await ids("noFormat=2025")).toEqual([reread.id]);
  });

  test("'all' takes any year, and an unknown value filters nothing", async () => {
    const a = await book("2024", "calibre", [{ completed: "2024-01-10" }]);
    const b = await book("2025", "calibre", [{ completed: "2025-01-10" }]);
    const c = await book("Set", "calibre", [{ completed: "2025-01-10", format: "print" }]);

    expect((await ids("noFormat=all")).sort()).toEqual([a.id, b.id].sort());
    expect((await ids("noFormat=garbage")).sort()).toEqual([a.id, b.id, c.id].sort());
  });

  test("the library list takes it too, with the other filters", async () => {
    await book("Tolstoy", "calibre", [{ completed: "2025-01-10" }]);
    await book("Austen", "calibre", [{ completed: "2025-01-10" }]);

    const res = await LIST(new NextRequest("http://localhost/api/books?noFormat=2025&search=Tol"));
    const data = await res.json();
    expect(data.total).toBe(1);
    expect(data.books[0].title).toBe("Tolstoy");
  });
});

describe("POST /api/books/bulk-format", () => {
  test("sets the reads that have no format, current read included, and leaves the others", async () => {
    const a = await book("A", "calibre", [{ completed: "2024-01-10", format: "ebook" }, { completed: "2025-01-10" }, { status: "reading" }]);
    const b = await book("B", "manual", [{ completed: "2025-02-10" }]);
    const untouched = await book("Not selected", "calibre", [{ completed: "2025-03-10" }]);

    const res = await bulkFormat({ bookIds: [a.id, b.id], format: "print" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sessionsUpdated: 3, booksUpdated: 2 });

    const formats = async (id: number) => (await sessionRepository.findAllByBookId(id)).sort((x, y) => x.sessionNumber - y.sessionNumber).map((s) => s.format);
    expect(await formats(a.id)).toEqual(["ebook", "print", "print"]);
    expect(await formats(b.id)).toEqual(["print"]);
    expect(await formats(untouched.id)).toEqual([null]);

    // They drop out of the "Not set" list
    expect(await ids("noFormat=2025")).toEqual([untouched.id]);
  });

  test("with overwrite, replaces formats already set", async () => {
    const a = await book("A", "calibre", [{ completed: "2024-01-10", format: "ebook" }, { completed: "2025-01-10" }]);

    const res = await bulkFormat({ bookIds: [a.id], format: "audiobook", overwrite: true });
    expect(await res.json()).toEqual({ sessionsUpdated: 2, booksUpdated: 1 });
    expect((await sessionRepository.findAllByBookId(a.id)).map((s) => s.format)).toEqual(["audiobook", "audiobook"]);
  });

  test("reports nothing changed when every read already has a format", async () => {
    const a = await book("A", "calibre", [{ completed: "2025-01-10", format: "ebook" }]);
    expect(await (await bulkFormat({ bookIds: [a.id], format: "print" })).json()).toEqual({ sessionsUpdated: 0, booksUpdated: 0 });
  });

  test("rejects bad input", async () => {
    const a = await book("A", "calibre", [{ completed: "2025-01-10" }]);
    expect((await bulkFormat("not json")).status).toBe(400);
    expect((await bulkFormat({ bookIds: [], format: "print" })).status).toBe(400);
    expect((await bulkFormat({ bookIds: [a.id], format: "vinyl" })).status).toBe(400);
    expect((await bulkFormat({ bookIds: [a.id], format: null })).status).toBe(400);
    expect((await bulkFormat({ bookIds: [a.id], format: "print", overwrite: "yes" })).status).toBe(400);
    expect((await sessionRepository.findAllByBookId(a.id))[0].format).toBeNull();
  });
});
