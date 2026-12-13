import type {
  AiAdoptionPhase,
  UsageClientTotal,
  UsageFeatureTotal,
  UsageModelFeatureTotal,
  UserAiCredits
} from '../types/copilot-usage'
import { usageNumber } from '../types/copilot-usage'

export type UsageCoachingHintId =
  | 'insufficient_breakdown'
  | 'plan_mode_summary'
  | 'no_plan_mode'
  | 'no_premium_models'
  | 'premium_without_plan'
  | 'high_spend_low_acceptance'
  | 'surface_completion_heavy'
  | 'surface_ask_only'
  | 'client_heavy'
  | 'adoption_nudge'

export type UsageCoachingHintPriority = 'high' | 'medium' | 'low'

export interface UsageCoachingHint {
  id: UsageCoachingHintId
  priority: UsageCoachingHintPriority
  /** Interpolation params for i18n */
  params: Record<string, string | number>
}

export interface UsageCoachingHintInput {
  interactions: number
  generations: number
  acceptances: number
  totals_by_feature?: UsageFeatureTotal[]
  totals_by_model_feature?: UsageModelFeatureTotal[]
  totals_by_client?: UsageClientTotal[]
  ai_credits?: UserAiCredits
  used_agent?: boolean
  used_chat?: boolean
  used_cli?: boolean
  ai_adoption_phase?: AiAdoptionPhase
  engagementScore?: number
  acceptanceRate?: number
}

export const PLAN_MODE_FEATURE = 'chat_panel_plan_mode'
export const AGENT_MODE_FEATURE = 'chat_panel_agent_mode'
export const ASK_MODE_FEATURE = 'chat_panel_ask_mode'
export const EDIT_MODE_FEATURE = 'chat_panel_edit_mode'
export const CODE_COMPLETION_FEATURE = 'code_completion'

const PREMIUM_MODEL_PATTERNS = [
  /opus/i,
  /\bo1[-_]?/i,
  /\bo3[-_]?/i,
  /gpt-4/i,
  /gpt-5/i,
  /sonnet-4/i,
  /claude-4/i,
  /gemini-.*pro/i,
  /deepseek/i
]

const PRIORITY_RANK: Record<UsageCoachingHintPriority, number> = {
  high: 0,
  medium: 1,
  low: 2
}

function featureInteractions(
  rows: UsageFeatureTotal[] | undefined,
  feature: string
): number {
  if (!rows?.length) return 0
  return rows
    .filter((r) => r.feature === feature)
    .reduce((sum, r) => sum + usageNumber(r.user_initiated_interaction_count), 0)
}

function totalFeatureInteractions(rows: UsageFeatureTotal[] | undefined): number {
  if (!rows?.length) return 0
  return rows.reduce(
    (sum, r) => sum + usageNumber(r.user_initiated_interaction_count),
    0
  )
}

function hasBreakdown(input: UsageCoachingHintInput): boolean {
  return (
    (input.totals_by_feature?.length ?? 0) > 0
    || (input.totals_by_model_feature?.length ?? 0) > 0
    || (input.totals_by_client?.length ?? 0) > 0
  )
}

export function isPremiumModelName(model: string): boolean {
  const name = model.trim()
  if (!name) return false
  return PREMIUM_MODEL_PATTERNS.some((pattern) => pattern.test(name))
}

export function modelsForFeature(
  rows: UsageModelFeatureTotal[] | undefined,
  feature: string
): Array<{ model: string; interactions: number }> {
  if (!rows?.length) return []
  const byModel = new Map<string, number>()
  for (const row of rows) {
    if (row.feature !== feature) continue
    const model = (row.model || '').trim()
    if (!model) continue
    const count = usageNumber(row.user_initiated_interaction_count)
    if (count <= 0) continue
    byModel.set(model, (byModel.get(model) || 0) + count)
  }
  return [...byModel.entries()]
    .map(([model, interactions]) => ({ model, interactions }))
    .sort((a, b) => b.interactions - a.interactions)
}

export function premiumModelsUsed(
  rows: UsageModelFeatureTotal[] | undefined
): string[] {
  if (!rows?.length) return []
  const models = new Set<string>()
  for (const row of rows) {
    const model = (row.model || '').trim()
    if (!model || !isPremiumModelName(model)) continue
    if (usageNumber(row.user_initiated_interaction_count) <= 0) continue
    models.add(model)
  }
  return [...models].sort()
}

function formatModelList(models: string[], max = 3): string {
  if (models.length === 0) return ''
  const shown = models.slice(0, max)
  const rest = models.length - shown.length
  return rest > 0 ? `${shown.join(', ')} +${rest}` : shown.join(', ')
}

function clientRequestTotal(rows: UsageClientTotal[] | undefined): number {
  if (!rows?.length) return 0
  return rows.reduce((sum, r) => sum + usageNumber(r.request_count), 0)
}

function topClients(
  rows: UsageClientTotal[] | undefined,
  max = 3
): Array<{ client: string; requests: number }> {
  if (!rows?.length) return []
  return [...rows]
    .map((r) => ({
      client: (r.client || '').trim() || 'unknown',
      requests: usageNumber(r.request_count)
    }))
    .filter((r) => r.requests > 0)
    .sort((a, b) => b.requests - a.requests)
    .slice(0, max)
}

