import { formatIndianDate, formatINR } from "@paidup/core";

export const inr = (paise: number | string | null | undefined) => formatINR(Number(paise ?? 0));
export const day = (iso: string | null | undefined) => (iso ? formatIndianDate(iso.slice(0, 10)) : "—");
export const when = (ts: string | null | undefined) => (ts ? new Date(ts).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : "—");
export const toPaise = (rupees: string | number) => Math.round(Number(String(rupees).replace(/[,₹\s]/g, "")) * 100);
export const rupees = (paise: number | string | null | undefined) => (Number(paise ?? 0) / 100).toString();
export const todayIso = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
export const days = (n: number | string) => `${n} day${Number(n) === 1 ? "" : "s"}`;
export const count = (n: number | string, word: string) => `${n} ${word}${Number(n) === 1 ? "" : "s"}`;
