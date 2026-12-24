"use client";
import { useEffect, useState } from "react";

/**
 * Opening animation (~2.6s): the receipt mark draws itself, the tick stamps on, the name and
 * tagline appear, then the curtain lifts. Once per browser session; click or any key skips it;
 * skipped entirely for people who prefer reduced motion.
 */
const KEY = "paidup.intro.seen";
const DURATION = 2600;

export function Intro() {
  const [phase, setPhase] = useState<"pending" | "play" | "leave" | "done">("pending");

  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce || sessionStorage.getItem(KEY)) return setPhase("done");
    setPhase("play");
    // Normally the loading bar finishing (onAnimationEnd) starts the exit; this is only a safety net.
    const fallback = setTimeout(() => setPhase("done"), DURATION + 2500);
    return () => clearTimeout(fallback);
  }, []);

  useEffect(() => {
    if (phase !== "play") return;
    const skip = () => { setPhase("leave"); setTimeout(() => setPhase("done"), 600); };
    window.addEventListener("keydown", skip, { once: true });
    return () => window.removeEventListener("keydown", skip);
  }, [phase]);

  // Remember only once it has played, so a remount mid-way (or React dev double effects) still shows it.
  useEffect(() => { if (phase === "leave") sessionStorage.setItem(KEY, "1"); }, [phase]);

  if (phase === "done") return null;
  return (
    <div className={`intro ${phase}`} onTransitionEnd={(e) => { if (phase === "leave" && e.target === e.currentTarget && e.propertyName === "transform") setPhase("done"); }} onClick={() => { setPhase("leave"); setTimeout(() => setPhase("done"), 600); }} aria-hidden="true">
      {phase === "pending" ? null : (
        <div className="intro-inner">
          <svg className="intro-mark" width="84" height="84" viewBox="0 0 24 24">
            <path className="intro-receipt" d="M5 2h14v20l-2.33-1.5L14.33 22 12 20.5 9.67 22l-2.34-1.5L5 22z" />
            <path className="intro-tick" d="M8.5 11.5l2.5 2.5 4.5-5" />
          </svg>
          <div className="intro-word">{"PaidUp".split("").map((c, i) => <span key={i} style={{ animationDelay: `${900 + i * 55}ms` }}>{c}</span>)}</div>
          <div className="intro-tag">Every invoice, paid on time.</div>
          <div className="intro-bar"><i onAnimationEnd={() => setPhase("leave")} /></div>
        </div>
      )}
      <span className="intro-skip">Click to skip</span>
    </div>
  );
}
