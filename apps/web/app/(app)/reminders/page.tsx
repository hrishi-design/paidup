"use client";
import Link from "next/link";
import { useState } from "react";
import { useOrg } from "@/components/org";
import { Action, ErrorText, Loading, Pager, Status, Tabs } from "@/components/ui";
import { api, qs } from "@/lib/api";
import { day, inr, when } from "@/lib/format";
import { useApi } from "@/lib/use-api";

const TABS = ["draft", "sent", "failed", "skipped", "all"];
const LIMIT = 50;

function Draft({ r, onDone }: { r: any; onDone: () => Promise<void> }) {
  const [subject, setSubject] = useState(r.subject ?? "");
  const [body, setBody] = useState(r.body);
  const [recipient, setRecipient] = useState(r.recipient ?? "");
  const [tone, setTone] = useState(r.tone);
  const [language, setLanguage] = useState("");
  const [instructions, setInstructions] = useState("");
  const [link, setLink] = useState<string>();
  const [note, setNote] = useState<string>();
  const dirty = subject !== (r.subject ?? "") || body !== r.body || recipient !== (r.recipient ?? "");

  return (
    <fieldset>
      <legend>
        <span className="row" style={{ margin: 0 }}>
          <span style={{ color: "var(--text)", fontSize: 15 }}>{r.customers?.name}</span>
          <span className={`pill ${r.tone === "final" ? "bad" : r.tone === "firm" ? "warn" : "good"}`}>{r.tone}</span>
          <span className="pill">{r.channel}</span>
          {r.ai_generated ? <span className="pill">written by AI</span> : null}
          <span className="spacer" />
          <span className="mono" style={{ fontSize: 13, color: "var(--text)" }}>{inr(r.invoices?.outstanding_paise)}</span>
        </span>
        <small><Link href={`/invoices/${r.invoice_id}`}>{r.invoices?.invoice_number}</Link> · due {day(r.invoices?.due_date)}{r.step === null ? " · sent by hand" : r.step < 0 ? ` · ${-r.step} days before due` : r.step === 0 ? " · due today" : ` · ${r.step} days after due`}</small>
      </legend>
      <label className="field"><span>To</span><input value={recipient} onChange={(e) => setRecipient(e.target.value)} /></label>
      {r.channel === "email" ? <label className="field" style={{ maxWidth: "none" }}><span>Subject</span><input value={subject} onChange={(e) => setSubject(e.target.value)} /></label> : null}
      <textarea aria-label="Message" value={body} onChange={(e) => setBody(e.target.value)} rows={8} />
      <div className="row" style={{ marginTop: 12 }}>
        {dirty ? <><Action run={async () => { await api(`/reminders/${r.id}`, { method: "PATCH", body: { subject: r.channel === "email" ? subject : null, body, recipient } }); setNote("Saved."); }}>Save edits</Action>{" "}</> : null}
        <Action variant="primary" disabled={dirty} confirm={`Send this ${r.channel} reminder to ${recipient || "(no recipient)"}?`} run={async () => {
          try {
            const res = await api(`/reminders/${r.id}/approve`, { method: "POST" });
            if (res.whatsapp_link) { setLink(res.whatsapp_link); window.open(res.whatsapp_link, "_blank"); setNote("Approved. WhatsApp opened with the message typed in: press send there."); }
            else { setNote(res.demo ? "Marked sent (demo: nothing was sent)." : "Sent."); await onDone(); }
          } catch (e) { setNote(`Failed: ${(e as Error).message}`); }
        }}>{r.channel === "email" ? "Approve & send" : "Approve & open WhatsApp"}</Action>{" "}
        <Action variant="ghost" run={async () => { await api(`/reminders/${r.id}/skip`, { method: "POST" }); await onDone(); }}>Skip</Action>
        {dirty ? <small> Save your edits before sending.</small> : null}
      </div>
      <details>
        <summary>Rewrite</summary>
        <div className="row">
          <label>Tone <select value={tone} onChange={(e) => setTone(e.target.value)}><option>friendly</option><option>firm</option><option>final</option></select></label>{" "}
          <label>Language <select value={language} onChange={(e) => setLanguage(e.target.value)}><option value="">Default</option><option value="en">English</option><option value="hi">Hindi</option></select></label>{" "}
          <label>Instruction for AI <input value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="e.g. mention the PO number" size={30} /></label>{" "}
          <Action run={async () => {
            const res = await api(`/reminders/${r.id}/regenerate`, { body: { tone, ...(language ? { language } : {}), ...(instructions ? { instructions } : {}) } });
            setSubject(res.subject ?? ""); setBody(res.body); setNote(res.ai_generated ? "Rewritten by AI. Check it before sending." : "Rebuilt from your template.");
          }}>Rewrite</Action>
        </div>
      </details>
      {link ? <p><a href={link} target="_blank" rel="noreferrer">Open WhatsApp again</a></p> : null}
      {note ? <p className="paid" style={{ fontSize: 13, marginTop: 8 }} aria-live="polite">{note}</p> : null}
    </fieldset>
  );
}

