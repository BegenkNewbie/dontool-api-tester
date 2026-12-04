import { Modal } from '../../components/Modal.js';
import { AuthForm } from '../auth/AuthForm.js';

interface AuthModalProps {
  open: boolean;
  onClose: () => void;
}

export function AuthModal({ open, onClose }: AuthModalProps) {
  if (!open) return null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Dontool - API Account"
      subtitle="Connect to Dontool - API Cloud for Organization Sync and Personal Cloud Backup."
      maxWidthClass="max-w-md"
    >
      <AuthForm onSuccess={onClose} onCancel={onClose} />
    </Modal>
  );
}
