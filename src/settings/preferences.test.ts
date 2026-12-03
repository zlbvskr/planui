import test from 'node:test'
import assert from 'node:assert/strict'
import { Temporal } from '@js-temporal/polyfill'
import {
  formatClockTime,
  formatCurrencyAmount,
  formatHourTick,
  formatNumericDate,
  formatShiftEndpointCompact,
  weekStartToIsoDay,
} from './preferences'
import { weekDates } from '../calendar'
import { getWeekdayLabels, weekStartForDate } from '../i18n'
import { isWeekendColumn } from '../month/monthScroll'
import { formatMeasureSummary } from '../domain/measures'
import { formatWishPrice } from '../domain/wishes'
import { migrateBackupData, parseBackup } from '../backup/json'
import { layoutDays, resolveActiveDateForScroll, upperThirdScrollTop, timeToY } from '../time/timeline'
import { computeDrawerBackdropProgress, computeDrawerDetents } from '../ds/useBottomDrawer'
import { resolvePanelDetent } from '../ds/gestures'

test('formatNumericDate always formats dd.mm and dd.mm.yyyy with dots (never slashes)', () => {
  assert.equal(formatNumericDate('2026-12-02'), '02.12')
  assert.equal(formatNumericDate('2026-01-05'), '05.01')
  assert.equal(formatNumericDate('2026-12-02', { withYear: true }), '02.12.2026')
  assert.equal(formatNumericDate(Temporal.PlainDate.from('2026-03-09'), { withYear: true }), '09.03.2026')
  assert.ok(!formatNumericDate('2026-12-02').includes('/'))
  assert.ok(!formatNumericDate('2026-12-02', { withYear: true }).includes('/'))
})

test('formatClockTime, formatHourTick, and formatShiftEndpointCompact handle 24h and 12h AM/PM', () => {
  assert.equal(formatClockTime(0, 5, '24h'), '00:05')
  assert.equal(formatClockTime(0, 5, '12h'), '12:05 AM')
  assert.equal(formatClockTime(12, 0, '12h'), '12:00 PM')
  assert.equal(formatClockTime(15, 30, '24h'), '15:30')
  assert.equal(formatClockTime(15, 30, '12h'), '3:30 PM')

  assert.equal(formatHourTick(0, 0, '24h'), '00:00')
  assert.equal(formatHourTick(0, 0, '12h'), '12 AM')
  assert.equal(formatHourTick(12, 0, '12h'), '12 PM')
  assert.equal(formatHourTick(18, 0, '12h'), '6 PM')

  assert.equal(formatShiftEndpointCompact(9, 0, true, '24h'), '09')
  assert.equal(formatShiftEndpointCompact(9, 0, true, '12h'), '9a')
  assert.equal(formatShiftEndpointCompact(21, 30, false, '12h'), '9:30p')
})

