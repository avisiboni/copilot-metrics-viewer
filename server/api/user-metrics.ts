import type { H3Event, EventHandlerRequest } from 'h3';
import { emitAuditEvent } from '../utils/audit';
import { createLogger } from '../utils/logger';
import { Options } from '@/model/Options';
import type { UserUsageRecord } from '../../shared/types/copilot-usage';
import { fetchUsersForDateRange } from '../../shared/utils/fetch-users-date-range';
import {
  buildUsersOneDayReportUrl,
  fetch28DayAdoptionPhases,
  fetchNdjsonReport
} from '../../shared/utils/usage-metrics-report';
import { consolidateUserRecords } from '../../shared/utils/usage-insights-aggregate';
import { enrichWithOrgDirectory, fetchOrgMemberDirectory } from '../../shared/utils/org-member-directory';
import { fetchOrganizationBilling } from '../../shared/utils/billing-api';
import { currentUtcMonthRange } from '../../shared/utils/premium-credits';
import { isPremiumCreditsFetchEnabled } from '../../shared/utils/premium-credits-feature';
import { isAiCreditsFetchEnabled } from '../../shared/utils/ai-credits-feature';
import { buildAdoptionPhaseView } from '../../shared/utils/ai-adoption-phase';
import type { AiAdoptionPhaseAggregate } from '../../shared/types/copilot-usage';
import { parseAiAdoptionPhase } from '../../shared/utils/ai-adoption-phase';
import { parseMetricsAiCredits } from '../../shared/utils/ai-credits';
import { restrictUserRowsToSelf } from '../utils/restrict-user-rows';
import { requireTeamMembershipOrAdmin } from '../utils/team-membership';

interface UserMetricsApiResponse {
  reportStartDay?: string;
  reportEndDay?: string;
  reportDay?: string;
  users: UserUsageRecord[];
  adoptionByPhase?: AiAdoptionPhaseAggregate[];
  premiumCredits?: {
    available: boolean;
    periodLabel?: string;
    since?: string;
    until?: string;
    defaultQuota: number;
    reason?: string;
    usersWithBillingData: number;
    perUserDataAvailable?: boolean;
    httpStatus?: number;
    tokenScopes?: string;
    fetchDisabled?: boolean;
  };
  aiCredits?: {
    available: boolean;
    since?: string;
    until?: string;
    reason?: string;
    usersWithBillingData: number;
    perUserDataAvailable?: boolean;
    httpStatus?: number;
    tokenScopes?: string;
    fetchDisabled?: boolean;
  };
}

function billingWindowFromQuery(query: Record<string, unknown>): { since: string; until: string } {
  const day = typeof query.day === 'string' ? query.day.trim() : undefined
  if (day) {
    const d = new Date(`${day}T00:00:00.000Z`)
    const year = d.getUTCFullYear()
    const month = d.getUTCMonth()
    const start = new Date(Date.UTC(year, month, 1))
    const end = new Date(Date.UTC(year, month + 1, 0))
    const fmt = (x: Date) => x.toISOString().slice(0, 10)
    return { since: fmt(start), until: fmt(end) }
  }

  const since = typeof query.since === 'string' ? query.since.trim() : '';
  const until = typeof query.until === 'string' ? query.until.trim() : '';
  if (since && until) {
    return { since, until };
  }
  return currentUtcMonthRange();
}

async function getPremiumCreditsMeta(
  org: string,
  headers: HeadersInit,
  logger: Console,
  defaultQuota: number,
  since: string,
  until: string,
  fetchEnabled: boolean
): Promise<NonNullable<UserMetricsApiResponse['premiumCredits']>> {
  if (!fetchEnabled) {
    return {
      available: false,
      since,
      until,
      defaultQuota,
      usersWithBillingData: 0,
      perUserDataAvailable: false,
      fetchDisabled: true,
    }
  }

  const billing = await fetchOrganizationBilling(org, headers, since, until, logger)
  return {
    available: billing.available,
    since,
    until,
    defaultQuota,
    usersWithBillingData: 0,
    perUserDataAvailable: false,
    reason: billing.available ? undefined : billing.reason,
    httpStatus: billing.httpStatus,
    tokenScopes: billing.tokenScopes
  }
}

