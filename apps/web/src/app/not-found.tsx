import { StandaloneError } from './standalone-error';

// Requests outside a locale segment (the middleware normally prefixes one) have no
// [locale] layout, and the root layout renders no <html>. This page provides its own.
export default function RootNotFound() {
  return <StandaloneError code="404" title="Pagina niet gevonden" subtitle="Page not found" />;
}
