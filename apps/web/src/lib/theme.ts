// One appearance preference for the whole site, kept by next-themes.
export const THEME_STORAGE_KEY = 'oc-theme';

// Canvas colours from oc-tokens.css, for browser chrome (meta theme-color) before CSS loads.
export const SITE_CANVAS = { light: '#ffffff', dark: '#0b1220' } as const;

/**
 * Runs in <head> before next-themes: carries a dashboard choice saved under the old
 * next-themes key ("theme") over to oc-theme once, so nobody's saved mode is lost.
 */
export const THEME_MIGRATION_SCRIPT = `try{if(localStorage.getItem('${THEME_STORAGE_KEY}')===null){var o=localStorage.getItem('theme');if(o==='light'||o==='dark'||o==='system')localStorage.setItem('${THEME_STORAGE_KEY}',o)}}catch(e){}`;

/**
 * For the two pages outside the locale layout (root 404, global error), which have no
 * next-themes provider: applies the saved or OS appearance before first paint.
 */
export const THEME_INIT_SCRIPT = `try{var s=localStorage.getItem('${THEME_STORAGE_KEY}');var m=s==='light'||s==='dark'?s:matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';var r=document.documentElement;r.dataset.theme=m;r.classList.add(m)}catch(e){}`;
