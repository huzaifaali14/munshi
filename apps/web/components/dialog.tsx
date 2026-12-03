"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Plus, X } from "lucide-react";
import { Button, type ButtonVariant } from "./ui";

const CloseContext = createContext<() => void>(() => undefined);

/** Closes the dialog the calling form is in. */
export const useCloseDialog = () => useContext(CloseContext);

/** A button that opens a form in a native dialog. The form is remounted each time, so it always starts fresh. */
export function FormDialog({ label, title, description, variant = "primary", icon, children }: { label: string; title: string; description?: string; variant?: ButtonVariant; icon?: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);
  const close = useCallback(() => ref.current?.close(), []);

  useEffect(() => {
    if (!open || !ref.current || ref.current.open) return;
    ref.current.showModal();
    // Start in the first field; the browser would pick the Close button.
    ref.current.querySelector<HTMLElement>("input, select, textarea")?.focus();
  }, [open]);

  return (
    <>
      <Button variant={variant} onClick={() => setOpen(true)}>
        {icon ?? <Plus aria-hidden="true" />}
        {label}
      </Button>
      <dialog ref={ref} aria-label={title} onClose={() => setOpen(false)} className="w-[min(32rem,calc(100vw-2rem))] rounded-lg border bg-surface p-0 text-left text-ink shadow-overlay">
        {open && (
          <>
            <div className="flex items-start justify-between gap-4 px-5 pt-4">
              <div className="min-w-0">
                <h2 className="text-base font-semibold">{title}</h2>
                {description && <p className="mt-0.5 text-[13px] leading-[18px] text-ink-muted">{description}</p>}
              </div>
              <Button variant="ghost" size="icon" aria-label="Close" onClick={close} className="-mt-1 -mr-2">
                <X aria-hidden="true" />
              </Button>
            </div>
            <div className="p-5">
              <CloseContext.Provider value={close}>{children}</CloseContext.Provider>
            </div>
          </>
        )}
      </dialog>
    </>
  );
}

export interface ConfirmOptions {
  title: string;
  /** What happens if they go ahead. */
  body?: string;
  /** The button that goes ahead, named after the action: "Delete note". */
  confirmLabel: string;
}

const ConfirmContext = createContext<(options: ConfirmOptions) => Promise<boolean>>(() => Promise.resolve(false));

/** Asks before something is removed. Resolves true when the person confirms. */
export const useConfirm = () => useContext(ConfirmContext);

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [options, setOptions] = useState<ConfirmOptions | null>(null);
  const ref = useRef<HTMLDialogElement>(null);
  const answer = useRef<(value: boolean) => void>(() => undefined);

  const ask = useCallback((next: ConfirmOptions) => {
    setOptions(next);
    return new Promise<boolean>((resolve) => {
      answer.current = resolve;
    });
  }, []);

  useEffect(() => {
    if (options && ref.current && !ref.current.open) ref.current.showModal();
  }, [options]);

  function settle(value: boolean) {
    answer.current(value);
    ref.current?.close();
  }

  return (
    <ConfirmContext.Provider value={ask}>
      {children}
      <dialog
        ref={ref}
        aria-labelledby="confirm-title"
        onClose={() => {
          answer.current(false); // Escape; ignored when a button already answered.
          setOptions(null);
        }}
        className="w-[min(28rem,calc(100vw-2rem))] rounded-lg border bg-surface p-0 text-left text-ink shadow-overlay"
      >
        {options && (
          <>
            <div className="flex flex-col gap-2 p-5">
              <h2 id="confirm-title" className="text-base font-semibold">
                {options.title}
              </h2>
              {options.body && <p className="text-ink-muted">{options.body}</p>}
            </div>
            <div className="flex justify-end gap-2 px-5 pb-5">
              <Button autoFocus onClick={() => settle(false)}>
                Cancel
              </Button>
              <Button variant="danger" onClick={() => settle(true)}>
                {options.confirmLabel}
              </Button>
            </div>
          </>
        )}
      </dialog>
    </ConfirmContext.Provider>
  );
}
