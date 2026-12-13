/**
 * Dialog and AlertDialog: centered modal card over a dimmed page. Base UI owns focus trap, Escape,
 * outside click and focus return; this file owns the surface. AlertDialog ignores outside clicks,
 * so a destructive choice needs an explicit button.
 */
import type { ReactNode } from 'react';
import { Dialog as BaseDialog } from '@base-ui/react/dialog';
import { AlertDialog as BaseAlertDialog } from '@base-ui/react/alert-dialog';

interface ContentProps {
  children: ReactNode;
  /** md fits a sentence and two buttons; lg fits a short form. */
  size?: 'md' | 'lg';
  className?: string;
}

function DialogContent({ children, size = 'md', className = '' }: ContentProps) {
  return (
    <BaseDialog.Portal>
      <BaseDialog.Backdrop className="ov-backdrop" />
      <BaseDialog.Viewport className="ov-dialog-viewport">
        <BaseDialog.Popup className={`ov-dialog-card squircle-lg ${className}`.trim()} data-size={size}>
          {children}
        </BaseDialog.Popup>
      </BaseDialog.Viewport>
    </BaseDialog.Portal>
  );
}

function AlertDialogContent({ children, className = '' }: Omit<ContentProps, 'size'>) {
  return (
    <BaseAlertDialog.Portal>
      <BaseAlertDialog.Backdrop className="ov-backdrop" />
      <BaseAlertDialog.Viewport className="ov-dialog-viewport">
        <BaseAlertDialog.Popup className={`ov-dialog-card squircle-lg ${className}`.trim()} data-size="md">
          {children}
        </BaseAlertDialog.Popup>
      </BaseAlertDialog.Viewport>
    </BaseAlertDialog.Portal>
  );
}

/** Button row: stacked full width on phones with the primary action on top, inline from 40rem. */
function Actions({ children }: { children: ReactNode }) {
  return <div className="ov-actions">{children}</div>;
}

function DialogTitle({ children }: { children: ReactNode }) {
  return <BaseDialog.Title className="ov-title">{children}</BaseDialog.Title>;
}
function DialogDescription({ children }: { children: ReactNode }) {
  return <BaseDialog.Description className="ov-description">{children}</BaseDialog.Description>;
}
function AlertDialogTitle({ children }: { children: ReactNode }) {
  return <BaseAlertDialog.Title className="ov-title">{children}</BaseAlertDialog.Title>;
}
function AlertDialogDescription({ children }: { children: ReactNode }) {
  return <BaseAlertDialog.Description className="ov-description">{children}</BaseAlertDialog.Description>;
}

/**
 * Trigger and Close take `render={<Button />}` to reuse the kit button.
 * @example
 * <Dialog.Root>
 *   <Dialog.Trigger render={<Button>Edit</Button>} />
 *   <Dialog.Content><Dialog.Title>Edit</Dialog.Title>...</Dialog.Content>
 * </Dialog.Root>
 */
export const Dialog = {
  Root: BaseDialog.Root,
  Trigger: BaseDialog.Trigger,
  Close: BaseDialog.Close,
  Content: DialogContent,
  Title: DialogTitle,
  Description: DialogDescription,
  Actions,
};

export const AlertDialog = {
  Root: BaseAlertDialog.Root,
  Trigger: BaseAlertDialog.Trigger,
  Close: BaseAlertDialog.Close,
  Content: AlertDialogContent,
  Title: AlertDialogTitle,
  Description: AlertDialogDescription,
  Actions,
};
