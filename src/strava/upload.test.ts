import { Record as Rec } from 'effect'
import { describe, expect, test } from 'vitest'

import {
  authorizeUrl,
  expiresSoon,
  grantsUpload,
  sendable,
  sentOf,
  tokensOf,
  verdictOf,
} from './upload.ts'
import type { Candidate } from './upload.ts'

const run: Candidate = {
  id: 101,
  name: 'Morning Run',
  sport: 'running',
  fit_sub_sport: 'generic',
  start_time: '2026-10-31T06:12:40.000Z',
  day: '2026-10-31',
}

describe('the authorization', () => {
  test("asks Strava for the uploads only, back to the app's callback", () => {
    const url = new URL(
      authorizeUrl({ clientId: '42', redirectUri: 'https://app/strava/callback', state: 's' })
    )
    expect(url.origin + url.pathname).toBe('https://www.strava.com/oauth/authorize')
    expect(Rec.fromEntries(url.searchParams)).toStrictEqual({
      client_id: '42',
      redirect_uri: 'https://app/strava/callback',
      response_type: 'code',
      approval_prompt: 'auto',
      scope: 'activity:write',
      state: 's',
    })
  })

  test('knows when the user unticked the uploads', () => {
    expect(grantsUpload('read,activity:write')).toBe(true)
    expect(grantsUpload('read')).toBe(false)
    expect(grantsUpload(null)).toBe(false)
  })
})

describe('the tokens', () => {
  const expires_at = Date.parse('2026-10-31T13:00:00Z') / 1000

  test('are read with the athlete, whom a refresh does not repeat', () => {
    const answer = { access_token: 'a', refresh_token: 'r', expires_at }
    expect(tokensOf({ ...answer, athlete: { id: 7 } }, null)).toStrictEqual({
      access_token: 'a',
      refresh_token: 'r',
      expires_at: '2026-10-31T13:00:00.000Z',
      athlete_id: '7',
    })
    expect(tokensOf(answer, '7')).toMatchObject({ athlete_id: '7' })
    expect(tokensOf({ message: 'Bad Request' }, '7')).toBeNull()
  })

  test('expire soon 15 minutes before, or when nobody can tell', () => {
    const tokens = { expires_at: '2026-10-31T13:00:00.000Z' }
    expect(expiresSoon(tokens, Date.parse('2026-10-31T12:44:00Z'))).toBe(false)
    expect(expiresSoon(tokens, Date.parse('2026-10-31T12:46:00Z'))).toBe(true)
    expect(expiresSoon({ expires_at: '?' }, 0)).toBe(true)
  })
})

describe('sendable', () => {
  test('takes what started since the connection', () => {
    expect(sendable(run, '2026-10-31T06:12:40.000Z')).toBe(true)
    expect(sendable(run, '2026-10-31T06:12:41.000Z')).toBe(false)
  })

  test('keeps breathing and meditation off', () => {
    const since = '2026-10-31T00:00:00.000Z'
    expect(sendable({ ...run, sport: 'breathwork' }, since)).toBe(false)
    expect(sendable({ ...run, sport: 'meditation' }, since)).toBe(false)
    // A FIT file without its Connect summary
    expect(sendable({ ...run, sport: 'training', fit_sub_sport: 'breathing' }, since)).toBe(false)
    expect(sendable({ ...run, sport: 'strength_training', fit_sub_sport: null }, since)).toBe(true)
  })
})

describe('what Strava made of a file', () => {
  test('is read from its answer', () => {
    expect(verdictOf({ id: 9, status: 'Your activity is still being processed.' })).toStrictEqual({
      _tag: 'Processing',
      upload_id: 9,
    })
    expect(verdictOf({ id: 9, error: null, activity_id: 555 })).toStrictEqual({
      _tag: 'Done',
      strava_id: 555,
    })
    expect(verdictOf({ id: 9, error: 'Improperly formatted data.' })).toStrictEqual({
      _tag: 'Refused',
      error: 'Improperly formatted data.',
    })
    expect(verdictOf({ message: 'Authorization Error' })).toBeNull()
  })

  test('is a duplicate, with the activity it already had when it names it', () => {
    const duplicate = (error: string) => verdictOf({ id: 9, error })
    expect(duplicate('101.fit duplicate of activity 777')).toStrictEqual({
      _tag: 'Duplicate',
      strava_id: 777,
    })
    expect(duplicate("duplicate of <a href='/activities/778'>Morning Run</a>")).toStrictEqual({
      _tag: 'Duplicate',
      strava_id: 778,
    })
    expect(duplicate('Duplicate activity')).toStrictEqual({ _tag: 'Duplicate', strava_id: null })
  })

  test('is recorded with its activity', () => {
    const at = '2026-10-31T08:00:00.000Z'
    const record = {
      activity_id: 101,
      name: 'Morning Run',
      sport: 'running',
      day: '2026-10-31',
      at,
    }
    expect(sentOf(run, { _tag: 'Done', strava_id: 555 }, at)).toStrictEqual({
      ...record,
      result: 'sent',
      strava_id: 555,
      error: null,
    })
    expect(sentOf(run, { _tag: 'Duplicate', strava_id: null }, at)).toStrictEqual({
      ...record,
      result: 'duplicate',
      strava_id: null,
      error: null,
    })
    expect(sentOf(run, { _tag: 'Refused', error: 'Improperly formatted data.' }, at)).toStrictEqual(
      {
        ...record,
        result: 'refused',
        strava_id: null,
        error: 'Improperly formatted data.',
      }
    )
  })
})
