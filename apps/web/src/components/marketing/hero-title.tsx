import type { ReactNode } from 'react';

interface HeroTitleProps {
  children: ReactNode;
  className?: string;
}

/**
 * Marketing hero H1 in the approved display style (PR #389): 48px desktop, 40px
 * tablet, 31px mobile, bold, -0.025em. Under 640px the size follows the viewport
 * (7.2vw, 24px to 31px), so the longest Dutch word "Aandeelhoudersbeheer" fits on
 * one line at 360px.
 * Longer words (German) still break with a hyphen through `hyphens-auto`.
 * Usage: <HeroTitle className="mb-4">Title</HeroTitle>
 */
export function HeroTitle({ children, className = '' }: HeroTitleProps) {
  return (
    <h1
      className={`text-[clamp(1.5rem,7.2vw,31px)]/[1.15] sm:text-[40px]/[1.12] lg:text-[48px]/[1.12] font-bold tracking-[-0.025em] text-balance hyphens-auto break-words ${className}`.trim()}
    >
      {children}
    </h1>
  );
}
