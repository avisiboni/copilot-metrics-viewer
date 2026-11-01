import type { UserAiCredits } from '../types/copilot-usage'
import { fetchOrganizationBilling } from './billing-api'
import { fetchOrgAiCreditsByUser } from './billing-org-ai-credits'
import { fetchEnterpriseAiCreditsByUser } from './billing-enterprise-ai-credits'
import { resolveEnterpriseSlug } from './billing-enterprise-premium'
import {
  aggregateAiCreditsFromUserRows,
  buildAiCreditsForUser,
  buildErrorAiCredits,
  buildUnavailableAiCredits,
  type BillingUserFetchError
} from './ai-credits'
import {
  aiCreditsAuthKey,
  aiCreditsUserCacheKey,
  getCachedAiCredits,
  setCachedAiCredits
} from './ai-credits-cache'

export type FetchAiCreditsBatchResult = {
  credits: Record<string, UserAiCredits>
  fromCache: string[]
  orgUserFilterBlocked: boolean
  billingAvailable: boolean
}

export type AiCreditsResolveResult = {
  creditsMap: Map<string, UserAiCredits>
  perUserDataAvailable: boolean
  orgUserFilterBlocked?: boolean
}

/** Resolve per-user AI credits for many logins via billing API (org ?user=, then enterprise). */
export async function resolveAiCreditsFromBillingApi(params: {
  logins: string[]
  org: string
  enterprise?: string
  since: string
  until: string
  headers: HeadersInit
  logger?: Console
}): Promise<AiCreditsResolveResult> {
  const result = await fetchAiCreditsForLogins(params)
  const creditsMap = new Map<string, UserAiCredits>(
    Object.entries(result.credits).map(([k, v]) => [k.toLowerCase(), v])
  )
  const perUserDataAvailable = [...creditsMap.values()].some(
    (c) => c.source === 'billing' && c.used > 0
  )
  return {
    creditsMap,
    perUserDataAvailable,
    orgUserFilterBlocked: result.orgUserFilterBlocked
  }
}

export async function fetchAiCreditsForLogins(params: {
  logins: string[]
  org: string
  enterprise?: string
  since: string
  until: string
  headers: HeadersInit
  logger?: Console
}): Promise<FetchAiCreditsBatchResult> {
  const logger = params.logger ?? console
  const authKey = aiCreditsAuthKey(params.headers)
  const uniqueLogins = [...new Set(params.logins.map((l) => l.trim()).filter(Boolean))]
  const credits: Record<string, UserAiCredits> = {}
  const fromCache: string[] = []
  const missing: string[] = []

  for (const login of uniqueLogins) {
    const cacheKey = aiCreditsUserCacheKey(
      authKey,
      params.org,
      params.enterprise,
      params.since,
      params.until,
      login
    )
    const cached = getCachedAiCredits(cacheKey)
    if (cached) {
      credits[login.toLowerCase()] = cached
      fromCache.push(login)
    } else {
      missing.push(login)
    }
  }

  if (missing.length === 0) {
    return {
      credits,
      fromCache,
      orgUserFilterBlocked: false,
      billingAvailable: true
    }
  }

  const billing = await fetchOrganizationBilling(
    params.org,
    params.headers,
    params.since,
    params.until,
    logger,
    { enterprise: params.enterprise }
  )

  if (!billing.available) {
    for (const login of missing) {
      credits[login.toLowerCase()] = billing.httpStatus
        ? buildErrorAiCredits(billing.httpStatus, billing.reason)
        : buildUnavailableAiCredits()
    }
    return {
      credits,
      fromCache,
      orgUserFilterBlocked: false,
      billingAvailable: false
    }
  }

  let orgUserFilterBlocked = false
  const rows = new Map<string, import('./ai-credits').AiCreditsUserRow>()
  const errors = new Map<string, BillingUserFetchError>()

  const orgResult = await fetchOrgAiCreditsByUser(
    params.org,
    missing,
    params.since,
    params.until,
    params.headers,
    logger
  )
  orgUserFilterBlocked = orgResult.userFilterBlocked
  for (const [login, row] of orgResult.rows) {
    rows.set(login, row)
  }
  for (const [login, error] of orgResult.errors) {
    errors.set(login, error)
  }

  const stillMissing = missing.filter((l) => !rows.has(l.toLowerCase()))
  if (stillMissing.length > 0) {
    const enterpriseSlug = await resolveEnterpriseSlug(
      params.headers,
      params.enterprise,
      logger
    )
    if (enterpriseSlug) {
      const entResult = await fetchEnterpriseAiCreditsByUser(
        enterpriseSlug,
        params.org,
        stillMissing,
        params.since,
        params.until,
        params.headers,
        logger
      )
      for (const [login, row] of entResult.rows) {
        rows.set(login, row)
        errors.delete(login)
      }
      for (const [login, error] of entResult.errors) {
        if (!rows.has(login)) errors.set(login, error)
      }
    }
  }

  const rowCreditsMap = aggregateAiCreditsFromUserRows(rows)

  for (const login of missing) {
    const key = login.toLowerCase()
    let aiCredits = buildAiCreditsForUser(login, rowCreditsMap)
    const fetchError = errors.get(key)
    if (aiCredits && fetchError) {
      aiCredits = {
        ...aiCredits,
        httpStatus: fetchError.status,
        errorReason: fetchError.reason
      }
    }
    if (!aiCredits && fetchError) {
      aiCredits = buildErrorAiCredits(fetchError.status, fetchError.reason)
    }
    if (!aiCredits) {
      aiCredits = orgUserFilterBlocked
        ? buildErrorAiCredits(
            403,
            'Org billing API blocks per-user AI credits for this organization'
          )
        : buildUnavailableAiCredits()
    }
    if (aiCredits) {
      credits[key] = aiCredits
      const cacheKey = aiCreditsUserCacheKey(
        authKey,
        params.org,
        params.enterprise,
        params.since,
        params.until,
        login
      )
      if (aiCredits.source === 'billing') {
        setCachedAiCredits(cacheKey, aiCredits)
      }
    }
  }

  return {
    credits,
    fromCache,
    orgUserFilterBlocked,
    billingAvailable: true
  }
}
