import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  buildCalendarMonthGrid,
  formatTimeForDisplay,
  formatTimeHHMM,
  getWeekdayHeaders,
  parseTimeHHMM,
  shiftMonth,
  stepHour,
  stepMinute,
  to12Hour,
  to24Hour,
} from './pickerMath'

describe('buildCalendarMonthGrid', () => {
  it('starts grid on Monday when weekStart is monday', () => {
    // December 2026 starts on Tuesday (2026-12-01)
    const cells = buildCalendarMonthGrid(2026, 12, 'monday')
    assert.equal(cells.length % 7, 0)
    assert.equal(cells[0]!.date.dayOfWeek, 1) // Monday 2026-11-30
    assert.equal(cells[0]!.iso, '2026-11-30')
    assert.equal(cells[0]!.inMonth, false)
    assert.equal(cells[1]!.iso, '2026-12-01')
    assert.equal(cells[1]!.inMonth, true)
  })

  it('starts grid on Sunday when weekStart is sunday', () => {
    const cells = buildCalendarMonthGrid(2026, 12, 'sunday')
    assert.equal(cells[0]!.date.dayOfWeek, 7) // Sunday 2026-11-29
    assert.equal(cells[0]!.iso, '2026-11-29')
    assert.equal(cells[2]!.iso, '2026-12-01')
  })

  it('starts grid on Saturday when weekStart is saturday', () => {
    const cells = buildCalendarMonthGrid(2026, 12, 'saturday')
    assert.equal(cells[0]!.date.dayOfWeek, 6) // Saturday 2026-11-28
    assert.equal(cells[0]!.iso, '2026-11-28')
    assert.equal(cells[3]!.iso, '2026-12-01')
  })

  it('shifts months cleanly across year boundaries', () => {
    assert.deepEqual(shiftMonth(2026, 12, 1), { year: 2027, month: 1 })
    assert.deepEqual(shiftMonth(2026, 1, -1), { year: 2025, month: 12 })
  })

  it('returns 7 localized weekday headers aligned with weekStart', () => {
    const enSun = getWeekdayHeaders('en', 'sunday')
    assert.equal(enSun.length, 7)
    assert.equal(enSun[0]!.toLowerCase().startsWith('su'), true)

    const ukMon = getWeekdayHeaders('uk', 'monday')
    assert.equal(ukMon.length, 7)
    assert.equal(ukMon[0]!.toLowerCase().startsWith('пн'), true)
  })
})

describe('time picker math', () => {
  it('parses and formats canonical HH:MM strings safely', () => {
    assert.deepEqual(parseTimeHHMM('09:05'), { hour: 9, minute: 5 })
    assert.deepEqual(parseTimeHHMM('23:59'), { hour: 23, minute: 59 })
    assert.deepEqual(parseTimeHHMM('invalid', { hour: 8, minute: 30 }), { hour: 8, minute: 30 })
    assert.equal(formatTimeHHMM(9, 5), '09:05')
    assert.equal(formatTimeHHMM(24, 60), '00:00')
  })

  it('round-trips every 24h hour through 12h AM/PM conversion', () => {
    for (let h = 0; h < 24; h++) {
      const { hour12, period } = to12Hour(h)
      assert.ok(hour12 >= 1 && hour12 <= 12)
      assert.equal(to24Hour(hour12, period), h)
    }
    assert.deepEqual(to12Hour(0), { hour12: 12, period: 'AM' })
    assert.deepEqual(to12Hour(12), { hour12: 12, period: 'PM' })
  })

  it('steps hours and minutes wrapping cleanly', () => {
    assert.equal(stepHour(23, 1), 0)
    assert.equal(stepHour(0, -1), 23)
    assert.equal(stepMinute(55, 5), 0)
    assert.equal(stepMinute(0, -5), 55)
  })

  it('formats display time in both 24h and 12h modes', () => {
    assert.equal(formatTimeForDisplay('14:05', '24h'), '14:05')
    assert.equal(formatTimeForDisplay('14:05', '12h'), '2:05 PM')
    assert.equal(formatTimeForDisplay('00:30', '12h'), '12:30 AM')
  })
})
