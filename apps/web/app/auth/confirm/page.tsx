"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import type { EmailOtpType } from "@supabase/supabase-js";
import { Logo } from "@/components/logo";
import { supabase } from "@/lib/supabase-browser";

/**
 * Finishes an email sign-in from the link in the email (?token_hash=…&type=…). Unlike the default
 * link, this works in any browser, not only the one that asked for the email. It waits for a click,
 * because email security scanners open links automatically and would otherwise use up the one-time token.
 * Email templates point here: {{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email
 */
function Confirm() {
  const router = useRouter();
  const params = useSearchParams();
  const token_hash = params.get("token_hash") ?? "";
  const [error, setError] = useState<string | undefined>(token_hash ? undefined : "This link is missing its sign-in token.");
  const [busy, setBusy] = useState(false);

  async function confirm() {
    setBusy(true);
    const type = (params.get("type") ?? "email") as EmailOtpType;
    const { error } = await supabase().auth.verifyOtp({ token_hash, type });
    if (error) { setError(error.message); setBusy(false); }
    else router.replace("/dashboard");
  }

  return (
    <main className="content" style={{ maxWidth: 480, margin: "0 auto", paddingTop: 64 }}>
      <Logo />
      {error ? (
        <>
          <h1 style={{ marginTop: 40 }}>That link didn&apos;t work</h1>
          <p role="alert">{error}</p>
          <p className="muted">Links work once and expire after an hour. Ask for a new one.</p>
          <Link href="/login">Back to sign in</Link>
        </>
      ) : (
        <>
          <h1 style={{ marginTop: 40 }}>Sign in to PaidUp</h1>
          <p className="muted">Press the button to finish signing in on this device.</p>
          <button type="button" className="primary" style={{ padding: "10px 20px" }} disabled={busy} onClick={confirm}>{busy ? "Signing you in…" : "Continue to PaidUp"}</button>
        </>
      )}
    </main>
  );
}

export default function ConfirmPage() {
  return <Suspense><Confirm /></Suspense>;
}
