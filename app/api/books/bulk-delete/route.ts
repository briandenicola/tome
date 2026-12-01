import { NextRequest, NextResponse } from "next/server";
import { getLogger } from "@/lib/logger";
import { bookRemovalService } from "@/lib/services/book-removal.service";

export const dynamic = "force-dynamic";

/**
 * POST /api/books/bulk-delete
 * Body: { bookIds: number[] }
 * Removes the books, wherever they came from, with their sessions, progress, shelf places and covers. Calibre books
 * stay in Calibre and are left out of later syncs (`removedFromCalibre` lists them); Settings can restore them.
 */
export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "The body must be JSON." }, { status: 400 });
  }
  const bookIds = (body as { bookIds?: unknown })?.bookIds;
  if (!Array.isArray(bookIds) || bookIds.length === 0 || !bookIds.every((id) => Number.isInteger(id) && id > 0)) {
    return NextResponse.json({ error: "bookIds must be a non-empty array of book ids" }, { status: 400 });
  }
  try {
    return NextResponse.json(await bookRemovalService.removeMany(bookIds as number[]));
  } catch (error) {
    getLogger().error({ err: error }, "Error removing books in bulk");
    return NextResponse.json({ error: "Failed to remove the books" }, { status: 500 });
  }
}
