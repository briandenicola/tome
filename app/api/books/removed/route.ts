import { NextResponse } from "next/server";
import { getLogger } from "@/lib/logger";
import { bookRemovalService } from "@/lib/services/book-removal.service";

export const dynamic = "force-dynamic";

/** GET /api/books/removed: the Calibre books removed from Tome, which the Calibre sync leaves out. */
export async function GET() {
  try {
    return NextResponse.json({ books: await bookRemovalService.listRemovedCalibre() });
  } catch (error) {
    getLogger().error({ err: error }, "Error listing removed Calibre books");
    return NextResponse.json({ error: "Failed to list the removed books" }, { status: 500 });
  }
}