export function buildUsageCoachingHints(input: UsageCoachingHintInput): UsageCoachingHint[] {
  const hints: UsageCoachingHint[] = []
  const interactions = usageNumber(input.interactions)
  const generations = usageNumber(input.generations)
  const acceptances = usageNumber(input.acceptances)
  const acceptanceRate =
    input.acceptanceRate ??
    (generations > 0 ? (acceptances / generations) * 100 : 0)
  const engagement = input.engagementScore ?? 0
  const active = interactions >= 10 || engagement >= 25

  if (interactions > 0 && !hasBreakdown(input)) {
    hints.push({
      id: 'insufficient_breakdown',
      priority: 'low',
      params: {}
    })
    return hints
  }

  const planInteractions = featureInteractions(input.totals_by_feature, PLAN_MODE_FEATURE)
  const askInteractions = featureInteractions(input.totals_by_feature, ASK_MODE_FEATURE)
  const editInteractions = featureInteractions(input.totals_by_feature, EDIT_MODE_FEATURE)
  const agentModeInteractions = featureInteractions(input.totals_by_feature, AGENT_MODE_FEATURE)
  const completionInteractions = featureInteractions(
    input.totals_by_feature,
    CODE_COMPLETION_FEATURE
  )
  const featureTotal = totalFeatureInteractions(input.totals_by_feature)
  const planModels = modelsForFeature(input.totals_by_model_feature, PLAN_MODE_FEATURE)
  const premiumModels = premiumModelsUsed(input.totals_by_model_feature)
  const aiUsed = usageNumber(input.ai_credits?.used)
  const aiUsd = usageNumber(input.ai_credits?.netAmount)
  const chatSurface =
    askInteractions + editInteractions + agentModeInteractions + planInteractions
  const clientRequests = clientRequestTotal(input.totals_by_client)
  const clients = topClients(input.totals_by_client)

  if (planInteractions > 0) {
    hints.push({
      id: 'plan_mode_summary',
      priority: 'low',
      params: {
        interactions: planInteractions,
        models: formatModelList(planModels.map((m) => m.model)) || '—'
      }
    })
  } else if (active && (input.used_chat || input.used_agent)) {
    hints.push({
      id: 'no_plan_mode',
      priority: 'medium',
      params: {}
    })
  }

  if (premiumModels.length > 0 && planInteractions === 0 && active) {
    hints.push({
      id: 'premium_without_plan',
      priority: 'high',
      params: { models: formatModelList(premiumModels) }
    })
  } else if (premiumModels.length === 0 && active && generations >= 5) {
    hints.push({
      id: 'no_premium_models',
      priority: 'medium',
      params: {}
    })
  }

  const costly = aiUsd >= 5 || aiUsed >= 10 || input.ai_credits?.exceedsQuota
  if (costly && acceptanceRate < 35 && generations >= 15) {
    hints.push({
      id: 'high_spend_low_acceptance',
      priority: 'high',
      params: {
        acceptanceRate: Math.round(acceptanceRate),
        spend: aiUsd > 0 ? aiUsd.toFixed(2) : '—'
      }
    })
  }

  // Surface mix: completion-heavy or Ask-only (no Plan/Agent/Edit).
  if (active && featureTotal >= 15) {
    const completionShare = completionInteractions / featureTotal
    if (completionShare >= 0.7 && chatSurface < Math.max(5, featureTotal * 0.1)) {
      hints.push({
        id: 'surface_completion_heavy',
        priority: 'medium',
        params: {
          completionShare: Math.round(completionShare * 100)
        }
      })
    } else if (
      askInteractions >= 10
      && planInteractions === 0
      && agentModeInteractions === 0
      && editInteractions === 0
      && askInteractions >= chatSurface * 0.9
    ) {
      hints.push({
        id: 'surface_ask_only',
        priority: 'medium',
        params: { interactions: askInteractions }
      })
    }
  }

  // Non-IDE clients (OpenCode, Claude Code, Codex, …) with material traffic.
  // Note: GitHub.com-only surfaces (code review / coding agent) are intentionally
  // omitted — Menora source code is not hosted on GitHub.
  if (active && clientRequests >= 20 && clients.length > 0) {
    const top = clients[0]
    if (!top) {
      // no-op — clients.length > 0 but empty after filter
    } else {
      const share =
        interactions > 0
          ? Math.min(100, Math.round((clientRequests / Math.max(interactions, clientRequests)) * 100))
          : 100
      if (share >= 25 || clientRequests >= 40) {
        hints.push({
          id: 'client_heavy',
          priority: 'low',
          params: {
            clients: clients.map((c) => c.client).join(', '),
            requests: clientRequests,
            topClient: top.client
          }
        })
      }
    }
  }

  // Adoption phase nudge for early cohorts with enough activity days signal.
  const phase = input.ai_adoption_phase?.phase
  if (active && (phase === 0 || phase === 1)) {
    hints.push({
      id: 'adoption_nudge',
      priority: phase === 0 ? 'medium' : 'low',
      params: { phase }
    })
  }

  return hints
    .sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority])
    .slice(0, 5)
}
