"use client";
import Link from "next/link";
import { useState } from "react";
import { Action, ErrorText } from "@/components/ui";
import { api } from "@/lib/api";
import { day, inr } from "@/lib/format";

export default function ImportPage() {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<any>(null);
  const [result, setResult] = useState<any>(null);
  const [error, setError] = useState<string>();

  const send = async (dryRun: boolean) => {
    const form = new FormData();
    form.set("file", file!);
    if (dryRun) form.set("dry_run", "true");
    return api(`/invoices/import${dryRun ? "?dry_run=true" : ""}`, { form });
  };

  return (
    <>
      <h1>Import invoices from CSV</h1>
      <p>Export your sales register or outstanding report from Tally, Zoho Books or Excel as CSV. Common column names are recognised automatically.
        {" "}<a href="/templates/invoices-template.csv" download>Download a template</a>.</p>
      <p><input type="file" accept=".csv,text/csv" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setPreview(null); setResult(null); }} />{" "}
        <Action disabled={!file} run={async () => { setError(undefined); setPreview(await send(true)); }}>Preview</Action></p>
      <ErrorText error={error} />

      {preview && !result ? (
        <>
          <h2>Preview</h2>
          <p>{preview.to_create.length} new invoice(s), {preview.duplicates.length} already in PaidUp (skipped), {preview.errors.length} row error(s).</p>
          {preview.unmapped_columns?.length ? <p>Ignored columns: {preview.unmapped_columns.join(", ")}</p> : null}
          {preview.errors.length ? <ul>{preview.errors.map((e: any, n: number) => <li key={n}>Row {e.row}: {e.message}</li>)}</ul> : null}
          <div className="table-wrap"><table>
            <thead><tr><th>Invoice</th><th>Customer</th><th>Date</th><th>Due</th><th>Total</th><th>Already paid</th></tr></thead>
            <tbody>{preview.to_create.slice(0, 200).map((i: any) => (
              <tr key={i.invoiceNumber}><td>{i.invoiceNumber}</td><td>{i.customerName}</td><td>{day(i.issueDate)}</td><td>{day(i.dueDate)}</td><td>{inr(i.totalPaise)}</td><td>{inr(i.amountPaidPaise)}</td></tr>
            ))}</tbody>
          </table></div>
          <p><Action disabled={!preview.to_create.length} run={async () => setResult(await send(false))}>Import {preview.to_create.length} invoice(s)</Action></p>
        </>
      ) : null}

      {result ? (
        <>
          <h2>Done</h2>
          <p>Created {result.created} invoice(s){result.customers_created.length ? ` and ${result.customers_created.length} new customer(s): ${result.customers_created.join(", ")}` : ""}.</p>
          {result.errors.length ? <ul>{result.errors.map((e: any, n: number) => <li key={n}>{e.message}</li>)}</ul> : null}
          <p><Link href="/invoices">Go to invoices</Link></p>
        </>
      ) : null}
    </>
  );
}
