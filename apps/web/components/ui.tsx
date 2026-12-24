"use client";
import { useState, type ReactNode } from "react";

/** Plain building blocks. Styling comes in the design phase. */

export function Loading({ what = "Loading" }: { what?: string }) { return <p>{what}…</p>; }
export function ErrorText({ error }: { error?: string }) { return error ? <p role="alert" style={{ color: "crimson" }}>{error}</p> : null; }

/** Button that runs an async action, shows "Working…", and reports errors next to itself. */
export function Action({ run, children, confirm: question, disabled }: {
  run: () => Promise<unknown>; children: ReactNode; confirm?: string; disabled?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  return (
    <span>
      <button type="button" disabled={busy || disabled} onClick={async () => {
        if (question && !window.confirm(question)) return;
        setBusy(true); setError(undefined);
        try { await run(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
      }}>{busy ? "Working…" : children}</button>
      {error ? <span role="alert" style={{ color: "crimson" }}> {error}</span> : null}
    </span>
  );
}

/** Form wrapper: handles submit, busy state and errors. */
export function Form({ onSubmit, submit, children }: { onSubmit: (data: FormData) => Promise<unknown>; submit: string; children: ReactNode }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  return (
    <form onSubmit={async (e) => {
      e.preventDefault();
      setBusy(true); setError(undefined);
      try { await onSubmit(new FormData(e.currentTarget)); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
    }}>
      {children}
      <p><button type="submit" disabled={busy}>{busy ? "Working…" : submit}</button></p>
      <ErrorText error={error} />
    </form>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <p><label>{label}<br />{children}</label></p>;
}

export function Pager({ total, offset, limit, onChange }: { total?: number | null; offset: number; limit: number; onChange: (o: number) => void }) {
  if (!total || total <= limit) return null;
  return (
    <p>
      <button type="button" disabled={offset === 0} onClick={() => onChange(Math.max(0, offset - limit))}>← Previous</button>{" "}
      {offset + 1}–{Math.min(offset + limit, total)} of {total}{" "}
      <button type="button" disabled={offset + limit >= total} onClick={() => onChange(offset + limit)}>Next →</button>
    </p>
  );
}
