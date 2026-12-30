import { ZodError } from 'zod'
import { t } from '../i18n'
export type StorageErrorCode = 'validation' | 'conflict' | 'quota' | 'unavailable' | 'unknown'
export class StorageError extends Error {
  readonly code: StorageErrorCode
  constructor(code: StorageErrorCode, message: string, cause?: unknown) { super(message, { cause }); this.name = 'StorageError'; this.code = code }
}
function collectErrorHints(error: unknown, depth = 0, seen = new Set<unknown>()): { names: string[]; hasQuotaCode: boolean } {
  if (!error || typeof error !== 'object' || depth > 4 || seen.has(error)) {
    return { names: [], hasQuotaCode: false }
  }
  seen.add(error)
  const rec = error as { name?: unknown; code?: unknown; inner?: unknown; cause?: unknown; failures?: unknown }
  const names: string[] = typeof rec.name === 'string' && rec.name ? [rec.name] : []
  let hasQuotaCode = rec.code === 22 || rec.code === 1014 // Safari/WebKit & Firefox legacy DOMException quota codes
  const nested: unknown[] = [rec.inner, rec.cause]
  if (Array.isArray(rec.failures)) {
    nested.push(...rec.failures.slice(0, 8))
  }
  for (const child of nested) {
    const sub = collectErrorHints(child, depth + 1, seen)
    names.push(...sub.names)
    if (sub.hasQuotaCode) hasQuotaCode = true
  }
  return { names, hasQuotaCode }
}

export function storageError(error: unknown): StorageError {
  if (error instanceof StorageError) return error
  if (error instanceof ZodError) return new StorageError('validation', t('error.validation'), error)
  const { names, hasQuotaCode } = collectErrorHints(error)
  if (hasQuotaCode || names.includes('QuotaExceededError') || names.includes('NS_ERROR_DOM_QUOTA_REACHED')) {
    return new StorageError('quota', t('error.quota'), error)
  }
  if (names.includes('ConstraintError')) {
    return new StorageError('conflict', t('error.conflict'), error)
  }
  if (names.includes('VersionError')) {
    return new StorageError('unavailable', t('db.clientOutdated'), error)
  }
  if (names.includes('DatabaseClosedError')) {
    return new StorageError('unavailable', t('db.connectionClosed'), error)
  }
  if (names.some(n => ['OpenFailedError', 'MissingAPIError', 'SecurityError'].includes(n))) {
    return new StorageError('unavailable', t('error.storageUnavailable'), error)
  }
  return new StorageError('unknown', t('error.writeFailed'), error)
}
export type Result<T> = { ok: true; value: T } | { ok: false; error: StorageError }
export async function attempt<T>(operation: () => Promise<T>): Promise<Result<T>> {
  try { return { ok: true, value: await operation() } } catch (error) { return { ok: false, error: storageError(error) } }
}
