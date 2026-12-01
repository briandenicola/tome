import { describe, test, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { setupTestDatabase, teardownTestDatabase, clearTestDatabase } from "../../helpers/db-setup";
import { bookRepository, sessionRepository, removedCalibreBookRepository } from "@/lib/repositories";
import { DELETE as REMOVE_BOOK } from "@/app/api/books/[id]/route";
import { GET as LIST_REMOVED } from "@/app/api/books/removed/route";
import { DELETE as RESTORE } from "@/app/api/books/removed/[calibreId]/route";
import { bookRemovalService } from "@/lib/services/book-removal.service";
import { syncCalibreLibrary, type CalibreDataSource } from "@/lib/sync-service";
import { mockCalibreBook } from "@/__tests__/fixtures/test-data";

/**
 * Removing any book from Tome, Calibre's included. A Calibre book stays in Calibre: Tome notes it as removed so the
 * sync doesn't add it back, and Settings can restore it.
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

const dune = { ...mockCalibreBook, id: 7, title: "Dune", authors: "Frank Herbert", path: "Frank Herbert/Dune (7)", isbn: "9780441013593" };
const calibre: CalibreDataSource = { getAllBooks: () => [mockCalibreBook, dune], getBookTags: () => [] };

const remove = (id: number | string) =>
  REMOVE_BOOK(new NextRequest(`http://localhost/api/books/${id}`, { method: "DELETE" }), { params: Promise.resolve({ id: String(id) }) });
const restore = (calibreId: number | string) =>
  RESTORE(new NextRequest(`http://localhost/api/books/removed/${calibreId}`, { method: "DELETE" }), {
    params: Promise.resolve({ calibreId: String(calibreId) }),
  });

async function calibreBook(calibreId: number) {
  return (await bookRepository.findAllByCalibreIds([calibreId])).get(calibreId);
}

describe("removing a Calibre book", () => {
  test("removes it with its reading, and the sync leaves it out from then on", async () => {
    expect((await syncCalibreLibrary(calibre)).syncedCount).toBe(2);
    const book = (await calibreBook(7))!;
    const session = await sessionRepository.findActiveByBookId(book.id);
    await sessionRepository.update(session!.id, { status: "read", completedDate: "2026-11-01", isActive: false });

    const res = await remove(book.id);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, fromCalibre: true });
    expect(await bookRepository.findById(book.id)).toBeUndefined();
    expect(await sessionRepository.findAllByBookId(book.id)).toEqual([]);

    const again = await syncCalibreLibrary(calibre);
    expect(again).toMatchObject({ success: true, syncedCount: 0, updatedCount: 1 });
    expect(await calibreBook(7)).toBeUndefined();
    expect(await calibreBook(mockCalibreBook.id)).toBeDefined();

    const listed = await (await LIST_REMOVED()).json();
    expect(listed.books).toEqual([expect.objectContaining({ calibreId: 7, title: "Dune", authors: ["Frank Herbert"] })]);
  });

  test("restoring lets the sync add it again, as a new unread book", async () => {
    await syncCalibreLibrary(calibre);
    await bookRemovalService.remove((await calibreBook(7))!.id);

    await bookRemovalService.restoreCalibre(7);
    expect((await syncCalibreLibrary(calibre)).syncedCount).toBe(1);
    const back = (await calibreBook(7))!;
    expect((await sessionRepository.findActiveByBookId(back.id))?.status).toBe("to-read");
    expect(await removedCalibreBookRepository.listNewestFirst()).toEqual([]);
  });

  test("the restore route answers for books that were removed, and only those", async () => {
    await syncCalibreLibrary(calibre);
    await bookRemovalService.remove((await calibreBook(7))!.id);

    const res = await restore(7);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ success: true });
    expect(await removedCalibreBookRepository.findByCalibreId(7)).toBeUndefined();
    expect((await restore(7)).status).toBe(404);
    expect((await restore("x")).status).toBe(400);
  });

  test("a book Calibre already dropped can be removed too, and removing twice keeps one note", async () => {
    await syncCalibreLibrary(calibre);
    const orphan = (await bookRepository.update((await calibreBook(7))!.id, { orphaned: true }))!;
    await bookRemovalService.remove(orphan.id);
    await removedCalibreBookRepository.record({ calibreId: 7, title: "Dune (again)", authors: [] });
    expect(await removedCalibreBookRepository.listNewestFirst()).toEqual([expect.objectContaining({ calibreId: 7, title: "Dune (again)" })]);
  });
});

describe("DELETE /api/books/:id", () => {
  test("removes a book added by hand, without noting anything for Calibre", async () => {
    const manual = await bookRepository.create({ source: "manual", path: "", title: "Piranesi", authors: ["Susanna Clarke"], totalPages: 272 });
    const res = await remove(manual.id);
    expect(await res.json()).toEqual({ success: true, fromCalibre: false });
    expect(await bookRepository.findById(manual.id)).toBeUndefined();
    expect(await removedCalibreBookRepository.listNewestFirst()).toEqual([]);
  });

  test("a missing book is 404 and a bad id 400", async () => {
    expect((await remove(99999)).status).toBe(404);
    expect((await remove("abc")).status).toBe(400);
    expect((await remove(0)).status).toBe(400);
  });
});