export default function RemindersPage() {
  const { org } = useOrg();
  const [tab, setTab] = useState("draft");
  const [offset, setOffset] = useState(0);
  const { data, error, loading, reload } = useApi(`/reminders${qs({ status: tab, limit: LIMIT, offset })}`);

  return (
    <>
      <h1>Reminders</h1>
      <p className="muted" style={{ maxWidth: 680 }}>PaidUp drafts reminders 3 days before the due date, on the day, and 7, 15 and 30 days after, then every 15 days. Nothing goes out until you approve it.
        {org.is_demo ? " Demo mode: sending only marks reminders as sent." : ""}</p>
      <div className="row" style={{ margin: "20px 0" }}>
        <Tabs tabs={TABS} value={tab} onChange={(t) => { setTab(t); setOffset(0); }} />
        <span className="spacer" />
        <Action run={async () => { const r = await api("/reminders/queue", { method: "POST" }); alert(`${r.queued} new draft(s).`); await reload(); }}>Draft due reminders now</Action>{" "}
        {tab === "draft" ? <Action confirm="Send ALL email drafts now? WhatsApp drafts are left for you to send one by one." run={async () => {
          const r = await api("/reminders/approve-all", { body: { channel: "email" } });
          alert(`Sent ${r.sent}, failed ${r.failed}.`); await reload();
        }}>Approve & send all email drafts</Action> : null}
      </div>
      <ErrorText error={error} />
      {loading && !data ? <Loading /> : data && (
        <>
          <p className="muted" style={{ fontSize: 12 }}>{data.total} reminder(s)</p>
          {tab === "draft"
            ? data.items.map((r: any) => <Draft key={r.id} r={r} onDone={reload} />)
            : (
              <div className="table-wrap"><table>
                <thead><tr><th>Invoice</th><th>Customer</th><th>Tone</th><th>Channel</th><th>To</th><th>Status</th><th>When</th></tr></thead>
                <tbody>{data.items.map((r: any) => (
                  <tr key={r.id}>
                    <td><Link href={`/invoices/${r.invoice_id}`}>{r.invoices?.invoice_number}</Link></td><td>{r.customers?.name}</td>
                    <td>{r.tone}</td><td>{r.channel}</td><td>{r.recipient}</td><td><Status value={r.status} />{r.error ? <small> {r.error}</small> : null}{r.status === "failed" ? <> <Action run={async () => { try { await api(`/reminders/${r.id}/approve`, { method: "POST" }); } finally { await reload(); } }}>Retry</Action></> : null}</td>
                    <td>{when(r.sent_at ?? r.created_at)}</td>
                  </tr>
                ))}</tbody>
              </table></div>
            )}
          <Pager total={data.total} offset={offset} limit={LIMIT} onChange={setOffset} />
        </>
      )}
    </>
  );
}
