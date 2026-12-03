/**
 * Normalizes a Vite/GitHub Pages base path.
 * Defaults to relative `'./'` so a single build works both at root preview (`/`)
 * and on GitHub Pages (`/planui/`).
 * Examples:
 * - undefined, "", "./" -> "./"
 * - "/" -> "/"
 * - "/planui", "planui", "/planui/" -> "/planui/"
 */
export function normalizeBasePath(raw?: string | null): string {
  const value = (raw ?? '').trim()
  if (!value || value === './' || value === '.') return './'
  const trimmed = value.replace(/^\/+|\/+$/g, '')
  if (!trimmed) return '/'
  return `/${trimmed}/`
}
