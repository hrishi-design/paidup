"use client";
import Link from "next/link";
import { useState } from "react";
import { ErrorText, Loading } from "@/components/ui";
import { downloadUrl, qs } from "@/lib/api";
import { day, inr } from "@/lib/format";
import { useApi } from "@/lib/use-api";

const LABELS: Record<string, string> = { current: "Not yet due", "1-30": "1–30", "31-60": "31–60", "61-90": "61–90", "90+": "90+" };

export default function ReportsPage() {
  const ageing = useApi("/reports/ageing");
  const [days, setDays] = useState(30);
  const forecast = useApi(`/reports/forecast${qs({ days })}`);

  return (
    <>
      <h1>Reports</h1>
      <p>
        <a href={downloadUrl("/reports/ageing?format=csv")}>Download ageing (CSV)</a>{" | "}
        <a href={downloadUrl("/reports/invoices.csv")}>Download all invoices (CSV, for your CA or Tally)</a>
      </p>

      <h2>Cash expected</h2>
      <p><label>Next <select value={days} onChange={(e) => setDays(Number(e.target.value))}>{[14, 30, 60, 90].map((d) => <option key={d} value={d}>{d} days</option>)}</select></label></p>
      <ErrorText error={forecast.error} />
      {forecast.loading && !forecast.data ? <Loading /> : forecast.data && (
        <>
          <p>Expected: <strong>{inr(forecast.data.expectedPaise)}</strong>. At risk (90+ days late or chronic payers): {inr(forecast.data.atRiskPaise)}.</p>
          <p><small>Based on each customer's average delay on past invoices.</small></p>
          <div className="table-wrap"><table>
            <thead><tr><th>Week starting</th><th>Expected</th><th>Invoices</th></tr></thead>
            <tbody>{forecast.data.weeks.map((w: any) => <tr key={w.weekStart}><td>{day(w.weekStart)}</td><td>{inr(w.expectedPaise)}</td><td>{w.invoiceIds.length}</td></tr>)}</tbody>
          </table></div>
        </>
      )}

      <h2>Ageing by customer</h2>
      <ErrorText error={ageing.error} />
      {ageing.loading && !ageing.data ? <Loading /> : ageing.data && (
        <div className="table-wrap"><table>
          <thead><tr><th>Customer</th>{ageing.data.buckets.map((b: string) => <th key={b}>{LABELS[b] ?? b}</th>)}<th>Total</th></tr></thead>
          <tbody>
            {ageing.data.rows.map((r: any) => (
              <tr key={r.customer_id}>
                <td><Link href={`/customers/${r.customer_id}`}>{r.customer}</Link></td>
                {ageing.data.buckets.map((b: string) => <td key={b}>{r[b] ? inr(r[b]) : "—"}</td>)}
                <td><strong>{inr(r.total_paise)}</strong></td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
    </>
  );
}
