import { progressRepository, sessionRepository } from "@/lib/repositories";
import type { ReadingSession } from "@/lib/db/schema/reading-sessions";

/** What undoing a book's last status change would do. */
export interface StatusUndo {
  /** The status the book goes back to. */
  status: "read" | "dnf" | "reading";
  /** Progress logged since the change, which undoing it deletes. */
  progressLogs: number;
}

/**
 * The current session a status change opened, and the earlier one undoing it goes back to; null when there's nothing
 * to undo. A finished or dropped book can always go back. One moved to the backlog mid-read goes back to that read
 * only while nothing has been logged since: after that, both are real reads.
 */
export async function findStatusUndo(
  bookId: number
): Promise<(StatusUndo & { current: ReadingSession; previous: ReadingSession }) | null> {
  const current = await sessionRepository.findActiveByBookId(bookId);
  if (!current || current.status === "read" || current.status === "dnf") return null;

  const previous = (await sessionRepository.findAllByBookId(bookId))
    .filter((s) => s.sessionNumber < current.sessionNumber)
    .sort((a, b) => b.sessionNumber - a.sessionNumber)[0];
  if (!previous) return null;

  const progressLogs = (await progressRepository.findBySessionId(current.id)).length;
  const { status } = previous;
  if (status === "read" || status === "dnf" || (status === "reading" && progressLogs === 0)) {
    return { status, progressLogs, current, previous };
  }
  return null;
}
