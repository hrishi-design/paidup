"use client";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { ErrorText, Field, Form, Loading } from "@/components/ui";
import { api, qs } from "@/lib/api";
import { rupees, todayIso, toPaise } from "@/lib/format";
import { useApi } from "@/lib/use-api";

type Draft = { invoice_number?: string | null; issue_date?: string | null; due_date?: string | null; taxable_paise?: number | null; total_paise?: number | null; customer_id?: string | null; customer?: { name?: string | null; gstin?: string | null; email?: string | null; phone?: string | null } | null };

function NewInvoice() {
  const router = useRouter();
  const params = useSearchParams();
  const customers = useApi(`/customers${qs({ sort: "name", limit: 200 })}`);
  const [draft, setDraft] = useState<Draft>({ customer_id: params.get("customer") });
  const [pdf, setPdf] = useState<{ path: string; warnings: string[] } | null>(null);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfError, setPdfError] = useState<string>();
  const [newCustomer, setNewCustomer] = useState(false);
  const [taxMode, setTaxMode] = useState<"rate" | "total">("rate");
  const [formKey, setFormKey] = useState(0); // remount the form when a PDF fills it

  async function readPdf(file: File) {
    setPdfBusy(true); setPdfError(undefined);
    try {
      const form = new FormData(); form.set("file", file);
      const r = await api("/invoices/extract", { form });
      setDraft(r.suggested);
      setPdf({ path: r.pdf_path, warnings: r.warnings });
      setNewCustomer(!r.suggested.customer_id);
      if (r.suggested.total_paise) setTaxMode("total");
      setFormKey((k) => k + 1);
    } catch (e) { setPdfError((e as Error).message); } finally { setPdfBusy(false); }
  }

  return (
    <>
      <h1>New invoice</h1>
      <fieldset>
        <legend>Fill from a PDF (needs AI turned on in Settings)</legend>
        <input type="file" accept="application/pdf" disabled={pdfBusy} onChange={(e) => e.target.files?.[0] && readPdf(e.target.files[0])} />
        {pdfBusy ? " Reading…" : null}
        <ErrorText error={pdfError} />
        {pdf ? <p>Filled from the PDF. Check every field before saving.{pdf.warnings.map((w) => <><br />⚠ {w}</>)}</p> : null}
      </fieldset>

      <Form key={formKey} submit="Save invoice" onSubmit={async (f) => {
        const body: Record<string, unknown> = {
          invoice_number: f.get("invoice_number"), issue_date: f.get("issue_date"),
          ...(f.get("due_date") ? { due_date: f.get("due_date") } : {}),
          taxable_paise: toPaise(String(f.get("taxable"))),
          ...(taxMode === "rate" ? { gst_rate: Number(f.get("gst_rate")) } : { total_paise: toPaise(String(f.get("total"))) }),
          notes: f.get("notes") || null,
          ...(pdf ? { pdf_path: pdf.path } : {}),
        };
        if (newCustomer) {
          body.customer = Object.fromEntries(["name", "gstin", "email", "phone", "state_code"].map((k) => [k, String(f.get(`c_${k}`) || "").trim() || null]).filter(([k, v]) => k === "name" || v));
        } else body.customer_id = f.get("customer_id");
        const inv = await api("/invoices", { body });
        router.push(`/invoices/${inv.id}`);
      }}>
        <fieldset>
          <legend>Customer</legend>
          <label><input type="radio" checked={!newCustomer} onChange={() => setNewCustomer(false)} /> Existing</label>{" "}
          <label><input type="radio" checked={newCustomer} onChange={() => setNewCustomer(true)} /> New customer</label>
          {newCustomer ? (
            <>
              <Field label="Name"><input name="c_name" required defaultValue={draft.customer?.name ?? ""} /></Field>
              <Field label="GSTIN"><input name="c_gstin" defaultValue={draft.customer?.gstin ?? ""} /></Field>
              <Field label="State code (if no GSTIN)"><input name="c_state_code" pattern="\d{2}" maxLength={2} /></Field>
              <Field label="Email"><input name="c_email" type="email" defaultValue={draft.customer?.email ?? ""} /></Field>
              <Field label="Phone / WhatsApp"><input name="c_phone" defaultValue={draft.customer?.phone ?? ""} /></Field>
            </>
          ) : customers.loading ? <Loading /> : (
            <Field label="Customer">
              <select name="customer_id" required defaultValue={draft.customer_id ?? ""}>
                <option value="" disabled>Choose…</option>
                {customers.data?.items.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
          )}
        </fieldset>
        <Field label="Invoice number"><input name="invoice_number" required defaultValue={draft.invoice_number ?? ""} /></Field>
        <Field label="Invoice date"><input name="issue_date" type="date" required defaultValue={draft.issue_date ?? todayIso()} /></Field>
        <Field label="Due date (blank = customer's payment terms)"><input name="due_date" type="date" defaultValue={draft.due_date ?? ""} /></Field>
        <Field label="Taxable value (₹, before GST)"><input name="taxable" inputMode="decimal" required defaultValue={draft.taxable_paise != null ? rupees(draft.taxable_paise) : ""} /></Field>
        <p>
          <label><input type="radio" checked={taxMode === "rate"} onChange={() => setTaxMode("rate")} /> GST rate</label>{" "}
          <label><input type="radio" checked={taxMode === "total"} onChange={() => setTaxMode("total")} /> Invoice total</label>
        </p>
        {taxMode === "rate"
          ? <Field label="GST rate"><select name="gst_rate" defaultValue="18">{[0, 5, 12, 18, 28].map((r) => <option key={r} value={r}>{r}%</option>)}</select></Field>
          : <Field label="Invoice total incl. GST (₹)"><input name="total" inputMode="decimal" required defaultValue={draft.total_paise != null ? rupees(draft.total_paise) : ""} /></Field>}
        <Field label="Notes"><textarea name="notes" rows={2} /></Field>
      </Form>
    </>
  );
}

export default function NewInvoicePage() {
  return <Suspense fallback={<Loading />}><NewInvoice /></Suspense>;
}
