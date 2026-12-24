"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Field, Form } from "@/components/ui";
import { api, setCurrentOrg } from "@/lib/api";
import { supabase } from "@/lib/supabase-browser";

const DEMO = { email: "demo@paidup.example", password: "paidup-demo-2026" };

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [note, setNote] = useState<string>();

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
    <main>
      <h1>PaidUp</h1>
      <p>Get paid on time. Track who owes you, send polite reminders, match bank credits.</p>

      <h2>{mode === "signin" ? "Sign in" : "Create an account"}</h2>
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
      {note ? <p>{note}</p> : null}
      <p>
        {mode === "signin"
          ? <button type="button" onClick={() => setMode("signup")}>New here? Create an account</button>
          : <button type="button" onClick={() => setMode("signin")}>Have an account? Sign in</button>}
      </p>

      <h2>Just looking?</h2>
      <p>Explore a fictional company with 150 invoices. Demo mode never sends real emails or WhatsApp messages.</p>
      <Form submit="Open the demo" onSubmit={() => signIn(DEMO.email, DEMO.password)}><></></Form>
    </main>
  );
}
