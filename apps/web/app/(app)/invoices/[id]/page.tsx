"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { Action, ErrorText, Field, Form, Loading, Status } from "@/components/ui";
import { api } from "@/lib/api";
import { day, inr, rupees, todayIso, toPaise, when } from "@/lib/format";
import { useApi } from "@/lib/use-api";

export default function InvoicePage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { data: i, error, loading, reload } = useApi(`/invoices/${id}`);
  const timeline = useApi(`/invoices/${id}/timeline`);
  const [draftNote, setDraftNote] = useState<string>();
  const refresh = async () => { await reload(); await timeline.reload(); };
  const act = (body: object) => async () => { await api(`/invoices/${id}`, { method: "PATCH", body }); await refresh(); };

  if (loading && !i) return <Loading />;
  if (error) return <ErrorText error={error} />;
  if (!i) return null;
  const open = i.state === "open" && Number(i.outstanding_paise) > 0;
  const gst = Number(i.cgst_paise) + Number(i.sgst_paise) + Number(i.igst_paise);

  return (
    <>
      <p><Link href="/invoices">← Invoices</Link></p>
      <h1>Invoice {i.invoice_number}</h1>
      <dl>
        <dt>Customer</dt><dd><Link href={`/customers/${i.customer_id}`}>{i.customer_name}</Link></dd>
        <dt>Invoice date / due date</dt><dd>{day(i.issue_date)} / {day(i.due_date)}</dd>
        <dt>Taxable value</dt><dd>{inr(i.taxable_paise)}</dd>
        <dt>GST</dt><dd>{inr(gst)} {Number(i.igst_paise) ? "(IGST)" : `(CGST ${inr(i.cgst_paise)} + SGST ${inr(i.sgst_paise)})`}</dd>
        <dt>Total</dt><dd>{inr(i.total_paise)}</dd>
        <dt>Received</dt><dd>{inr(i.amount_paid_paise)} (of which TDS {inr(i.tds_paise)})</dd>
        <dt>Outstanding</dt><dd><strong>{inr(i.outstanding_paise)}</strong></dd>
        <dt>Status</dt><dd>{i.state === "open" ? i.payment_status : i.state}{i.days_overdue > 0 && open ? `, ${i.days_overdue} days overdue` : ""}</dd>
        {i.dispute_reason ? <><dt>Dispute</dt><dd>{i.dispute_reason}</dd></> : null}
        {i.snoozed_until ? <><dt>Reminders snoozed until</dt><dd>{day(i.snoozed_until)}</dd></> : null}
        {i.notes ? <><dt>Notes</dt><dd>{i.notes}</dd></> : null}
        {i.pdf_path ? <><dt>PDF</dt><dd>Stored ({i.pdf_path.split("/").pop()})</dd></> : null}
      </dl>

      <h2>MSME late-payment interest</h2>
      <p>{i.msme_interest?.eligible ? <><strong>{inr(i.msme_interest.interestPaise)}</strong>. </> : null}{i.msme_interest?.explanation ?? i.msme_interest?.ineligibleReason}</p>
      <p><small>Estimate under the MSMED Act, 2006. Not legal advice.</small></p>

      {open ? (
        <>
          <h2>Record a payment for this invoice</h2>
          <Form submit="Record payment" onSubmit={async (f) => {
            const cash = toPaise(String(f.get("amount")));
            const tds = toPaise(String(f.get("tds") || 0));
            await api("/payments", { body: {
              customer_id: i.customer_id, amount_paise: cash, received_on: f.get("received_on"), method: f.get("method"),
              reference: f.get("reference") || null, allocations: [{ invoice_id: i.id, amount_paise: cash, tds_paise: tds }],
            } });
            await refresh();
          }}>
            <Field label="Amount received (₹)"><input name="amount" inputMode="decimal" required defaultValue={rupees(i.outstanding_paise)} /></Field>
            <Field label="TDS deducted by customer (₹)"><input name="tds" inputMode="decimal" defaultValue="0" /></Field>
            <Field label="Date"><input name="received_on" type="date" required defaultValue={todayIso()} /></Field>
            <Field label="Method"><select name="method" defaultValue="neft">{["upi", "neft", "rtgs", "imps", "cheque", "cash", "other"].map((m) => <option key={m}>{m}</option>)}</select></Field>
            <Field label="Reference (UTR / cheque no.)"><input name="reference" /></Field>
          </Form>

          <h2>Send a reminder now</h2>
          <Form submit="Draft reminder" onSubmit={async (f) => {
            const r = await api(`/invoices/${id}/remind`, { body: { channel: f.get("channel"), ...(f.get("tone") ? { tone: f.get("tone") } : {}) } });
            setDraftNote(`Draft created (${r.tone}, ${r.channel}). Review and send it on the Reminders page.`);
            await refresh();
          }}>
            <select name="channel" defaultValue="email"><option value="email">Email</option><option value="whatsapp">WhatsApp</option></select>{" "}
            <select name="tone" defaultValue=""><option value="">Tone: automatic</option><option value="friendly">Friendly</option><option value="firm">Firm</option><option value="final">Final</option></select>
          </Form>
          {draftNote ? <p>{draftNote} <Link href="/reminders">Go to Reminders</Link></p> : null}
        </>
      ) : null}

      <h2>Actions</h2>
      <p>
        {i.state === "open" ? (
          <>
            <Action run={async () => { const until = prompt("Pause reminders until (YYYY-MM-DD)?"); if (until) await act({ action: "snooze", until })(); }}>Snooze reminders</Action>{" "}
            <Action run={async () => { const reason = prompt("What does the customer dispute?"); if (reason) await act({ action: "dispute", reason })(); }}>Mark disputed</Action>{" "}
            <Action confirm="Write off this invoice as bad debt? Reminders stop." run={act({ action: "write_off" })}>Write off</Action>{" "}
            <Action confirm="Cancel this invoice?" run={act({ action: "cancel" })}>Cancel invoice</Action>{" "}
          </>
        ) : <><Action run={act({ action: "reopen" })}>Reopen</Action>{" "}</>}
        <Action run={async () => { const due = prompt("New due date (YYYY-MM-DD)?", i.due_date); if (due) await act({ action: "edit", due_date: due })(); }}>Change due date</Action>{" "}
        <Action run={async () => { const notes = prompt("Notes", i.notes ?? ""); if (notes !== null) await act({ action: "edit", notes: notes || null })(); }}>Edit notes</Action>{" "}
        <Action confirm="Delete this invoice permanently? This cannot be undone." run={async () => { await api(`/invoices/${id}`, { method: "DELETE" }); router.push("/invoices"); }}>Delete</Action>
      </p>

      <h2>Payments</h2>
      {i.payments?.length ? (
        <div className="table-wrap"><table>
          <thead><tr><th>Date</th><th>Applied here</th><th>TDS</th><th>Method</th><th>Reference</th><th>Whole payment</th><th></th></tr></thead>
          <tbody>{i.payments.map((p: any, n: number) => (
            <tr key={n}>
              <td>{day(p.payments?.received_on)}</td><td>{inr(p.amount_paise)}</td><td>{inr(p.tds_paise)}</td>
              <td>{p.payments?.method}</td><td>{p.payments?.reference ?? ""}</td><td>{inr(p.payments?.amount_paise)}</td>
              <td><Action confirm="Delete this payment? Every invoice it paid becomes unpaid again." run={async () => { await api(`/payments/${p.payments.id}`, { method: "DELETE" }); await refresh(); }}>Delete</Action></td>
            </tr>
          ))}</tbody>
        </table></div>
      ) : <p>None yet.</p>}

      <h2>Reminders</h2>
      {i.reminders?.length ? (
        <div className="table-wrap"><table>
          <thead><tr><th>Created for</th><th>Tone</th><th>Channel</th><th>To</th><th>Status</th><th>Sent</th></tr></thead>
          <tbody>{i.reminders.map((r: any) => (
            <tr key={r.id}><td>{day(r.scheduled_for)}{r.step === null ? " (manual)" : ""}</td><td>{r.tone}</td><td>{r.channel}</td><td>{r.recipient}</td><td><Status value={r.status} />{r.error ? <small> {r.error}</small> : null}</td><td>{when(r.sent_at)}</td></tr>
          ))}</tbody>
        </table></div>
      ) : <p>None yet.</p>}

      <h2>History</h2>
      <ul>{timeline.data?.map((t: any) => <li key={t.id}>{when(t.created_at)}: {t.message}</li>)}</ul>
    </>
  );
}
