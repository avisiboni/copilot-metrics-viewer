/**
 * Unit tests for year-history backfill: year bounds, single-job guard,
 * progress payload shape, and sequential phase order.
 *
 * GitHub and billing HTTP are mocked so these tests never hit the network.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const {
  mockSyncMetricsForDateRange,
  mockSyncBulk,
  mockSyncSeats,
  mockFetchOrganizationBilling,
} = vi.hoisted(() => ({
  mockSyncMetricsForDateRange: vi.fn(),
  mockSyncBulk: vi.fn(),
  mockSyncSeats: vi.fn(),
  mockFetchOrganizationBilling: vi.fn(),
}))

vi.mock('../server/services/sync-service', () => ({
  getLatestAvailableMetricsDate: (now: Date = new Date()) => {
    const yesterday = new Date(now)
    yesterday.setUTCDate(yesterday.getUTCDate() - 1)
    return yesterday.toISOString().slice(0, 10)
  },
  syncMetricsForDateRange: mockSyncMetricsForDateRange,
  syncBulk: mockSyncBulk,
  syncSeats: mockSyncSeats,
}))

vi.mock('../shared/utils/billing-api', () => ({
  fetchOrganizationBilling: (...args: unknown[]) => mockFetchOrganizationBilling(...args),
}))

import {
  countUtcDaysInclusive,
  getBackfillJob,
  getBackfillRunPromise,
  getYearBackfillBounds,
  getYearBackfillSince,
  getYearBackfillUntil,
  resetBackfillJobsForTests,
  startYearBackfill,
  type BackfillJobSnapshot,
} from '../server/services/history-backfill'

const HEADERS = new Headers({ Authorization: 'Bearer test-token' })

const BASE_PARAMS = {
  scope: 'organization' as const,
  identifier: 'test-org',
  headers: HEADERS,
  githubOrg: 'test-org',
}

function instantMetricsSuccess() {
  mockSyncMetricsForDateRange.mockImplementation(async (_s, _i, _since, _until, _h, _t, onProgress) => {
    onProgress?.({ date: '2026-01-02', done: 2, total: 2, skipped: 1, failed: 0 })
    return [
      { success: true, date: '2026-01-01', metricsCount: 1, skipped: true },
      { success: true, date: '2026-01-02', metricsCount: 1 },
    ]
  })
  mockSyncBulk.mockResolvedValue({
    success: true,
    totalDays: 28,
    savedDays: 3,
    skippedDays: 25,
    errors: [],
  })
  mockSyncSeats.mockResolvedValue({
    success: true,
    snapshotDate: '2026-09-09',
    seatCount: 42,
  })
  mockFetchOrganizationBilling.mockResolvedValue({
    available: true,
    detailedUsage: [],
    summaryUsage: [],
    premiumRequestUsage: [],
  })
}

describe('year backfill bounds', () => {
  it('uses Jan 1 of the current UTC calendar year through the latest available metrics day', () => {
    const now = new Date('2026-09-09T15:30:00.000Z')
    expect(getYearBackfillSince(now)).toBe('2026-01-01')
    expect(getYearBackfillUntil(now)).toBe('2026-09-08')
    expect(getYearBackfillBounds(now)).toEqual({ since: '2026-01-01', until: '2026-09-08' })
  })

  it('counts inclusive UTC days for the year window', () => {
    expect(countUtcDaysInclusive('2026-01-01', '2026-01-01')).toBe(1)
    expect(countUtcDaysInclusive('2026-01-01', '2026-01-31')).toBe(31)
    expect(countUtcDaysInclusive('2026-01-01', '2025-12-31')).toBe(0)
  })
})

describe('year backfill jobs', () => {
  beforeEach(() => {
    resetBackfillJobsForTests()
    vi.clearAllMocks()
    instantMetricsSuccess()
  })

  afterEach(async () => {
    resetBackfillJobsForTests()
  })

  it('returns immediately and runs phases in order: metrics → users → seats → billing', async () => {
    const order: string[] = []
    mockSyncMetricsForDateRange.mockImplementation(async () => {
      order.push('metrics')
      return []
    })
    mockSyncBulk.mockImplementation(async () => {
      order.push('users')
      return { success: true, totalDays: 1, savedDays: 1, skippedDays: 0, errors: [] }
    })
    mockSyncSeats.mockImplementation(async () => {
      order.push('seats')
      return { success: true, snapshotDate: '2026-09-09', seatCount: 1 }
    })
    mockFetchOrganizationBilling.mockImplementation(async () => {
      order.push('billing')
      return { available: true, detailedUsage: [], summaryUsage: [], premiumRequestUsage: [] }
    })

    const started = startYearBackfill(BASE_PARAMS)
    expect(started.ok).toBe(true)
    if (!started.ok) throw new Error('expected start to succeed')
    expect(started.jobId).toBeTruthy()
    expect(started.since).toMatch(/^\d{4}-01-01$/)
    expect(started.until).toMatch(/^\d{4}-\d{2}-\d{2}$/)

    await getBackfillRunPromise(started.jobId)
    expect(order).toEqual(['metrics', 'users', 'seats', 'billing'])
  })

  it('rejects a second job for the same org while the first is running', async () => {
    const resolvers: Array<(value: unknown[]) => void> = []
    mockSyncMetricsForDateRange.mockImplementation(
      () => new Promise((resolve) => { resolvers.push(resolve) })
    )

    const first = startYearBackfill(BASE_PARAMS)
    expect(first.ok).toBe(true)
    if (!first.ok) throw new Error('expected first start to succeed')

    const second = startYearBackfill(BASE_PARAMS)
    expect(second).toEqual({ ok: false, conflict: true, jobId: first.jobId })

    const otherOrg = startYearBackfill({ ...BASE_PARAMS, identifier: 'other-org', githubOrg: 'other-org' })
    expect(otherOrg.ok).toBe(true)

    for (const resolve of resolvers) resolve([])
    await getBackfillRunPromise(first.jobId)
    if (otherOrg.ok) await getBackfillRunPromise(otherOrg.jobId)

    instantMetricsSuccess()
    const after = startYearBackfill(BASE_PARAMS)
    expect(after.ok).toBe(true)
    if (after.ok) await getBackfillRunPromise(after.jobId)
  })

  it('exposes a progress snapshot matching the poll API payload shape', async () => {
    const started = startYearBackfill(BASE_PARAMS)
    expect(started.ok).toBe(true)
    if (!started.ok) throw new Error('expected start to succeed')

    await getBackfillRunPromise(started.jobId)
    const snap = getBackfillJob(started.jobId)
    expect(snap).toBeDefined()
    assertProgressPayload(snap!)
    expect(snap!.status).toBe('completed')
    expect(snap!.phase).toBe('done')
    expect(snap!.completedDays).toBe(2)
    expect(snap!.skippedDays).toBe(1)
    expect(snap!.failedDays).toBe(0)
    expect(snap!.users).toEqual({ savedDays: 3, skippedDays: 25 })
    expect(snap!.seats).toEqual({
      success: true,
      snapshotDate: '2026-09-09',
      seatCount: 42,
    })
    expect(snap!.billing).toEqual({ success: true })
    expect(snap!.finishedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
  })

  it('marks the job failed when metrics range sync throws', async () => {
    mockSyncMetricsForDateRange.mockRejectedValue(new Error('GitHub unavailable'))
    const started = startYearBackfill(BASE_PARAMS)
    expect(started.ok).toBe(true)
    if (!started.ok) throw new Error('expected start to succeed')

    await getBackfillRunPromise(started.jobId)
    const snap = getBackfillJob(started.jobId)!
    expect(snap.status).toBe('failed')
    expect(snap.errors.some((e) => e.includes('GitHub unavailable'))).toBe(true)
    expect(mockSyncBulk).not.toHaveBeenCalled()
  })

  it('warms billing with includeDetailedUsage false (Usage & billing default)', async () => {
    const started = startYearBackfill(BASE_PARAMS)
    if (!started.ok) throw new Error('expected start to succeed')
    await getBackfillRunPromise(started.jobId)

    expect(mockFetchOrganizationBilling).toHaveBeenCalledOnce()
    const args = mockFetchOrganizationBilling.mock.calls[0]!
    expect(args[0]).toBe('test-org')
    expect(args[2]).toBe(started.since)
    expect(args[3]).toBe(started.until)
    expect(args[5]).toMatchObject({
      includeDetailedUsage: false,
      includePremiumRequest: true,
    })
  })
})

function assertProgressPayload(snap: BackfillJobSnapshot) {
  expect(snap).toEqual(expect.objectContaining({
    jobId: expect.any(String),
    status: expect.stringMatching(/^(running|completed|failed)$/),
    phase: expect.stringMatching(/^(metrics|users|seats|billing|done)$/),
    completedDays: expect.any(Number),
    totalDays: expect.any(Number),
    skippedDays: expect.any(Number),
    failedDays: expect.any(Number),
    errors: expect.any(Array),
    since: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    until: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    startedAt: expect.any(String),
  }))
  expect(snap.jobId.length).toBeGreaterThan(0)
  expect(Array.isArray(snap.errors)).toBe(true)
}
