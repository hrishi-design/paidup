"use client";
import Link from "next/link";
import { useState } from "react";
import { Action, ErrorText, Loading, Pager } from "@/components/ui";
import { api, qs } from "@/lib/api";
import { day, inr } from "@/lib/format";
import { useApi } from "@/lib/use-api";

const LIMIT = 50;

export default function PaymentsPage() {
  const [offset, setOffset] = useState(0);
  const { data, error, loading, reload } = useApi(`/payments${qs({ limit: LIMIT, offset })}`);
  return (
    <>
      <h1>Payments</h1>
      <p><Link href="/payments/new">+ Record a payment</Link> | <Link href="/bank">Match from bank statement</Link></p>
      <ErrorText error={error} />
      {loading && !data ? <Loading /> : data && (
        <>
          <div className="table-wrap"><table>
            <thead><tr><th>Date</th><th>Customer</th><th>Amount</th><th>Method</th><th>Reference</th><th>Applied to</th><th></th></tr></thead>
            <tbody>{data.items.map((p: any) => (
              <tr key={p.id}>
                <td>{day(p.received_on)}</td>
                <td><Link href={`/customers/${p.customer_id}`}>{p.customers?.name}</Link></td>
                <td>{inr(p.amount_paise)}</td><td>{p.method}</td><td>{p.reference ?? ""}</td>
                <td>{p.payment_allocations.map((a: any) => (
                  <div key={a.invoice_id}><Link href={`/invoices/${a.invoice_id}`}>{a.invoices?.invoice_number}</Link>: {inr(a.amount_paise)}{Number(a.tds_paise) ? ` + TDS ${inr(a.tds_paise)}` : ""}</div>
                ))}</td>
                <td><Action confirm="Delete this payment? The invoices it paid become unpaid again." run={async () => { await api(`/payments/${p.id}`, { method: "DELETE" }); await reload(); }}>Delete</Action></td>
              </tr>
            ))}</tbody>
          </table></div>
          <Pager total={data.total} offset={offset} limit={LIMIT} onChange={setOffset} />
        </>
      )}
    </>
  );
}
