import { redirect } from "next/navigation";

/** Sends people into the app. Keeps the query string, so a Google/Apple sign-in code that lands here still works. */
export default async function Home({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(await searchParams)) {
    for (const one of Array.isArray(v) ? v : v ? [v] : []) params.append(k, one);
  }
  const q = params.toString();
  redirect(q ? `/dashboard?${q}` : "/dashboard");
}
