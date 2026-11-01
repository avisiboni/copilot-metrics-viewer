/** Cohort usage report: email local-part matching, monthly buckets, daily series. */

export interface UsageDayInput {
  login: string
  day: string
  locAdded: number
  locSuggested: number
  locDeleted: number
  interactions: number
  credits: number
}

export interface UsagePersonProfile {
  login: string
  name?: string | null
  email?: string | null
}

export interface IdentityMatch {
  query: string
  login: string | null
}

export interface UsageCohortMonth {
  month: string
  locAdded: number
  locSuggested: number
  locDeleted: number
  interactions: number
  credits: number
  activeDays: number
}

export interface UsageCohortDay {
  day: string
  locAdded: number
  credits: number
}

export interface UsageCohortUser {
  query: string
  login: string | null
  name: string | null
  email: string | null
  found: boolean
  months: UsageCohortMonth[]
  days: UsageCohortDay[]
  locAdded: number
  credits: number
  activeDays: number
}

export interface UsageCohortReport {
  since: string
  until: string
  quota: number
  months: string[]
  users: UsageCohortUser[]
  daily: UsageCohortDay[]
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/

export function emailLocalPart(value: string): string {
  const trimmed = value.trim().toLowerCase()
  const at = trimmed.lastIndexOf('@')
  return (at >= 0 ? trimmed.slice(0, at) : trimmed).trim()
}

/** Split a pasted list of emails or logins. Duplicates are dropped. */
export function parseIdentityList(text: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const part of text.split(/[\s,;]+/)) {
    const query = part.trim()
    if (!query) continue
    const key = query.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(query)
  }
  return out
}

export function listDays(since: string, until: string): string[] {
  if (!ISO_DAY.test(since) || !ISO_DAY.test(until) || since > until) return []
  const days: string[] = []
  const cursor = new Date(`${since}T00:00:00Z`)
  const end = new Date(`${until}T00:00:00Z`)
  while (cursor.getTime() <= end.getTime()) {
    days.push(cursor.toISOString().slice(0, 10))
    cursor.setUTCDate(cursor.getUTCDate() + 1)
  }
  return days
}

export function listMonths(since: string, until: string): string[] {
  if (!ISO_DAY.test(since) || !ISO_DAY.test(until) || since > until) return []
  const months: string[] = []
  const cursor = new Date(`${since.slice(0, 7)}-01T00:00:00Z`)
  const end = new Date(`${until.slice(0, 7)}-01T00:00:00Z`)
  while (cursor.getTime() <= end.getTime()) {
    months.push(cursor.toISOString().slice(0, 7))
    cursor.setUTCMonth(cursor.getUTCMonth() + 1)
  }
  return months
}

export function quotaPercent(used: number, quota: number): number | null {
  if (!Number.isFinite(quota) || quota <= 0) return null
  return Math.round((used / quota) * 1000) / 10
}

function roundCredits(value: number): number {
  return Math.round(value * 10) / 10
}

/**
 * Match pasted emails or logins.
 * Local-part comparison ignores the domain. SAML nameId wins over directory email.
 */
export function matchIdentityQueries(
  queries: string[],
  options: {
    logins: string[]
    emailByLogin?: Map<string, string>
    samlNameIdToLogin?: Map<string, string>
  }
): IdentityMatch[] {
  const loginByKey = new Map<string, string>()
  for (const login of options.logins) {
    const key = login.trim().toLowerCase()
    if (key && !loginByKey.has(key)) loginByKey.set(key, login)
  }

  const emailLocalToLogin = new Map<string, string>()
  for (const [loginKey, email] of options.emailByLogin ?? []) {
    const local = emailLocalPart(email)
    if (local && !emailLocalToLogin.has(local)) {
      emailLocalToLogin.set(local, loginByKey.get(loginKey) ?? loginKey)
    }
  }

  const samlLocalToLogin = new Map<string, string>()
  for (const [nameId, login] of options.samlNameIdToLogin ?? []) {
    const local = emailLocalPart(nameId)
    if (local && !samlLocalToLogin.has(local)) samlLocalToLogin.set(local, login)
  }

  const seenLogins = new Set<string>()
  const seenMisses = new Set<string>()
  const matches: IdentityMatch[] = []
  for (const query of queries) {
    const local = emailLocalPart(query)
    const exact = loginByKey.get(query.trim().toLowerCase())
    const saml = samlLocalToLogin.get(local)
    const email = emailLocalToLogin.get(local)
    const login = exact ?? saml ?? email ?? loginByKey.get(local) ?? null
    if (login) {
      const key = login.toLowerCase()
      if (seenLogins.has(key)) continue
      seenLogins.add(key)
    } else {
      const key = query.toLowerCase()
      if (seenMisses.has(key)) continue
      seenMisses.add(key)
    }
    matches.push({ query, login })
  }
  return matches
}

