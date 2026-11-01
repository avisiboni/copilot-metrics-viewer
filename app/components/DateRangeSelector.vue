<template>
  <v-expansion-panels
    v-model="panelOpen"
    class="date-range-panel"
    variant="accordion"
  >
    <v-expansion-panel value="open">
      <v-expansion-panel-title class="date-range-panel__title" hide-actions>
        <div class="date-range-panel__summary">
          <v-icon size="small" class="date-range-panel__summary-icon">mdi-calendar-range</v-icon>
          <div class="date-range-panel__summary-text">
            <span class="date-range-panel__applied">{{ appliedSummary }}</span>
            <span v-if="billingSuffix" class="date-range-panel__billing">{{ billingSuffix }}</span>
            <span v-if="usageReportSuffix" class="date-range-panel__report">{{ usageReportSuffix }}</span>
            <span v-if="yearJobRunning" class="date-range-panel__syncing">{{ t('dateRange.thisYearFetching') }}</span>
          </div>
          <v-icon
            size="small"
            class="date-range-panel__expand-icon"
            :class="{ 'date-range-panel__expand-icon--open': panelOpen === 'open' }"
          >
            mdi-chevron-down
          </v-icon>
        </div>
      </v-expansion-panel-title>

      <v-expansion-panel-text class="date-range-panel__body">
        <div class="date-range-panel__toolbar">
          <v-text-field
            v-model="fromDate"
            class="date-range-panel__date-field brand-date-field"
            :label="t('dateRange.from')"
            type="date"
            variant="outlined"
            density="compact"
            hide-details
            :min="minDate"
            :max="maxDate"
          />
          <v-text-field
            v-model="toDate"
            class="date-range-panel__date-field brand-date-field"
            :label="t('dateRange.to')"
            type="date"
            variant="outlined"
            density="compact"
            hide-details
            :min="minDate"
            :max="maxDate"
          />
          <v-checkbox
            v-model="excludeHolidays"
            class="date-range-panel__checkbox"
            :label="t('dateRange.excludeHolidays')"
            density="compact"
            hide-details
          />
          <div class="date-range-panel__actions">
            <v-btn
              color="primary"
              variant="outlined"
              size="small"
              class="date-range-panel__action-btn"
              @click="resetToDefault"
            >
              {{ t('dateRange.last28Days') }}
            </v-btn>
            <v-btn
              v-if="enableHistoricalMode"
              color="primary"
              variant="outlined"
              size="small"
              class="date-range-panel__action-btn"
              :loading="yearJobRunning"
              :disabled="yearJobRunning"
              @click="fetchThisYear"
            >
              {{ t('dateRange.thisYear') }}
            </v-btn>
            <v-btn
              color="primary"
              variant="flat"
              size="small"
              class="date-range-panel__action-btn date-range-panel__apply-btn"
              :loading="loading"
              @click="applyDateRange"
            >
              {{ t('common.apply') }}
            </v-btn>
          </div>
        </div>
        <div v-if="enableHistoricalMode" class="date-range-panel__year">
          <p class="date-range-panel__caption">{{ t('dateRange.thisYearCaption') }}</p>
          <div v-if="showYearProgress" class="date-range-panel__progress">
            <template v-if="yearJobRunning || jobProgress">
              <v-progress-linear
                :model-value="progressPercent"
                :indeterminate="progressIndeterminate"
                color="primary"
                bg-color="#e8e8ee"
                height="8"
                rounded
              />
              <div class="date-range-panel__phases">
                <v-chip
                  v-for="phase in yearPhases"
                  :key="phase.id"
                  size="x-small"
                  label
                  :variant="phaseChipVariant(phase.id)"
                  :color="phaseChipColor(phase.id)"
                >
                  {{ t(phase.labelKey) }}
                </v-chip>
              </div>
              <p v-if="progressStatusText" class="date-range-panel__progress-status">
                {{ progressStatusText }}
              </p>
            </template>
            <v-alert
              v-if="jobError"
              type="error"
              variant="tonal"
              density="compact"
              closable
              :close-label="t('common.close')"
              @click:close="jobError = null"
            >
              {{ jobError }}
            </v-alert>
          </div>
        </div>
      </v-expansion-panel-text>
    </v-expansion-panel>
  </v-expansion-panels>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { Options } from '@/model/Options'

type SyncPhase = 'metrics' | 'users' | 'seats' | 'billing' | 'done'
type JobStatus = 'running' | 'completed' | 'failed'

interface SyncProgress {
  jobId: string
  status: JobStatus
  phase: SyncPhase
  completedDays: number
  totalDays: number
  skippedDays: number
  failedDays: number
  currentDate?: string
  errors: string[]
  since: string
  until: string
  startedAt: string
  finishedAt?: string
}

