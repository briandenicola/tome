import { getLogger } from "@/lib/logger";
import { NextRequest, NextResponse } from "next/server";
import { bookService } from "@/lib/services/book.service";
import { bookRemovalService, BookRemovalError } from "@/lib/services/book-removal.service";

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  try {
    const bookId = parseInt(params.id);

    if (isNaN(bookId)) {
      return NextResponse.json({ error: "Invalid book ID format" }, { status: 400 });
    }

    const book = await bookService.getBookById(bookId);

    if (!book) {
      return NextResponse.json({ error: "Book not found" }, { status: 404 });
    }

    return NextResponse.json(book);
  } catch (error) {
    getLogger().error({ err: error }, "Error fetching book");
    return NextResponse.json({ error: "Failed to fetch book" }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  try {
    const bookId = parseInt(params.id);

    if (isNaN(bookId)) {
      return NextResponse.json({ error: "Invalid book ID format" }, { status: 400 });
    }

    const body = await request.json();
    const { totalPages } = body;

    const book = await bookService.updateTotalPages(bookId, totalPages);

    return NextResponse.json(book);
  } catch (error) {
    getLogger().error({ err: error }, "Error updating book");
    
    // Handle specific errors
    if (error instanceof Error) {
      if (error.message.includes("not found")) {
        return NextResponse.json({ error: error.message }, { status: 404 });
      }
      if (error.message.includes("must be") || error.message.includes("Cannot reduce")) {
        return NextResponse.json({ error: error.message }, { status: 400 });
      }
    }

    return NextResponse.json({ error: "Failed to update book" }, { status: 500 });
  }
}

/**
 * DELETE /api/books/:id
 * Removes the book, wherever it came from, with its reading sessions, progress, shelf places and cover. A Calibre book
 * stays in Calibre and is left out of later syncs; Settings can restore it.
 */
export async function DELETE(_request: NextRequest, props: { params: Promise<{ id: string }> }) {
  const bookId = Number((await props.params).id);
  if (!Number.isInteger(bookId) || bookId < 1) {
    return NextResponse.json({ error: "Invalid book ID format" }, { status: 400 });
  }
  try {
    return NextResponse.json({ success: true, ...(await bookRemovalService.remove(bookId)) });
  } catch (error) {
    if (error instanceof BookRemovalError) return NextResponse.json({ error: error.message }, { status: error.status });
    getLogger().error({ err: error, bookId }, "Error removing book");
    return NextResponse.json({ error: "Failed to remove the book" }, { status: 500 });
  }
}
