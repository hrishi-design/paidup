"use client";
import { useEffect, useState } from "react";
import { qs } from "@/lib/api";
import { day, inr, rupees, toPaise } from "@/lib/format";
import { useApi } from "@/lib/use-api";
import { Loading } from "./ui";

export type Allocation = { invoice_id: string; amount_paise: number; tds_paise: number };
type Row = { id: string; number: string; due: string; outstanding: number; amount: string; tds: string };

/**
 * Split a payment across a customer's open invoices. "Fill oldest first" spreads the cash
 * received over the oldest invoices. Reports allocations (in paise) through onChange.
 */
export function AllocationEditor({ customerId, cashPaise, onChange }: { customerId: string; cashPaise: number; onChange: (a: Allocation[]) => void }) {
  const { data, loading } = useApi(`/invoices${qs({ status: "open", customer_id: customerId, sort: "due_date", order: "asc", limit: 200 })}`);
  const [rows, setRows] = useState<Row[]>([]);

  useEffect(() => {
    setRows((data?.items ?? []).map((i: any) => ({ id: i.id, number: i.invoice_number, due: i.due_date, outstanding: Number(i.outstanding_paise), amount: "", tds: "" })));
  }, [data]);

  useEffect(() => {
    onChange(rows.filter((r) => toPaise(r.amount || 0) > 0 || toPaise(r.tds || 0) > 0)
      .map((r) => ({ invoice_id: r.id, amount_paise: toPaise(r.amount || 0), tds_paise: toPaise(r.tds || 0) })));
  }, [rows, onChange]);

  const fillOldest = () => {
    let left = cashPaise;
    setRows((rs) => rs.map((r) => { const take = Math.max(0, Math.min(left, r.outstanding)); left -= take; return { ...r, amount: take ? rupees(take) : "", tds: "" }; }));
  };
  const set = (id: string, k: "amount" | "tds", v: string) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, [k]: v } : r)));

  if (loading) return <Loading what="Loading open invoices" />;
  if (!rows.length) return <p>This customer has no open invoices.</p>;
  const applied = rows.reduce((s, r) => s + toPaise(r.amount || 0), 0);

  return (
    <>
      <p><button type="button" onClick={fillOldest} disabled={!cashPaise}>Fill oldest first</button>{" "}
        Applied {inr(applied)} of {inr(cashPaise)}{applied !== cashPaise ? " (must match the amount received)" : " ✓"}</p>
      <div className="table-wrap"><table>
        <thead><tr><th>Invoice</th><th>Due</th><th>Outstanding</th><th>Cash applied (₹)</th><th>TDS deducted (₹)</th></tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.id}>
            <td>{r.number}</td><td>{day(r.due)}</td><td>{inr(r.outstanding)}</td>
            <td><input inputMode="decimal" size={10} value={r.amount} onChange={(e) => set(r.id, "amount", e.target.value)} /></td>
            <td><input inputMode="decimal" size={8} value={r.tds} onChange={(e) => set(r.id, "tds", e.target.value)} /></td>
          </tr>
        ))}</tbody>
      </table></div>
    </>
  );
}
