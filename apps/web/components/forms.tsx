"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, problem } from "../lib/client";
import { dangerBtn, ghostBtn, inputCls, primaryBtn } from "../lib/styles";

export { dangerBtn, ghostBtn, inputCls, primaryBtn };

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block text-stone-600">{label}</span>
      {children}
    </label>
  );
}

export function Notice({ kind, children }: { kind: "ok" | "error"; children: React.ReactNode }) {
  return (
    <p role="status" className={`rounded-md px-3 py-2 text-sm ${kind === "ok" ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-800"}`}>
      {children}
    </p>
  );
}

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

export function ActionButton({
  path,
  method,
  body,
  label,
  confirm,
  className = ghostBtn,
}: {
  path: string;
  method: string;
  body?: unknown;
  label: string;
  confirm?: string;
  className?: string;
}) {
  const { busy, error, run } = useAction();
  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        className={className}
        disabled={busy}
        onClick={() => {
          if (confirm && !window.confirm(confirm)) return;
          void run(path, method, body);
        }}
      >
        {label}
      </button>
      {error && <span className="text-xs text-red-700">{error}</span>}
    </span>
  );
}
