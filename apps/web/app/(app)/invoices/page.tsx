"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { ErrorText, Loading, Pager, Status } from "@/components/ui";
import { downloadUrl, qs } from "@/lib/api";
import { day, inr, days } from "@/lib/format";
import { useApi } from "@/lib/use-api";

const STATUSES = ["open", "overdue", "current", "paid", "partially_paid", "unpaid", "disputed", "written_off", "cancelled", "all"];
const LIMIT = 50;

function InvoiceList() {
  const params = useSearchParams();
  const router = useRouter();
  const status = params.get("status") ?? "open";
  const bucket = params.get("bucket") ?? "";
  const search = params.get("search") ?? "";
  const sort = params.get("sort") ?? "due_date";
  const [offset, setOffset] = useState(0);
  const { data, error, loading } = useApi(`/invoices${qs({ status, bucket, search, sort, limit: LIMIT, offset })}`);
  const set = (k: string, v: string) => { const p = new URLSearchParams(params); v ? p.set(k, v) : p.delete(k); setOffset(0); router.replace(`/invoices?${p}`); };

  return (
    <>
      <h1>Invoices</h1>
      <p>
        <Link href="/invoices/new">+ New invoice</Link>{" | "}
        <Link href="/invoices/import">Import from CSV (Tally, Zoho, Excel)</Link>{" | "}
        <a href={downloadUrl("/reports/invoices.csv")}>Download all as CSV</a>
      </p>
      <p>
        <label>Status <select value={status} onChange={(e) => set("status", e.target.value)}>{STATUSES.map((s) => <option key={s}>{s}</option>)}</select></label>{" "}
        <label>Sort <select value={sort} onChange={(e) => set("sort", e.target.value)}>
          <option value="due_date">Due date</option><option value="overdue">Most overdue</option><option value="amount">Amount</option><option value="issue_date">Invoice date</option><option value="number">Number</option>
        </select></label>{" "}
        <label>Search <input defaultValue={search} placeholder="Invoice no. or customer" onKeyDown={(e) => e.key === "Enter" && set("search", e.currentTarget.value)} /></label>
        {bucket ? <> Ageing: {bucket} <button type="button" onClick={() => set("bucket", "")}>clear</button></> : null}
      </p>
      <ErrorText error={error} />
      {loading && !data ? <Loading /> : data && (
        <>
          <p>{data.total} invoice(s)</p>
          <div className="table-wrap"><table>
            <thead><tr><th>Invoice</th><th>Customer</th><th>Date</th><th>Due</th><th>Total</th><th>Outstanding</th><th>Status</th><th>Overdue</th><th>Reminders</th></tr></thead>
            <tbody>
              {data.items.map((i: any) => (
                <tr key={i.id}>
                  <td><Link href={`/invoices/${i.id}`}>{i.invoice_number}</Link></td>
                  <td><Link href={`/customers/${i.customer_id}`}>{i.customer_name}</Link></td>
                  <td>{day(i.issue_date)}</td>
                  <td>{day(i.due_date)}</td>
                  <td>{inr(i.total_paise)}</td>
                  <td>{inr(i.outstanding_paise)}</td>
                  <td><Status value={i.state === "open" ? i.payment_status : i.state} /></td>
                  <td>{i.days_overdue > 0 && i.state === "open" && Number(i.outstanding_paise) > 0 ? days(i.days_overdue) : "—"}</td>
                  <td>{i.reminders_sent}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
          <Pager total={data.total} offset={offset} limit={LIMIT} onChange={setOffset} />
        </>
      )}
    </>
  );
}

export default function InvoicesPage() {
  return <Suspense fallback={<Loading />}><InvoiceList /></Suspense>;
}
