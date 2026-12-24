"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { InvoiceTape } from "@/components/invoice-tape";
import { Intro } from "@/components/intro";
import { Logo } from "@/components/logo";
import { EmailCodeSignIn, OAuthButtons, PhoneSignIn, useEnabledMethods } from "@/components/sign-in-methods";
import { Field, Form, Tabs } from "@/components/ui";
import { api, setCurrentOrg } from "@/lib/api";
import { supabase } from "@/lib/supabase-browser";

const DEMO = { email: "demo@paidup.example", password: "paidup-demo-2026" };

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [note, setNote] = useState<string>();
  const [method, setMethod] = useState("password");
  const enabled = useEnabledMethods();

  async function afterSignIn() {
    const me = await api("/me");
    if (!me.organizations.length) return router.push("/onboarding");
    setCurrentOrg(me.organizations[0].id);
    router.push("/dashboard");
  }

  async function signIn(email: string, password: string) {
    const { error } = await supabase().auth.signInWithPassword({ email, password });
    if (error) throw error;
    await afterSignIn();
  }

  return (
    <div className="auth">
      <Intro />
      <main className="auth-left">
        <Logo />
        <h1>Every invoice, <span>paid on time.</span></h1>
        <p className="lead">PaidUp tracks who owes you, drafts polite reminders for you to approve, and matches bank credits to invoices. Open source, built for Indian businesses.</p>

        <div className="auth-card">
          <OAuthButtons enabled={enabled} />
          <div className="auth-or">or</div>
          <Tabs tabs={["password", "email code", "phone"]} value={method} onChange={setMethod} />
          {method === "phone" ? <PhoneSignIn enabled={enabled} onSignedIn={afterSignIn} /> : method === "email code" ? <EmailCodeSignIn onSignedIn={afterSignIn} /> : <>
          <Form submit={mode === "signin" ? "Sign in" : "Create account"} onSubmit={async (f) => {
            const email = String(f.get("email")), password = String(f.get("password"));
            if (mode === "signin") return signIn(email, password);
            const { data, error } = await supabase().auth.signUp({ email, password, options: { emailRedirectTo: `${location.origin}/login` } });
            if (error) throw error;
            if (data.session) await afterSignIn();
            else setNote("Check your email to confirm your account, then sign in.");
          }}>
            <Field label="Email"><input name="email" type="email" required autoComplete="email" /></Field>
            <Field label="Password"><input name="password" type="password" required minLength={8} autoComplete={mode === "signin" ? "current-password" : "new-password"} /></Field>
          </Form>
          {note ? <p className="paid" aria-live="polite">{note}</p> : null}
          <button type="button" className="ghost" style={{ padding: "4px 0" }} onClick={() => setMode(mode === "signin" ? "signup" : "signin")}>
            {mode === "signin" ? "New here? Create an account" : "Have an account? Sign in"}
          </button>
          </>}

          <div className="auth-or">or just look around</div>
          <DemoButton onOpen={() => signIn(DEMO.email, DEMO.password)} />
          <p className="muted" style={{ fontSize: 12, marginTop: 8 }}>A fictional company with 150 invoices. The demo never sends real emails or WhatsApp messages.</p>
        </div>

        <p className="auth-foot">MIT licensed · <a href="https://github.com/hrishi-design/paidup">Source on GitHub</a></p>
      </main>

      <div className="auth-right">
        <InvoiceTape className="tape" />
        <div className="caption">
          <span><b>₹42.5L</b> owed to the demo company</span>
          <span><b>38</b> reminders drafted</span>
          <span><b>5</b> bank credits matched for you</span>
        </div>
      </div>
    </div>
  );
}

function DemoButton({ onOpen }: { onOpen: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  return (
    <>
      <button type="button" style={{ width: "100%", padding: 10 }} disabled={busy} onClick={async () => {
        setBusy(true); setError(undefined);
        try { await onOpen(); } catch (e) { setError((e as Error).message); setBusy(false); }
      }}>{busy ? "Opening…" : "Open the demo"}</button>
      {error ? <p role="alert">{error}</p> : null}
    </>
  );
}
