"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { CustomerForm } from "@/components/customer-form";
import { Action, ErrorText, Loading, Status } from "@/components/ui";
import { api } from "@/lib/api";
import { day, inr, days } from "@/lib/format";
import { useApi } from "@/lib/use-api";

export default function CustomerPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { data: c, error, loading, reload } = useApi(`/customers/${id}`);
  const [editing, setEditing] = useState(false);
  const [statement, setStatement] = useState<any>(null);

  if (loading && !c) return <Loading />;
  if (error) return <ErrorText error={error} />;
  if (!c) return null;
  const b = c.behaviour;

  return (
    <>
      <p><Link href="/customers">← Customers</Link></p>
      <h1>{c.name}</h1>
      <dl>
        <dt>Owes</dt><dd>{inr(c.outstanding_paise)} ({inr(c.overdue_paise)} overdue{c.max_days_overdue > 0 ? `, oldest ${days(c.max_days_overdue)}` : ""})</dd>
        <dt>Payment behaviour</dt><dd>Grade {b.grade}: {b.label}. {b.invoicesPaid} invoices paid, on average {b.avgDaysLate} days late, {Math.round(b.onTimeRate * 100)}% on time.</dd>
        <dt>Contact</dt><dd>{[c.contact_name, c.email, c.phone, c.whatsapp && `WhatsApp ${c.whatsapp}`].filter(Boolean).join(" · ") || "No contact details. Reminders can't be sent until you add an email or phone."}</dd>
        <dt>GSTIN</dt><dd>{c.gstin ?? "—"}</dd>
        <dt>Payment terms</dt><dd>{c.payment_terms_days != null ? days(c.payment_terms_days) : "Your default"}</dd>
        <dt>Reminders</dt><dd>{c.reminders_paused ? "Paused" : "On"}</dd>
        {c.notes ? <><dt>Notes</dt><dd>{c.notes}</dd></> : null}
      </dl>

      <p>
        <Link href={`/invoices/new?customer=${id}`}>+ New invoice</Link>{" | "}
        <Link href={`/payments/new?customer=${id}`}>Record payment</Link>{" | "}
        <button type="button" onClick={() => setEditing(!editing)}>{editing ? "Close editor" : "Edit details"}</button>{" "}
        <Action run={async () => { await api(`/customers/${id}`, { method: "PATCH", body: { reminders_paused: !c.reminders_paused } }); await reload(); }}>
          {c.reminders_paused ? "Resume reminders" : "Pause reminders"}
        </Action>{" "}
        <Action run={async () => setStatement(await api(`/customers/${id}/statement`))}>Account statement</Action>{" "}
        <Action confirm="Delete this customer? Only possible if they have no invoices or payments." run={async () => { await api(`/customers/${id}`, { method: "DELETE" }); router.push("/customers"); }}>Delete</Action>
      </p>

      {editing ? <CustomerForm initial={c} submit="Save changes" onSave={async (body) => { await api(`/customers/${id}`, { method: "PATCH", body }); setEditing(false); await reload(); }} /> : null}

      {statement ? (
        <fieldset>
          <legend>Account statement</legend>
          <p>Subject: {statement.subject}</p>
          <textarea readOnly rows={14} cols={80} value={statement.text} />
          <p>
            <button type="button" onClick={() => navigator.clipboard.writeText(statement.text)}>Copy</button>{" "}
            {c.email ? <a href={`mailto:${c.email}?subject=${encodeURIComponent(statement.subject)}&body=${encodeURIComponent(statement.text)}`}>Open in email</a> : null}{" "}
            {statement.whatsapp_link ? <a href={statement.whatsapp_link} target="_blank" rel="noreferrer">Open in WhatsApp</a> : <small>(No WhatsApp link: demo mode or no number)</small>}
          </p>
        </fieldset>
      ) : null}

      <h2>Invoices</h2>
      <div className="table-wrap"><table>
        <thead><tr><th>Invoice</th><th>Date</th><th>Due</th><th>Total</th><th>Outstanding</th><th>Status</th><th>Overdue</th><th>Reminders</th></tr></thead>
        <tbody>{c.invoices.map((i: any) => (
          <tr key={i.id}>
            <td><Link href={`/invoices/${i.id}`}>{i.invoice_number}</Link></td><td>{day(i.issue_date)}</td><td>{day(i.due_date)}</td>
            <td>{inr(i.total_paise)}</td><td>{inr(i.outstanding_paise)}</td><td><Status value={i.state === "open" ? i.payment_status : i.state} /></td>
            <td>{i.days_overdue > 0 && i.state === "open" && Number(i.outstanding_paise) > 0 ? days(i.days_overdue) : "—"}</td><td>{i.reminders_sent}</td>
          </tr>
        ))}</tbody>
      </table></div>

      <h2>Payments</h2>
      <div className="table-wrap"><table>
        <thead><tr><th>Date</th><th>Amount</th><th>Method</th><th>Reference</th><th>Invoices</th></tr></thead>
        <tbody>{c.payments.map((p: any) => (
          <tr key={p.id}><td>{day(p.received_on)}</td><td>{inr(p.amount_paise)}</td><td>{p.method}</td><td>{p.reference ?? ""}</td>
            <td>{p.payment_allocations.length}</td></tr>
        ))}</tbody>
      </table></div>
    </>
  );
}