interface BackfillYearResponse {
  action: 'backfill-year'
  jobId: string
  since: string
  until: string
}

const YEAR_PHASES = [
  { id: 'metrics' as const, labelKey: 'dateRange.phaseMetrics' as const },
  { id: 'users' as const, labelKey: 'dateRange.phaseUsers' as const },
  { id: 'seats' as const, labelKey: 'dateRange.phaseSeats' as const },
  { id: 'billing' as const, labelKey: 'dateRange.phaseBilling' as const },
]

const PHASE_ORDER: Record<SyncPhase, number> = {
  metrics: 0,
  users: 1,
  seats: 2,
  billing: 3,
  done: 4,
}

const POLL_MS = 1500

interface Props {
  loading?: boolean
  reportRange?: string | null
  billingRange?: string | null
  /** Earliest date for which data is available (YYYY-MM-DD). */
  minDate?: string
  /** Latest date for which data is available (YYYY-MM-DD). */
  maxDate?: string
  /** Show the This year backfill control (historical / Postgres mode). */
  enableHistoricalMode?: boolean
}

interface Emits {
  (e: 'date-range-changed', value: {
    since?: string
    until?: string
    description: string
    excludeHolidays?: boolean
    refreshDataRange?: boolean
  }): void
}

const props = withDefaults(defineProps<Props>(), {
  loading: false,
  reportRange: null,
  billingRange: null,
  minDate: undefined,
  maxDate: undefined,
  enableHistoricalMode: false,
})

const emit = defineEmits<Emits>()
const { t, apiLocale } = useAppI18n()

const panelOpen = ref<string | undefined>(undefined)

/** Number of days in the default "last N days" window. */
const DEFAULT_WINDOW_DAYS = 28

const fromDate = ref('')
const toDate = ref('')
const excludeHolidays = ref(false)

function formatDate(date: Date): string {
  return date.toISOString().split('T')[0] || ''
}

function parseDate(dateString: string): Date {
  return new Date(dateString + 'T00:00:00.000Z')
}

function computeDefaultRange(): { from: string; to: string } {
  const now = new Date()
  const fallbackLatest = new Date(now.getTime() - 24 * 60 * 60 * 1000)
  const latest = props.maxDate ? parseDate(props.maxDate) : fallbackLatest
  const earliestCandidate = new Date(latest.getTime() - (DEFAULT_WINDOW_DAYS - 1) * 24 * 60 * 60 * 1000)
  const min = props.minDate ? parseDate(props.minDate) : earliestCandidate
  const earliest = earliestCandidate < min ? min : earliestCandidate
  return { from: formatDate(earliest), to: formatDate(latest) }
}

function applyDefaults() {
  const { from, to } = computeDefaultRange()
  fromDate.value = from
  toDate.value = to
}

applyDefaults()

function clamp(value: string): string {
  if (props.minDate && value < props.minDate) return props.minDate
  if (props.maxDate && value > props.maxDate) return props.maxDate
  return value
}

function formatShortDate(date: Date): string {
  return date.toLocaleDateString(apiLocale.value, { day: 'numeric', month: 'short', year: 'numeric' })
}

function dayCount(from: Date, to: Date): number {
  return Math.ceil((to.getTime() - from.getTime()) / (1000 * 60 * 60 * 24)) + 1
}

function isLast28Days(): boolean {
  if (!fromDate.value || !toDate.value) return false
  const def = computeDefaultRange()
  return fromDate.value === def.from && toDate.value === def.to
}

const holidayNoteShort = computed(() =>
  excludeHolidays.value ? t.value('dateRange.exclHolidays') : ''
)

const appliedSummary = computed(() => {
  if (!fromDate.value || !toDate.value) {
    return t.value('dateRange.selectRange')
  }

  const from = parseDate(fromDate.value)
  const to = parseDate(toDate.value)
  const days = dayCount(from, to)
  const holidayNote = holidayNoteShort.value

  if (days === 1) {
    return t.value('dateRange.summarySingle', {
      date: formatShortDate(from),
      holidayNote,
    })
  }
  if (days <= 28 && isLast28Days()) {
    return t.value('dateRange.summaryLast28', { holidayNote })
  }
  return t.value('dateRange.summaryRange', {
    from: formatShortDate(from),
    to: formatShortDate(to),
    days,
    holidayNote,
  })
})

function formatRangeLabel(range: string): string {
  return range.replace(/\s*→\s*/g, '–').replace(/^Day:\s*/i, '')
}

