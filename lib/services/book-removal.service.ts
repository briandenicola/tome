import { bookRepository, removedCalibreBookRepository, sourceLinkRepository } from "@/lib/repositories";
import type { RemovedCalibreBook } from "@/lib/db/schema/removed-calibre-books";
import { deleteCover } from "@/lib/covers/manual-covers";
import { coverCache } from "@/lib/cache/cover-cache";
import { getLogger } from "@/lib/logger";

/**
 * Removing books from Tome, whatever they came from. A book goes with its reading sessions, progress, shelf places and
 * cover. Calibre isn't touched: a Calibre book is noted as removed so the Calibre sync doesn't add it again, nor the
 * reading-app sync through its Audiobookshelf or Grimmory items, and it can be restored from Settings.
 */

/** A request that can't be done: the message says why. */
export class BookRemovalError extends Error {
  constructor(
    message: string,
    readonly status = 400
  ) {
    super(message);
  }
}

export interface RemovalResult {
  removed: number[];
  /** Of the removed books, those from Calibre: the sync now leaves them out. */
  removedFromCalibre: number[];
  missing: number[];
}

export class BookRemovalService {
  /** Removes the books. Ids that aren't books are listed in `missing`. */
  async removeMany(ids: number[]): Promise<RemovalResult> {
    const unique = [...new Set(ids)];
    const found = new Map((await bookRepository.findByIds(unique)).map((b) => [b.id, b]));
    const out: RemovalResult = { removed: [], removedFromCalibre: [], missing: [] };
    for (const id of unique) {
      const book = found.get(id);
      if (!book) {
        out.missing.push(id);
        continue;
      }
      // Noted before the book goes: if removing it failed, the note alone changes nothing, since the sync only skips
      // books Tome doesn't have.
      if (book.calibreId !== null && book.calibreId !== undefined) {
        await removedCalibreBookRepository.record({ calibreId: book.calibreId, title: book.title, authors: book.authors ?? [] });
        // Its Audiobookshelf or Grimmory items would otherwise add it back on new reading.
        await sourceLinkRepository.markRemovedWithCalibreBook(id, book.calibreId);
        out.removedFromCalibre.push(id);
      }
      await bookRepository.delete(id);
      deleteCover(book.coverFile);
      coverCache.delete(id);
      out.removed.push(id);
    }
    getLogger().info({ removed: out.removed.length, fromCalibre: out.removedFromCalibre.length }, "Removed books");
    return out;
  }

  /** Removes one book; an error when there's no such book. */
  async remove(id: number): Promise<{ fromCalibre: boolean }> {
    const { removed, removedFromCalibre } = await this.removeMany([id]);
    if (removed.length === 0) throw new BookRemovalError("There's no book with that id.", 404);
    return { fromCalibre: removedFromCalibre.length > 0 };
  }

  /** The Calibre books removed from Tome, most recently removed first. */
  async listRemovedCalibre(): Promise<RemovedCalibreBook[]> {
    return removedCalibreBookRepository.listNewestFirst();
  }

  /** Lets the Calibre sync add a removed book again. Its old reading history doesn't come back. */
  async restoreCalibre(calibreId: number): Promise<void> {
    if (!(await removedCalibreBookRepository.restore(calibreId))) {
      throw new BookRemovalError("That Calibre book wasn't removed from Tome.", 404);
    }
    await sourceLinkRepository.clearRemovedCalibre(calibreId);
    getLogger().info({ calibreId }, "Restored a removed Calibre book");
  }
}

export const bookRemovalService = new BookRemovalService();
