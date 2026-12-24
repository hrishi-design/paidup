"use client";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase-browser";

/** Which sign-in methods are switched on in this Supabase project (public endpoint, anon key). */
type Enabled = { google: boolean; apple: boolean; phone: boolean };

export function useEnabledMethods() {
  const [enabled, setEnabled] = useState<Enabled | null>(null);
  useEffect(() => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
    fetch(`${url}/auth/v1/settings`, { headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY! } })
      .then((r) => r.json())
      .then((s) => setEnabled({ google: !!s.external?.google, apple: !!s.external?.apple, phone: !!s.external?.phone }))
      .catch(() => setEnabled({ google: false, apple: false, phone: false }));
  }, []);
  return enabled;
}

const NOT_ON = (what: string) => `${what} sign-in isn't switched on for this PaidUp yet. Use email for now, or open the demo.`;

const GoogleIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
    <path fill="#4285F4" d="M23.5 12.27c0-.85-.08-1.67-.22-2.45H12v4.64h6.45a5.52 5.52 0 0 1-2.4 3.62v3h3.88c2.27-2.09 3.57-5.17 3.57-8.81z" />
    <path fill="#34A853" d="M12 24c3.24 0 5.96-1.07 7.95-2.9l-3.88-3.01c-1.08.72-2.45 1.15-4.07 1.15-3.13 0-5.78-2.11-6.73-4.95H1.27v3.11A12 12 0 0 0 12 24z" />
    <path fill="#FBBC05" d="M5.27 14.29a7.2 7.2 0 0 1 0-4.58V6.6H1.27a12 12 0 0 0 0 10.8l4-3.11z" />
    <path fill="#EA4335" d="M12 4.76c1.76 0 3.35.61 4.6 1.8l3.44-3.44A11.97 11.97 0 0 0 1.27 6.6l4 3.11C6.22 6.87 8.87 4.76 12 4.76z" />
  </svg>
);
const AppleIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
    <path d="M16.37 12.6c-.03-2.6 2.12-3.85 2.22-3.91-1.21-1.77-3.09-2.01-3.76-2.04-1.6-.16-3.12.94-3.93.94-.81 0-2.06-.92-3.39-.89-1.74.03-3.35 1.01-4.25 2.57-1.81 3.14-.46 7.79 1.3 10.34.86 1.25 1.89 2.65 3.24 2.6 1.3-.05 1.79-.84 3.36-.84 1.57 0 2.01.84 3.38.81 1.4-.02 2.29-1.27 3.14-2.53.99-1.45 1.4-2.85 1.42-2.92-.03-.01-2.72-1.04-2.73-4.13zM13.79 4.96c.72-.87 1.2-2.07 1.07-3.27-1.03.04-2.28.69-3.02 1.55-.66.77-1.24 1.99-1.09 3.17 1.15.09 2.32-.58 3.04-1.45z" />
  </svg>
);

export function OAuthButtons({ enabled }: { enabled: Enabled | null }) {
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState<string>();
  async function go(provider: "google" | "apple", label: string) {
    setError(undefined);
    if (enabled && !enabled[provider]) return setError(NOT_ON(label));
    setBusy(provider);
    const { error } = await supabase().auth.signInWithOAuth({ provider, options: { redirectTo: `${location.origin}/dashboard` } });
    if (error) { setError(error.message); setBusy(undefined); }
  }
  return (
    <div className="oauth">
      <button type="button" onClick={() => go("google", "Google")} disabled={!!busy}><GoogleIcon />{busy === "google" ? "Opening Google…" : "Continue with Google"}</button>
      <button type="button" onClick={() => go("apple", "Apple")} disabled={!!busy}><AppleIcon />{busy === "apple" ? "Opening Apple…" : "Continue with Apple"}</button>
      {error ? <p role="alert" style={{ fontSize: 12, margin: 0 }}>{error}</p> : null}
    </div>
  );
}

/** Indian numbers by default: 10 digits become +91XXXXXXXXXX. */
function normalisePhone(raw: string) {
  const digits = raw.replace(/[^\d+]/g, "");
  if (digits.startsWith("+")) return digits;
  const d = digits.replace(/^0+/, "");
  return d.length === 10 ? `+91${d}` : `+${d}`;
}

