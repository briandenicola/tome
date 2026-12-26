import { describe, test, expect, beforeAll, afterAll, beforeEach } from "vitest";
import type { NextRequest } from "next/server";
import { setupTestDatabase, teardownTestDatabase, clearTestDatabase } from "@/__tests__/helpers/db-setup";
import { createMockRequest } from "@/__tests__/fixtures/test-data";
import { bookRepository, progressRepository, sessionRepository } from "@/lib/repositories";
import { bookService } from "@/lib/services/book.service";
import { sessionService } from "@/lib/services/session.service";
import { progressService } from "@/lib/services/progress.service";
import { POST } from "@/app/api/books/[id]/status/undo/route";

/**
 * Getting a book back to where it was after a status change made by accident. A read book moved to another status
 * keeps its finished read; undoing the change deletes only what the change opened.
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

const undo = (bookId: number | string, body: unknown = {}) =>
  POST(createMockRequest("POST", `http://localhost:3000/api/books/${bookId}/status/undo`, body) as NextRequest, {
    params: Promise.resolve({ id: String(bookId) }),
  });

async function makeBook() {
  return bookRepository.create({ calibreId: 1, title: "Ravenna", authors: ["Judith Herrin"], path: "x", totalPages: 608 });
}

async function readBook() {
  const book = await makeBook();
  const read = await sessionRepository.create({
    bookId: book.id,
    sessionNumber: 1,
    status: "read",
    isActive: false,
    startedDate: "2025-11-15",
    completedDate: "2025-11-23",
    format: "audiobook",
    review: "Good",
  });
  await progressRepository.create({ bookId: book.id, sessionId: read.id, currentPage: 608, currentPercentage: 100, progressDate: "2025-11-23", pagesRead: 608 });
  return { book, read };
}

const undoOf = async (bookId: number) => (await bookService.getBookById(bookId))!.statusUndo;

describe("POST /api/books/:id/status/undo", () => {
  test.each(["to-read", "read-next", "reading"] as const)("a read book moved to %s goes back to its read, untouched", async (status) => {
    const { book, read } = await readBook();
    expect(await undoOf(book.id)).toBeNull();
    await sessionService.updateStatus(book.id, { status });
    expect(await undoOf(book.id)).toEqual({ status: "read", progressLogs: 0 });

    const res = await undo(book.id);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: read.id, status: "read" });
    expect(await sessionRepository.findAllByBookId(book.id)).toEqual([read]);
    expect(await progressRepository.findBySessionId(read.id)).toHaveLength(1);
    expect(await bookService.getBookById(book.id)).toMatchObject({ activeSession: null, hasCompletedReads: true, totalReads: 1, statusUndo: null });
  });

  test("progress logged since the change is deleted only when asked to", async () => {
    const { book, read } = await readBook();
    const stray = await sessionService.startReread(book.id);
    await progressService.logProgress(book.id, { currentPercentage: 20 });
    expect(await undoOf(book.id)).toEqual({ status: "read", progressLogs: 1 });

    const refused = await undo(book.id);
    expect(refused.status).toBe(409);
    expect((await refused.json()).code).toBe("PROGRESS_WOULD_BE_LOST");
    expect(await sessionRepository.findById(stray.id)).toBeDefined();

    expect((await undo(book.id, { discardProgress: true })).status).toBe(200);
    expect(await sessionRepository.findAllByBookId(book.id)).toEqual([read]);
    expect(await progressRepository.findBySessionId(stray.id)).toHaveLength(0);
  });

  test("a book moved to the backlog mid-read is being read again, with its progress", async () => {
    const book = await makeBook();
    const { session } = await sessionService.updateStatus(book.id, { status: "reading" });
    await progressService.logProgress(book.id, { currentPercentage: 40 });
    await sessionService.updateStatus(book.id, { status: "to-read" });
    expect(await undoOf(book.id)).toEqual({ status: "reading", progressLogs: 0 });

    expect((await undo(book.id)).status).toBe(200);
    expect(await sessionRepository.findActiveByBookId(book.id)).toMatchObject({ id: session.id, status: "reading", completedDate: null });
    expect((await bookService.getBookById(book.id))!.latestProgress).toMatchObject({ currentPercentage: 40 });

    // A fresh start with its own progress is a read of its own, not something to undo.
    await sessionService.updateStatus(book.id, { status: "to-read" });
    await sessionService.updateStatus(book.id, { status: "reading" });
    await progressService.logProgress(book.id, { currentPercentage: 10 });
    expect(await undoOf(book.id)).toBeNull();
    expect((await undo(book.id, { discardProgress: true })).status).toBe(409);
  });

  test("a dropped book goes back to dropped", async () => {
    const book = await makeBook();
    await sessionRepository.create({ bookId: book.id, sessionNumber: 1, status: "dnf", isActive: false, completedDate: "2025-01-02" });
    await sessionService.updateStatus(book.id, { status: "to-read" });
    expect((await undo(book.id)).status).toBe(200);
    expect(await sessionRepository.findAllByBookId(book.id)).toMatchObject([{ status: "dnf", completedDate: "2025-01-02" }]);
  });

  test("a book with nothing to undo, or no such book, is refused", async () => {
    const book = await makeBook();
    await sessionService.updateStatus(book.id, { status: "to-read" });
    expect((await undo(book.id)).status).toBe(409);
    expect((await undo(9999)).status).toBe(409);
    expect((await undo("x")).status).toBe(400);
  });
});

describe("deleting a stray re-read", () => {
  test("leaves a read book read, instead of sending it to Want to Read", async () => {
    const { book, read } = await readBook();
    const stray = await sessionRepository.create({ bookId: book.id, sessionNumber: 2, status: "read", isActive: false, completedDate: "2025-12-26" });
    expect(await sessionService.deleteSession(book.id, stray.id)).toMatchObject({ newSessionCreated: false });
    expect(await sessionRepository.findAllByBookId(book.id)).toEqual([read]);
  });
});
