import type { H3Event, EventHandlerRequest } from 'h3'
import { fetchOrgMemberDirectory } from '../../shared/utils/org-member-directory'
import {
  buildUsageCohortReport,
  matchIdentityQueries,
  parseIdentityList,
  type UsageDayInput,
  type UsagePersonProfile,
} from '../../shared/utils/usage-cohort-report'
import { fetchSamlIdentities } from '../services/github-saml-service'
import { baseScope, getUserDayMetricsByDateRange } from '../storage/user-day-metrics-storage'

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/
const MAX_IDENTITIES = 200
const MAX_DAYS = 400

function num(value: unknown): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

function bearerToken(headers: Headers | undefined): string {
  const value = headers?.get('Authorization') ?? ''
  return value.replace(/^(Bearer|token)\s+/i, '').trim()
}

export default defineEventHandler(async (event: H3Event<EventHandlerRequest>) => {
  const config = useRuntimeConfig(event)
  const body = await readBody<{ since?: string; until?: string; identities?: string }>(event)
  const since = typeof body?.since === 'string' ? body.since.trim() : ''
  const until = typeof body?.until === 'string' ? body.until.trim() : ''

  if (!ISO_DAY.test(since) || !ISO_DAY.test(until) || since > until) {
    throw createError({ statusCode: 400, statusMessage: 'since and until must be YYYY-MM-DD' })
  }

  const span = Math.round((Date.parse(`${until}T00:00:00Z`) - Date.parse(`${since}T00:00:00Z`)) / 86400000) + 1
  if (span > MAX_DAYS) {
    throw createError({ statusCode: 400, statusMessage: `Date range is limited to ${MAX_DAYS} days` })
  }

  const org = String(config.public.githubOrg || '')
  const ent = String(config.public.githubEnt || '')
  const scope = String(config.public.scope || 'organization')
  if (scope.includes('team')) {
    throw createError({ statusCode: 422, statusMessage: 'Team scope is not supported for the usage report' })
  }

  const identifier = scope === 'enterprise' ? ent : org
  if (!identifier) {
    throw createError({ statusCode: 422, statusMessage: 'GitHub organization is not configured' })
  }

  const identities = parseIdentityList(typeof body?.identities === 'string' ? body.identities : '')
  if (identities.length > MAX_IDENTITIES) {
    throw createError({ statusCode: 400, statusMessage: `At most ${MAX_IDENTITIES} identities` })
  }

  const stored = await getUserDayMetricsByDateRange(baseScope(scope), identifier, since, until)
  const rows: UsageDayInput[] = stored.map((record) => {
    const data = record as unknown as Record<string, unknown>
    return {
      login: String(data.user_login || ''),
      day: String(data.day || '').slice(0, 10),
      locAdded: num(data.loc_added_sum),
      locSuggested: num(data.loc_suggested_to_add_sum),
      locDeleted: num(data.loc_deleted_sum),
      interactions: num(data.user_initiated_interaction_count),
      credits: num(data.ai_credits_used),
    }
  })

  const profiles: UsagePersonProfile[] = []
  const emailByLogin = new Map<string, string>()
  const samlNameIdToLogin = new Map<string, string>()
  const headers = event.context.headers as Headers | undefined
  const token = bearerToken(headers)

  if (org && headers?.has('Authorization')) {
    try {
      const directory = await fetchOrgMemberDirectory(org, headers, console)
      for (const profile of directory.values()) {
        profiles.push({ login: profile.login, name: profile.name, email: profile.email })
        if (profile.email) emailByLogin.set(profile.login.toLowerCase(), profile.email)
      }
    } catch (error) {
      console.warn('Usage report directory lookup failed:', error)
    }
  }

  if (org && token) {
    const apiBase = String(config.githubApiBaseUrl || 'https://api.github.com')
    const saml = await fetchSamlIdentities(org, token, apiBase)
    for (const [nameId, login] of saml) samlNameIdToLogin.set(nameId, login)
  }

  const logins = [
    ...new Set([
      ...rows.map((row) => row.login),
      ...profiles.map((profile) => profile.login),
      ...samlNameIdToLogin.values(),
    ].filter(Boolean)),
  ]

  const matches = identities.length
    ? matchIdentityQueries(identities, { logins, emailByLogin, samlNameIdToLogin })
    : null

  const quota = Number(config.public.aiCreditsMonthlyQuota) || 0
  return buildUsageCohortReport({
    since,
    until,
    quota,
    rows,
    matches,
    profiles,
  })
})
