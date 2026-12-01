import { NextRequest, NextResponse } from "next/server";
import { getLogger } from "@/lib/logger";
import { bookRemovalService, BookRemovalError } from "@/lib/services/book-removal.service";
import { isSyncInProgress, syncCalibreLibrary } from "@/lib/sync-service";

export const dynamic = "force-dynamic";

/**
 * DELETE /api/books/removed/:calibreId
 * Restores a removed Calibre book: the sync may add it again, and a sync is run now so it's back at once (unless one
 * is already running, which picks it up next time). Its old reading history doesn't come back.
 */
export async function DELETE(_request: NextRequest, props: { params: Promise<{ calibreId: string }> }) {
  const calibreId = Number((await props.params).calibreId);
  if (!Number.isInteger(calibreId) || calibreId < 1) {
    return NextResponse.json({ error: "Invalid Calibre ID" }, { status: 400 });
  }
  try {
    await bookRemovalService.restoreCalibre(calibreId);
  } catch (error) {
    if (error instanceof BookRemovalError) return NextResponse.json({ error: error.message }, { status: error.status });
    getLogger().error({ err: error, calibreId }, "Error restoring a removed Calibre book");
    return NextResponse.json({ error: "Failed to restore the book" }, { status: 500 });
  }
  let synced = false;
  if (!isSyncInProgress()) {
    try {
      synced = (await syncCalibreLibrary()).success;
    } catch (error) {
      getLogger().warn({ err: error, calibreId }, "Restored a Calibre book, but the sync after it failed");
    }
  }
  return NextResponse.json({ success: true, synced });
}
