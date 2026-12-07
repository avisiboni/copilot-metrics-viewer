import type { UserUsageRecord } from '../types/copilot-usage'

export interface AssignedSeatLike {
  login: string
  id: number
  name?: string | null
  email?: string | null
}

export function emptyUserUsageFromSeat(seat: AssignedSeatLike): UserUsageRecord {
  return {
    user_login: seat.login,
    user_id: seat.id,
    name: seat.name ?? null,
    email: seat.email ?? null,
    user_initiated_interaction_count: 0,
    code_generation_activity_count: 0,
    code_acceptance_activity_count: 0,
    loc_suggested_to_add_sum: 0,
    loc_added_sum: 0,
    loc_deleted_sum: 0,
    used_agent: false,
    used_chat: false,
    used_cli: false,
    used_copilot_code_review_active: false,
    used_copilot_code_review_passive: false,
    used_copilot_coding_agent: false,
    assigned_seat: true,
    seat_removed: false,
    ai_credits_used: 0,
    ai_credits: { used: 0, source: 'metrics' }
  }
}

/**
 * Keep usage-report users (including people who later lost their seat) and
 * append assigned seats that have no Copilot usage in the selected range.
 */
export function mergeAssignedSeatsIntoUsers(
  users: UserUsageRecord[],
  seats: AssignedSeatLike[]
): UserUsageRecord[] {
  const byLogin = new Map<string, UserUsageRecord>()
  const out: UserUsageRecord[] = []
  const seatLogins = new Set(
    seats.map((seat) => seat.login?.trim().toLowerCase()).filter((login): login is string => Boolean(login))
  )

  for (const user of users) {
    const key = user.user_login?.trim().toLowerCase()
    if (!key || byLogin.has(key)) continue
    const next = {
      ...user,
      assigned_seat: Boolean(user.assigned_seat),
      seat_removed: Boolean(user.seat_removed)
    }
    byLogin.set(key, next)
    out.push(next)
  }

  for (const seat of seats) {
    const key = seat.login?.trim().toLowerCase()
    if (!key) continue
    const existing = byLogin.get(key)
    if (existing) {
      if (!existing.email && seat.email) existing.email = seat.email
      if (!existing.name && seat.name) existing.name = seat.name
      existing.seat_removed = false
      continue
    }
    const stub = emptyUserUsageFromSeat(seat)
    byLogin.set(key, stub)
    out.push(stub)
  }

  if (seatLogins.size > 0) {
    for (const user of out) {
      if (user.assigned_seat) {
        user.seat_removed = false
        continue
      }
      const key = user.user_login?.trim().toLowerCase()
      user.seat_removed = Boolean(key && !seatLogins.has(key))
    }
  }

  return out
}
