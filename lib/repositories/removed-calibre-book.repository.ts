import { desc, eq } from "drizzle-orm";
import { BaseRepository } from "./base.repository";
import { removedCalibreBooks, RemovedCalibreBook, NewRemovedCalibreBook } from "@/lib/db/schema/removed-calibre-books";

/** Calibre books removed from Tome, which the Calibre sync leaves out. */
export class RemovedCalibreBookRepository extends BaseRepository<RemovedCalibreBook, NewRemovedCalibreBook, typeof removedCalibreBooks> {
  constructor() {
    super(removedCalibreBooks);
  }

  /** Notes that a Calibre book was removed; removing it again only updates the note. */
  async record(book: { calibreId: number; title: string; authors: string[] }, tx?: any): Promise<void> {
    const database = tx || this.getDatabase();
    database
      .insert(removedCalibreBooks)
      .values({ calibreId: book.calibreId, title: book.title, authors: book.authors })
      .onConflictDoUpdate({
        target: removedCalibreBooks.calibreId,
        set: { title: book.title, authors: book.authors, removedAt: new Date() },
      })
      .run();
  }

  /** Every removed book, most recently removed first. */
  async listNewestFirst(): Promise<RemovedCalibreBook[]> {
    return this.getDatabase().select().from(removedCalibreBooks).orderBy(desc(removedCalibreBooks.removedAt), desc(removedCalibreBooks.id)).all();
  }

  /** The Calibre ids the sync must not add. */
  async calibreIds(): Promise<Set<number>> {
    const rows = this.getDatabase().select({ calibreId: removedCalibreBooks.calibreId }).from(removedCalibreBooks).all();
    return new Set(rows.map((r: { calibreId: number }) => r.calibreId));
  }

  async findByCalibreId(calibreId: number): Promise<RemovedCalibreBook | undefined> {
    return this.getDatabase().select().from(removedCalibreBooks).where(eq(removedCalibreBooks.calibreId, calibreId)).get();
  }

  /** Lets the sync add the book again. False when it wasn't removed. */
  async restore(calibreId: number): Promise<boolean> {
    const result = this.getDatabase().delete(removedCalibreBooks).where(eq(removedCalibreBooks.calibreId, calibreId)).run() as unknown as { changes: number };
    return result.changes > 0;
  }
}

export const removedCalibreBookRepository = new RemovedCalibreBookRepository();
