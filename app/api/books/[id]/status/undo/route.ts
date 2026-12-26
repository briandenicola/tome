import { getLogger } from "@/lib/logger";
import { NextRequest, NextResponse } from "next/server";
import { sessionService, SessionValidationError } from "@/lib/services/session.service";

export const dynamic = "force-dynamic";

/**
 * POST /api/books/:id/status/undo
 * Takes back the last status change: the session it opened is deleted and the book returns to its previous read, dates
 * and all. Progress logged since is deleted too, so that needs `{ "discardProgress": true }`; without it, 409.
 */
export async function POST(request: NextRequest, props: { params: Promise<{ id: string }> }) {
  const bookId = Number((await props.params).id);
  if (!Number.isInteger(bookId) || bookId < 1) {
    return NextResponse.json({ error: "Invalid book ID format" }, { status: 400 });
  }
  try {
    const body = await request.json().catch(() => null);
    const session = await sessionService.undoStatusChange(bookId, body?.discardProgress === true);
    return NextResponse.json(session);
  } catch (error) {
    if (error instanceof SessionValidationError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.httpStatus });
    }
    getLogger().error({ err: error, bookId }, "Error undoing a status change");
    return NextResponse.json({ error: "Failed to undo the status change" }, { status: 500 });
  }
}
