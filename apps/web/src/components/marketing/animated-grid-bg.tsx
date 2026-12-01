import type { CSSProperties } from 'react';

// The wrapper clips the off-canvas orbs (no horizontal scroll), and the clip
// would cut their blur into a hard line at the hero's bottom edge. The mask
// fades grid and glow to transparent first, so the hero blends into the page.
const FADE_OUT: CSSProperties = {
  maskImage: 'linear-gradient(to bottom, #000 0%, #000 50%, transparent 100%)',
  WebkitMaskImage: 'linear-gradient(to bottom, #000 0%, #000 50%, transparent 100%)',
};

export function AnimatedGridBg() {
  return (
    <div
      className="absolute inset-0 overflow-hidden pointer-events-none"
      style={FADE_OUT}
      aria-hidden
    >
      <div className="absolute inset-0 opacity-[0.03]">
        <svg className="w-full h-full" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <pattern id="grid" width="48" height="48" patternUnits="userSpaceOnUse">
              <path d="M 48 0 L 0 0 0 48" fill="none" stroke="currentColor" strokeWidth="1" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#grid)" />
        </svg>
      </div>
      <div
        className="absolute top-1/4 -left-32 w-[600px] h-[600px] rounded-full opacity-20 blur-[120px]"
        style={{ background: 'hsl(221.2, 83.2%, 53.3%)' }}
      />
      <div
        className="absolute bottom-1/4 -right-32 w-[500px] h-[500px] rounded-full opacity-10 blur-[100px]"
        style={{ background: 'hsl(221.2, 83.2%, 53.3%)' }}
      />
    </div>
  );
}

// Soft primary glow behind a CTA. A radial gradient that reaches transparent
// at the section's top and bottom edges, so it needs no blur and no clipping.
export function CtaGlow() {
  return (
    <div
      className="absolute inset-y-0 left-1/2 -translate-x-1/2 w-full max-w-[1000px] pointer-events-none"
      style={{
        background: 'radial-gradient(closest-side, hsl(221.2 83.2% 53.3% / 0.12), transparent)',
      }}
      aria-hidden
    />
  );
}
