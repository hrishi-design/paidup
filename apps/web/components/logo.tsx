/** PaidUp mark: a receipt with a tick. */
export function Logo({ size = 22 }: { size?: number }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 9, fontWeight: 500, fontSize: 15, letterSpacing: "-0.01em" }}>
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
        <path d="M5 2h14v20l-2.33-1.5L14.33 22 12 20.5 9.67 22l-2.34-1.5L5 22z" fill="var(--mint)" />
        <path d="M8.5 11.5l2.5 2.5 4.5-5" fill="none" stroke="var(--mint-ink)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      PaidUp
    </span>
  );
}
