declare const __APP_VERSION__: string | undefined
declare const __APP_BUILD_ID__: string | undefined
declare const __APP_BUILD_TIME__: string | undefined
declare const __APP_COMMIT_SHA__: string | undefined

export type AppBuildInfo = {
  version: string
  buildId: string
  builtAt: string | null
  commit: string | null
}

function normalizeOptionalString(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

export function getCurrentBuildInfo(): AppBuildInfo {
  const version = typeof __APP_VERSION__ === 'string' && __APP_VERSION__.trim()
    ? __APP_VERSION__.trim()
    : '0.0.0'
  const buildId = typeof __APP_BUILD_ID__ === 'string' && __APP_BUILD_ID__.trim()
    ? __APP_BUILD_ID__.trim()
    : 'dev'
  const builtAt = typeof __APP_BUILD_TIME__ === 'string'
    ? normalizeOptionalString(__APP_BUILD_TIME__)
    : null
  const commit = typeof __APP_COMMIT_SHA__ === 'string'
    ? normalizeOptionalString(__APP_COMMIT_SHA__)
    : null

  return { version, buildId, builtAt, commit }
}

export function parseRemoteBuildInfo(raw: unknown): AppBuildInfo | null {
  if (!raw || typeof raw !== 'object') return null
  const record = raw as Record<string, unknown>
  const version = normalizeOptionalString(record.version)
  const buildId = normalizeOptionalString(record.buildId)
  if (!version || !buildId) return null
  return {
    version,
    buildId,
    builtAt: normalizeOptionalString(record.builtAt),
    commit: normalizeOptionalString(record.commit),
  }
}

export function isRemoteBuildNewer(current: AppBuildInfo, remote: AppBuildInfo | null): boolean {
  if (!remote || !current.buildId || current.buildId === 'dev') return false
  if (!remote.buildId || remote.buildId === 'dev' || remote.buildId === current.buildId) return false
  // A CDN can serve the previous deployment for a short time after an update.
  if (current.builtAt && remote.builtAt) {
    return Date.parse(remote.builtAt) > Date.parse(current.builtAt)
  }
  return true
}

export function resolveAppAssetUrl(
  assetPath: string,
  baseUrl?: string,
  originHref?: string,
): string {
  const rawBase = baseUrl ?? (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL ? import.meta.env.BASE_URL : './')
  const origin = originHref ?? (typeof window !== 'undefined' ? window.location.href : 'http://localhost/')
  const normalizedBase = rawBase === '' ? './' : (rawBase.endsWith('/') ? rawBase : `${rawBase}/`)
  const cleanAsset = assetPath.replace(/^\.?\//, '')
  return new URL(cleanAsset, new URL(normalizedBase, origin)).toString()
}

export function formatBuildLabel(info: AppBuildInfo): string {
  return info.commit ? `v${info.version} · ${info.commit}` : `v${info.version}`
}
