/**
 * Poll year-backfill job progress
 * GET /api/admin/sync-progress?jobId=...
 */

import { getBackfillJob } from '../../services/history-backfill';

export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const jobId = typeof query.jobId === 'string' ? query.jobId.trim() : '';

  if (!jobId) {
    throw createError({
      statusCode: 400,
      statusMessage: 'jobId query parameter required',
    });
  }

  const snapshot = getBackfillJob(jobId);
  if (!snapshot) {
    throw createError({
      statusCode: 404,
      statusMessage: 'Job not found',
    });
  }

  return snapshot;
});
