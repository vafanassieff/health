import * as NodeServices from '@effect/platform-node/NodeServices'
import * as NodeStream from '@effect/platform-node/NodeStream'
import { expect, it as test } from '@effect/vitest'
import { DateTime, Effect, FileSystem, Path, Record as Rec, Schema } from 'effect'
import yazl from 'yazl'

import { fitRun } from '../test/fixtures.ts'
import { over } from '../test/over.ts'

import { importExport } from './export.ts'

const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))

const zip = (entries: Record<string, Uint8Array | string>) =>
  Effect.orDie(
    NodeStream.toUint8Array(() => {
      const file = new yazl.ZipFile()
      for (const [name, content] of Rec.toEntries(entries)) {
        file.addBuffer(Buffer.from(content), name)
      }
      file.end()
      return file.outputStream
    })
  )

test.effect('matches FIT files to activities by start, keeps the rest apart', () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const paths = yield* Path.Path
    const directory = yield* fs.makeTempDirectoryScoped({ prefix: 'garmin-export-test-' })
    const start = DateTime.makeUnsafe('2025-05-04T06:00:00Z')
    const startMillis = DateTime.toEpochMillis(start)
    const uploads = yield* zip({
      'user_111.fit': fitRun({ start: DateTime.add(start, { seconds: 1 }) }),
      'user_112.fit': fitRun({ start: '2025-05-05T06:00:00Z' }),
      'user_113.fit': fitRun({ type: 'settings' }),
      'user_114.gpx': '<gpx/>',
    })
    const summaries = [
      {
        summarizedActivitiesExport: [
          {
            activityId: 9001,
            name: 'Morning Run',
            activityType: 'running',
            startTimeGmt: startMillis,
            startTimeLocal: startMillis + 7_200_000,
            activityTrainingLoad: 90,
          },
        ],
      },
    ]
    const archive = paths.join(directory, 'export.zip')
    yield* fs.writeFile(
      archive,
      yield* zip({
        'DI_CONNECT/DI-Connect-Fitness/user@example.com_0_summarizedActivities.json':
          yield* encodeJson(summaries),
        'DI_CONNECT/DI-Connect-Uploaded-Files/UploadedFiles_0-_Part1.zip': uploads,
        'DI_CONNECT/DI-Connect-Wellness/1_sleepData.json': '[]',
        'DI_CONNECT/DI-Connect-User/user_profile.json': '{}',
      })
    )
    const data = paths.join(directory, 'data')
    const summary = yield* importExport(archive, data)
    expect(summary).toStrictEqual({
      summaries: 1,
      fitMatched: 1,
      fitKept: 0,
      fitUnmatched: 1,
      fitSkipped: 2,
      wellnessFiles: 1,
    })
    expect(yield* fs.exists(paths.join(data, 'fit/2025/9001.fit'))).toBe(true)
    // The summary as the export gives it, on one line
    expect(
      yield* fs.readFileString(paths.join(data, 'connect/activities/2025/9001.export.json'))
    ).toBe(
      '{"activityId":9001,"name":"Morning Run","activityType":"running","startTimeGmt":1746338400000,"startTimeLocal":1746345600000,"activityTrainingLoad":90}'
    )
    expect(yield* fs.readDirectory(paths.join(data, 'fit/unmatched'))).toStrictEqual([
      'user_112.fit',
    ])
    expect(
      yield* fs.readFileString(
        paths.join(data, 'export/export/DI_CONNECT/DI-Connect-Wellness/1_sleepData.json')
      )
    ).toBe('[]')
    expect(yield* fs.exists(paths.join(data, 'export/export/DI_CONNECT/DI-Connect-User'))).toBe(
      false
    )
    // Nothing is left half-written beside a target
    expect(yield* fs.readDirectory(paths.join(data, 'fit/2025'))).toStrictEqual(['9001.fit'])

    // Again: the synced file stays
    expect(yield* importExport(archive, data)).toMatchObject({ fitMatched: 0, fitKept: 1 })
  }).pipe(over(NodeServices.layer))
)
