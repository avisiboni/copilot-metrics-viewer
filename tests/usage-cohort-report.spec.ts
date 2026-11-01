import { describe, expect, test } from 'vitest'
import {
  buildUsageCohortReport,
  emailLocalPart,
  matchIdentityQueries,
  parseIdentityList,
  quotaPercent,
} from '../shared/utils/usage-cohort-report'

describe('usage cohort report', () => {
  test('reads the email local-part and ignores the domain', () => {
    expect(emailLocalPart('SAFIH@MENORA.CO.IL')).toBe('safih')
    expect(emailLocalPart('  safi-h-menora ')).toBe('safi-h-menora')
  })

  test('parses a pasted list once per identity', () => {
    expect(parseIdentityList('SAFIH@menora.co.il, SAFIH@menora.co.il\nELVINAA@x.com')).toEqual([
      'SAFIH@menora.co.il',
      'ELVINAA@x.com',
    ])
  })

  test('matches SAML local-part and keeps people who are not in the org', () => {
    const matches = matchIdentityQueries(
      ['SAFIH@MENORA.CO.IL', 'ELVINAA@MENORAMIVT.CO.IL', 'safi-h-menora'],
      {
        logins: ['safi-h-menora'],
        samlNameIdToLogin: new Map([['safih@menoramivt.net', 'safi-h-menora']]),
      }
    )
    expect(matches).toEqual([
      { query: 'SAFIH@MENORA.CO.IL', login: 'safi-h-menora' },
      { query: 'ELVINAA@MENORAMIVT.CO.IL', login: null },
    ])
  })

  test('builds one row per person, including an empty month and a daily series', () => {
    const report = buildUsageCohortReport({
      since: '2026-07-01',
      until: '2026-08-02',
      quota: 70000,
      matches: [
        { query: 'SAFIH', login: 'safi-h-menora' },
        { query: 'ELVINAA', login: null },
      ],
      profiles: [{ login: 'safi-h-menora', name: 'סאפי חלבי', email: 'safih@menoramivt.net' }],
      rows: [
        {
          login: 'safi-h-menora',
          day: '2026-07-14',
          locAdded: 0,
          locSuggested: 0,
          locDeleted: 0,
          interactions: 1,
          credits: 2.8,
        },
        {
          login: 'safi-h-menora',
          day: '2026-08-02',
          locAdded: 7,
          locSuggested: 1,
          locDeleted: 0,
          interactions: 2,
          credits: 10.2,
        },
      ],
    })

    expect(report.months).toEqual(['2026-07', '2026-08'])
    expect(report.users).toHaveLength(2)
    expect(report.users[1]?.found).toBe(false)
    expect(report.users[1]?.locAdded).toBe(0)
    expect(report.users[0]?.months[0]).toMatchObject({ locAdded: 0, credits: 2.8, activeDays: 1 })
    expect(report.users[0]?.months[1]).toMatchObject({ locAdded: 7, credits: 10.2, activeDays: 1 })
    expect(report.users[0]?.days).toHaveLength(33)
    expect(report.users[0]?.days.find((day) => day.day === '2026-08-02')?.locAdded).toBe(7)
    expect(report.daily.find((day) => day.day === '2026-07-14')?.credits).toBe(2.8)
    expect(quotaPercent(5638, 70000)).toBe(8.1)
    expect(quotaPercent(10, 0)).toBeNull()
  })
})
