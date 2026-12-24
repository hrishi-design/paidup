"use client";
import Link from "next/link";
import { useState } from "react";
import { useOrg } from "@/components/org";
import { Action, ErrorText, Loading, Pager } from "@/components/ui";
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
        <Link href={`/invoices/${r.invoice_id}`}>{r.invoices?.invoice_number}</Link> · {r.customers?.name} · {inr(r.invoices?.outstanding_paise)} · due {day(r.invoices?.due_date)}
        {" · "}<strong>{r.tone}</strong> {r.channel}{r.ai_generated ? " · written by AI" : ""}{r.step === null ? " · manual" : ` · step ${r.step}`}
      </legend>
      <p><label>To <input value={recipient} onChange={(e) => setRecipient(e.target.value)} size={40} /></label></p>
      {r.channel === "email" ? <p><label>Subject <input value={subject} onChange={(e) => setSubject(e.target.value)} size={70} /></label></p> : null}
      <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={10} cols={90} />
      <p>
        {dirty ? <><Action run={async () => { await api(`/reminders/${r.id}`, { method: "PATCH", body: { subject: r.channel === "email" ? subject : null, body, recipient } }); setNote("Saved."); }}>Save edits</Action>{" "}</> : null}
        <Action disabled={dirty} confirm={`Send this ${r.channel} reminder to ${recipient || "(no recipient)"}?`} run={async () => {
          try {
            const res = await api(`/reminders/${r.id}/approve`, { method: "POST" });
            if (res.whatsapp_link) { setLink(res.whatsapp_link); window.open(res.whatsapp_link, "_blank"); setNote("Approved. WhatsApp opened with the message typed in: press send there."); }
            else { setNote(res.demo ? "Marked sent (demo: nothing was sent)." : "Sent."); await onDone(); }
          } catch (e) { setNote(`Failed: ${(e as Error).message}`); }
        }}>{r.channel === "email" ? "Approve & send" : "Approve & open WhatsApp"}</Action>{" "}
        <Action run={async () => { await api(`/reminders/${r.id}/skip`, { method: "POST" }); await onDone(); }}>Skip</Action>
        {dirty ? <small> Save your edits before sending.</small> : null}
      </p>
      <details>
        <summary>Rewrite</summary>
        <p>
          <label>Tone <select value={tone} onChange={(e) => setTone(e.target.value)}><option>friendly</option><option>firm</option><option>final</option></select></label>{" "}
          <label>Language <select value={language} onChange={(e) => setLanguage(e.target.value)}><option value="">Default</option><option value="en">English</option><option value="hi">Hindi</option></select></label>{" "}
          <label>Instruction for AI <input value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="e.g. mention the PO number" size={30} /></label>{" "}
          <Action run={async () => {
            const res = await api(`/reminders/${r.id}/regenerate`, { body: { tone, ...(language ? { language } : {}), ...(instructions ? { instructions } : {}) } });
            setSubject(res.subject ?? ""); setBody(res.body); setNote(res.ai_generated ? "Rewritten by AI. Check it before sending." : "Rebuilt from your template.");
          }}>Rewrite</Action>
        </p>
      </details>
      {link ? <p><a href={link} target="_blank" rel="noreferrer">Open WhatsApp again</a></p> : null}
      {note ? <p>{note}</p> : null}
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
      <p>PaidUp drafts reminders 3 days before the due date, on the day, and 7, 15 and 30 days after, then every 15 days. Nothing goes out until you approve it.
        {org.is_demo ? " Demo mode: sending only marks reminders as sent." : ""}</p>
      <p>{TABS.map((t) => <span key={t}>{t === tab ? <strong>{t}</strong> : <button type="button" onClick={() => { setTab(t); setOffset(0); }}>{t}</button>}{" "}</span>)}</p>
      <p>
        <Action run={async () => { const r = await api("/reminders/queue", { method: "POST" }); alert(`${r.queued} new draft(s).`); await reload(); }}>Draft due reminders now</Action>{" "}
        {tab === "draft" ? <Action confirm="Send ALL email drafts now? WhatsApp drafts are left for you to send one by one." run={async () => {
          const r = await api("/reminders/approve-all", { body: { channel: "email" } });
          alert(`Sent ${r.sent}, failed ${r.failed}.`); await reload();
        }}>Approve & send all email drafts</Action> : null}
      </p>
      <ErrorText error={error} />
      {loading && !data ? <Loading /> : data && (
        <>
          <p>{data.total} reminder(s)</p>
          {tab === "draft"
            ? data.items.map((r: any) => <Draft key={r.id} r={r} onDone={reload} />)
            : (
              <table border={1} cellPadding={4}>
                <thead><tr><th>Invoice</th><th>Customer</th><th>Tone</th><th>Channel</th><th>To</th><th>Status</th><th>When</th></tr></thead>
                <tbody>{data.items.map((r: any) => (
                  <tr key={r.id}>
                    <td><Link href={`/invoices/${r.invoice_id}`}>{r.invoices?.invoice_number}</Link></td><td>{r.customers?.name}</td>
                    <td>{r.tone}</td><td>{r.channel}</td><td>{r.recipient}</td><td>{r.status}{r.error ? `: ${r.error}` : ""}{r.status === "failed" ? <> <Action run={async () => { try { await api(`/reminders/${r.id}/approve`, { method: "POST" }); } finally { await reload(); } }}>Retry</Action></> : null}</td>
                    <td>{when(r.sent_at ?? r.created_at)}</td>
                  </tr>
                ))}</tbody>
              </table>
            )}
          <Pager total={data.total} offset={offset} limit={LIMIT} onChange={setOffset} />
        </>
      )}
    </>
  );
}
