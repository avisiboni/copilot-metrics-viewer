import type { CopilotMetrics } from "@/model/Copilot_Metrics";
import type { Metrics } from "@/model/Metrics";
import type { AiAdoptionPhaseAggregate } from "../../shared/types/copilot-usage";
import type { ReportDayTotals } from "../../server/services/github-copilot-usage-api";

interface MetricsApiResponse {
    metrics: Metrics[];
    usage: CopilotMetrics[];
    reportData?: ReportDayTotals[];
    adoptionByPhase?: AiAdoptionPhaseAggregate[];
    /**
     * Current member count of the requested team. Only present for
     * team-scoped requests — it is the denominator for per-person and
     * adoption-percentage metrics in the Teams tab.
     */
    teamMemberCount?: number;
}

export type { MetricsApiResponse };
