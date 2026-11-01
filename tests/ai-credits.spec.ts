import { describe, expect, test } from 'vitest'
import type { BillingFetchResult } from '../shared/types/billing-usage'
import {
  aggregateAiCreditsByUser,
  buildAiCreditsForUser,
  enrichRowsWithAiCredits,
  isServerSideTelemetryUser,
  mergeUserAiCredits,
  parseMetricsAiCredits
} from '../shared/utils/ai-credits'

describe('ai-credits', () => {
  test('aggregates AI credit usage from billing detailed lines', () => {
    const billing: BillingFetchResult = {
      available: true,
      detailedUsage: [
        {
          product: 'Copilot',
          sku: 'Copilot AI Credits',
          username: 'alice',
          quantity: 120.5,
          netAmount: 1.2
        },
        {
          product: 'Copilot',
          sku: 'ai unit',
          username: 'bob',
          quantity: 50,
          netAmount: 0.5
        }
      ],
      summaryUsage: [],
      premiumRequestUsage: []
    }

    const map = aggregateAiCreditsByUser(billing)
    expect(map.get('alice')).toMatchObject({
      used: 120.5,
      netAmount: 1.2,
      source: 'billing'
    })
    expect(map.get('bob')).toMatchObject({
      used: 50,
      netAmount: 0.5,
      source: 'billing'
    })
  })

  test('buildAiCreditsForUser returns map entry only', () => {
    const map = new Map([
      [
        'alice',
        {
          used: 42,
          netAmount: 0.42,
          source: 'billing' as const
        }
      ]
    ])
    expect(buildAiCreditsForUser('alice', map)?.used).toBe(42)
    expect(buildAiCreditsForUser('missing', map)).toBeUndefined()
  })

  test('enrichRowsWithAiCredits attaches credits to leaderboard rows', () => {
    const billing: BillingFetchResult = {
      available: true,
      detailedUsage: [
        {
          product: 'Copilot',
          sku: 'Copilot AI Credits',
          username: 'alice',
          quantity: 10,
          netAmount: 0.1
        }
      ],
      summaryUsage: [],
      premiumRequestUsage: []
    }

    const rows = enrichRowsWithAiCredits(
      [{ user_login: 'alice' }, { user_login: 'bob' }],
      billing
    )
    expect(rows[0].ai_credits?.used).toBe(10)
    expect(rows[1].ai_credits).toBeUndefined()
  })

  test('parseMetricsAiCredits maps ai_credits_used from usage metrics reports', () => {
    expect(parseMetricsAiCredits(42.5)).toEqual({ used: 42.5, source: 'metrics' })
    expect(parseMetricsAiCredits(0)).toEqual({ used: 0, source: 'metrics' })
    expect(parseMetricsAiCredits(undefined)).toBeUndefined()
  })

  test('mergeUserAiCredits prefers billing totals and ignores billing 403 when usage credits exist', () => {
    const metrics = parseMetricsAiCredits(10)!
    const billing = { used: 12, netAmount: 1.2, source: 'billing' as const }
    expect(mergeUserAiCredits(metrics, billing)).toEqual(billing)
    expect(mergeUserAiCredits(metrics, undefined)).toEqual(metrics)
    expect(mergeUserAiCredits(undefined, billing)).toEqual(billing)
    const billingError = {
      used: 0,
      source: 'error' as const,
      httpStatus: 403,
      errorReason: 'Forbidden'
    }
    expect(mergeUserAiCredits(metrics, billingError)).toEqual(metrics)
    expect(mergeUserAiCredits(undefined, billingError)).toBeUndefined()
  })

  test('isServerSideTelemetryUser detects activity without breakdown rows', () => {
    expect(
      isServerSideTelemetryUser({
        user_initiated_interaction_count: 3,
        totals_by_feature: [],
        totals_by_model_feature: []
      })
    ).toBe(true)
    expect(
      isServerSideTelemetryUser({
        user_initiated_interaction_count: 3,
        totals_by_feature: [{ feature: 'chat', user_initiated_interaction_count: 1 }]
      })
    ).toBe(false)
  })
})
