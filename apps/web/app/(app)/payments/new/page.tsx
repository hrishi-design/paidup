"use client";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useState } from "react";
import { AllocationEditor, type Allocation } from "@/components/allocation-editor";
import { Field, Form, Loading } from "@/components/ui";
import { api, qs } from "@/lib/api";
import { todayIso, toPaise } from "@/lib/format";
import { useApi } from "@/lib/use-api";

function NewPayment() {
  const router = useRouter();
  const params = useSearchParams();
  const customers = useApi(`/customers${qs({ sort: "name", limit: 200 })}`);
  const [customerId, setCustomerId] = useState(params.get("customer") ?? "");
  const [cash, setCash] = useState("");
  const [allocations, setAllocations] = useState<Allocation[]>([]);
  const onChange = useCallback((a: Allocation[]) => setAllocations(a), []);

  return (
    <>
      <h1>Record a payment</h1>
      <Form submit="Record payment" onSubmit={async (f) => {
        if (!allocations.length) throw new Error("Apply the payment to at least one invoice.");
        await api("/payments", { body: {
          customer_id: customerId, amount_paise: toPaise(cash), received_on: f.get("received_on"), method: f.get("method"),
          reference: f.get("reference") || null, notes: f.get("notes") || null, allocations,
        } });
        router.push(`/customers/${customerId}`);
      }}>
        <Field label="Customer">
          {customers.loading ? <Loading /> : (
            <select required value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
              <option value="" disabled>Choose…</option>
              {customers.data?.items.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          )}
        </Field>
        <Field label="Amount received in the bank (₹)"><input inputMode="decimal" required value={cash} onChange={(e) => setCash(e.target.value)} /></Field>
        <Field label="Date"><input name="received_on" type="date" required defaultValue={todayIso()} /></Field>
        <Field label="Method"><select name="method" defaultValue="neft">{["upi", "neft", "rtgs", "imps", "cheque", "cash", "other"].map((m) => <option key={m}>{m}</option>)}</select></Field>
        <Field label="Reference (UTR / cheque no.)"><input name="reference" /></Field>
        <Field label="Notes"><input name="notes" /></Field>
        {customerId ? <AllocationEditor key={customerId} customerId={customerId} cashPaise={cash ? toPaise(cash) : 0} onChange={onChange} /> : null}
      </Form>
    </>
  );
}

export default function NewPaymentPage() {
  return <Suspense fallback={<Loading />}><NewPayment /></Suspense>;
}