function rangeMatchesSelection(normalized: string): boolean {
  if (!fromDate.value || !toDate.value) return false
  return (
    normalized.includes(fromDate.value) &&
    normalized.includes(toDate.value)
  )
}

const billingSuffix = computed(() => {
  const billing = props.billingRange?.trim()
  if (!billing) return ''
  const normalized = formatRangeLabel(billing)
  if (rangeMatchesSelection(normalized)) return ''
  return t.value('dateRange.billingSuffix', { range: normalized })
})

const usageReportSuffix = computed(() => {
  const report = props.reportRange?.trim()
  if (!report) return ''
  const normalized = formatRangeLabel(report)
  if (rangeMatchesSelection(normalized)) return ''
  return t.value('dateRange.usageReportSuffix', { range: normalized })
})

const dateRangeText = computed(() => {
  if (!fromDate.value || !toDate.value) {
    return t.value('dateRange.selectRange')
  }

  const from = parseDate(fromDate.value)
  const to = parseDate(toDate.value)
  const diffDays = dayCount(from, to)
  const holidayNote = excludeHolidays.value ? t.value('dateRange.excludingHolidays') : ''

  if (diffDays === 1) {
    return t.value('dateRange.forSingleDay', {
      date: from.toLocaleDateString(apiLocale.value),
      holidayNote,
    })
  }
  if (diffDays <= 28 && isLast28Days()) {
    return t.value('dateRange.overLast28', { holidayNote })
  }
  return t.value('dateRange.fromTo', {
    from: from.toLocaleDateString(apiLocale.value),
    to: to.toLocaleDateString(apiLocale.value),
    days: diffDays,
    holidayNote,
  })
})

function resetToDefault() {
  applyDefaults()
}

function applyDateRange() {
  if (!fromDate.value || !toDate.value) {
    return
  }

  fromDate.value = clamp(fromDate.value)
  toDate.value = clamp(toDate.value)

  const from = parseDate(fromDate.value)
  const to = parseDate(toDate.value)

  if (from > to) {
    const temp = fromDate.value
    fromDate.value = toDate.value
    toDate.value = temp
  }

  emit('date-range-changed', {
    since: fromDate.value,
    until: toDate.value,
    description: dateRangeText.value,
    excludeHolidays: excludeHolidays.value
  })
}

const yearPhases = YEAR_PHASES
const yearJobRunning = ref(false)
const jobProgress = ref<SyncProgress | null>(null)
const jobError = ref<string | null>(null)
const preserveSelectionOnRangeUpdate = ref(false)

watch(
  () => [props.minDate, props.maxDate] as const,
  ([newMin, newMax], [oldMin, oldMax]) => {
    if (newMin === oldMin && newMax === oldMax) return
    if (preserveSelectionOnRangeUpdate.value) {
      preserveSelectionOnRangeUpdate.value = false
      return
    }
    applyDefaults()
    applyDateRange()
  }
)

let pollTimer: ReturnType<typeof setTimeout> | null = null
let pollGeneration = 0

const showYearProgress = computed(() =>
  yearJobRunning.value || !!jobProgress.value || !!jobError.value
)

const progressIndeterminate = computed(() => {
  const p = jobProgress.value
  if (!yearJobRunning.value) return false
  if (!p) return true
  return p.phase === 'metrics' && !(p.totalDays > 0)
})

const progressPercent = computed(() => {
  const p = jobProgress.value
  if (!p) return 0
  if (p.status === 'completed' || p.phase === 'done') return 100
  if (p.phase === 'metrics' && p.totalDays > 0) {
    return Math.min(84, Math.round((p.completedDays / p.totalDays) * 85))
  }
  if (p.phase === 'users') return 88
  if (p.phase === 'seats') return 93
  if (p.phase === 'billing') return 97
  return 0
})

const progressStatusText = computed(() => {
  const p = jobProgress.value
  if (!p) {
    return yearJobRunning.value ? t.value('dateRange.progressWorking') : ''
  }
  const fetching = p.currentDate
    ? t.value('dateRange.progressFetching', { date: p.currentDate })
    : ''
  const days = p.totalDays
    ? t.value('dateRange.progressDays', { completed: p.completedDays, total: p.totalDays })
    : ''
  const skipped = p.skippedDays
    ? t.value('dateRange.progressSkipped', { count: p.skippedDays })
    : ''
  return [fetching, days, skipped].filter(Boolean).join(' · ')
})

function currentPhaseIndex(): number {
  const phase = jobProgress.value?.phase ?? 'metrics'
  if (jobProgress.value?.status === 'completed') return PHASE_ORDER.done
  return PHASE_ORDER[phase] ?? 0
}

