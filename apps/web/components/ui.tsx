"use client";
import { useState, type ReactNode } from "react";

export function Loading({ what = "Loading" }: { what?: string }) {
  return <p className="muted" style={{ padding: "40px 0" }} aria-live="polite">{what}…</p>;
}
export function ErrorText({ error }: { error?: string }) { return error ? <p role="alert">{error}</p> : null; }

/** Button that runs an async action, shows "Working…", and reports errors next to itself. */
export function Action({ run, children, confirm: question, disabled, variant }: {
  run: () => Promise<unknown>; children: ReactNode; confirm?: string; disabled?: boolean; variant?: "primary" | "ghost" | "danger";
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
      <button type="button" className={variant} disabled={busy || disabled} onClick={async () => {
        if (question && !window.confirm(question)) return;
        setBusy(true); setError(undefined);
        try { await run(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
      }}>{busy ? "Working…" : children}</button>
      {error ? <span role="alert" style={{ fontSize: 12 }}>{error}</span> : null}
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
      <div className="row" style={{ marginTop: 6 }}><button type="submit" disabled={busy}>{busy ? "Working…" : submit}</button></div>
      <ErrorText error={error} />
    </form>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}</label>;
}

export function Tabs({ tabs, value, onChange }: { tabs: string[]; value: string; onChange: (t: string) => void }) {
  return (
    <div className="tabs" role="group">
      {tabs.map((t) => <button key={t} type="button" aria-pressed={t === value} onClick={() => onChange(t)}>{t}</button>)}
    </div>
  );
}

const GOOD = new Set(["paid", "sent", "matched", "confirmed", "active"]);
const WARN = new Set(["partially_paid", "draft", "suggested", "snoozed", "pending", "disputed"]);
const BAD = new Set(["unpaid", "overdue", "failed", "unmatched", "written_off"]);
export function Status({ value }: { value?: string | null }) {
  if (!value) return null;
  const kind = GOOD.has(value) ? "good" : WARN.has(value) ? "warn" : BAD.has(value) ? "bad" : "";
  return <span className={`pill ${kind}`}>{value.replace(/_/g, " ")}</span>;
}

export function Pager({ total, offset, limit, onChange }: { total?: number | null; offset: number; limit: number; onChange: (o: number) => void }) {
  if (!total || total <= limit) return null;
  return (
    <div className="row" style={{ justifyContent: "flex-end", marginTop: 12 }}>
      <span className="muted" style={{ fontSize: 12 }}>{offset + 1}–{Math.min(offset + limit, total)} of {total}</span>
      <button type="button" disabled={offset === 0} onClick={() => onChange(Math.max(0, offset - limit))}>← Previous</button>
      <button type="button" disabled={offset + limit >= total} onClick={() => onChange(offset + limit)}>Next →</button>
    </div>
  );
}
