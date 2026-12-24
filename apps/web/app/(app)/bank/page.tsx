"use client";
import { useCallback, useState } from "react";
import { AllocationEditor, type Allocation } from "@/components/allocation-editor";
import { Action, ErrorText, Loading, Pager, Status, Tabs } from "@/components/ui";
import { api, qs } from "@/lib/api";
import { day, inr } from "@/lib/format";
import { useApi } from "@/lib/use-api";

const LIMIT = 50;

function ManualMatch({ t, onDone }: { t: any; onDone: () => Promise<void> }) {
  const customers = useApi(`/customers${qs({ sort: "name", limit: 200 })}`);
  const [customerId, setCustomerId] = useState("");
  const [allocations, setAllocations] = useState<Allocation[]>([]);
  const onChange = useCallback((a: Allocation[]) => setAllocations(a), []);
  return (
    <details>
      <summary>Match by hand</summary>
      <select value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
        <option value="">Choose customer…</option>
        {customers.data?.items.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      {customerId ? <AllocationEditor key={customerId} customerId={customerId} cashPaise={Number(t.amount_paise)} onChange={onChange} /> : null}
      <p><Action variant="primary" disabled={!customerId || !allocations.length} run={async () => {
        await api(`/bank/transactions/${t.id}/confirm`, { body: { customer_id: customerId, allocations } }); await onDone();
      }}>Record this match</Action></p>
    </details>
  );
}

export default function BankPage() {
  const [tab, setTab] = useState("pending");
  const [offset, setOffset] = useState(0);
  const { data, error, loading, reload } = useApi(`/bank/transactions${qs({ status: tab, limit: LIMIT, offset })}`);
  const [file, setFile] = useState<File | null>(null);
  const [bank, setBank] = useState("");
  const [upload, setUpload] = useState<any>(null);

  return (
    <>
      <h1>Bank reconciliation</h1>
      <fieldset>
        <legend>Upload a bank statement (CSV)</legend>
        <p className="muted">Download your statement as CSV/Excel from net banking (HDFC, ICICI and SBI formats are recognised; others work if they have date, narration and credit columns). Only money received is used.</p>
        <div className="row"><input type="file" accept=".csv,text/csv" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        <select value={bank} onChange={(e) => setBank(e.target.value)}>
          <option value="">Detect bank automatically</option><option value="hdfc">HDFC</option><option value="icici">ICICI</option><option value="sbi">SBI</option><option value="generic">Other</option>
        </select>{" "}
        <Action disabled={!file} run={async () => {
          const form = new FormData(); form.set("file", file!); if (bank) form.set("bank", bank);
          setUpload(await api("/bank/statements", { form })); setTab("pending"); await reload();
        }}>Upload</Action></div>
        {upload ? <p>{upload.bank.toUpperCase()}: {upload.credits_found} credits found, {upload.added} added, {upload.duplicates_skipped} already uploaded, {upload.with_suggestions} with a suggested match.
          {upload.errors?.length ? ` ${upload.errors.length} row(s) could not be read.` : ""}</p> : null}
      </fieldset>

      <div className="row" style={{ margin: "20px 0" }}>
        <Tabs tabs={["pending", "matched", "ignored", "all"]} value={tab} onChange={(t) => { setTab(t); setOffset(0); }} />
        <span className="spacer" />
        <Action variant="ghost" run={async () => { await api("/bank/rematch", { method: "POST" }); await reload(); }}>Refresh suggestions</Action>
      </div>
      <ErrorText error={error} />
      {loading && !data ? <Loading /> : data && (
        <>
          <p className="muted" style={{ fontSize: 12 }}>{data.total} credit(s)</p>
          {data.items.map((t: any) => (
            <fieldset key={t.id}>
              <legend><span className="row" style={{ margin: 0 }}><span className="mono paid" style={{ fontSize: 18 }}>+ {inr(t.amount_paise)}</span><Status value={t.status} /><span className="spacer" /><small>{day(t.txn_date)}</small></span></legend>
              <p><code>{t.narration}</code>{t.reference ? ` · Ref ${t.reference}` : ""}</p>
              {t.status === "unmatched" || t.status === "suggested" ? (
                <>
                  {(t.suggestions ?? []).length ? (
                    <ol start={0} className="suggestions">
                      {(t.suggestions ?? []).map((s: any, n: number) => (
                        <li key={n}>
                          <span className={`pill ${s.confidence === "high" ? "good" : s.confidence === "medium" ? "warn" : ""}`}>{s.confidence} match</span> <strong>{s.customerName}</strong>: {s.allocations.map((a: any) => `${a.invoiceNumber} ${inr(a.amountPaise)}${a.tdsPaise ? ` + TDS ${inr(a.tdsPaise)}` : ""}`).join(", ")}
                          <br /><small>{s.reasons.join(" · ")}</small>{" "}
                          <Action variant="primary" run={async () => { await api(`/bank/transactions/${t.id}/confirm`, { body: { suggestion: n } }); await reload(); }}>Confirm</Action>
                        </li>
                      ))}
                    </ol>
                  ) : <p className="muted">No suggested match. Match it by hand, or ignore it if it isn't a customer payment.</p>}
                  <ManualMatch t={t} onDone={reload} />
                  <p><Action variant="ghost" run={async () => { await api(`/bank/transactions/${t.id}/ignore`, { method: "POST" }); await reload(); }}>Ignore (not a customer payment)</Action></p>
                </>
              ) : t.status === "ignored" ? (
                <Action run={async () => { await api(`/bank/transactions/${t.id}/unignore`, { method: "POST" }); await reload(); }}>Un-ignore</Action>
              ) : t.payments ? <p>Recorded as a payment on {day(t.payments.received_on)} ({t.payments.payment_allocations?.length ?? 0} invoice(s)).</p> : null}
            </fieldset>
          ))}
          <Pager total={data.total} offset={offset} limit={LIMIT} onChange={setOffset} />
        </>
      )}
    </>
  );
}
