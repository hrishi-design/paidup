"use client";
import { useState } from "react";
import { useOrg } from "@/components/org";
import { Action, ErrorText, Field, Form, Loading } from "@/components/ui";
import { api } from "@/lib/api";
import { when } from "@/lib/format";
import { useApi } from "@/lib/use-api";

function Company({ org, reload }: { org: any; reload: () => Promise<void> }) {
  const [saved, setSaved] = useState(false);
  const text = (k: string) => { return (f: FormData) => { const v = String(f.get(k) ?? "").trim(); return v || null; }; };
  return (
    <Form submit="Save company details" onSubmit={async (f) => {
      setSaved(false);
      await api("/org", { method: "PATCH", body: {
        name: String(f.get("name")).trim(), legal_name: text("legal_name")(f), gstin: text("gstin")(f)?.toUpperCase() ?? null,
        state_code: text("state_code")(f), address: text("address")(f), udyam_number: text("udyam_number")(f)?.toUpperCase() ?? null,
        enterprise_category: f.get("enterprise_category"), payment_details: text("payment_details")(f),
        email_from_name: text("email_from_name")(f), reply_to_email: text("reply_to_email")(f),
        default_payment_terms_days: Number(f.get("default_payment_terms_days")),
      } });
      await reload(); setSaved(true);
    }}>
      <Field label="Business name"><input name="name" required defaultValue={org.name} /></Field>
      <Field label="Legal name"><input name="legal_name" defaultValue={org.legal_name ?? ""} /></Field>
      <Field label="GSTIN"><input name="gstin" defaultValue={org.gstin ?? ""} /></Field>
      <Field label="State code"><input name="state_code" pattern="\d{2}" defaultValue={org.state_code ?? ""} /></Field>
      <Field label="Address"><textarea name="address" rows={2} defaultValue={org.address ?? ""} /></Field>
      <Field label="Udyam registration number (needed to claim MSME interest)"><input name="udyam_number" placeholder="UDYAM-MH-00-0000000" defaultValue={org.udyam_number ?? ""} /></Field>
      <Field label="Enterprise category">
        <select name="enterprise_category" defaultValue={org.enterprise_category}>
          <option value="micro">Micro</option><option value="small">Small</option><option value="medium">Medium</option><option value="none">Not an MSME</option>
        </select>
      </Field>
      <Field label="Payment details shown in reminders (bank account, UPI ID)"><textarea name="payment_details" rows={2} defaultValue={org.payment_details ?? ""} /></Field>
      <Field label="Email sender name"><input name="email_from_name" defaultValue={org.email_from_name ?? ""} /></Field>
      <Field label="Replies go to (email)"><input name="reply_to_email" type="email" defaultValue={org.reply_to_email ?? ""} /></Field>
      <Field label="Default payment terms (days)"><input name="default_payment_terms_days" type="number" min={0} max={365} defaultValue={org.default_payment_terms_days} /></Field>
      {saved ? <p>Saved.</p> : null}
    </Form>
  );
}

function ReminderRules({ org, reload }: { org: any; reload: () => Promise<void> }) {
  const [saved, setSaved] = useState(false);
  return (
    <Form submit="Save reminder rules" onSubmit={async (f) => {
      setSaved(false);
      const schedule = String(f.get("schedule")).split(",").map((s) => Number(s.trim())).filter((n) => Number.isFinite(n));
      const channels = ["email", "whatsapp"].filter((c) => f.get(`ch_${c}`));
      await api("/org", { method: "PATCH", body: {
        reminder_schedule: schedule, reminder_channels: channels, reminder_language: f.get("language"),
        rbi_bank_rate: Number(f.get("rbi_bank_rate")), ai_enabled: Boolean(f.get("ai_enabled")),
      } });
      await reload(); setSaved(true);
    }}>
      <Field label="Schedule: days relative to the due date (negative = before), comma separated"><input name="schedule" defaultValue={org.reminder_schedule.join(", ")} /></Field>
      <p>After the last step, reminders repeat every 15 days. Tone: friendly up to 7 days late, firm up to 15, final after that.</p>
      <p>Channels:{" "}
        <label><input type="checkbox" name="ch_email" defaultChecked={org.reminder_channels.includes("email")} /> Email</label>{" "}
        <label><input type="checkbox" name="ch_whatsapp" defaultChecked={org.reminder_channels.includes("whatsapp")} /> WhatsApp</label></p>
      <Field label="Language"><select name="language" defaultValue={org.reminder_language}><option value="en">English</option><option value="hi">Hindi</option></select></Field>
      <Field label="RBI bank rate % (used for MSME interest)"><input name="rbi_bank_rate" type="number" step="0.01" min={0} max={30} defaultValue={org.rbi_bank_rate} /></Field>
      <p><label><input type="checkbox" name="ai_enabled" defaultChecked={org.ai_enabled} /> Use AI to read PDF invoices and rewrite reminders (only that document or message is sent to the AI)</label></p>
      {saved ? <p>Saved.</p> : null}
    </Form>
  );
}