test('week start preference controls weekStartForDate, weekOf, weekday labels, and weekend columns', () => {
  // 2026-12-02 is a Wednesday (dayOfWeek = 3)
  const wed = Temporal.PlainDate.from('2026-12-02')

  assert.equal(weekStartToIsoDay('monday'), 1)
  assert.equal(weekStartToIsoDay('sunday'), 7)
  assert.equal(weekStartToIsoDay('saturday'), 6)

  assert.equal(weekStartForDate(wed, 'uk', 'monday').toString(), '2026-11-30') // Mon
  assert.equal(weekStartForDate(wed, 'uk', 'sunday').toString(), '2026-11-29') // Sun
  assert.equal(weekStartForDate(wed, 'uk', 'saturday').toString(), '2026-11-28') // Sat

  assert.equal(weekDates(wed, 'en', 'sunday').length, 7)
  assert.equal(weekDates(wed, 'en', 'sunday')[0]!.dayOfWeek, 7)
  assert.equal(weekDates(wed, 'en', 'saturday')[0]!.dayOfWeek, 6)

  assert.deepEqual(getWeekdayLabels('uk', 'monday'), ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Нд'])
  assert.deepEqual(getWeekdayLabels('uk', 'sunday'), ['Нд', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'])
  assert.deepEqual(getWeekdayLabels('uk', 'saturday'), ['Сб', 'Нд', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт'])
  assert.deepEqual(getWeekdayLabels('en', 'monday'), ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'])
  assert.deepEqual(getWeekdayLabels('en', 'sunday'), ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'])

  // Weekend columns shift with weekStart
  assert.equal(isWeekendColumn(5, 'uk', 'monday'), true)
  assert.equal(isWeekendColumn(6, 'uk', 'monday'), true)
  assert.equal(isWeekendColumn(0, 'uk', 'sunday'), true)
  assert.equal(isWeekendColumn(6, 'uk', 'sunday'), true)
  assert.equal(isWeekendColumn(0, 'uk', 'saturday'), true)
  assert.equal(isWeekendColumn(1, 'uk', 'saturday'), true)
  assert.equal(isWeekendColumn(2, 'uk', 'saturday'), false)
})

test('currency formatting uses Intl.NumberFormat with canonical symbols for UAH/USD/EUR/GBP/PLN', () => {
  assert.ok(formatCurrencyAmount(1500, 'UAH', 'uk').includes('₴'))
  assert.ok(formatCurrencyAmount(1500, 'USD', 'en').includes('$'))
  assert.ok(formatCurrencyAmount(1500, 'EUR', 'uk').includes('€'))
  assert.ok(formatCurrencyAmount(1500, 'GBP', 'en').includes('£'))
  assert.ok(formatCurrencyAmount(1500, 'PLN', 'uk').includes('zł'))

  const wishOut = formatWishPrice({ amount: '2400', currency: 'UAH' }, 'uk', 'EUR')
  assert.ok(wishOut && wishOut.includes('€') && !wishOut.includes('грн'))

  const measureOut = formatMeasureSummary(
    { kind: 'numeric', current: 500, target: 2000, unit: 'currency' },
    'uk',
    'USD',
  )
  assert.ok(measureOut && measureOut.includes('$') && !measureOut.includes('грн'))
})

test('legacy v3 backup without new preferences and with legacy грн measure imports cleanly with defaults', () => {
  const legacyV3 = {
    format: 'personal-planner',
    schemaVersion: 1,
    databaseVersion: 3,
    exportedAt: '2026-12-01T10:00:00Z',
    data: {
      settings: [
        {
          id: '00000000-0000-4000-8000-000000000001',
          singleton: 'app',
          plannerTimeZone: 'Europe/Kyiv',
          defaultDurationMinutes: 30,
          timeStepMinutes: 15,
          language: 'uk',
          schemaVersion: 1,
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
        },
      ],
      spheres: [
        {
          id: '00000000-0000-4000-8000-000000000002',
          name: 'Фінанси',
          color: '#7EA8BE',
          order: 0,
          measure: null,
          tenDescription: '',
          archivedAt: null,
          schemaVersion: 1,
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
        },
      ],
      balanceEntries: [],
      folders: [],
      projects: [],
      stages: [],
      tasks: [],
      taskPlacements: [],
      goals: [
        {
          id: '00000000-0000-4000-8000-000000000003',
          title: 'Накопичити резерв',
          sphereId: '00000000-0000-4000-8000-000000000002',
          folderId: null,
          startDate: '2026-01-01',
          deadline: '2026-12-31',
          measure: { kind: 'numeric', current: 10000, target: 50000, unit: 'грн' },
          completedAt: null,
          archivedAt: null,
          order: 0,
          schemaVersion: 1,
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
        },
      ],
      shiftTemplates: [],
      shifts: [],
      events: [],
      wishFolders: [],
      wishes: [],
    },
  }

  const migrated = migrateBackupData(3, legacyV3.data) as {
    settings: Array<Record<string, unknown>>
    goals: Array<{ measure?: { unit?: string } }>
  }
  assert.equal(migrated.settings[0]!.theme, 'system')
  assert.equal(migrated.settings[0]!.weekStart, 'monday')
  assert.equal(migrated.settings[0]!.timeFormat, '24h')
  assert.equal(migrated.settings[0]!.currency, 'UAH')
  assert.equal(migrated.goals[0]!.measure?.unit, 'currency')

  const parsed = parseBackup(JSON.stringify(legacyV3))
  assert.equal(parsed.databaseVersion, 4)
  assert.equal(parsed.data.settings[0]!.theme, 'system')
  assert.equal(parsed.data.settings[0]!.weekStart, 'monday')
  assert.equal(parsed.data.settings[0]!.timeFormat, '24h')
  assert.equal(parsed.data.settings[0]!.currency, 'UAH')
  assert.equal(parsed.data.goals[0]!.measure?.kind, 'numeric')
  if (parsed.data.goals[0]!.measure?.kind === 'numeric') {
    assert.equal(parsed.data.goals[0]!.measure.unit, 'currency')
  }
})

test('timeline upper-third placement and active-date resolution agree even in early morning (01:00)', () => {
  const zone = 'Europe/Kyiv'
  const dates = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04']
  const days = layoutDays(dates, zone)
  const viewportHeight = 600

  // 01:00 AM on Dec 2: scrollTop sits inside Dec 1 so 01:00 AM sits at ~1/3 from top (200px)
  const earlyOffset = timeToY('2026-12-02', '2026-12-01T23:00:00Z', zone) // 01:00 Kyiv (UTC+2)
  const scrollTop = upperThirdScrollTop(days, '2026-12-02', earlyOffset, viewportHeight)
  assert.ok(scrollTop !== null)

  // Verify the current-time line sits at ~1/3 viewport height from top
  const dec2 = days.find(d => d.date === '2026-12-02')!
  const nowViewportY = dec2.top + earlyOffset - scrollTop!
  assert.ok(Math.abs(nowViewportY - viewportHeight / 3) < 1)

  // Verify header/selected active date resolves to Dec 2 (NOT Dec 1!)
  assert.equal(resolveActiveDateForScroll(days, scrollTop!, viewportHeight), '2026-12-02')

  // Midday 14:00 on Dec 2 also resolves to Dec 2 with now at 1/3 viewport height
  const middayOffset = timeToY('2026-12-02', '2026-12-02T12:00:00Z', zone) // 14:00 Kyiv
  const middayScroll = upperThirdScrollTop(days, '2026-12-02', middayOffset, viewportHeight)!
  assert.ok(Math.abs(dec2.top + middayOffset - middayScroll - viewportHeight / 3) < 1)
  assert.equal(resolveActiveDateForScroll(days, middayScroll, viewportHeight), '2026-12-02')
})

test('3-detent drawer geometry, backdrop progress, and velocity-based snap resolution', () => {
  const detents = computeDrawerDetents(600, 56)
  assert.equal(detents.collapsed, 56)
  assert.equal(detents.half, 56 + 330)
  assert.equal(detents.full, 56 + 510)

  assert.equal(computeDrawerBackdropProgress(null, false, detents), 0)
  assert.equal(computeDrawerBackdropProgress(null, true, detents), 1)
  assert.equal(computeDrawerBackdropProgress(detents.collapsed, true, detents), 0)
  assert.equal(computeDrawerBackdropProgress(detents.half, true, detents), 1)
  assert.ok(computeDrawerBackdropProgress(detents.collapsed + 165, true, detents) > 0.45)

  // Fast swipe up from half -> full; fast swipe down from half -> collapsed
  assert.equal(resolvePanelDetent(detents.half, 0.9, detents), 'full')
  assert.equal(resolvePanelDetent(detents.half, -0.9, detents), 'collapsed')
  assert.equal(resolvePanelDetent(detents.half, 0, detents), 'half')
})
