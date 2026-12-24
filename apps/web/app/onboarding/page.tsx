"use client";
import { useRouter } from "next/navigation";
import { Logo } from "@/components/logo";
import { Field, Form } from "@/components/ui";
import { api, setCurrentOrg } from "@/lib/api";

export default function OnboardingPage() {
  const router = useRouter();
  return (
    <main className="content" style={{ maxWidth: 560, margin: "0 auto", paddingTop: 48 }}>
      <Logo />
      <h1 style={{ marginTop: 40 }}>Set up your business</h1>
      <p className="muted">You can change all of this later in Settings.</p>
      <div className="card">
      <Form submit="Create" onSubmit={async (f) => {
        const gstin = String(f.get("gstin") || "").trim();
        const state = String(f.get("state_code") || "").trim();
        const { id } = await api("/orgs", { body: { name: f.get("name"), ...(gstin ? { gstin } : {}), ...(state ? { state_code: state } : {}) } });
        setCurrentOrg(id);
        router.push("/settings");
      }}>
        <Field label="Business name"><input name="name" required maxLength={120} /></Field>
        <Field label="GSTIN (optional)"><input name="gstin" maxLength={15} placeholder="27ABCDE1234F1Z5" /></Field>
        <Field label="State code (optional, 2 digits, e.g. 27 for Maharashtra)"><input name="state_code" pattern="\d{2}" maxLength={2} /></Field>
      </Form>
      </div>
    </main>
  );
}
