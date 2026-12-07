/**
 * Normalizes a Vite base path.
 * Production builds default to `'/planui/'` for GitHub Pages; local dev defaults to `'/'`.
 * Examples:
 * - undefined, "", "/" -> "/"
 * - "./" -> "./"
 * - "/planui", "planui", "/planui/" -> "/planui/"
 */
export function normalizeBasePath(raw?: string | null): string {
  const value = (raw ?? '').trim()
  if (!value) return '/'
  if (value === './' || value === '.') return './'
  const trimmed = value.replace(/^\/+|\/+$/g, '')
  if (!trimmed) return '/'
  return `/${trimmed}/`
}