function phaseChipVariant(phase: Exclude<SyncPhase, 'done'>): 'flat' | 'tonal' | 'outlined' {
  const idx = PHASE_ORDER[phase]
  const current = currentPhaseIndex()
  if (idx < current) return 'tonal'
  if (idx === current) return 'flat'
  return 'outlined'
}

function phaseChipColor(phase: Exclude<SyncPhase, 'done'>): string {
  const idx = PHASE_ORDER[phase]
  const current = currentPhaseIndex()
  if (idx < current) return 'success'
  if (idx === current) return 'primary'
  return 'default'
}

function identityParams(): Record<string, string> {
  const options = Options.fromRoute(useRoute())
  const params = options.toParams()
  const { since: _since, until: _until, excludeHolidays: _holidays, locale: _locale, users: _users, ...identity } = params
  return identity
}

function parseJsonObject(value: string): Record<string, unknown> | undefined {
  const trimmed = value.trim()
  if (!trimmed.startsWith('{')) return undefined
  try {
    const parsed = JSON.parse(trimmed) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
  } catch {
    return undefined
  }
  return undefined
}

function readJobId(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const parsed = parseJsonObject(value)
    return parsed ? readJobId(parsed) : undefined
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const rec = value as { jobId?: unknown; data?: unknown }
  if (typeof rec.jobId === 'string' && rec.jobId.trim()) return rec.jobId.trim()
  return readJobId(rec.data)
}

function getConflictJobId(err: unknown): string | undefined {
  if (!err || typeof err !== 'object') return undefined
  const e = err as {
    statusCode?: number
    status?: number
    data?: unknown
    statusMessage?: string
    message?: string
  }
  if ((e.statusCode ?? e.status) !== 409) return undefined
  return readJobId(e.data) || readJobId(e.statusMessage) || readJobId(e.message)
}

function describeError(err: unknown): string {
  if (err && typeof err === 'object' && 'data' in err) {
    const data = (err as {
      data?: { statusMessage?: string; message?: string; error?: string }
    }).data
    const nested = data?.statusMessage ? parseJsonObject(data.statusMessage) : undefined
    if (typeof nested?.error === 'string' && nested.error) return nested.error
    if (data?.statusMessage) return data.statusMessage
    if (data?.message) return data.message
    if (data?.error) return data.error
  }
  return err instanceof Error ? err.message : String(err)
}

function stopPolling() {
  if (pollTimer) {
    clearTimeout(pollTimer)
    pollTimer = null
  }
}

function applyYearRange(since: string, until: string) {
  if (!since || !until) return
  preserveSelectionOnRangeUpdate.value = true
  fromDate.value = since
  toDate.value = until
  emit('date-range-changed', {
    since: fromDate.value,
    until: toDate.value,
    description: dateRangeText.value,
    excludeHolidays: excludeHolidays.value,
    refreshDataRange: true,
  })
}

function finishJob(progress: SyncProgress) {
  yearJobRunning.value = false
  stopPolling()
  if (progress.status === 'failed') {
    jobProgress.value = progress
    jobError.value = progress.errors?.filter(Boolean).join('; ') || t.value('dateRange.progressFailed')
    return
  }
  jobProgress.value = null
  applyYearRange(progress.since, progress.until)
}

function schedulePoll(jobId: string, generation: number) {
  stopPolling()
  pollTimer = setTimeout(() => {
    void pollProgress(jobId, generation)
  }, POLL_MS)
}

async function pollProgress(jobId: string, generation: number) {
  if (generation !== pollGeneration) return
  try {
    const progress = await $fetch<SyncProgress>('/api/admin/sync-progress', {
      query: { jobId, ...identityParams() },
    })
    if (generation !== pollGeneration) return
    jobProgress.value = progress
    if (progress.status === 'completed' || progress.status === 'failed') {
      finishJob(progress)
      return
    }
    schedulePoll(jobId, generation)
  } catch (err) {
    if (generation !== pollGeneration) return
    yearJobRunning.value = false
    stopPolling()
    jobError.value = describeError(err)
  }
}

