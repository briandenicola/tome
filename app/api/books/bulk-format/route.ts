import { NextRequest, NextResponse } from "next/server";
import { getLogger } from "@/lib/logger";
import { sessionRepository } from "@/lib/repositories";
import { isReadingFormat } from "@/lib/utils/reading-format";

export const dynamic = "force-dynamic";

/**
 * POST /api/books/bulk-format
 * Body: { bookIds: number[], format: "ebook" | "audiobook" | "print", overwrite?: boolean }
 * Sets how the books were read: on every read of each book that has no format yet, or on every read with
 * `overwrite`. Returns { sessionsUpdated, booksUpdated }.
 */
export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "The body must be JSON." }, { status: 400 });
  }
  const { bookIds, format, overwrite } = (body ?? {}) as { bookIds?: unknown; format?: unknown; overwrite?: unknown };
  if (!Array.isArray(bookIds) || bookIds.length === 0 || !bookIds.every((id) => Number.isInteger(id) && id > 0)) {
    return NextResponse.json({ error: "bookIds must be a non-empty array of book ids" }, { status: 400 });
  }
  if (!isReadingFormat(format)) {
    return NextResponse.json({ error: 'format must be "ebook", "audiobook" or "print"' }, { status: 400 });
  }
  if (overwrite !== undefined && typeof overwrite !== "boolean") {
    return NextResponse.json({ error: "overwrite must be true or false" }, { status: 400 });
  }
  try {
    const result = await sessionRepository.setFormatForBooks(bookIds as number[], format, overwrite === true);
    getLogger().info({ format, overwrite: overwrite === true, ...result, bookIds: undefined, booksUpdated: result.bookIds.length }, "Set format in bulk");
    try {
      const { revalidatePath } = await import("next/cache");
      revalidatePath("/library");
      revalidatePath("/stats");
    } catch {
      // Those pages load their data from the API; nothing cached to clear.
    }
    return NextResponse.json({ sessionsUpdated: result.sessionsUpdated, booksUpdated: result.bookIds.length });
  } catch (error) {
    getLogger().error({ err: error }, "Error setting the format in bulk");
    return NextResponse.json({ error: "Failed to set the format" }, { status: 500 });
  }
}
