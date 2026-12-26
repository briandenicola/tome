"use client";

import BaseModal from "./BaseModal";
import { Button } from "@/components/Utilities/Button";
import { STATUS_CONFIG } from "@/utils/statusConfig";
import type { StatusUndo } from "@/lib/api";

interface UndoStatusModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  bookTitle: string;
  undo: StatusUndo | null;
}

/** Asked before an undo that deletes logged progress. */
export default function UndoStatusModal({ isOpen, onClose, onConfirm, bookTitle, undo }: UndoStatusModalProps) {
  if (!undo) return null;
  const logs = `${undo.progressLogs} progress ${undo.progressLogs === 1 ? "log" : "logs"}`;
  return (
    <BaseModal
      isOpen={isOpen}
      onClose={onClose}
      title="Cancel This Read?"
      actions={
        <div className="flex gap-3 justify-end">
          <Button variant="ghost" onClick={onClose}>
            Keep Reading
          </Button>
          <Button variant="danger" onClick={onConfirm}>
            Delete & Go Back
          </Button>
        </div>
      }
    >
      <p className="text-foreground/70 font-medium">
        <i>{bookTitle}</i> goes back to {STATUS_CONFIG[undo.status].labels.long}, with its earlier dates and progress. This
        read and its {logs} will be deleted, which can&apos;t be undone.
      </p>
    </BaseModal>
  );
}
