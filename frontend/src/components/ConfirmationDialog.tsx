import { Button } from '@/components/ui/button';
import * as Dialog from '@/components/ui/dialog';
import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { ConfirmationOptions } from '../../../shared/auth/confirmation';
import { useDialogBack } from './DialogHistory';
import './ConfirmationDialog.css';

type Confirm = (options: ConfirmationOptions) => Promise<boolean>;
type Pending = ConfirmationOptions & { resolve: (confirmed: boolean) => void };

const ConfirmationContext = createContext<Confirm>(async () => false);

export function useConfirmation() {
  return useContext(ConfirmationContext);
}

export function ConfirmationProvider({ children, scope }: { children: ReactNode; scope?: string }) {
  const [request, setRequest] = useState<Pending | null>(null);
  const pending = useRef<Pending | null>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);

  const finish = useCallback((confirmed: boolean) => {
    const current = pending.current;
    if (!current) return;
    pending.current = null;
    setRequest(null);
    current.resolve(confirmed);
  }, []);

  const confirm: Confirm = useCallback((options) => {
    if (pending.current) return Promise.resolve(false);
    return new Promise((resolve) => {
      const current = { ...options, resolve };
      previousFocus.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      pending.current = current;
      setRequest(current);
    });
  }, []);

  useLayoutEffect(() => {
    const cancelNavigation = () => finish(false);
    const cancelEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !pending.current) return;
      event.preventDefault();
      event.stopPropagation();
      finish(false);
    };
    window.addEventListener('hashchange', cancelNavigation);
    window.addEventListener('keydown', cancelEscape, true);
    return () => {
      window.removeEventListener('hashchange', cancelNavigation);
      window.removeEventListener('keydown', cancelEscape, true);
      finish(false);
    };
  }, [finish, scope]);

  useDialogBack(!!request, () => finish(false));

  return (
    <ConfirmationContext.Provider value={confirm}>
      {children}
      <Dialog.Dialog open={!!request} onOpenChange={(open) => !open && finish(false)}>
        <Dialog.DialogPortal>
          <Dialog.DialogOverlay className="dialog-overlay confirmation-overlay" />
          {request && (
            <Dialog.DialogSurface
              role="alertdialog"
              className="dialog-content confirmation-dialog"
              onInteractOutside={(event) => event.preventDefault()}
              onOpenAutoFocus={(event) => {
                event.preventDefault();
                cancelButton.current?.focus();
              }}
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                if (previousFocus.current?.isConnected) previousFocus.current.focus();
              }}
            >
              <div className="dialog-header">
                <div>
                  <Dialog.DialogTitle>{request.title}</Dialog.DialogTitle>
                  <Dialog.DialogDescription>{request.description}</Dialog.DialogDescription>
                </div>
              </div>
              <div className="confirmation-actions">
                <Button
                  variant="secondary"
                  size="workspace"
                  ref={cancelButton}
                  type="button"
                  className="button button-secondary"
                  onClick={() => finish(false)}
                >
                  Cancel
                </Button>
                <Button
                  variant="destructive"
                  size="workspace"
                  type="button"
                  className="button button-danger"
                  onClick={() => finish(true)}
                >
                  {request.confirmLabel}
                </Button>
              </div>
            </Dialog.DialogSurface>
          )}
        </Dialog.DialogPortal>
      </Dialog.Dialog>
    </ConfirmationContext.Provider>
  );
}