async function getAiCreditsMeta(
  org: string,
  headers: HeadersInit,
  logger: Console,
  since: string,
  until: string,
  fetchEnabled: boolean
): Promise<NonNullable<UserMetricsApiResponse['aiCredits']>> {
  if (!fetchEnabled) {
    return {
      available: false,
      since,
      until,
      usersWithBillingData: 0,
      perUserDataAvailable: false,
      fetchDisabled: true,
    }
  }

  const billing = await fetchOrganizationBilling(org, headers, since, until, logger)
  return {
    available: billing.available,
    since,
    until,
    usersWithBillingData: 0,
    perUserDataAvailable: false,
    reason: billing.available ? undefined : billing.reason,
    httpStatus: billing.httpStatus,
    tokenScopes: billing.tokenScopes
  }
}

function mapUserRecord(record: Record<string, unknown>): UserUsageRecord {
  return {
    day: typeof record.day === 'string' ? record.day : undefined,
    user_login: String(record.user_login || ''),
    user_id: typeof record.user_id === 'number' ? record.user_id : Number(record.user_id) || 0,
    user_initiated_interaction_count: Number(record.user_initiated_interaction_count) || 0,
    code_generation_activity_count: Number(record.code_generation_activity_count) || 0,
    code_acceptance_activity_count: Number(record.code_acceptance_activity_count) || 0,
    loc_suggested_to_add_sum: Number(record.loc_suggested_to_add_sum) || 0,
    loc_added_sum: Number(record.loc_added_sum) || 0,
    loc_deleted_sum: Number(record.loc_deleted_sum) || 0,
    last_known_ide_version: (record.last_known_ide_version as string) ?? null,
    last_known_plugin_version: (record.last_known_plugin_version as string) ?? null,
    used_agent: Boolean(record.used_agent),
    used_chat: Boolean(record.used_chat),
    used_cli: Boolean(record.used_cli),
    used_copilot_code_review_active: Boolean(record.used_copilot_code_review_active),
    used_copilot_code_review_passive: Boolean(record.used_copilot_code_review_passive),
    used_copilot_coding_agent: Boolean(record.used_copilot_coding_agent),
    ai_credits_used: Number(record.ai_credits_used) || undefined,
    ai_credits: parseMetricsAiCredits(record.ai_credits_used),
    totals_by_feature: Array.isArray(record.totals_by_feature)
      ? record.totals_by_feature as UserUsageRecord['totals_by_feature']
      : undefined,
    totals_by_ide: Array.isArray(record.totals_by_ide)
      ? record.totals_by_ide as UserUsageRecord['totals_by_ide']
      : undefined,
    totals_by_model_feature: Array.isArray(record.totals_by_model_feature)
      ? record.totals_by_model_feature as UserUsageRecord['totals_by_model_feature']
      : undefined,
    totals_by_language_model: Array.isArray(record.totals_by_language_model)
      ? record.totals_by_language_model as UserUsageRecord['totals_by_language_model']
      : undefined,
    totals_by_client: Array.isArray(record.totals_by_client)
      ? record.totals_by_client as UserUsageRecord['totals_by_client']
      : undefined,
    ai_adoption_phase: parseAiAdoptionPhase(record.ai_adoption_phase)
  };
}

async function loadAdoptionPhases(
  options: Options,
  headers: HeadersInit,
  logger: Console,
  users: UserUsageRecord[]
): Promise<AiAdoptionPhaseAggregate[]> {
  try {
    const orgTotals = await fetch28DayAdoptionPhases(options, headers, logger);
    return buildAdoptionPhaseView(orgTotals, users);
  } catch (error) {
    logger.warn('Adoption phase rollup unavailable:', error);
    return buildAdoptionPhaseView([], users);
  }
}

