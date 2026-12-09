/**
 * PRD-12 FR-1: the dashboard's API token. nginx writes TESTGRID_UI_TOKEN into this meta tag when
 * it serves index.html (the Vite dev server does the same from .env), so the token is never in the
 * built bundle. A page on another site can't read it: the same-origin policy keeps index.html to
 * this origin. Every call sends it as a bearer header; the API sets no cookies, so there is nothing
 * a cross-site request could ride on (ADR-007).
 */
export function apiToken(): string | null {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="testgrid-api-token"]');
  const value = meta?.content.trim() ?? '';
  return value === '' ? null : value;
}

export function authHeaders(): Record<string, string> {
  const token = apiToken();
  return token === null ? {} : { Authorization: `Bearer ${token}` };
}
