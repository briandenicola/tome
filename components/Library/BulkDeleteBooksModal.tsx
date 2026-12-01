"use client";

import { AlertTriangle } from "lucide-react";
import BaseModal from "@/components/Modals/BaseModal";
import { Button } from "@/components/Utilities/Button";

interface BulkDeleteBooksModalProps {
  isOpen: boolean;
  onClose: () => void;
  bookCount: number;
  deleting: boolean;
  onConfirm: () => void;
}

/** Confirms deleting the selected books, wherever they came from. */
export function BulkDeleteBooksModal({ isOpen, onClose, bookCount, deleting, onConfirm }: BulkDeleteBooksModalProps) {
  const books = `${bookCount} ${bookCount === 1 ? "book" : "books"}`;
  return (
    <BaseModal
      isOpen={isOpen}
      onClose={onClose}
      title="Delete books"
      subtitle={`${books} selected`}
      size="md"
      loading={deleting}
      actions={
        <div className="flex items-center justify-end gap-3">
          <Button variant="ghost" size="md" onClick={onClose} disabled={deleting}>
            Cancel
          </Button>
          <Button variant="danger" size="md" onClick={onConfirm} disabled={deleting}>
            {deleting ? "Deleting..." : `Delete ${books}`}
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        <div className="flex items-start gap-3 p-4 bg-red-500/10 border border-red-500/20 rounded-lg">
          <AlertTriangle className="w-5 h-5 text-red-500 flex-shrink-0 mt-0.5" />
          <p className="text-sm text-[var(--foreground)]">
            The books are removed from Tome with their reading sessions, progress, shelf places and covers. This
            can&apos;t be undone.
          </p>
        </div>
        <p className="text-sm text-foreground/70">
          Calibre books stay in your Calibre library, untouched, and Tome stops syncing them. Restore one under
          Settings → Removed Calibre books to bring it back, without its old reading history.
        </p>
      </div>
    </BaseModal>
  );
}