async function handleUserMetrics(event: H3Event<EventHandlerRequest>) {
  const logger = createLogger('user-metrics', event.context);
  const config = useRuntimeConfig(event);
  const query = getQuery(event);

  const org = config.public.githubOrg;
  const ent = config.public.githubEnt;
  const scope = config.public.scope;
  const day = typeof query.day === 'string' ? query.day : undefined;
  const billingWindow = billingWindowFromQuery(query as Record<string, unknown>);

  const auditDetails = {
    target: (org || ent || 'unknown') as string,
    detail: { scope },
  };
  const auditViewed = async <T>(result: T | Promise<T>): Promise<T> => {
    const data = await result;
    await emitAuditEvent('user_metrics.viewed', { action: 'view', outcome: 'allow', ...auditDetails }, event);
    return data;
  };

  if (scope?.includes('team')) {
    return new Response('Team scope is not supported for user metrics.', { status: 422 });
  }

  if (scope === 'organization' && !org) {
    return new Response('GitHub organization is not configured for user metrics.', { status: 422 });
  }

  if (scope === 'enterprise' && !ent) {
    return new Response('GitHub enterprise is not configured for user metrics.', { status: 422 });
  }

  if (!event.context.headers || !event.context.headers.has('Authorization')) {
    return new Response('No Authentication provided', { status: 401 });
  }

  const options = Options.fromQuery(query, config.public);

  await requireTeamMembershipOrAdmin(
    event,
    (options.scope || 'organization') as 'organization' | 'enterprise' | 'team-organization' | 'team-enterprise',
    options.githubOrg,
    options.githubTeam,
  );

  const defaultQuota = Number(config.public.enterprisePremiumQuota) || 1000;
  const premiumCreditsFetchEnabled = isPremiumCreditsFetchEnabled(config.public);
  const aiCreditsFetchEnabled = isAiCreditsFetchEnabled(config.public);

  try {
    if (day) {
      const metaUrl = buildUsersOneDayReportUrl(options, day);
      const lines = await fetchNdjsonReport(metaUrl, event.context.headers, logger);
      let users = lines.map(mapUserRecord);

      if (org) {
        const directory = await fetchOrgMemberDirectory(org, event.context.headers, logger);
        users = enrichWithOrgDirectory(users, directory);
      }

      const premiumCredits = org
        ? await getPremiumCreditsMeta(
            org,
            event.context.headers,
            logger,
            defaultQuota,
            billingWindow.since,
            billingWindow.until,
            premiumCreditsFetchEnabled
          )
        : undefined;

      const aiCredits = org
        ? await getAiCreditsMeta(
            org,
            event.context.headers,
            logger,
            billingWindow.since,
            billingWindow.until,
            aiCreditsFetchEnabled
          )
        : undefined;

      const adoptionByPhase = await loadAdoptionPhases(options, event.context.headers, logger, users);
      users = await restrictUserRowsToSelf(event, users, { isMocked: options.isDataMocked });

      return auditViewed({
        reportDay: day,
        users,
        adoptionByPhase,
        premiumCredits,
        aiCredits
      } satisfies UserMetricsApiResponse);
    }

    const { users: rangeUsers, reportStartDay, reportEndDay } = await fetchUsersForDateRange(
      options,
      event.context.headers,
      logger
    );

    let users = rangeUsers;

    if (org) {
      const directory = await fetchOrgMemberDirectory(org, event.context.headers, logger);
      users = enrichWithOrgDirectory(users, directory);
    }

    const premiumCredits = org
      ? await getPremiumCreditsMeta(
          org,
          event.context.headers,
          logger,
          defaultQuota,
          billingWindow.since,
          billingWindow.until,
          premiumCreditsFetchEnabled
        )
      : undefined;

    const aiCredits = org
      ? await getAiCreditsMeta(
          org,
          event.context.headers,
          logger,
          billingWindow.since,
          billingWindow.until,
          aiCreditsFetchEnabled
        )
      : undefined;

    const adoptionByPhase = await loadAdoptionPhases(options, event.context.headers, logger, users);
    users = await restrictUserRowsToSelf(event, users, { isMocked: options.isDataMocked });

    return auditViewed({
      reportStartDay,
      reportEndDay,
      users,
      adoptionByPhase,
      premiumCredits,
      aiCredits
    } satisfies UserMetricsApiResponse);
  } catch (error: unknown) {
    logger.error('Error fetching user metrics data:', error);
    const statusCode =
      error && typeof error === 'object' && 'statusCode' in error
        ? (error as { statusCode: number }).statusCode
        : 500;
    const message = error instanceof Error ? error.message : String(error);
    return new Response('Error fetching user metrics data: ' + message, { status: statusCode });
  }
}

export default defineEventHandler(async (event) => {
  try {
    return await handleUserMetrics(event);
  } catch (error) {
    const status = (error as { statusCode?: number })?.statusCode;
    if (status === 401 || status === 403) {
      const options = Options.fromQuery(getQuery(event));
      await emitAuditEvent('user_metrics.denied', {
        action: 'view',
        outcome: 'deny',
        target: options.githubOrg || options.githubEnt || 'unknown',
        detail: { scope: options.scope, team: options.githubTeam },
      }, event);
    }
    throw error;
  }
});
