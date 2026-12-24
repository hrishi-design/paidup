"use client";
import Link from "next/link";
import { Action, ErrorText, Loading } from "@/components/ui";
import { api } from "@/lib/api";
import { count, day, days, inr } from "@/lib/format";
import { useApi } from "@/lib/use-api";

const BUCKETS: [string, string, string][] = [
  ["current", "Not yet due", "#3ddc97"], ["1-30", "1–30 days late", "#2a9d6f"], ["31-60", "31–60 days", "#e5c15a"],
  ["61-90", "61–90 days", "#f0975c"], ["90+", "90+ days", "#ff6b57"],
];

export default function DashboardPage() {
  const { data: d, error, loading, reload } = useApi("/dashboard");
  if (loading && !d) return <Loading />;
  if (error) return <ErrorText error={error} />;
  if (!d) return null;
  const total = BUCKETS.reduce((s, [k]) => s + Number(d.ageing?.[k]?.amount_paise ?? 0), 0) || 1;

  return (
    <>
      <p className="muted" style={{ margin: 0 }}>As of {day(new Date().toISOString())}</p>
      <div className="hero-figure">{inr(d.total_outstanding_paise)} <span>still owed to you.</span></div>
      <p className="muted">Across {d.open_invoices} open invoices. {d.dso_days != null ? <>Customers take {days(d.dso_days)} to pay on average.</> : null}</p>

      <div className="tiles dash-tiles" style={{ marginTop: 24 }}>
        <Link className="tile" href="/invoices?status=overdue">
          <div className="label">Overdue</div><div className="value late">{inr(d.total_overdue_paise)}</div><div className="sub">{count(d.overdue_invoices, "invoice")}</div>
        </Link>
        <Link className="tile" href="/payments">
          <div className="label">Collected this month</div><div className="value paid">{inr(d.collected_this_month_paise)}</div><div className="sub">Last 30 days {inr(d.collected_last_30_days_paise)}</div>
        </Link>
        <Link className="tile" href="/reports">
          <div className="label">Expected next {d.forecast?.horizonDays ?? 30} days</div><div className="value">{inr(d.forecast?.expectedPaise)}</div><div className="sub">At risk {inr(d.forecast?.atRiskPaise)}</div>
        </Link>
        <Link className="tile" href="/invoices?status=disputed">
          <div className="label">Disputed</div><div className="value">{inr(d.disputed_paise)}</div><div className="sub">On hold, no reminders</div>
        </Link>
      </div>

      <div className="dash-grid">
        <div>
          <h2>How late is the money</h2>
          <div className="ageing" role="img" aria-label="Outstanding amount split by how late it is">
            {BUCKETS.map(([k, label, color]) => {
              const amt = Number(d.ageing?.[k]?.amount_paise ?? 0);
              return amt ? <Link key={k} href={`/invoices?status=open&bucket=${encodeURIComponent(k)}`} title={`${label}: ${inr(amt)}`} style={{ flex: amt / total, background: color }} /> : null;
            })}
          </div>
          <div className="legend">
            {BUCKETS.map(([k, label, color]) => (
              <Link key={k} href={`/invoices?status=open&bucket=${encodeURIComponent(k)}`}>
                <span className="k"><i style={{ background: color }} />{label}</span>
                <span className="v">{inr(d.ageing?.[k]?.amount_paise)}</span>
                <small>{count(d.ageing?.[k]?.count ?? 0, "invoice")}</small>
              </Link>
            ))}
          </div>

          <h2>Who owes the most</h2>
          <div className="table-wrap"><table>
            <thead><tr><th>Customer</th><th>Outstanding</th><th>Overdue</th><th>Oldest</th></tr></thead>
            <tbody>
              {(d.top_debtors ?? []).map((t: any) => (
                <tr key={t.customer_id}>
                  <td><Link href={`/customers/${t.customer_id}`}>{t.name}</Link></td>
                  <td>{inr(t.outstanding_paise)}</td>
                  <td className={Number(t.overdue_paise) ? "late" : ""}>{inr(t.overdue_paise)}</td>
                  <td className="muted">{t.oldest_days_overdue ? `${days(t.oldest_days_overdue)} late` : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </div>

        <div>
          <h2>To do</h2>
          <div className="todo">
            <Link href="/reminders"><span className="n">{d.reminders_awaiting_approval}</span><span>Reminders waiting for your OK</span><span className="go">→</span></Link>
            <Link href="/bank"><span className="n">{d.unmatched_bank_credits}</span><span>Bank credits to match</span><span className="go">→</span></Link>
          </div>
          <div style={{ marginTop: 14 }}>
            <Action run={async () => { const r = await api("/reminders/queue", { method: "POST" }); alert(`${r.queued} new reminder draft(s).`); await reload(); }}>
              Draft today's reminders
            </Action>
          </div>
        </div>
      </div>
    </>
  );
}