async function fetchThisYear() {
  if (yearJobRunning.value) return
  yearJobRunning.value = true
  jobError.value = null
  jobProgress.value = null
  pollGeneration += 1
  const generation = pollGeneration
  try {
    const result = await $fetch<BackfillYearResponse>('/api/admin/sync', {
      method: 'POST',
      body: { action: 'backfill-year', ...identityParams() },
    })
    if (generation !== pollGeneration) return
    jobProgress.value = {
      jobId: result.jobId,
      status: 'running',
      phase: 'metrics',
      completedDays: 0,
      totalDays: 0,
      skippedDays: 0,
      failedDays: 0,
      errors: [],
      since: result.since,
      until: result.until,
      startedAt: new Date().toISOString(),
    }
    void pollProgress(result.jobId, generation)
  } catch (err) {
    if (generation !== pollGeneration) return
    const conflictJobId = getConflictJobId(err)
    if (conflictJobId) {
      void pollProgress(conflictJobId, generation)
      return
    }
    yearJobRunning.value = false
    jobError.value = describeError(err)
  }
}

onMounted(() => {
  applyDateRange()
})

onUnmounted(() => {
  pollGeneration += 1
  stopPolling()
})
</script>

<style scoped>
.date-range-panel {
  width: 100%;
  max-width: 100%;
  margin: 0 0 14px;
}

.date-range-panel :deep(.v-expansion-panels) {
  border-radius: var(--brand-radius-md);
}

.date-range-panel :deep(.v-expansion-panel) {
  background: #fff;
  border: 1px solid color-mix(in srgb, var(--brand-lavender) 80%, white);
  border-radius: var(--brand-radius-md) !important;
  box-shadow: 0 2px 8px rgba(50, 15, 91, 0.06);
  overflow: hidden;
}

.date-range-panel :deep(.v-expansion-panel-title) {
  min-height: 48px;
  padding: 10px 14px;
  gap: 8px;
}

.date-range-panel :deep(.v-expansion-panel-title__content) {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  display: flex;
  justify-content: flex-start;
}

.date-range-panel__expand-icon {
  flex: 0 0 auto;
  color: var(--brand-text);
  opacity: 0.65;
  transition: transform 0.2s ease;
}

.date-range-panel__expand-icon--open {
  transform: rotate(180deg);
}

.date-range-panel :deep(.v-expansion-panel-title__overlay) {
  opacity: 0 !important;
}

.date-range-panel :deep(.v-expansion-panel-title:hover) {
  background: color-mix(in srgb, var(--brand-lavender) 25%, white);
}

.date-range-panel__summary {
  display: flex;
  align-items: center;
  gap: 8px;
  width: auto;
  max-width: 100%;
  min-width: 0;
  font-size: 0.8125rem;
  line-height: 1.3;
  color: var(--brand-text);
}

.date-range-panel__summary-icon {
  flex: 0 0 auto;
  color: var(--brand-primary);
  opacity: 0.9;
}

.date-range-panel__summary-text {
  display: flex;
  flex: 0 1 auto;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  min-width: 0;
}

.date-range-panel__applied {
  font-weight: 600;
}

.date-range-panel__billing {
  font-weight: 600;
  color: var(--brand-primary);
  font-size: 0.75rem;
}

.date-range-panel__report {
  font-weight: 500;
  color: #6e6e7a;
  font-size: 0.75rem;
}

.date-range-panel__body {
  padding-top: 0;
  border-top: 1px solid color-mix(in srgb, var(--brand-lavender) 60%, white);
}

.date-range-panel__toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 8px 10px;
  overflow-x: auto;
  padding-bottom: 2px;
}

.date-range-panel__date-field {
  flex: 0 0 10.5rem;
  min-width: 10.5rem;
}

.date-range-panel__checkbox {
  flex: 0 1 auto;
  min-width: 0;
}

.date-range-panel__checkbox :deep(.v-label) {
  white-space: nowrap;
}

.date-range-panel__actions {
  display: flex;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: center;
  gap: 8px;
  flex: 0 0 auto;
  margin-inline-start: auto;
}

.date-range-panel__action-btn {
  flex: 0 0 auto;
  white-space: nowrap;
}

.date-range-panel__apply-btn {
  background-color: var(--brand-primary) !important;
  color: #fff !important;
}

.date-range-panel__apply-btn:hover,
.date-range-panel__apply-btn:focus-visible {
  background-color: var(--brand-primary-dark) !important;
  color: #fff !important;
}

.date-range-panel__apply-btn :deep(.v-btn__content) {
  color: #fff !important;
}

.date-range-panel__syncing {
  font-weight: 600;
  color: var(--brand-primary);
  font-size: 0.75rem;
}

.date-range-panel__year {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
  padding-top: 10px;
}

.date-range-panel__caption {
  margin: 0;
  font-size: 0.75rem;
  line-height: 1.35;
  color: #6e6e7a;
}

.date-range-panel__progress {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
}

.date-range-panel__phases {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.date-range-panel__progress-status {
  margin: 0;
  font-size: 0.75rem;
  line-height: 1.35;
  color: #6e6e7a;
}
</style>
