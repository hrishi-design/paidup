"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { OrgContext, type Org } from "@/components/org";
import { api, currentOrg, setCurrentOrg } from "@/lib/api";
import { supabase } from "@/lib/supabase-browser";


const NAV = [
  ["/dashboard", "Dashboard"], ["/invoices", "Invoices"], ["/customers", "Customers"], ["/payments", "Payments"],
  ["/reminders", "Reminders"], ["/bank", "Bank"], ["/reports", "Reports"], ["/settings", "Settings"],
] as const;

export default function AppLayout({ children }: { children: ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const [state, setState] = useState<{ email?: string; orgs: Org[]; org: Org } | null>(null);
  const [error, setError] = useState<string>();

  useEffect(() => {
    (async () => {
      const { data } = await supabase().auth.getSession();
      if (!data.session) return router.replace("/login");
      try {
        const me = await api("/me");
        if (!me.organizations.length) return router.replace("/onboarding");
        const org = me.organizations.find((o: Org) => o.id === currentOrg()) ?? me.organizations[0];
        setCurrentOrg(org.id);
        setState({ email: me.user.email, orgs: me.organizations, org });
      } catch (e) { setError((e as Error).message); }
    })();
  }, [router]);

  if (error) return <p role="alert">Could not load your account: {error} <Link href="/login">Sign in again</Link></p>;
  if (!state) return <p>Loading…</p>;

  return (
    <OrgContext.Provider value={{ org: state.org, orgs: state.orgs }}>
      <header>
        <strong>PaidUp</strong>{" · "}
        {state.orgs.length > 1 ? (
          <select value={state.org.id} onChange={(e) => { setCurrentOrg(e.target.value); location.reload(); }}>
            {state.orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        ) : state.org.name}
        {" · "}{state.email}{" · "}
        <button type="button" onClick={async () => { await supabase().auth.signOut(); setCurrentOrg(null); router.replace("/login"); }}>Sign out</button>
        <nav>
          {NAV.map(([href, label]) => (
            <span key={href}>{path.startsWith(href) ? <strong>{label}</strong> : <Link href={href}>{label}</Link>}{" | "}</span>
          ))}
          {state.org.is_demo ? null : <Link href="/onboarding">+ New business</Link>}
        </nav>
        {state.org.is_demo ? <p><em>Demo mode: this is a fictional company. Reminders are marked sent but nothing is actually sent.</em></p> : null}
        <hr />
      </header>
      <main>{children}</main>
    </OrgContext.Provider>
  );
}
