import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { flushSync } from 'react-dom';
import { usesWorkspacePaths, workspaceHref, writeWorkspaceHistory } from '../navigation/location';

const dialogEntry = 'workspaceDialog';
type NavigationOptions = { company?: string; replace?: boolean; state?: object };

function hasDialogEntry() {
  return window.history.state?.[dialogEntry] === true;
}

function setHash(hash: string, options: NavigationOptions = {}) {
  if (usesWorkspacePaths() || options.replace) {
    writeWorkspaceHistory(workspaceHref(hash, options.company), options.replace, options.state);
  } else {
    window.location.hash = hash;
  }
}

function createDialogHistory() {
  const dialogs = new Set<() => void>();
  let listening = false;
  let guarded = false;
  let retiring = false;
  let queued: [string, NavigationOptions] | undefined;

  function sync() {
    if (!listening || retiring) return;
    guarded = dialogs.size > 0;
    if (guarded && !hasDialogEntry()) {
      window.history.pushState({ ...window.history.state, [dialogEntry]: true }, '');
    } else if (!guarded && hasDialogEntry()) {
      retiring = true;
      window.history.back();
    }
  }

  function navigate(hash: string, options: NavigationOptions = {}) {
    if (retiring) {
      queued = [hash, options];
      return;
    }
    if (!hasDialogEntry()) {
      setHash(hash, options);
      return;
    }
    const next = workspaceHref(hash, options.company);
    if (new URL(next, window.location.href).href === window.location.href) return;

    // Navigation from a dialog uses its existing entry for the destination page.
    // Back can then return to the original page in one step.
    const state = usesWorkspacePaths() ? options.state : { ...window.history.state };
    if (state && dialogEntry in state) {
      delete state[dialogEntry];
    }
    guarded = false;
    writeWorkspaceHistory(next, true, state);
    queueMicrotask(sync);
  }

  function onPopState() {
    const dismiss = guarded && !retiring && !hasDialogEntry() ? [...dialogs].at(-1) : undefined;
    retiring = false;
    guarded = false;
    if (dismiss) flushSync(dismiss);

    const next = queued;
    queued = undefined;
    if (next) navigate(...next);
    // Re-arm for an underlying dialog, or if the top dialog refused to close.
    sync();
  }

  return {
    navigate,
    listen() {
      listening = true;
      window.addEventListener('popstate', onPopState);
      queueMicrotask(sync);
      return () => {
        listening = false;
        window.removeEventListener('popstate', onPopState);
      };
    },
    register(dismiss: () => void) {
      dialogs.add(dismiss);
      sync();
      return () => {
        dialogs.delete(dismiss);
        // A different dialog can open in the same React update.
        queueMicrotask(sync);
      };
    },
  };
}

const DialogHistoryContext = createContext<ReturnType<typeof createDialogHistory> | null>(null);

export function DialogHistoryProvider({ children }: { children: ReactNode }) {
  const [history] = useState(createDialogHistory);
  useEffect(() => history.listen(), [history]);
  return <DialogHistoryContext.Provider value={history}>{children}</DialogHistoryContext.Provider>;
}

export function useNavigateWorkspaceHash() {
  return useContext(DialogHistoryContext)?.navigate ?? setHash;
}

export function useDialogBack(open: boolean, onClose: () => void) {
  const history = useContext(DialogHistoryContext);
  const close = useRef(onClose);
  useLayoutEffect(() => {
    close.current = onClose;
  }, [onClose]);
  useLayoutEffect(() => {
    if (open) return history?.register(() => close.current());
  }, [history, open]);
}
