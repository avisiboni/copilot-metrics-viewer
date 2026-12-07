import { describe, expect, it } from 'vitest'
import {
  aggregateSeatHistoryByMonth,
  aggregateSeatsAssignedByMonth,
  applyMonthlySeatUnitPrice,
  buildMonthlySeatInvoiceRows,
  fillMonthlyCountGaps,
  fillMonthlyCountsThrough,
  shouldUseHistoricalMonthlyCounts,
  buildMonthlySeatInvoiceFromOccupancy,
  seatToOccupancy,
} from '../shared/utils/seats-monthly-aggregate'

describe('seats-monthly-aggregate', () => {
  it('picks the latest snapshot per month for historical totals', () => {
    const rows = aggregateSeatHistoryByMonth([
      { snapshot_date: '2026-03-10', total_seats: 30 },
      { snapshot_date: '2026-03-28', total_seats: 35 },
      { snapshot_date: '2026-04-05', total_seats: 38 },
    ])
    expect(rows).toEqual([
      { month: '2026-03', total_seats: 35, snapshot_date: '2026-03-28' },
      { month: '2026-04', total_seats: 38, snapshot_date: '2026-04-05' },
    ])
  })

  it('counts assignments per month from created_at', () => {
    const rows = aggregateSeatsAssignedByMonth([
      { created_at: '2026-01-15T10:00:00Z' },
      { created_at: '2026-03-02T10:00:00Z' },
      { created_at: '2026-03-20T10:00:00Z' },
    ])
    expect(rows).toEqual([
      { month: '2026-01', total_seats: 1 },
      { month: '2026-03', total_seats: 2 },
    ])
  })

  it('builds invoice rows from assignment months (new + existing + cumulative total)', () => {
    const invoice = buildMonthlySeatInvoiceRows(
      [
        { month: '2026-01', total_seats: 18 },
        { month: '2026-02', total_seats: 2 },
        { month: '2026-05', total_seats: 8 },
      ],
      'assignments'
    )
    expect(invoice).toEqual([
      { month: '2026-01', new_seats: 18, existing_seats: 0, removed_seats: 0, total_seats: 18 },
      { month: '2026-02', new_seats: 2, existing_seats: 18, removed_seats: 0, total_seats: 20 },
      { month: '2026-05', new_seats: 8, existing_seats: 20, removed_seats: 0, total_seats: 28 },
    ])
  })

  it('fills calendar gaps with zero new-assignment months', () => {
    const filled = fillMonthlyCountGaps([
      { month: '2026-01', total_seats: 18 },
      { month: '2026-02', total_seats: 2 },
      { month: '2026-04', total_seats: 7 },
    ])
    expect(filled.map((r) => r.month)).toEqual([
      '2026-01',
      '2026-02',
      '2026-03',
      '2026-04',
    ])
    const invoice = buildMonthlySeatInvoiceRows(filled, 'assignments')
    expect(invoice.find((r) => r.month === '2026-03')).toEqual({
      month: '2026-03',
      new_seats: 0,
      existing_seats: 20,
      removed_seats: 0,
      total_seats: 20,
    })
  })

  it('applies unit price to existing and new seats', () => {
    const withCost = applyMonthlySeatUnitPrice(
      [{ month: '2026-02', new_seats: 2, existing_seats: 18, total_seats: 20 }],
      35
    )
    expect(withCost[0]).toMatchObject({
      existing_cost: 630,
      new_cost: 70,
      monthly_cost: 700,
    })
  })

  it('does not use a single historical month when assignments span more months', () => {
    expect(shouldUseHistoricalMonthlyCounts(1, 8)).toBe(false)
    expect(shouldUseHistoricalMonthlyCounts(2, 8)).toBe(false)
    expect(shouldUseHistoricalMonthlyCounts(8, 8)).toBe(true)
    expect(shouldUseHistoricalMonthlyCounts(12, 8)).toBe(true)
    expect(shouldUseHistoricalMonthlyCounts(2, 1)).toBe(true)
  })

  it('carries assignment months through the invoice end month', () => {
    const filled = fillMonthlyCountsThrough(
      [
        { month: '2026-01', total_seats: 18 },
        { month: '2026-02', total_seats: 2 },
      ],
      '2026-04'
    )
    expect(filled.map((r) => r.month)).toEqual(['2026-01', '2026-02', '2026-03', '2026-04'])
    const invoice = buildMonthlySeatInvoiceRows(filled, 'assignments')
    expect(invoice.find((r) => r.month === '2026-04')).toEqual({
      month: '2026-04',
      new_seats: 0,
      existing_seats: 20,
      removed_seats: 0,
      total_seats: 20,
    })
    expect(applyMonthlySeatUnitPrice(invoice, 18).find((r) => r.month === '2026-04')).toMatchObject({
      existing_cost: 360,
      new_cost: 0,
      monthly_cost: 360,
    })
  })

  it('bills removed seats through last known month then drops them', () => {
    const invoice = buildMonthlySeatInvoiceFromOccupancy(
      [
        { created_at: '2026-01-10T00:00:00Z' },
        { created_at: '2026-06-21T00:00:00Z', removed_at: '2026-07-15' },
      ],
      '2026-09'
    )
    expect(invoice.find((r) => r.month === '2026-06')).toEqual({
      month: '2026-06',
      new_seats: 1,
      existing_seats: 1,
      removed_seats: 0,
      total_seats: 2,
    })
    expect(invoice.find((r) => r.month === '2026-07')).toEqual({
      month: '2026-07',
      new_seats: 0,
      existing_seats: 2,
      removed_seats: 0,
      total_seats: 2,
    })
    expect(invoice.find((r) => r.month === '2026-08')).toEqual({
      month: '2026-08',
      new_seats: 0,
      existing_seats: 1,
      removed_seats: 1,
      total_seats: 1,
    })
    expect(invoice.find((r) => r.month === '2026-09')).toMatchObject({
      total_seats: 1,
    })
  })

  it('shows removed seats on the month they drop off the billed count', () => {
    const invoice = buildMonthlySeatInvoiceFromOccupancy(
      [
        { created_at: '2026-01-01T00:00:00Z' },
        { created_at: '2026-01-01T00:00:00Z', removed_at: '2026-06-22' },
        { created_at: '2026-01-01T00:00:00Z', removed_at: '2026-07-13' },
        { created_at: '2026-01-01T00:00:00Z', removed_at: '2026-07-16' },
      ],
      '2026-09'
    )
    expect(invoice.find((r) => r.month === '2026-07')?.removed_seats).toBe(1)
    expect(invoice.find((r) => r.month === '2026-08')?.removed_seats).toBe(2)
    expect(invoice.reduce((sum, row) => sum + row.removed_seats, 0)).toBe(3)
  })

  it('treats seat_removed last activity as occupancy end when removed_at is missing', () => {
    const invoice = buildMonthlySeatInvoiceFromOccupancy(
      [
        { created_at: '2026-01-01T00:00:00Z' },
        seatToOccupancy({
          created_at: '2026-06-21T00:00:00Z',
          seat_removed: true,
          last_activity_at: '2026-07-13T00:00:00Z',
        }),
      ],
      '2026-09'
    )
    expect(invoice.find((r) => r.month === '2026-08')?.removed_seats).toBe(1)
  })

  it('builds invoice rows from historical month-end totals', () => {
    const invoice = buildMonthlySeatInvoiceRows(
      [
        { month: '2026-03', total_seats: 30, snapshot_date: '2026-03-31' },
        { month: '2026-04', total_seats: 35, snapshot_date: '2026-04-30' },
      ],
      'historical'
    )
    expect(invoice).toEqual([
      {
        month: '2026-03',
        new_seats: 30,
        existing_seats: 0,
        removed_seats: 0,
        total_seats: 30,
        snapshot_date: '2026-03-31',
      },
      {
        month: '2026-04',
        new_seats: 5,
        existing_seats: 30,
        removed_seats: 0,
        total_seats: 35,
        snapshot_date: '2026-04-30',
      },
    ])
  })
})
