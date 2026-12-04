import { Temporal } from '@js-temporal/polyfill'
import { MAX_MONEY_MINOR } from './schemas'
import { formatCurrencyValue, t } from '../i18n'
import type { Goal } from './types'

export function parseMinorAmount(value: string): number | null {
  const match = /^(\d+)(?:[.,](\d{0,2}))?$/.exec(value.trim())
  if (!match) return null
  const amount = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'))
  return Number.isSafeInteger(amount) && amount <= MAX_MONEY_MINOR ? amount : null
}

export function minorAmountInput(amount: number): string {
  return (amount / 100).toFixed(2)
}

export function financialAmountsLabel(finance: NonNullable<Goal['finance']>) {
  const format = (amount: number) => formatCurrencyValue(amount / 100, finance.currency)
  return t('goals.financeAmounts', {
    current: format(finance.currentAmount),
    target: format(finance.targetAmount),
    remaining: format(Math.max(0, finance.targetAmount - finance.currentAmount)),
  })
}

export function financialDeadlineLabel(finance: NonNullable<Goal['finance']>, deadline: string | null, today: string) {
  if (!deadline) return null
  if (deadline === today) return t('goals.financeDueToday')
  if (deadline < today) return t('goals.financeOverdue')
  const start = Temporal.PlainYearMonth.from(today.slice(0, 7))
  const end = Temporal.PlainYearMonth.from(deadline.slice(0, 7))
  const months = start.until(end, { largestUnit: 'months' }).months + 1
  const monthly = Math.ceil(Math.max(0, finance.targetAmount - finance.currentAmount) / months)
  return t('goals.financeMonthly', { amount: formatCurrencyValue(monthly / 100, finance.currency) })
}