function Templates() {
  const { data, error, loading, reload } = useApi("/templates");
  if (loading && !data) return <Loading />;
  return (
    <>
      <ErrorText error={error} />
      <p>Placeholders: {"{{customer_name}} {{contact_name}} {{invoice_number}} {{amount}} {{due_date}} {{days_overdue}} {{company_name}} {{payment_details}} {{interest_line}}"}. Lines whose placeholders are empty are dropped.</p>
      {data?.map((t: any) => (
        <details key={`${t.tone}-${t.channel}-${t.language}`}>
          <summary>{t.tone} · {t.channel} · {t.language === "hi" ? "Hindi" : "English"}{t.customised ? " (customised)" : ""}</summary>
          <Form submit="Save template" onSubmit={async (f) => {
            await api("/templates", { method: "PUT", body: { tone: t.tone, channel: t.channel, language: t.language, subject: t.channel === "email" ? f.get("subject") : null, body: f.get("body") } });
            await reload();
          }}>
            {t.channel === "email" ? <Field label="Subject"><input name="subject" size={70} defaultValue={t.subject ?? ""} /></Field> : null}
            <Field label="Message"><textarea name="body" rows={10} cols={90} defaultValue={t.body} /></Field>
          </Form>
          {t.customised ? <Action confirm="Reset to the default text?" run={async () => { await api(`/templates?tone=${t.tone}&channel=${t.channel}&language=${t.language}`, { method: "DELETE" }); await reload(); }}>Reset to default</Action> : null}
        </details>
      ))}
    </>
  );
}

function Team() {
  const { data, error, reload } = useApi("/members");
  return (
    <>
      <ErrorText error={error} />
      <ul>{data?.map((m: any) => (
        <li key={m.user_id}>{m.email ?? m.user_id} · {m.role}{" "}
          {m.role !== "owner" ? <Action confirm={`Remove ${m.email}?`} run={async () => { await api(`/members/${m.user_id}`, { method: "DELETE" }); await reload(); }}>Remove</Action> : null}</li>
      ))}</ul>
      <Form submit="Invite" onSubmit={async (f) => { await api("/members", { body: { email: f.get("email"), role: f.get("role") } }); await reload(); }}>
        <input name="email" type="email" required placeholder="colleague@company.in" />{" "}
        <select name="role" defaultValue="member"><option value="member">Member</option><option value="admin">Admin</option></select>
      </Form>
    </>
  );
}

function ApiKeys() {
  const { data, error, reload } = useApi("/api-keys");
  const [created, setCreated] = useState<string>();
  return (
    <>
      <p>For the MCP server (use PaidUp from Claude) and your own scripts. A key can read and change everything in this business.</p>
      <ErrorText error={error} />
      <ul>{data?.map((k: any) => (
        <li key={k.id}>{k.name} · {k.prefix}… · created {when(k.created_at)} · last used {when(k.last_used_at)}{" "}
          {k.revoked_at ? `· revoked ${when(k.revoked_at)}` : <Action confirm={`Revoke "${k.name}"? Anything using it stops working.`} run={async () => { await api(`/api-keys/${k.id}`, { method: "DELETE" }); await reload(); }}>Revoke</Action>}</li>
      ))}</ul>
      <Form submit="Create key" onSubmit={async (f) => { const r = await api("/api-keys", { body: { name: f.get("name") } }); setCreated(r.key); await reload(); }}>
        <input name="name" required placeholder="e.g. Claude Desktop" maxLength={60} />
      </Form>
      {created ? <p>New key (copy it now, it won't be shown again): <code>{created}</code> <button type="button" onClick={() => navigator.clipboard.writeText(created)}>Copy</button></p> : null}
    </>
  );
}

export default function SettingsPage() {
  const { org: current } = useOrg();
  const { data: org, error, loading, reload } = useApi("/org");
  const admin = ["owner", "admin"].includes(current.role);
  if (loading && !org) return <Loading />;
  if (error) return <ErrorText error={error} />;
  return (
    <>
      <h1>Settings</h1>
      <p><a href="#company">Company</a> | <a href="#reminders">Reminder rules</a> | <a href="#templates">Message templates</a> | <a href="#team">Team</a> | <a href="#api">API keys</a></p>
      <h2 id="company">Company</h2><Company org={org} reload={reload} />
      <h2 id="reminders">Reminder rules</h2><ReminderRules org={org} reload={reload} />
      <h2 id="templates">Message templates</h2><Templates />
      <h2 id="team">Team</h2>{admin ? <Team /> : <p>Only owners and admins can manage the team.</p>}
      <h2 id="api">API keys</h2>{admin ? <ApiKeys /> : <p>Only owners and admins can manage API keys.</p>}
    </>
  );
}
