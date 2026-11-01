import { describe, expect, it } from 'vitest'
import { Seat } from '../app/model/Seat'
import {
  formerSeatRecordToSeat,
  mergeCurrentAndFormerSeats,
} from '../shared/utils/former-seats'
import { buildSeatAnalyticsExportRows } from '../shared/utils/seat-analytics-excel'

describe('former seats', () => {
  it('marks reconstructed rows as removed through last usage day', () => {
    const seat = formerSeatRecordToSeat({
      login: 'YuvalCohenM',
      id: 42,
      first_day: '2026-06-21',
      last_day: '2026-07-15',
      email: 'yuval@example.com',
      name: 'Yuval',
    })
    expect(seat.seat_removed).toBe(true)
    expect(seat.removed_at).toBe('2026-07-15')
    expect(seat.login).toBe('YuvalCohenM')
    expect(seat.created_at.startsWith('2026-06-21')).toBe(true)
  })

  it('appends former seats that are not in the current snapshot', () => {
    const current = [
      new Seat({ login: 'alice', id: 1, created_at: '2026-01-01T00:00:00Z' }),
    ]
    const former = [
      formerSeatRecordToSeat({
        login: 'alice',
        id: 1,
        first_day: '2026-06-01',
        last_day: '2026-07-01',
      }),
      formerSeatRecordToSeat({
        login: 'YuvalCohenM',
        id: 2,
        first_day: '2026-06-21',
        last_day: '2026-07-15',
      }),
    ]
    const merged = mergeCurrentAndFormerSeats(current, former)
    expect(merged.map((seat) => seat.login)).toEqual(['alice', 'YuvalCohenM'])
    expect(merged.find((seat) => seat.login === 'YuvalCohenM')?.seat_removed).toBe(true)
    expect(merged.find((seat) => seat.login === 'alice')?.seat_removed).toBe(false)
  })

  it('exports a status column for removed seats', () => {
    const rows = buildSeatAnalyticsExportRows([
      new Seat({ login: 'alice', id: 1, created_at: '2026-01-01T00:00:00Z' }),
      formerSeatRecordToSeat({
        login: 'moshemenora',
        id: 3,
        first_day: '2026-06-21',
        last_day: '2026-08-01',
      }),
    ])
    expect(rows[0]).toContain('Status')
    expect(rows[1]?.[1]).toBe('alice')
    expect(rows[1]?.[2]).toBe('Assigned')
    expect(rows[2]?.[1]).toBe('moshemenora')
    expect(rows[2]?.[2]).toBe('Seat removed')
  })
})
