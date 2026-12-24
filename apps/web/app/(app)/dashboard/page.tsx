"use client";
import Link from "next/link";
import { Action, ErrorText, Loading } from "@/components/ui";
import { api } from "@/lib/api";
import { day, inr, days } from "@/lib/format";
import { useApi } from "@/lib/use-api";

const BUCKETS: [string, string][] = [["current", "Not yet due"], ["1-30", "1–30 days"], ["31-60", "31–60 days"], ["61-90", "61–90 days"], ["90+", "90+ days"]];

export default function DashboardPage() {
  const { data: d, error, loading, reload } = useApi("/dashboard");
  if (loading && !d) return <Loading />;
  if (error) return <ErrorText error={error} />;
  if (!d) return null;

  return (
    <>
      <h1>Dashboard</h1>
      <dl>
        <dt>Outstanding</dt><dd>{inr(d.total_outstanding_paise)} across {d.open_invoices} invoices</dd>
        <dt>Overdue</dt><dd><Link href="/invoices?status=overdue">{inr(d.total_overdue_paise)} across {d.overdue_invoices} invoices</Link></dd>
        <dt>Disputed</dt><dd><Link href="/invoices?status=disputed">{inr(d.disputed_paise)}</Link></dd>
        <dt>Days sales outstanding (DSO)</dt><dd>{d.dso_days ?? "—"} days</dd>
        <dt>Collected this month</dt><dd>{inr(d.collected_this_month_paise)} (last 30 days: {inr(d.collected_last_30_days_paise)})</dd>
        <dt>Expected in the next {d.forecast?.horizonDays ?? 30} days</dt><dd><Link href="/reports">{inr(d.forecast?.expectedPaise)}</Link> (at risk: {inr(d.forecast?.atRiskPaise)})</dd>
      </dl>

      <h2>To do</h2>
      <ul>
        <li><Link href="/reminders">{d.reminders_awaiting_approval} reminder(s) waiting for your approval</Link></li>
        <li><Link href="/bank">{d.unmatched_bank_credits} bank credit(s) to match</Link></li>
      </ul>
      <p>
        <Action run={async () => { const r = await api("/reminders/queue", { method: "POST" }); alert(`${r.queued} new reminder draft(s).`); await reload(); }}>
          Draft today's reminders now
        </Action>
      </p>

      <h2>Ageing</h2>
      <table border={1} cellPadding={4}>
        <thead><tr><th>Bucket</th><th>Invoices</th><th>Amount</th></tr></thead>
        <tbody>
          {BUCKETS.map(([key, label]) => (
            <tr key={key}>
              <td><Link href={`/invoices?status=open&bucket=${encodeURIComponent(key)}`}>{label}</Link></td>
              <td>{d.ageing?.[key]?.count ?? 0}</td>
              <td>{inr(d.ageing?.[key]?.amount_paise)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2>Top debtors</h2>
      <table border={1} cellPadding={4}>
        <thead><tr><th>Customer</th><th>Outstanding</th><th>Overdue</th><th>Oldest overdue</th></tr></thead>
        <tbody>
          {(d.top_debtors ?? []).map((t: any) => (
            <tr key={t.customer_id}>
              <td><Link href={`/customers/${t.customer_id}`}>{t.name}</Link></td>
              <td>{inr(t.outstanding_paise)}</td>
              <td>{inr(t.overdue_paise)}</td>
              <td>{t.oldest_days_overdue ? days(t.oldest_days_overdue) : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p><small>As of {day(new Date().toISOString())}</small></p>
    </>
  );
}