export function buildUsageCohortReport(input: {
  since: string
  until: string
  quota: number
  rows: UsageDayInput[]
  matches: IdentityMatch[] | null
  profiles?: UsagePersonProfile[]
}): UsageCohortReport {
  const days = listDays(input.since, input.until)
  const months = listMonths(input.since, input.until)
  const daySet = new Set(days)

  const profiles = new Map<string, UsagePersonProfile>()
  for (const profile of input.profiles ?? []) {
    profiles.set(profile.login.toLowerCase(), profile)
  }

  const byLogin = new Map<string, UsageDayInput[]>()
  for (const row of input.rows) {
    if (!row.login || !daySet.has(row.day)) continue
    const key = row.login.toLowerCase()
    const list = byLogin.get(key) ?? []
    list.push(row)
    byLogin.set(key, list)
    if (!profiles.has(key)) profiles.set(key, { login: row.login })
  }

  const matches: IdentityMatch[] = input.matches ?? [...byLogin.keys()]
    .sort()
    .map((key) => ({ query: profiles.get(key)?.login ?? key, login: profiles.get(key)?.login ?? key }))

  const users: UsageCohortUser[] = matches.map((match) => {
    const key = match.login?.toLowerCase() ?? ''
    const profile = key ? profiles.get(key) : undefined
    const rows = key ? byLogin.get(key) ?? [] : []
    const monthBuckets = new Map<string, UsageCohortMonth>()
    for (const month of months) {
      monthBuckets.set(month, {
        month,
        locAdded: 0,
        locSuggested: 0,
        locDeleted: 0,
        interactions: 0,
        credits: 0,
        activeDays: 0,
      })
    }
    const dayBuckets = new Map<string, UsageCohortDay>()
    for (const day of days) dayBuckets.set(day, { day, locAdded: 0, credits: 0 })

    for (const row of rows) {
      const month = monthBuckets.get(row.day.slice(0, 7))
      if (month) {
        month.locAdded += row.locAdded
        month.locSuggested += row.locSuggested
        month.locDeleted += row.locDeleted
        month.interactions += row.interactions
        month.credits += row.credits
        month.activeDays += 1
      }
      const day = dayBuckets.get(row.day)
      if (day) {
        day.locAdded += row.locAdded
        day.credits += row.credits
      }
    }

    for (const month of monthBuckets.values()) month.credits = roundCredits(month.credits)
    const series = [...dayBuckets.values()].map((day) => ({
      ...day,
      credits: roundCredits(day.credits),
    }))

    return {
      query: match.query,
      login: match.login,
      name: profile?.name ?? null,
      email: profile?.email ?? null,
      found: Boolean(match.login),
      months: [...monthBuckets.values()],
      days: series,
      locAdded: [...monthBuckets.values()].reduce((sum, month) => sum + month.locAdded, 0),
      credits: roundCredits([...monthBuckets.values()].reduce((sum, month) => sum + month.credits, 0)),
      activeDays: rows.length,
    }
  })

  const daily = days.map((day, index) => {
    let locAdded = 0
    let credits = 0
    for (const user of users) {
      if (!user.found) continue
      locAdded += user.days[index]?.locAdded ?? 0
      credits += user.days[index]?.credits ?? 0
    }
    return { day, locAdded, credits: roundCredits(credits) }
  })

  return {
    since: input.since,
    until: input.until,
    quota: input.quota,
    months,
    users,
    daily,
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

export function polylineSvg(values: number[], color: string, width = 640, height = 140): string {
  const max = Math.max(...values, 1)
  const step = values.length <= 1 ? 0 : (width - 8) / (values.length - 1)
  const points = values.map((value, index) => {
    const x = 4 + index * step
    const y = height - 8 - (value / max) * (height - 16)
    return `${x.toFixed(1)},${y.toFixed(1)}`
  }).join(' ')
  return `<svg viewBox="0 0 ${width} ${height}" width="100%" height="${height}" xmlns="http://www.w3.org/2000/svg" role="img"><polyline fill="none" stroke="${color}" stroke-width="1.6" points="${points}" /></svg>`
}

export interface UsageReportPrintLabels {
  title: string
  lines: string
  credits: string
  user: string
  total: string
  notFound: string
  quotaNote: string
  dailyLines: string
  dailyCredits: string
  source: string
}

/** Printable HTML, including daily line charts, for the browser print dialog. */
export function renderUsageReportHtml(
  report: UsageCohortReport,
  labels: UsageReportPrintLabels,
  formatNumber: (value: number) => string,
  monthLabel: (month: string) => string
): string {
  const monthHeaders = report.months.map((month) => `<th>${escapeHtml(monthLabel(month))}</th>`).join('')
  const lineRows = report.users.map((user) => {
    const cells = user.months.map((month) => `<td>${formatNumber(month.locAdded)}</td>`).join('')
    const name = user.name || user.query
    const status = user.found ? '' : ` · ${escapeHtml(labels.notFound)}`
    return `<tr><td>${escapeHtml(name)}${status}</td>${cells}<td>${formatNumber(user.locAdded)}</td></tr>`
  }).join('')
  const creditRows = report.users.map((user) => {
    const cells = user.months.map((month) => {
      const pct = quotaPercent(month.credits, report.quota)
      const text = pct == null ? formatNumber(month.credits) : `${formatNumber(month.credits)} · ${pct}%`
      return `<td>${text}</td>`
    }).join('')
    const totalPct = quotaPercent(user.credits, report.quota * Math.max(report.months.length, 1))
    const total = totalPct == null
      ? formatNumber(user.credits)
      : `${formatNumber(user.credits)} · ${totalPct}%`
    return `<tr><td>${escapeHtml(user.name || user.query)}</td>${cells}<td>${total}</td></tr>`
  }).join('')

  const personCharts = report.users
    .filter((user) => user.found && (user.locAdded > 0 || user.credits > 0))
    .map((user) => {
      const lines = polylineSvg(user.days.map((day) => day.locAdded), '#1f4e79', 280, 48)
      const credits = polylineSvg(user.days.map((day) => day.credits), '#5b8c5a', 280, 48)
      return `<div class="person"><div class="who">${escapeHtml(user.name || user.query)}</div><div>${lines}</div><div>${credits}</div></div>`
    }).join('')

  return `<!DOCTYPE html>
<html lang="he" dir="rtl">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(labels.title)}</title>
<style>
  body { font-family: Arial, sans-serif; color: #1c2430; font-size: 11px; margin: 16px; }
  h1 { font-size: 20px; margin: 0 0 8px; }
  h2 { font-size: 14px; margin: 16px 0 6px; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border-bottom: 1px solid #e2e8ef; padding: 3px 5px; text-align: right; }
  th { background: #f7f9fb; }
  .muted { color: #5c6b7a; font-size: 10px; }
  .person { display: grid; grid-template-columns: 140px 1fr 1fr; gap: 8px; align-items: center; margin: 4px 0; }
  .who { font-weight: 700; }
</style>
</head>
<body>
<h1>${escapeHtml(labels.title)}</h1>
<p class="muted">${escapeHtml(report.since)} – ${escapeHtml(report.until)}. ${escapeHtml(labels.quotaNote)}</p>
<h2>${escapeHtml(labels.lines)}</h2>
<table><thead><tr><th>${escapeHtml(labels.user)}</th>${monthHeaders}<th>${escapeHtml(labels.total)}</th></tr></thead><tbody>${lineRows}</tbody></table>
<h2>${escapeHtml(labels.credits)}</h2>
<table><thead><tr><th>${escapeHtml(labels.user)}</th>${monthHeaders}<th>${escapeHtml(labels.total)}</th></tr></thead><tbody>${creditRows}</tbody></table>
<h2>${escapeHtml(labels.dailyLines)}</h2>
${polylineSvg(report.daily.map((day) => day.locAdded), '#1f4e79')}
<h2>${escapeHtml(labels.dailyCredits)}</h2>
${polylineSvg(report.daily.map((day) => day.credits), '#5b8c5a')}
<h2>${escapeHtml(labels.dailyLines)} / ${escapeHtml(labels.dailyCredits)}</h2>
${personCharts}
<p class="muted">${escapeHtml(labels.source)}</p>
</body>
</html>`
}
