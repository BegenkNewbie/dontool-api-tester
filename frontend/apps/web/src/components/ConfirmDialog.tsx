import { Modal } from './Modal.js';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  confirmVariant?: 'danger' | 'amber' | 'primary';
  onConfirm: () => void;
  onCancel: () => void;
}

const CONFIRM_VARIANT_CLASSES: Record<NonNullable<ConfirmDialogProps['confirmVariant']>, string> = {
  danger: 'bg-rose-600 hover:bg-rose-500 text-white',
  amber: 'bg-amber-600 hover:bg-amber-500 text-white',
  primary: 'bg-indigo-600 hover:bg-indigo-500 text-white',
};

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Delete',
  confirmVariant = 'danger',
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  return (
    <Modal open={open} onClose={onCancel} title={title} maxWidthClass="max-w-sm">
      <div className="space-y-4">
        <p className="text-xs text-slate-600 dark:text-zinc-300 leading-relaxed">{message}</p>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-zinc-700 text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors ${CONFIRM_VARIANT_CLASSES[confirmVariant]}`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </Modal>
  );
}
