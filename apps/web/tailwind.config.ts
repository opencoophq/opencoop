import type { Config } from 'tailwindcss';
import plugin from 'tailwindcss/plugin';
import tailwindcssAnimate from 'tailwindcss-animate';

// `phone:` matches touch-only handsets (primary input is coarse and has no hover):
// portrait phones by width (< 768px), landscape phones by their short height (<= 500px).
// A touch laptop has a fine primary pointer and hover, so it does not match.
// Used to hide the payment QR you cannot scan from your own screen. CSS only, never UA sniffing.
// A variant, not a `screens` entry: a raw screen disables every `min-*` / `max-*` variant.
export const PHONE_MEDIA_QUERY =
  '(hover: none) and (pointer: coarse) and (max-width: 767px), (hover: none) and (pointer: coarse) and (max-height: 500px)';

const config: Config = {
  darkMode: ['class'],
  future: {
    // Wrap every `hover:` utility in `@media (hover: hover) and (pointer: fine)`,
    // so touch devices never get sticky hover states.
    hoverOnlyWhenSupported: true,
  },
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        border: 'hsl(var(--border))',
        input: 'hsl(var(--input))',
        ring: 'hsl(var(--ring))',
        background: 'hsl(var(--background))',
        foreground: 'hsl(var(--foreground))',
        primary: {
          DEFAULT: 'hsl(var(--primary))',
          foreground: 'hsl(var(--primary-foreground))',
        },
        secondary: {
          DEFAULT: 'hsl(var(--secondary))',
          foreground: 'hsl(var(--secondary-foreground))',
        },
        // Positive status text and icons; WCAG AA on the canvas in both themes.
        success: 'hsl(var(--success))',
        destructive: {
          DEFAULT: 'hsl(var(--destructive))',
          foreground: 'hsl(var(--destructive-foreground))',
        },
        muted: {
          DEFAULT: 'hsl(var(--muted))',
          foreground: 'hsl(var(--muted-foreground))',
        },
        accent: {
          DEFAULT: 'hsl(var(--accent))',
          foreground: 'hsl(var(--accent-foreground))',
        },
        popover: {
          DEFAULT: 'hsl(var(--popover))',
          foreground: 'hsl(var(--popover-foreground))',
        },
        card: {
          DEFAULT: 'hsl(var(--card))',
          foreground: 'hsl(var(--card-foreground))',
        },
      },
      transitionTimingFunction: {
        // `ease-out` uses a strong ease-out curve for UI enter/exit motion.
        out: 'cubic-bezier(0.23, 1, 0.32, 1)',
      },
      borderRadius: {
        lg: 'var(--radius)',
        md: 'calc(var(--radius) - 2px)',
        sm: 'calc(var(--radius) - 4px)',
      },
    },
  },
  plugins: [
    tailwindcssAnimate,
    // `touch:` applies on coarse pointers (phones, tablets), e.g. for 44px hit areas.
    plugin(({ addVariant }) => addVariant('touch', '@media (pointer: coarse)')),
    plugin(({ addVariant }) => addVariant('phone', `@media ${PHONE_MEDIA_QUERY}`)),
  ],
};

export default config;
