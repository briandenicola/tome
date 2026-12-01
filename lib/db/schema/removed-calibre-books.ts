import { sqliteTable, text, integer } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";

/**
 * Calibre books the person removed from Tome. The Calibre sync skips these, so a removed book stays removed; the book
 * itself is still in Calibre, untouched. Restoring a book deletes its row, and the next sync brings it back (without
 * the reading history it had, which was removed with it).
 */
export const removedCalibreBooks = sqliteTable("removed_calibre_books", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  calibreId: integer("calibre_id").notNull().unique(),
  // As the book was when removed, to list it in Settings
  title: text("title").notNull(),
  authors: text("authors", { mode: "json" }).$type<string[]>().notNull().default(sql`'[]'`),
  removedAt: integer("removed_at", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
});

export type RemovedCalibreBook = typeof removedCalibreBooks.$inferSelect;
export type NewRemovedCalibreBook = typeof removedCalibreBooks.$inferInsert;
