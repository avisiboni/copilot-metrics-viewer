import type { Seat } from '../../app/model/Seat'
import { Seat as SeatModel } from '../../app/model/Seat'

export interface FormerSeatRecord {
  login: string
  id: number
  first_day: string
  last_day: string
  email?: string | null
  name?: string | null
}

export function formerSeatRecordToSeat(row: FormerSeatRecord): Seat {
  return new SeatModel({
    login: row.login,
    id: row.id,
    created_at: `${row.first_day}T00:00:00.000Z`,
    last_activity_at: `${row.last_day}T00:00:00.000Z`,
    last_activity_editor: '',
    plan_type: '',
    email: row.email ?? null,
    name: row.name ?? null,
    seat_removed: true,
    removed_at: row.last_day
  })
}

export function mergeCurrentAndFormerSeats(
  current: Seat[],
  former: Seat[]
): Seat[] {
  const seen = new Set(current.map((seat) => seat.login?.trim().toLowerCase()).filter(Boolean))
  const extra = former.filter((seat) => {
    const key = seat.login?.trim().toLowerCase()
    return Boolean(key) && !seen.has(key)
  })
  return [...current, ...extra]
}
