/**
 * Tests for the /api/admin/overview endpoint and the new retry-failed
 * action on /api/admin/sync.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { H3Event } from 'h3'

// ── Nitro global stubs ───────────────────────────────────────────────────────
vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
vi.stubGlobal('createError', ({ statusCode, statusMessage, data }: { statusCode: number; statusMessage: string; data?: unknown }) => {
  const err = Object.assign(new Error(statusMessage), { statusCode, statusMessage })
  if (data !== undefined) (err as any).data = data
  return err
})
let _query: Record<string, string> = {}
vi.stubGlobal('getQuery', () => _query)
vi.stubGlobal('readBody', async () => _body)
vi.stubGlobal('useRuntimeConfig', () => ({ public: { version: '3.7.2' } }))

let _body: Record<string, unknown> = {}
function setQuery(q: Record<string, string>) { _query = q }
function setBody(b: Record<string, unknown>) { _body = b }

// ── Mocks ────────────────────────────────────────────────────────────────────
const mockPoolQuery = vi.fn()
vi.mock('../server/storage/db', () => ({
  getPool: () => ({ query: (...args: unknown[]) => mockPoolQuery(...args) }),
  isDbConfigured: () => !!process.env.DATABASE_URL,
}))

const mockGetFailedSyncsForScope = vi.fn()
const mockGetPendingSyncsForScope = vi.fn()
vi.mock('../server/storage/sync-storage', () => ({
  getFailedSyncsForScope: (...args: unknown[]) => mockGetFailedSyncsForScope(...args),
  getPendingSyncsForScope: (...args: unknown[]) => mockGetPendingSyncsForScope(...args),
  getPendingSyncs: vi.fn(async () => []),
  getFailedSyncs: vi.fn(async () => []),
}))

const mockGetSyncStats = vi.fn()
const mockSyncMetricsForDate = vi.fn()
const mockSyncMetricsForDateRange = vi.fn()
const mockSyncGaps = vi.fn()
const mockSyncBulk = vi.fn()
vi.mock('../server/services/sync-service', () => ({
  getSyncStats: (...args: unknown[]) => mockGetSyncStats(...args),
  syncMetricsForDate: (...args: unknown[]) => mockSyncMetricsForDate(...args),
  syncMetricsForDateRange: (...args: unknown[]) => mockSyncMetricsForDateRange(...args),
  syncGaps: (...args: unknown[]) => mockSyncGaps(...args),
  syncBulk: (...args: unknown[]) => mockSyncBulk(...args),
}))

const mockStartYearBackfill = vi.fn()
const mockGetBackfillJob = vi.fn()
vi.mock('../server/services/history-backfill', () => ({
  startYearBackfill: (...args: any[]) => mockStartYearBackfill(...args),
  getBackfillJob: (...args: any[]) => mockGetBackfillJob(...args),
}))

vi.mock('../server/services/github-copilot-usage-api-mock', () => ({
  isMockMode: () => false,
}))

function makeEvent(withAuth = true): H3Event {
  const headers = new Headers()
  if (withAuth) headers.set('Authorization', 'Bearer test')
  return { context: { headers }, node: { req: { url: '/api/admin/overview' } } } as unknown as H3Event
}

// ── Tests ────────────────────────────────────────────────────────────────────
describe('/api/admin/overview', () => {
  const ORIG_DBURL = process.env.DATABASE_URL

  beforeEach(() => {
    vi.clearAllMocks()
    delete process.env.DATABASE_URL
    setQuery({ scope: 'organization', githubOrg: 'cody-test-org' })
  })
  afterEach(() => {
    if (ORIG_DBURL === undefined) delete process.env.DATABASE_URL
    else process.env.DATABASE_URL = ORIG_DBURL
  })

  it('mock mode: reports mock + skips DB probe', async () => {
    setQuery({ scope: 'organization', githubOrg: 'cody-test-org', isDataMocked: 'true' })

    const { default: handler } = await import('../server/api/admin/overview.get')
    const result = await handler(makeEvent())

    expect(result.mode).toBe('mock')
    expect(result.db.connected).toBe(false)
    expect(mockPoolQuery).not.toHaveBeenCalled()
    expect(mockGetSyncStats).not.toHaveBeenCalled()
  })

  it('live mode with DB connected: enriches (writes happen regardless of mode label)', async () => {
    // 1st query: SELECT 1 (probe)
    mockPoolQuery.mockResolvedValueOnce({ rows: [{ '?column?': 1 }] })
    // 2nd query: data range
    mockPoolQuery.mockResolvedValueOnce({
      rows: [{ earliest: '2026-04-01', latest: '2026-06-15' }],
    })
    mockGetSyncStats.mockResolvedValueOnce({
      totalDays: 76, syncedDays: 70, missingDays: 6, missingDates: [],
    })
    mockGetPendingSyncsForScope.mockResolvedValueOnce([])
    mockGetFailedSyncsForScope.mockResolvedValueOnce([])

    const { default: handler } = await import('../server/api/admin/overview.get')
    const result = await handler(makeEvent())

    expect(result.mode).toBe('live')
    expect(result.db.connected).toBe(true)
    expect(result.dataRange).toEqual({ earliest: '2026-04-01', latest: '2026-06-15' })
    expect(result.syncStats.syncedDays).toBe(70)
  })

  it('historical mode: enriches with data range, sync stats and failures', async () => {
    process.env.DATABASE_URL = 'postgres://test'
    // 1st query: SELECT 1 (probe)
    mockPoolQuery.mockResolvedValueOnce({ rows: [{ '?column?': 1 }] })
    // 2nd query: data range
    mockPoolQuery.mockResolvedValueOnce({
      rows: [{ earliest: '2026-04-01', latest: '2026-06-15' }],
    })
    mockGetSyncStats.mockResolvedValueOnce({
      totalDays: 76,
      syncedDays: 70,
      missingDays: 6,
      missingDates: ['2026-04-05', '2026-04-12'],
    })
    mockGetPendingSyncsForScope.mockResolvedValueOnce([])
    mockGetFailedSyncsForScope.mockResolvedValueOnce([
      { metricsDate: '2026-05-01', errorMessage: 'boom', attemptCount: 3, lastAttemptAt: '2026-05-02T00:00:00Z' },
      { metricsDate: '2026-05-02', errorMessage: 'oops', attemptCount: 2 },
    ])

    const { default: handler } = await import('../server/api/admin/overview.get')
    const result = await handler(makeEvent())

    expect(result.mode).toBe('historical')
    expect(result.dataRange).toEqual({ earliest: '2026-04-01', latest: '2026-06-15' })
    expect(result.syncStats.syncedDays).toBe(70)
    expect(result.failedCount).toBe(2)
    expect(result.recentFailures).toHaveLength(2)
    expect(result.recentFailures[0]).toMatchObject({ metricsDate: '2026-05-01', errorMessage: 'boom' })
  })

  it('historical mode: gracefully degrades when DB is down', async () => {
    process.env.DATABASE_URL = 'postgres://test'
    mockPoolQuery.mockRejectedValue(new Error('connection refused'))

    const { default: handler } = await import('../server/api/admin/overview.get')
    const result = await handler(makeEvent())

    expect(result.db.connected).toBe(false)
    expect(result.db.error).toContain('connection refused')
    // Falls back to live mode when DB is unreachable
    expect(result.mode).toBe('live')
    expect(mockGetSyncStats).not.toHaveBeenCalled()
  })
})

describe('/api/admin/sync — retry-failed action', () => {
  const ORIG_DBURL = process.env.DATABASE_URL
  const ORIG_MOCKED = process.env.NUXT_PUBLIC_IS_DATA_MOCKED

  beforeEach(() => {
    vi.clearAllMocks()
    process.env.DATABASE_URL = 'postgres://test'
    process.env.NUXT_PUBLIC_IS_DATA_MOCKED = 'false'
    setQuery({})
    setBody({})
  })
  afterEach(() => {
    if (ORIG_DBURL === undefined) delete process.env.DATABASE_URL
    else process.env.DATABASE_URL = ORIG_DBURL
    if (ORIG_MOCKED === undefined) delete process.env.NUXT_PUBLIC_IS_DATA_MOCKED
    else process.env.NUXT_PUBLIC_IS_DATA_MOCKED = ORIG_MOCKED
  })

  it('returns 0/0 when no failed entries exist', async () => {
    mockGetFailedSyncsForScope.mockResolvedValue([])
    setBody({ action: 'retry-failed', scope: 'organization', githubOrg: 'cody-test-org' })

    const { default: handler } = await import('../server/api/admin/sync.post')
    const result = await handler(makeEvent(true))

    expect(result).toMatchObject({ action: 'retry-failed', retried: 0, successCount: 0, failureCount: 0 })
    expect(mockSyncMetricsForDate).not.toHaveBeenCalled()
  })

  it('re-attempts each failed entry and counts successes/failures', async () => {
    mockGetFailedSyncsForScope.mockResolvedValue([
      { metricsDate: '2026-05-01', errorMessage: 'x', attemptCount: 1 },
      { metricsDate: '2026-05-02', errorMessage: 'y', attemptCount: 1 },
      { metricsDate: '2026-05-03', errorMessage: 'z', attemptCount: 1 },
    ])
    mockSyncMetricsForDate
      .mockResolvedValueOnce({ success: true, date: '2026-05-01', metricsCount: 1 })
      .mockResolvedValueOnce({ success: false, date: '2026-05-02', metricsCount: 0, error: 'still failing' })
      .mockResolvedValueOnce({ success: true, date: '2026-05-03', metricsCount: 1 })
    setBody({ action: 'retry-failed', scope: 'organization', githubOrg: 'cody-test-org' })

    const { default: handler } = await import('../server/api/admin/sync.post')
    const result = await handler(makeEvent(true))

    expect(mockSyncMetricsForDate).toHaveBeenCalledTimes(3)
    expect(result).toMatchObject({
      action: 'retry-failed',
      retried: 3,
      successCount: 2,
      failureCount: 1,
    })
    expect(result.results).toHaveLength(3)
  })
})

describe('/api/admin/sync — backfill-year action', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setQuery({})
    setBody({})
  })

  it('starts a job and returns immediately without waiting for the year sync', async () => {
    mockStartYearBackfill.mockReturnValue({
      ok: true,
      jobId: 'job-year-1',
      since: '2026-01-01',
      until: '2026-09-08',
    })
    setBody({ action: 'backfill-year', scope: 'organization', githubOrg: 'cody-test-org' })

    const { default: handler } = await import('../server/api/admin/sync.post')
    const result = await handler(makeEvent(true))

    expect(result).toEqual({
      action: 'backfill-year',
      jobId: 'job-year-1',
      since: '2026-01-01',
      until: '2026-09-08',
    })
    expect(mockStartYearBackfill).toHaveBeenCalledOnce()
    const params = mockStartYearBackfill.mock.calls[0]![0]
    expect(params.scope).toBe('organization')
    expect(params.identifier).toBe('cody-test-org')
  })

  it('returns 409 when a job is already running for the same org', async () => {
    mockStartYearBackfill.mockReturnValue({
      ok: false,
      conflict: true,
      jobId: 'job-already-running',
    })
    setBody({ action: 'backfill-year', scope: 'organization', githubOrg: 'cody-test-org' })

    const { default: handler } = await import('../server/api/admin/sync.post')
    await expect(handler(makeEvent(true))).rejects.toMatchObject({
      statusCode: 409,
      statusMessage: 'A backfill job is already running for this organization',
      data: {
        error: 'A backfill job is already running for this organization',
        jobId: 'job-already-running',
      },
    })
  })
})

describe('/api/admin/sync-progress', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setQuery({})
  })

  it('returns 400 when jobId is missing', async () => {
    const { default: handler } = await import('../server/api/admin/sync-progress.get')
    await expect(handler(makeEvent(true))).rejects.toMatchObject({ statusCode: 400 })
  })

  it('returns 404 when the job is unknown', async () => {
    mockGetBackfillJob.mockReturnValue(undefined)
    setQuery({ jobId: 'missing' })

    const { default: handler } = await import('../server/api/admin/sync-progress.get')
    await expect(handler(makeEvent(true))).rejects.toMatchObject({ statusCode: 404 })
  })

  it('returns the job snapshot for a known jobId', async () => {
    const snapshot = {
      jobId: 'job-year-1',
      status: 'running',
      phase: 'metrics',
      completedDays: 40,
      totalDays: 252,
      skippedDays: 10,
      failedDays: 1,
      currentDate: '2026-02-10',
      errors: ['2026-02-09: timeout'],
      since: '2026-01-01',
      until: '2026-09-08',
      startedAt: '2026-09-09T06:00:00.000Z',
    }
    mockGetBackfillJob.mockReturnValue(snapshot)
    setQuery({ jobId: 'job-year-1' })

    const { default: handler } = await import('../server/api/admin/sync-progress.get')
    const result = await handler(makeEvent(true))
    expect(result).toEqual(snapshot)
    expect(mockGetBackfillJob).toHaveBeenCalledWith('job-year-1')
  })
})
