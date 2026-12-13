/**
 * Toast stack on Base UI Toast. Toasts stack with the newest in front; hover or focus fans them
 * out; swipe down or sideways dismisses. F6 moves keyboard focus into the stack.
 * Use a toast only for results away from the trigger; confirm in place when the trigger is visible.
 * Pass `type: 'success' | 'error' | 'warning' | 'info'` to `add` for a leading status icon; untyped toasts are text only.
 * Pass `actionProps: { children: 'Undo', onClick }` for a trailing action button; using it also dismisses the toast.
 */
import type { ReactNode } from 'react';
import { Toast as BaseToast } from '@base-ui/react/toast';
import { CheckCircle, Info, WarningCircle, X, XCircle } from '../../icons';

const SWIPE_DIRECTIONS: ('down' | 'left' | 'right')[] = ['down', 'right', 'left'];

const STATUS_ICONS = { success: CheckCircle, error: XCircle, warning: WarningCircle, info: Info } as const;
type ToastStatus = keyof typeof STATUS_ICONS;

function isStatus(type: string | undefined): type is ToastStatus {
  return type !== undefined && type in STATUS_ICONS;
}

/** An untyped toast is text only; a custom type (such as a promise's loading) shows no glyph either. */
function StatusIcon({ type: status }: { type: string | undefined }) {
  if (!isStatus(status)) return null;
  const Icon = STATUS_ICONS[status];
  return (
    <span className="ov-toast-icon" data-status={status} data-testid="toast-status-icon" aria-hidden="true">
      <Icon size={22} weight="fill" />
    </span>
  );
}

function ToastList() {
  const { toasts, close } = BaseToast.useToastManager();
  return toasts.map((toast) => (
    <BaseToast.Root key={toast.id} toast={toast} className="ov-toast squircle-md" swipeDirection={SWIPE_DIRECTIONS}>
      <BaseToast.Content className="ov-toast-content">
        <StatusIcon type={toast.type} />
        <div className="ov-toast-text">
          <BaseToast.Title className="ov-toast-title" />
          <BaseToast.Description className="ov-toast-description" />
        </div>
        <BaseToast.Action className="ov-toast-action" onClick={() => close(toast.id)} />
        <BaseToast.Close className="ov-toast-close" aria-label="Dismiss">
          <X size={16} weight="bold" />
        </BaseToast.Close>
      </BaseToast.Content>
    </BaseToast.Root>
  ));
}

interface ProviderProps {
  children: ReactNode;
  /** Milliseconds before a toast closes on its own; 0 keeps it until dismissed. */
  timeout?: number;
}

/** Wrap the app once. Children call `useToast().add({ title, description })`. */
function ToastProvider({ children, timeout }: ProviderProps) {
  return (
    <BaseToast.Provider timeout={timeout}>
      {children}
      <BaseToast.Portal>
        <BaseToast.Viewport className="ov-toast-viewport">
          <ToastList />
        </BaseToast.Viewport>
      </BaseToast.Portal>
    </BaseToast.Provider>
  );
}

export const Toast = { Provider: ToastProvider };
export const useToast = BaseToast.useToastManager;
