"use client";
import { Field, Form } from "./ui";

const FIELDS: [key: string, label: string, type?: string][] = [
  ["name", "Name"], ["contact_name", "Contact person"], ["email", "Email", "email"], ["phone", "Phone"],
  ["whatsapp", "WhatsApp number (if different)"], ["gstin", "GSTIN"], ["state_code", "State code (2 digits, if no GSTIN)"],
  ["city", "City"], ["payment_terms_days", "Payment terms in days (blank = your default)", "number"],
];

/** Create/edit form for a customer. Sends only filled fields; empty ones become null on edit. */
export function CustomerForm({ initial, submit, onSave }: { initial?: any; submit: string; onSave: (body: Record<string, unknown>) => Promise<unknown> }) {
  return (
    <Form submit={submit} onSubmit={async (f) => {
      const body: Record<string, unknown> = {};
      for (const [key] of FIELDS) {
        const v = String(f.get(key) ?? "").trim();
        if (key === "payment_terms_days") body[key] = v ? Number(v) : null;
        else if (v) body[key] = key === "gstin" ? v.toUpperCase() : v;
        else if (initial && key !== "name") body[key] = null;
      }
      body.notes = String(f.get("notes") ?? "").trim() || null;
      await onSave(body);
    }}>
      {FIELDS.map(([key, label, type]) => (
        <Field key={key} label={label}>
          <input name={key} type={type ?? "text"} required={key === "name"} defaultValue={initial?.[key] ?? ""} min={type === "number" ? 0 : undefined} />
        </Field>
      ))}
      <Field label="Notes"><textarea name="notes" rows={2} defaultValue={initial?.notes ?? ""} /></Field>
    </Form>
  );
}
