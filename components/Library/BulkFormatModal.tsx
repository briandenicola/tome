"use client";

import { useEffect, useState } from "react";
import BaseModal from "@/components/Modals/BaseModal";
import { Button } from "@/components/Utilities/Button";
import { READING_FORMATS, type ReadingFormat } from "@/lib/db/schema/reading-sessions";
import { FORMAT_LABELS } from "@/lib/utils/reading-format";
import { cn } from "@/utils/cn";

interface BulkFormatModalProps {
  isOpen: boolean;
  onClose: () => void;
  bookCount: number;
  onSubmit: (format: ReadingFormat, overwrite: boolean) => Promise<void>;
}

/** Sets how every selected book was read: on the reads that have no format, or on all of them. */
export function BulkFormatModal({ isOpen, onClose, bookCount, onSubmit }: BulkFormatModalProps) {
  const [format, setFormat] = useState<ReadingFormat>("ebook");
  const [overwrite, setOverwrite] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setFormat("ebook");
      setOverwrite(false);
    }
  }, [isOpen]);

  async function submit() {
    setSaving(true);
    try {
      await onSubmit(format, overwrite);
    } finally {
      setSaving(false);
    }
  }

  const books = `${bookCount} ${bookCount === 1 ? "book" : "books"}`;

  return (
    <BaseModal
      isOpen={isOpen}
      onClose={onClose}
      title="Format"
      subtitle={`${books} selected`}
      size="md"
      loading={saving}
      actions={
        <div className="flex items-center justify-end gap-3">
          <Button variant="ghost" size="md" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button variant="primary" size="md" onClick={submit} disabled={saving}>
            {saving ? "Saving..." : `Set on ${books}`}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div role="radiogroup" aria-label="Format" className="inline-flex rounded-md border border-[var(--border-color)] overflow-hidden">
          {READING_FORMATS.map((f) => (
            <button
              key={f}
              type="button"
              role="radio"
              aria-checked={format === f}
              onClick={() => setFormat(f)}
              className={cn(
                "px-4 py-2 text-sm font-medium",
                format === f ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "text-[var(--foreground)] hover:bg-[var(--hover-bg)]"
              )}
            >
              {FORMAT_LABELS[f]}
            </button>
          ))}
        </div>
        <label className="flex items-start gap-2 text-sm text-[var(--foreground)]">
          <input
            type="checkbox"
            checked={overwrite}
            onChange={(e) => setOverwrite(e.target.checked)}
            disabled={saving}
            className="mt-0.5"
          />
          <span>Also replace formats already set</span>
        </label>
        <p className="text-xs text-foreground/60">
          {overwrite
            ? "Every read of these books, finished or not, gets this format."
            : "Every read of these books without a format gets this one, the current read included. Reads that have a format keep it."}
        </p>
      </div>
    </BaseModal>
  );
}