export function PhoneSignIn({ enabled, onSignedIn }: { enabled: Enabled | null; onSignedIn: () => Promise<void> }) {
  const [phone, setPhone] = useState("");
  const [sentTo, setSentTo] = useState<string>();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function run(fn: () => Promise<void>) {
    setBusy(true); setError(undefined);
    try { await fn(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  if (!sentTo) {
    return (
      <form onSubmit={(e) => { e.preventDefault(); void run(async () => {
        if (enabled && !enabled.phone) throw new Error(NOT_ON("Phone"));
        const to = normalisePhone(phone);
        if (!/^\+\d{10,15}$/.test(to)) throw new Error("Enter a mobile number, like 98765 43210.");
        const { error } = await supabase().auth.signInWithOtp({ phone: to });
        if (error) throw error;
        setSentTo(to);
      }); }}>
        <label className="field"><span>Mobile number</span>
          <span className="phone-input"><span className="cc">+91</span><input name="phone" type="tel" inputMode="tel" autoComplete="tel-national" placeholder="98765 43210" required value={phone} onChange={(e) => setPhone(e.target.value)} /></span>
        </label>
        <div className="row" style={{ marginTop: 6 }}><button type="submit" disabled={busy}>{busy ? "Sending…" : "Send code"}</button></div>
        {error ? <p role="alert">{error}</p> : null}
      </form>
    );
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); void run(async () => {
      const { error } = await supabase().auth.verifyOtp({ phone: sentTo, token: code.trim(), type: "sms" });
      if (error) throw error;
      await onSignedIn();
    }); }}>
      <label className="field"><span>Code sent to {sentTo}</span>
        <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="\d{4,8}" maxLength={8} required value={code} onChange={(e) => setCode(e.target.value)} className="mono" style={{ letterSpacing: "0.4em", fontSize: 18 }} />
      </label>
      <div className="row" style={{ marginTop: 6 }}><button type="submit" disabled={busy}>{busy ? "Checking…" : "Verify and sign in"}</button></div>
      <button type="button" className="ghost" style={{ padding: "4px 0" }} onClick={() => { setSentTo(undefined); setCode(""); }}>Use a different number</button>
      {error ? <p role="alert">{error}</p> : null}
    </form>
  );
}

/** Passwordless email: Supabase emails a 6-digit code (and a link) for free. */
export function EmailCodeSignIn({ onSignedIn }: { onSignedIn: () => Promise<void> }) {
  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState<string>();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function run(fn: () => Promise<void>) {
    setBusy(true); setError(undefined);
    try { await fn(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  if (!sentTo) {
    return (
      <form onSubmit={(e) => { e.preventDefault(); void run(async () => {
        const to = email.trim().toLowerCase();
        const { error } = await supabase().auth.signInWithOtp({ email: to, options: { emailRedirectTo: `${location.origin}/dashboard` } });
        if (error && /rate limit/i.test(error.message)) throw new Error("Too many sign-in emails in the last hour. Try again later, or sign in with a password.");
        if (error) throw error;
        setSentTo(to);
      }); }}>
        <label className="field"><span>Email</span>
          <input name="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <div className="row" style={{ marginTop: 6 }}><button type="submit" disabled={busy}>{busy ? "Sending…" : "Email me a code"}</button></div>
        {error ? <p role="alert">{error}</p> : null}
      </form>
    );
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); void run(async () => {
      const { error } = await supabase().auth.verifyOtp({ email: sentTo, token: code.trim(), type: "email" });
      if (error) throw error;
      await onSignedIn();
    }); }}>
      <p className="muted" style={{ fontSize: 13 }}>We emailed {sentTo}. Type the code from the email, or just tap the link in it.</p>
      <label className="field"><span>Code</span>
        <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6,10}" maxLength={10} required value={code} onChange={(e) => setCode(e.target.value)} className="mono" style={{ letterSpacing: "0.4em", fontSize: 18 }} />
      </label>
      <div className="row" style={{ marginTop: 6 }}><button type="submit" disabled={busy}>{busy ? "Checking…" : "Verify and sign in"}</button></div>
      <button type="button" className="ghost" style={{ padding: "4px 0" }} onClick={() => { setSentTo(undefined); setCode(""); }}>Use a different email</button>
      {error ? <p role="alert">{error}</p> : null}
    </form>
  );
}
