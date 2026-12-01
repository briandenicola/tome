"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookX, RotateCcw } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { Button } from "@/components/Utilities/Button";
import { bookApi, type RemovedCalibreBookInfo } from "@/lib/api";
import { toast } from "@/utils/toast";

const REMOVED_KEY = ["removed-calibre-books"];

/**
 * Calibre books removed from Tome. They're still in Calibre; the sync leaves them out until they're restored here.
 * Shown only when there are some.
 */
export function RemovedCalibreBooksSettings() {
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: REMOVED_KEY,
    queryFn: async () => (await bookApi.listRemovedCalibre()).books,
  });

  const restore = useMutation({
    mutationFn: (b: RemovedCalibreBookInfo) => bookApi.restoreCalibre(b.calibreId),
    onSuccess: (res, b) => {
      toast.success(res.synced ? `"${b.title}" is back in your library.` : `"${b.title}" comes back on the next Calibre sync.`);
      void queryClient.invalidateQueries();
    },
    onError: (err: Error) => toast.error(err.message || "The book wasn't restored. Try again."),
  });

  if (!data || data.length === 0) return null;

  return (
    <div className="bg-[var(--card-bg)] border border-[var(--border-color)] rounded-md p-6">
      <div className="flex items-center gap-3 mb-4">
        <BookX className="w-6 h-6 text-[var(--accent)]" />
        <h3 className="text-xl font-serif font-bold text-[var(--heading-text)]">Removed Calibre books</h3>
      </div>

      <p className="text-sm text-[var(--subheading-text)] mb-4 font-medium">
        Books you removed from Tome that are still in your Calibre library. Tome doesn&apos;t sync them. Restore one to
        bring it back as a new, unread book; its old reading history was removed with it.
      </p>

      <ul className="divide-y divide-[var(--border-color)]">
        {data.map((b) => (
          <li key={b.calibreId} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <p className="font-semibold text-[var(--foreground)] truncate">{b.title}</p>
              <p className="text-sm text-foreground/70">
                {b.authors.length > 0 ? `${b.authors.join(", ")} · ` : ""}removed{" "}
                {formatDistanceToNow(new Date(b.removedAt), { addSuffix: true })}
              </p>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => restore.mutate(b)}
              disabled={restore.isPending}
              aria-label={`Restore ${b.title}`}
            >
              <RotateCcw className="w-4 h-4" /> Restore
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
