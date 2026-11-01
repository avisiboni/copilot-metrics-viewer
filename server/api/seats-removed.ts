/**
 * GET /api/seats-removed
 *
 * Users who had Copilot usage in the selected range but are not in the latest
 * assigned-seat snapshot. Used by Seat analysis to flag and cost former seats.
 */

import { Options } from '@/model/Options'
import { getLatestSeats } from '../storage/seats-storage'
import { getUserActivityBoundsByDateRange } from '../storage/user-day-metrics-storage'
import { fetchOrgMemberDirectory, lookupOrgMember } from '../../shared/utils/org-member-directory'
import type { FormerSeatRecord } from '../../shared/utils/former-seats'

export default defineEventHandler(async (event) => {
  const logger = console
  const query = getQuery(event)
  const options = Options.fromQuery(query, useRuntimeConfig(event).public)
  const scope = options.scope || 'organization'
  const identifier = options.githubOrg || options.githubEnt || ''
  const since = typeof query.since === 'string' ? query.since : undefined
  const until = typeof query.until === 'string' ? query.until : undefined

  if (!identifier) {
    throw createError({ statusCode: 400, statusMessage: 'GitHub org or enterprise must be configured' })
  }
  if (!since || !until) {
    throw createError({ statusCode: 400, statusMessage: 'since and until parameters required' })
  }

  let current: NonNullable<Awaited<ReturnType<typeof getLatestSeats>>> = []
  try {
    current = (await getLatestSeats(scope, identifier)) || []
  } catch (err) {
    logger.warn('Former seats: latest seats lookup failed:', err)
  }
  const currentLogins = new Set(
    current.map((seat) => seat.login?.trim().toLowerCase()).filter(Boolean)
  )

  let bounds: Awaited<ReturnType<typeof getUserActivityBoundsByDateRange>> = []
  try {
    bounds = await getUserActivityBoundsByDateRange(scope, identifier, since, until)
  } catch (err) {
    logger.warn('Former seats: activity bounds lookup failed:', err)
  }

  let directory = null
  if (options.githubOrg && event.context.headers?.has('Authorization')) {
    try {
      directory = await fetchOrgMemberDirectory(options.githubOrg, event.context.headers, logger)
    } catch {
      directory = null
    }
  }

  const former: FormerSeatRecord[] = []
  for (const row of bounds) {
    const key = row.user_login.trim().toLowerCase()
    if (!key || currentLogins.has(key)) continue
    const profile = directory
      ? lookupOrgMember(directory, row.user_login, row.user_id)
      : undefined
    former.push({
      login: row.user_login,
      id: row.user_id,
      first_day: row.first_day,
      last_day: row.last_day,
      email: profile?.email ?? null,
      name: profile?.name ?? null
    })
  }

  return { former, since, until }
})
