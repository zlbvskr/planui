import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { migrateLocalItem, removeLocalItem, writeLocalItem } from '../data/web-storage'
import { t } from '../i18n'
import './diag.css'

const DIAG_KEY = 'planui:diag'

export function readDiagEnabled(): boolean {
  return migrateLocalItem(DIAG_KEY, ['diag']) === '1'
}

export function toggleDiagEnabled(): boolean {
  const next = !readDiagEnabled()
  if (next) writeLocalItem(DIAG_KEY, '1')
  else removeLocalItem(DIAG_KEY)
  return next
}

function measureSafeAreaOnce(): { top: string; bottom: string } {
  const probe = document.createElement('div')
  probe.style.position = 'fixed'
  probe.style.visibility = 'hidden'
  probe.style.pointerEvents = 'none'
  probe.style.paddingTop = 'env(safe-area-inset-top, 0px)'
  probe.style.paddingBottom = 'env(safe-area-inset-bottom, 0px)'
  document.body.appendChild(probe)
  const cs = window.getComputedStyle(probe)
  const result = { top: cs.paddingTop, bottom: cs.paddingBottom }
  probe.remove()
  return result
}

function formatNum(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return 'n/a'
  return Number.isInteger(value) ? String(value) : value.toFixed(2)
}

function describeElement(el: Element): string {
  const tag = el.tagName.toLowerCase()
  const rawClass = typeof el.className === 'string' ? el.className : el.getAttribute('class') ?? ''
  const classes = rawClass.trim().split(/\s+/).filter(Boolean).join('.')
  return classes ? `${tag}.${classes}` : tag
}

function findHorizontalOverflowElements(): string[] {
  const screenW = window.screen.width > 0 ? window.screen.width : Infinity
  const limit = Math.min(document.documentElement.clientWidth, screenW) + 1
  const out: string[] = []
  const all = document.body.querySelectorAll('*')
  for (const el of all) {
    if (
      el.classList.contains('diag-top-line') ||
      el.classList.contains('diag-bottom-line') ||
      el.classList.contains('diag-badge')
    ) {
      continue
    }
    const right = el.getBoundingClientRect().right
    if (right > limit) {
      out.push(`${describeElement(el)} (${formatNum(right)})`)
      if (out.length >= 5) break
    }
  }
  return out
}

function collectDiagLines(safeArea: { top: string; bottom: string }): string[] {
  const htmlHeight = document.documentElement.getBoundingClientRect().height
  const rootHeight = document.getElementById('root')?.getBoundingClientRect().height
  const appH = document.documentElement.style.getPropertyValue('--app-h').trim() || 'unset'
  const bottomZoneBottom = document.querySelector('.app-bottom-zone')?.getBoundingClientRect().bottom
  const viewportMetas = Array.from(document.querySelectorAll('meta[name="viewport"]')).map(
    el => el.getAttribute('content') ?? '',
  )
  const statusBarMeta =
    document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')?.getAttribute('content') ?? 'none'
  const standalone = (navigator as Navigator & { standalone?: boolean }).standalone
  const overflowEls = findHorizontalOverflowElements()

  return [
    `innerHeight: ${window.innerHeight} | innerWidth: ${window.innerWidth}`,
    `visualViewport: ${formatNum(window.visualViewport?.width)}x${formatNum(window.visualViewport?.height)} (scale: ${formatNum(window.visualViewport?.scale)})`,
    `screen.height: ${window.screen.height} | --app-h: ${appH}`,
    `clientHeight: ${document.documentElement.clientHeight} | clientWidth: ${document.documentElement.clientWidth}`,
    `scrollWidth (html/body): ${document.documentElement.scrollWidth} / ${document.body.scrollWidth}`,
    `html/#root height: ${formatNum(htmlHeight)} / ${formatNum(rootHeight)} | bottom: ${formatNum(bottomZoneBottom)}`,
    `env(safe-area-inset-top / bottom): ${safeArea.top} / ${safeArea.bottom}`,
    `navigator.standalone: ${String(standalone)}`,
    `meta viewport (${viewportMetas.length}): ${viewportMetas.length ? viewportMetas.join(' | ') : 'none'}`,
    `status-bar-style: ${statusBarMeta} | >1 viewport: ${viewportMetas.length > 1 ? t('common.yesUpper') : t('common.noUpper')}`,
    `overflow >limit: ${overflowEls.length ? overflowEls.join('; ') : t('common.none')}`,
  ]
}

export function DiagOverlay({ activeViewKey = '' }: { activeViewKey?: string }) {
  const [lines, setLines] = useState<string[]>([])

  useEffect(() => {
    if (typeof document === 'undefined') return
    const safeArea = measureSafeAreaOnce()
    const update = () => setLines(collectDiagLines(safeArea))
    const raf = requestAnimationFrame(update)
    const timer = window.setTimeout(update, 200)
    const fitTimer = window.setTimeout(update, 350)
    const onVisibility = () => {
      if (document.visibilityState === 'visible') update()
    }
    window.addEventListener('resize', update)
    window.addEventListener('orientationchange', update)
    window.addEventListener('pageshow', update)
    document.addEventListener('visibilitychange', onVisibility)
    window.visualViewport?.addEventListener('resize', update)
    window.visualViewport?.addEventListener('scroll', update)
    return () => {
      cancelAnimationFrame(raf)
      window.clearTimeout(timer)
      window.clearTimeout(fitTimer)
      window.removeEventListener('resize', update)
      window.removeEventListener('orientationchange', update)
      window.removeEventListener('pageshow', update)
      document.removeEventListener('visibilitychange', onVisibility)
      window.visualViewport?.removeEventListener('resize', update)
      window.visualViewport?.removeEventListener('scroll', update)
    }
  }, [activeViewKey])

  if (typeof document === 'undefined') return null
  const portalRoot = document.getElementById('root') ?? document.body

  return createPortal(
    <>
      <div className="diag-top-line" aria-hidden="true" />
      <div className="diag-bottom-line" aria-hidden="true" />
      <div className="diag-badge" aria-hidden="true">
        {lines.join('\n')}
      </div>
    </>,
    portalRoot,
  )
}
