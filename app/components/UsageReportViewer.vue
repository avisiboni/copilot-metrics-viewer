<template>
  <div class="usage-report pa-4">
    <section class="brand-page-panel">
      <div class="d-flex align-start justify-space-between flex-wrap ga-3">
        <div>
          <h2 class="brand-page-panel__title">{{ t('usageReport.title') }}</h2>
          <p class="usage-report__lead">{{ t('usageReport.hint') }}</p>
        </div>
        <v-btn variant="outlined" :disabled="!report" @click="printReport">
          {{ t('usageReport.print') }}
        </v-btn>
      </div>
      <v-textarea
        v-model="identities"
        :label="t('usageReport.identitiesLabel')"
        rows="3"
        auto-grow
        variant="outlined"
        density="compact"
        hide-details
        class="mt-3"
      />
      <div class="d-flex flex-wrap ga-2 mt-3">
        <v-btn color="primary" :loading="loading" @click="load(false)">
          {{ t('usageReport.run') }}
        </v-btn>
        <v-btn variant="outlined" :loading="loading" @click="load(true)">
          {{ t('usageReport.runAll') }}
        </v-btn>
      </div>
    </section>

    <v-alert v-if="error" type="error" variant="tonal" class="mb-4">{{ error }}</v-alert>
    <p v-else-if="!report" class="text-body-2 text-medium-emphasis">{{ t('usageReport.empty') }}</p>

    <template v-if="report">
      <div class="tiles-container mb-4">
        <v-card v-for="kpi in kpis" :key="kpi.label" class="brand-kpi-card" variant="flat">
          <v-card-text>
            <div class="brand-kpi-card__value">{{ kpi.value }}</div>
            <div class="brand-kpi-card__label">{{ kpi.label }}</div>
          </v-card-text>
        </v-card>
      </div>

      <p v-if="report.quota" class="usage-report__note">
        {{ t('usageReport.quotaNote', { quota: fmt(report.quota) }) }}
        <span v-if="unmatched.length"> {{ t('usageReport.unmatchedTitle') }}: {{ unmatched.join(', ') }}.</span>
      </p>
      <v-alert v-else type="info" variant="tonal" density="compact" class="mb-4">
        {{ t('usageReport.noQuota') }}
      </v-alert>

      <section class="brand-table-shell">
        <header class="brand-table-shell__header">
          <div>
            <h3 class="brand-table-shell__title">{{ t('usageReport.monthlyLines') }}</h3>
            <p class="brand-table-shell__subtitle">{{ t('usageReport.barCaption') }}</p>
          </div>
        </header>
        <div class="usage-report__table">
          <table>
            <thead>
              <tr>
                <th>{{ t('usageReport.user') }}</th>
                <th v-for="month in report.months" :key="month">{{ monthLabel(month) }}</th>
                <th>{{ t('usageReport.total') }}</th>
                <th>{{ t('usageReport.status') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="user in report.users" :key="user.query" :class="{ 'usage-report__missing': !user.found }">
                <td>{{ displayName(user) }}</td>
                <td v-for="month in user.months" :key="month.month">{{ fmt(month.locAdded) }}</td>
                <td>{{ fmt(user.locAdded) }}</td>
                <td>{{ user.found ? t('usageReport.found') : t('usageReport.notFound') }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="usage-report__bars">
          <div v-for="bar in lineBars" :key="bar.key" class="usage-report__bar">
            <div class="usage-report__bar-name">{{ bar.name }}</div>
            <div class="usage-report__track"><div class="usage-report__fill" :style="{ width: bar.width }" /></div>
            <div class="usage-report__bar-num">{{ bar.label }}</div>
          </div>
        </div>
      </section>

      <section class="brand-table-shell">
        <header class="brand-table-shell__header">
          <div>
            <h3 class="brand-table-shell__title">{{ t('usageReport.monthlyCredits') }}</h3>
            <p class="brand-table-shell__subtitle">{{ report.since }} – {{ report.until }}</p>
          </div>
        </header>
        <div class="usage-report__table">
          <table>
            <thead>
              <tr>
                <th>{{ t('usageReport.user') }}</th>
                <th v-for="month in report.months" :key="month">{{ monthLabel(month) }}</th>
                <th>{{ t('usageReport.total') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="user in report.users" :key="`${user.query}-credits`" :class="{ 'usage-report__missing': !user.found }">
                <td>{{ displayName(user) }}</td>
                <td v-for="month in user.months" :key="month.month">{{ creditCell(month.credits) }}</td>
                <td>{{ totalCreditCell(user.credits) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="usage-report__bars">
          <div v-for="bar in creditBars" :key="bar.key" class="usage-report__bar">
            <div class="usage-report__bar-name">{{ bar.name }}</div>
            <div class="usage-report__track"><div class="usage-report__fill usage-report__fill--credit" :style="{ width: bar.width }" /></div>
            <div class="usage-report__bar-num">{{ bar.label }}</div>
          </div>
        </div>
      </section>

      <section class="brand-page-panel">
        <h3 class="brand-page-panel__title">{{ t('usageReport.dailyLines') }}</h3>
        <div class="brand-chart-surface usage-report__chart">
          <Line :data="totalChart('locAdded')" :options="chartOptions" />
        </div>
      </section>
      <section class="brand-page-panel">
        <h3 class="brand-page-panel__title">{{ t('usageReport.dailyCredits') }}</h3>
        <div class="brand-chart-surface usage-report__chart">
          <Line :data="totalChart('credits')" :options="chartOptions" />
        </div>
      </section>

      <section class="brand-table-shell">
        <header class="brand-table-shell__header">
          <div>
            <h3 class="brand-table-shell__title">{{ t('usageReport.dailyEach') }}</h3>
            <p class="brand-table-shell__subtitle">{{ t('usageReport.sparkCaption') }}</p>
          </div>
        </header>
        <div class="usage-report__sparks">
          <div v-for="row in sparkRows" :key="row.key" class="usage-report__spark">
            <div class="usage-report__spark-name">{{ row.name }}</div>
            <svg viewBox="0 0 220 42" class="usage-report__spark-line" role="img">
              <polyline fill="none" stroke="#6436DF" stroke-width="1.6" :points="row.lines" />
            </svg>
            <svg viewBox="0 0 220 42" class="usage-report__spark-line" role="img">
              <polyline fill="none" stroke="#06C5D7" stroke-width="1.6" :points="row.credits" />
            </svg>
          </div>
        </div>
      </section>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Line } from 'vue-chartjs'
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Tooltip,
  Legend,
} from 'chart.js'
import { brandChartOptionsInContainer, brandLineChartOptions, lineDataset } from '@/utils/chart-theme'
import { useAppI18n } from '@/composables/useAppI18n'
import {
  quotaPercent,
  renderUsageReportHtml,
  type UsageCohortReport,
  type UsageCohortUser,
} from '../../shared/utils/usage-cohort-report'

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Tooltip, Legend)

const props = defineProps<{
  dateRange?: { since?: string; until?: string }
}>()

const { t, locale } = useAppI18n()
const identities = ref('')
const includeAll = ref(false)
const loading = ref(false)
const error = ref('')
const report = ref<UsageCohortReport | null>(null)

const numberLocale = computed(() => (locale.value === 'he' ? 'he-IL' : 'en-US'))

function fmt(value: number, digits = 0): string {
  return value.toLocaleString(numberLocale.value, {
    maximumFractionDigits: digits,
    minimumFractionDigits: digits,
  })
}

function monthLabel(month: string): string {
  return new Date(`${month}-01T00:00:00Z`).toLocaleDateString(numberLocale.value, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })
}

function displayName(user: UsageCohortUser): string {
  const name = user.name || user.query
  if (user.login && user.login.toLowerCase() !== name.toLowerCase()) {
    return `${name} (${user.login})`
  }
  return name
}

const unmatched = computed(() =>
  (report.value?.users ?? []).filter((user) => !user.found).map((user) => user.query)
)

const totalLines = computed(() =>
  (report.value?.users ?? []).reduce((sum, user) => sum + user.locAdded, 0)
)
const totalCredits = computed(() =>
  (report.value?.users ?? []).reduce((sum, user) => sum + user.credits, 0)
)
const peakPercent = computed(() => {
  const quota = report.value?.quota ?? 0
  const peak = Math.max(0, ...(report.value?.users ?? []).flatMap((user) => user.months.map((month) => month.credits)))
  return quotaPercent(peak, quota)
})

const kpis = computed(() => [
  { value: fmt(totalLines.value), label: t.value('usageReport.lines') },
  { value: fmt(totalCredits.value, 0), label: t.value('usageReport.credits') },
  { value: peakPercent.value == null ? '—' : `${peakPercent.value}%`, label: t.value('usageReport.peak') },
  { value: String(unmatched.value.length), label: t.value('usageReport.notFoundCount') },
])

function barsFor(pick: (user: UsageCohortUser) => number, digits: number) {
  const users = report.value?.users ?? []
  const max = Math.max(1, ...users.map(pick))
  return users.map((user) => {
    const value = pick(user)
    return {
      key: user.query,
      name: displayName(user),
      width: `${Math.max(0, (value / max) * 100)}%`,
      label: fmt(value, digits),
    }
  })
}

const lineBars = computed(() => barsFor((user) => user.locAdded, 0))
const creditBars = computed(() => barsFor((user) => user.credits, 0))

function sparkline(values: number[]): string {
  const max = Math.max(1, ...values)
  const step = values.length <= 1 ? 0 : 216 / (values.length - 1)
  return values.map((value, index) => {
    const x = 2 + index * step
    const y = 38 - (value / max) * 32
    return `${x.toFixed(1)},${y.toFixed(1)}`
  }).join(' ')
}

const sparkRows = computed(() =>
  (report.value?.users ?? []).map((user) => ({
    key: user.query,
    name: displayName(user),
    lines: sparkline(user.days.map((day) => day.locAdded)),
    credits: sparkline(user.days.map((day) => day.credits)),
  }))
)

const chartDays = computed(() => report.value?.daily.map((day) => day.day.slice(5)) ?? [])

function totalChart(kind: 'locAdded' | 'credits') {
  const current = report.value
  if (!current) return { labels: [] as string[], datasets: [] }
  return {
    labels: chartDays.value,
    datasets: [lineDataset(
      t.value(kind === 'locAdded' ? 'usageReport.lines' : 'usageReport.credits'),
      current.daily.map((day) => day[kind]),
      kind === 'locAdded' ? 0 : 3,
      { fill: true, pointRadius: 0, borderWidth: 2 }
    )],
  }
}

const chartOptions = computed(() => brandLineChartOptions({
  ...brandChartOptionsInContainer,
  plugins: { legend: { display: false } },
}))

function creditCell(credits: number): string {
  const pct = quotaPercent(credits, report.value?.quota ?? 0)
  return pct == null ? fmt(credits, 1) : `${fmt(credits, 1)} · ${pct}%`
}

function totalCreditCell(credits: number): string {
  const quota = report.value?.quota ?? 0
  const months = report.value?.months.length ?? 1
  const pct = quotaPercent(credits, quota * months)
  return pct == null ? fmt(credits, 1) : `${fmt(credits, 1)} · ${pct}%`
}

async function load(allUsers: boolean) {
  const since = props.dateRange?.since
  const until = props.dateRange?.until
  if (!since || !until) {
    error.value = t.value('usageReport.needRange')
    return
  }
  includeAll.value = allUsers
  loading.value = true
  error.value = ''
  try {
    report.value = await $fetch<UsageCohortReport>('/api/usage-report', {
      method: 'POST',
      body: {
        since,
        until,
        identities: allUsers ? '' : identities.value,
      },
    })
  } catch (err) {
    report.value = null
    const fetchError = err as { data?: { message?: string; statusMessage?: string }; message?: string }
    error.value = fetchError.data?.statusMessage || fetchError.data?.message || fetchError.message || t.value('usageReport.error')
  } finally {
    loading.value = false
  }
}

watch(
  () => [props.dateRange?.since, props.dateRange?.until],
  () => {
    if (report.value) load(includeAll.value)
  }
)

function printReport() {
  const current = report.value
  if (!current) return
  const html = renderUsageReportHtml(
    current,
    {
      title: t.value('usageReport.title'),
      lines: t.value('usageReport.monthlyLines'),
      credits: t.value('usageReport.monthlyCredits'),
      user: t.value('usageReport.user'),
      total: t.value('usageReport.total'),
      notFound: t.value('usageReport.notFound'),
      quotaNote: current.quota
        ? t.value('usageReport.quotaNote', { quota: fmt(current.quota) })
        : t.value('usageReport.noQuota'),
      dailyLines: t.value('usageReport.dailyLines'),
      dailyCredits: t.value('usageReport.dailyCredits'),
      source: t.value('usageReport.source'),
    },
    (value) => fmt(value, Number.isInteger(value) ? 0 : 1),
    monthLabel
  )
  const frame = document.createElement('iframe')
  frame.setAttribute('style', 'position:fixed;right:0;bottom:0;width:0;height:0;border:0')
  document.body.appendChild(frame)
  const doc = frame.contentDocument
  if (!doc || !frame.contentWindow) return
  doc.open()
  doc.write(html)
  doc.close()
  frame.contentWindow.focus()
  frame.contentWindow.print()
  window.setTimeout(() => frame.remove(), 1500)
}
</script>

<style scoped>
.usage-report__lead {
  margin: 0;
  max-width: 68ch;
  color: #6e6e7a;
  font-size: 0.875rem;
  line-height: 1.5;
}
.usage-report__note {
  margin: 0 0 16px;
  padding: 12px 14px;
  background: #f7f6fb;
  border-inline-start: 3px solid #6436df;
  color: #343546;
  line-height: 1.5;
}
.usage-report__table {
  overflow-x: auto;
}
.usage-report__table table {
  width: 100%;
  border-collapse: collapse;
}
.usage-report__table th,
.usage-report__table td {
  padding: 8px 14px;
  text-align: start;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.usage-report__table th {
  background: #fafafc;
  color: #7a7a88;
  font-size: 0.7rem;
  font-weight: 600;
}
.usage-report__table td {
  border-top: 1px solid #f0f0f4;
  font-size: 0.8125rem;
}
.usage-report__missing td {
  color: #8a3b2d;
}
.usage-report__bars {
  padding: 8px 18px 16px;
}
.usage-report__bar {
  display: grid;
  grid-template-columns: minmax(140px, 220px) 1fr 72px;
  gap: 10px;
  align-items: center;
  margin: 6px 0;
}
.usage-report__bar-name,
.usage-report__spark-name {
  font-size: 0.8125rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.usage-report__track {
  height: 10px;
  background: #f0f1f6;
  border-radius: 999px;
  overflow: hidden;
}
.usage-report__fill {
  height: 100%;
  background: #6436df;
  border-radius: inherit;
}
.usage-report__fill--credit {
  background: #06c5d7;
}
.usage-report__bar-num {
  font-size: 0.75rem;
  font-variant-numeric: tabular-nums;
  text-align: end;
  color: #5c5c6a;
}
.usage-report__chart {
  position: relative;
  height: 260px;
}
.usage-report__sparks {
  padding: 4px 18px 14px;
}
.usage-report__spark {
  display: grid;
  grid-template-columns: minmax(140px, 220px) 1fr 1fr;
  gap: 12px;
  align-items: center;
  padding: 6px 0;
  border-top: 1px solid #f0f0f4;
}
.usage-report__spark-line {
  width: 100%;
  height: 42px;
  background: #fafafc;
  border-radius: 8px;
}
</style>
