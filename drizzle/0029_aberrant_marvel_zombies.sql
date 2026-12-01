CREATE TABLE `removed_calibre_books` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`calibre_id` integer NOT NULL,
	`title` text NOT NULL,
	`authors` text DEFAULT '[]' NOT NULL,
	`removed_at` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `removed_calibre_books_calibre_id_unique` ON `removed_calibre_books` (`calibre_id`);