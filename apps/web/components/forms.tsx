"use client";

import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { api, problem } from "../lib/client";
import { useCloseDialog, useConfirm, type ConfirmOptions } from "./dialog";
import { Button, ErrorText, type ButtonVariant } from "./ui";

/** Runs an API call, then refreshes the server-rendered page. Tracks busy/error state for the caller. */
export function useAction() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(path: string, method: string, body?: unknown, onDone?: () => void): Promise<boolean> {
    setBusy(true);
    setError(null);
    const res = await api(path, method, body);
    setBusy(false);
    if (!res.ok) {
      setError(problem(res.status));
      return false;
    }
    onDone?.();
    router.refresh();
    return true;
  }
  return { busy, error, setError, run };
}

/** Error line, Cancel and the submit button, at the end of a form in a FormDialog. */
export function FormActions({ submit, disabled, error }: { submit: string; disabled?: boolean; error?: string | null }) {
  const close = useCloseDialog();
  return (
    <div className="col-span-full space-y-3 pt-1">
      {error && <ErrorText>{error}</ErrorText>}
      <div className="flex justify-end gap-2">
        <Button onClick={close}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={disabled}>
          {submit}
        </Button>
      </div>
    </div>
  );
}

/** With an icon the button shows only the icon, and the label is its accessible name and tooltip. */
export function ActionButton({
  path,
  method,
  body,
  label,
  icon,
  confirm,
  variant = icon ? "ghost" : "secondary",
}: {
  path: string;
  method: string;
  body?: unknown;
  label: string;
  icon?: ReactNode;
  confirm?: ConfirmOptions;
  variant?: ButtonVariant;
}) {
  const { busy, error, run } = useAction();
  const ask = useConfirm();
  return (
    <span className="inline-flex items-center gap-2">
      {error && <ErrorText>{error}</ErrorText>}
      <Button
        variant={variant}
        size={icon ? "icon" : "sm"}
        aria-label={icon ? label : undefined}
        title={icon ? label : undefined}
        disabled={busy}
        onClick={async () => {
          if (confirm && !(await ask(confirm))) return;
          void run(path, method, body);
        }}
      >
        {icon ?? label}
      </Button>
    </span>
  );
}
