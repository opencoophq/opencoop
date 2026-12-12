// Page-head backdrop: the homepage's glow and 64px hairline grid (oc-site.css .oc-backdrop),
// coloured by the Day/Night tokens. The parent section must be `relative`.
export function AnimatedGridBg() {
  return <div className="oc-backdrop" aria-hidden />;
}

// Soft primary glow behind a CTA. A radial gradient that reaches transparent
// at the section's top and bottom edges, so it needs no blur and no clipping.
export function CtaGlow() {
  return (
    <div
      className="absolute inset-y-0 left-1/2 -translate-x-1/2 w-full max-w-[1000px] pointer-events-none"
      style={{
        background: 'radial-gradient(closest-side, var(--oc-hero-glow-a), transparent)',
      }}
      aria-hidden
    />
  );
}
