"use client";
import Link from "next/link";
import { useState } from "react";
import { ErrorText, Loading, Pager } from "@/components/ui";
import { qs } from "@/lib/api";
import { inr, days } from "@/lib/format";
import { useApi } from "@/lib/use-api";

const LIMIT = 50;

export default function CustomersPage() {
  const [sort, setSort] = useState("overdue");
  const [search, setSearch] = useState("");
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [offset, setOffset] = useState(0);
  const { data, error, loading } = useApi(`/customers${qs({ sort, search, has_overdue: overdueOnly, limit: LIMIT, offset })}`);

  return (
    <>
      <h1>Customers</h1>
      <p><Link href="/customers/new">+ New customer</Link></p>
      <p>
        <label>Sort <select value={sort} onChange={(e) => { setSort(e.target.value); setOffset(0); }}>
          <option value="overdue">Most overdue amount</option><option value="outstanding">Most outstanding</option><option value="late">Oldest overdue</option><option value="name">Name</option>
        </select></label>{" "}
        <label><input type="checkbox" checked={overdueOnly} onChange={(e) => { setOverdueOnly(e.target.checked); setOffset(0); }} /> Only with overdue invoices</label>{" "}
        <label>Search <input placeholder="Name or city" onKeyDown={(e) => { if (e.key === "Enter") { setSearch(e.currentTarget.value); setOffset(0); } }} /></label>
      </p>
      <ErrorText error={error} />
      {loading && !data ? <Loading /> : data && (
        <>
          <div className="table-wrap"><table>
            <thead><tr><th>Customer</th><th>City</th><th>Outstanding</th><th>Overdue</th><th>Oldest overdue</th><th>Pays</th><th>Grade</th></tr></thead>
            <tbody>{data.items.map((c: any) => (
              <tr key={c.id}>
                <td><Link href={`/customers/${c.id}`}>{c.name}</Link>{c.reminders_paused ? " (reminders paused)" : ""}</td>
                <td>{c.city ?? ""}</td>
                <td>{inr(c.outstanding_paise)}</td>
                <td>{inr(c.overdue_paise)}</td>
                <td>{c.max_days_overdue > 0 ? days(c.max_days_overdue) : "—"}</td>
                <td>{c.behaviour.label}{c.behaviour.invoicesPaid ? ` (avg ${c.behaviour.avgDaysLate} days late)` : ""}</td>
                <td>{c.behaviour.grade}</td>
              </tr>
            ))}</tbody>
          </table></div>
          <Pager total={data.total} offset={offset} limit={LIMIT} onChange={setOffset} />
        </>
      )}
    </>
  );
}
