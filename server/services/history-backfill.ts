/**
 * In-process year-history backfill jobs.
 *
 * One job per org/enterprise at a time. Jobs are not persisted across
 * process restarts — enough for a single local/docker instance.
 */

import { fetchOrganizationBilling } from '../../shared/utils/billing-api';
import {
  getLatestAvailableMetricsDate,
  syncBulk,
  syncMetricsForDateRange,
  syncSeats,
} from './sync-service';

export type BackfillPhase = 'metrics' | 'users' | 'seats' | 'billing' | 'done';
export type BackfillStatus = 'running' | 'completed' | 'failed';

export interface BackfillJobSnapshot {
  jobId: string;
  status: BackfillStatus;
  phase: BackfillPhase;
  completedDays: number;
  totalDays: number;
  skippedDays: number;
  failedDays: number;
  currentDate?: string;
  errors: string[];
  since: string;
  until: string;
  startedAt: string;
  finishedAt?: string;
  seats?: { success: boolean; snapshotDate: string; seatCount: number; error?: string };
  users?: { savedDays: number; skippedDays: number };
  billing?: { success: boolean; error?: string };
}

export interface YearBackfillParams {
  scope: 'organization' | 'enterprise';
  identifier: string;
  headers: HeadersInit;
  teamSlug?: string;
  githubOrg?: string;
  githubEnt?: string;
}

export type StartYearBackfillResult =
  | { ok: true; jobId: string; since: string; until: string }
  | { ok: false; conflict: true; jobId: string };

const jobs = new Map<string, BackfillJobSnapshot>();
const runningByScope = new Map<string, string>();
const runPromises = new Map<string, Promise<void>>();

function scopeKey(scope: string, identifier: string): string {
  return `${scope}:${identifier}`;
}

function cloneHeaders(headers: HeadersInit): Headers {
  return new Headers(headers);
}

function snapshotOf(job: BackfillJobSnapshot): BackfillJobSnapshot {
  return {
    ...job,
    errors: [...job.errors],
    seats: job.seats ? { ...job.seats } : undefined,
    users: job.users ? { ...job.users } : undefined,
    billing: job.billing ? { ...job.billing } : undefined,
  };
}

/** Inclusive UTC day count for YYYY-MM-DD bounds. */
export function countUtcDaysInclusive(since: string, until: string): number {
  if (since > until) return 0;
  const start = Date.parse(`${since}T00:00:00.000Z`);
  const end = Date.parse(`${until}T00:00:00.000Z`);
  if (Number.isNaN(start) || Number.isNaN(end)) return 0;
  return Math.floor((end - start) / 86_400_000) + 1;
}

/** Jan 1 of the current calendar year (UTC). */
export function getYearBackfillSince(now: Date = new Date()): string {
  return `${now.getUTCFullYear()}-01-01`;
}

/** Latest UTC day GitHub Copilot metrics are expected to cover. */
export function getYearBackfillUntil(now: Date = new Date()): string {
  return getLatestAvailableMetricsDate(now);
}

/** Year-to-latest-available-metrics window used by `backfill-year`. */
export function getYearBackfillBounds(now: Date = new Date()): { since: string; until: string } {
  return {
    since: getYearBackfillSince(now),
    until: getYearBackfillUntil(now),
  };
}

export function getBackfillJob(jobId: string): BackfillJobSnapshot | undefined {
  const job = jobs.get(jobId);
  return job ? snapshotOf(job) : undefined;
}

/** Test helper: await the in-flight run (does not exist for unknown ids). */
export function getBackfillRunPromise(jobId: string): Promise<void> | undefined {
  return runPromises.get(jobId);
}

/** Test helper: drop all in-memory jobs. */
export function resetBackfillJobsForTests(): void {
  jobs.clear();
  runningByScope.clear();
  runPromises.clear();
}

/**
 * Start a year backfill in the background. Returns immediately.
 * Rejects with `{ conflict: true }` when a job is already running for the same org/enterprise.
 */
export function startYearBackfill(params: YearBackfillParams): StartYearBackfillResult {
  const key = scopeKey(params.scope, params.identifier);
  const runningId = runningByScope.get(key);
  if (runningId) {
    const running = jobs.get(runningId);
    if (running && running.status === 'running') {
      return { ok: false, conflict: true, jobId: runningId };
    }
  }

  const { since, until } = getYearBackfillBounds();
  const jobId = crypto.randomUUID();
  const job: BackfillJobSnapshot = {
    jobId,
    status: 'running',
    phase: 'metrics',
    completedDays: 0,
    totalDays: countUtcDaysInclusive(since, until),
    skippedDays: 0,
    failedDays: 0,
    errors: [],
    since,
    until,
    startedAt: new Date().toISOString(),
  };

  jobs.set(jobId, job);
  runningByScope.set(key, jobId);

  const headers = cloneHeaders(params.headers);
  const run = runYearBackfill(job, { ...params, headers }).finally(() => {
    if (runningByScope.get(key) === jobId) {
      runningByScope.delete(key);
    }
  });
  runPromises.set(jobId, run);

  return { ok: true, jobId, since, until };
}

async function runYearBackfill(
  job: BackfillJobSnapshot,
  params: YearBackfillParams
): Promise<void> {
  const logger = console;

  try {
    job.phase = 'metrics';
    const results = await syncMetricsForDateRange(
      params.scope,
      params.identifier,
      job.since,
      job.until,
      params.headers,
      params.teamSlug,
      (progress) => {
        job.currentDate = progress.date;
        job.completedDays = progress.done;
        job.totalDays = progress.total;
        job.skippedDays = progress.skipped;
        job.failedDays = progress.failed;
      }
    );
    for (const result of results) {
      if (!result.success && result.error) {
        job.errors.push(`${result.date}: ${result.error}`);
      }
    }
    delete job.currentDate;

    job.phase = 'users';
    const bulk = await syncBulk(
      params.scope,
      params.identifier,
      params.headers,
      params.teamSlug
    );
    job.users = { savedDays: bulk.savedDays, skippedDays: bulk.skippedDays };
    for (const err of bulk.errors) {
      job.errors.push(`users ${err.date}: ${err.error}`);
    }

    job.phase = 'seats';
    const seats = await syncSeats(params.scope, params.identifier, params.headers);
    job.seats = {
      success: seats.success,
      snapshotDate: seats.snapshotDate,
      seatCount: seats.seatCount,
      ...(seats.error ? { error: seats.error } : {}),
    };
    if (seats.error) {
      job.errors.push(`seats: ${seats.error}`);
    }

    job.phase = 'billing';
    try {
      // Usage & billing (`/api/usage-insights`) fetches summary + premium, not detailed lines.
      const billing = await fetchOrganizationBilling(
        params.githubOrg || params.identifier,
        params.headers,
        job.since,
        job.until,
        logger,
        {
          enterprise: params.githubEnt || (params.scope === 'enterprise' ? params.identifier : undefined),
          includeDetailedUsage: false,
          includePremiumRequest: true,
        }
      );
      if (billing.available) {
        job.billing = { success: true };
      } else {
        const error = billing.reason || 'Billing unavailable';
        job.billing = { success: false, error };
        job.errors.push(`billing: ${error}`);
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      job.billing = { success: false, error: msg };
      job.errors.push(`billing: ${msg}`);
    }

    job.phase = 'done';
    job.status = 'completed';
    job.finishedAt = new Date().toISOString();
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    job.errors.push(msg);
    job.status = 'failed';
    job.finishedAt = new Date().toISOString();
  }
}
