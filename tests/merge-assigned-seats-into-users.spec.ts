import { describe, expect, it } from 'vitest'
import { mergeAssignedSeatsIntoUsers } from '../shared/utils/merge-assigned-seats-into-users'
import type { UserUsageRecord } from '../shared/types/copilot-usage'

describe('mergeAssignedSeatsIntoUsers', () => {
  it('keeps usage-report users and appends assigned seats with no usage', () => {
    const users: UserUsageRecord[] = [
      {
        user_login: 'alice',
        user_id: 1,
        user_initiated_interaction_count: 12,
        email: null
      }
    ]
    const merged = mergeAssignedSeatsIntoUsers(users, [
      { login: 'alice', id: 1, email: 'alice@org.com', name: 'Alice' },
      { login: 'bob', id: 2, email: 'bob@org.com', name: 'Bob' }
    ])

    expect(merged).toHaveLength(2)
    expect(merged[0].user_login).toBe('alice')
    expect(merged[0].user_initiated_interaction_count).toBe(12)
    expect(merged[0].email).toBe('alice@org.com')
    expect(merged[0].assigned_seat).toBe(false)
    expect(merged[0].seat_removed).toBe(false)
    expect(merged[1]).toMatchObject({
      user_login: 'bob',
      user_id: 2,
      assigned_seat: true,
      seat_removed: false,
      user_initiated_interaction_count: 0,
      email: 'bob@org.com'
    })
  })

  it('marks usage-report users who are no longer assigned a seat', () => {
    const merged = mergeAssignedSeatsIntoUsers(
      [
        { user_login: 'YuvalCohenM', user_id: 10, user_initiated_interaction_count: 4 },
        { user_login: 'alice', user_id: 1, user_initiated_interaction_count: 2 }
      ],
      [{ login: 'alice', id: 1 }]
    )
    expect(merged.find((u) => u.user_login === 'YuvalCohenM')).toMatchObject({
      seat_removed: true,
      assigned_seat: false,
      user_initiated_interaction_count: 4
    })
    expect(merged.find((u) => u.user_login === 'alice')?.seat_removed).toBe(false)
  })

  it('does not duplicate seats already present in the usage report', () => {
    const users: UserUsageRecord[] = [
      { user_login: 'Alice', user_id: 1, user_initiated_interaction_count: 3 }
    ]
    const merged = mergeAssignedSeatsIntoUsers(users, [{ login: 'alice', id: 1 }])
    expect(merged).toHaveLength(1)
  })
})
