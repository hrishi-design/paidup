"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { Logo } from "@/components/logo";
import { OrgContext, type Org } from "@/components/org";
import { Loading } from "@/components/ui";
import { api, ApiError, currentOrg, setCurrentOrg } from "@/lib/api";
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
      } catch (e) {
        // A saved session the server no longer accepts (expired, revoked, user reset): start over at sign-in.
        if (e instanceof ApiError && e.status === 401) {
          await supabase().auth.signOut({ scope: "local" });
          setCurrentOrg(null);
          return router.replace("/login");
        }
        setError((e as Error).message);
      }
    })();
  }, [router]);

  if (error) return <div className="content"><p role="alert">Could not load your account: {error}</p><Link href="/login">Sign in again</Link></div>;
  if (!state) return <div className="content"><Loading /></div>;

  async function signOut() {
    await supabase().auth.signOut();
    setCurrentOrg(null);
    router.replace("/login");
  }

  return (
    <OrgContext.Provider value={{ org: state.org, orgs: state.orgs }}>
      <div className="shell">
        <aside className="side">
          <Link href="/dashboard" className="brand" aria-label="PaidUp dashboard"><Logo /></Link>
          <nav aria-label="Main">
            {NAV.map(([href, label]) => (
              <Link key={href} href={href} aria-current={path.startsWith(href) ? "page" : undefined}>{label}</Link>
            ))}
          </nav>
          <div className="foot">
            <span>{state.email}</span>
            <button type="button" className="ghost" style={{ alignSelf: "flex-start", padding: "4px 0" }} onClick={signOut}>Sign out</button>
          </div>
        </aside>
        <div style={{ minWidth: 0 }}>
          <div className="top">
            {state.orgs.length > 1 ? (
              <select aria-label="Business" value={state.org.id} onChange={(e) => { setCurrentOrg(e.target.value); location.reload(); }}>
                {state.orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </select>
            ) : <span className="org">{state.org.name}</span>}
            <span className="spacer" />
            {state.org.is_demo ? null : <Link href="/onboarding">+ New business</Link>}
          </div>
          {state.org.is_demo ? (
            <div className="demo-strip" role="note">
              <strong>Demo</strong><span>A fictional company. Reminders are marked sent, but nothing actually leaves PaidUp.</span>
            </div>
          ) : null}
          <main className="content">{children}</main>
        </div>
      </div>
    </OrgContext.Provider>
  );
}
