// Browser chrome uses these tokens before the homepage stylesheet loads.
export const homeCanvas = { light: '#ffffff', dark: '#0b1220' } as const;

// Self-contained so the initial server response and client-side navigation
// use the same resolution before paint. URL previews never change storage.
export function resolveHomeTheme() {
  const requested = new URLSearchParams(location.search).get('theme');
  if (requested === 'light' || requested === 'dark') return requested;
  try {
    const saved = localStorage.getItem('oc-theme');
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // Storage can be disabled.
  }
  return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}
