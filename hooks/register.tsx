import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'

import type { Board, Job } from '../types'
import { parseProgress } from './parse'

const TICK_MS = 1000
const ALIVE_EVERY = 3 // ticks between looks at which shells still run
const KEEP_MS = 8000 // how long a finished row stays
const TAIL_BYTES = 8192
const MAX_ROWS = 6

const board = atom({ plugin: 'shell-progress', key: 'board' } as const, {
  now: 0,
  jobs: [],
} as Board)

const clock = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000))
  const two = (n: number) => String(n).padStart(2, '0')
  const h = Math.floor(s / 3600)
  const rest = `${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`

  return h > 0 ? `${h}:${rest}` : rest
}

const bar = (fraction: number, width: number) => {
  const eighths = Math.round(Math.min(1, Math.max(0, fraction)) * width * 8)
  const full = Math.floor(eighths / 8)
  const part = ['', '▏', '▎', '▍', '▌', '▋', '▊', '▉'][eighths % 8] ?? ''

  return {
    done: '█'.repeat(full) + part,
    left: '░'.repeat(width - full - (part ? 1 : 0)),
  }
}

const fit = (text: string, width: number) =>
  text.length > width ? `${text.slice(0, width - 1)}…` : text.padEnd(width)

const patch = ($: EngineInterface, id: string, change: Partial<Job>) =>
  update($, board, b => ({
    ...b,
    jobs: b.jobs.map(j => (j.id === id ? { ...j, ...change } : j)),
  }))

const readTail = async ($: EngineInterface, path: string) => {
  const { size } = await $.fs.stat(path)
  const offset = Math.max(0, size - TAIL_BYTES)

  return $.fs.read(path, { offset, length: TAIL_BYTES })
}

/** What every process has as stdout and stderr; undefined where /proc is not. */
const openOutputs = async ($: EngineInterface) => {
  try {
    const { stdout } = await $.process.run(
      ['sh', '-c', 'readlink /proc/[0-9]*/fd/[12] 2>/dev/null'],
      { timeoutMs: 5000 },
    )

    return stdout.trim() === '' ? undefined : stdout.split('\n')
  } catch {
    return undefined
  }
}

let timer: Timer | undefined
let isTicking = false
let ticks = 0

const tick = async ($: EngineInterface) => {
  if (isTicking) return
  isTicking = true

  try {
    ticks += 1
    const { jobs } = await read($, board)
    const running = jobs.filter(j => j.endedAt === undefined)
    const outputs =
      running.length > 0 && ticks % ALIVE_EVERY === 0
        ? await openOutputs($)
        : undefined
    const now = await $.clock.now()
    const changes = new Map<string, Partial<Job>>()

    for (const job of running) {
      const change: Partial<Job> = {}
      // Looked at before the read, so a finished shell's last line is seen.
      if (outputs && !outputs.some(o => o.endsWith(`/${job.id}.output`))) {
        change.endedAt = now
      }
      const tail = await readTail($, job.path).catch(() => '')
      const progress = parseProgress(tail)
      if (progress) change.progress = progress
      changes.set(job.id, change)
    }

    await update($, board, b => ({
      now,
      jobs: b.jobs
        // A notification may have ended the job meanwhile: its word stands.
        .map(j => {
          const change = changes.get(j.id)

          return { ...j, ...change, endedAt: j.endedAt ?? change?.endedAt }
        })
        .filter(j => j.endedAt === undefined || now - j.endedAt < KEEP_MS),
    }))

    if ((await read($, board)).jobs.length === 0) {
      timer?.cancel()
      timer = undefined
    }
  } finally {
    isTicking = false
  }
}

const start = ($: EngineInterface) => {
  timer ??= $.clock.every(TICK_MS, () => {
    tick($).catch(error => $.ui.log(`tick: ${error}`, { to: 'debug' }))
  })
}

export const register: Register = on => {
  // After a reload the board is still there and the timer is not.
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    if ((await read($, board)).jobs.length > 0) start($)

    return started
  })

  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const startedAt = await $.clock.now()
    const ran = await next(e)
    if (ran.deny !== undefined || ran.isError) return ran

    const { backgroundTaskId: id, backgroundOutputPath: path } = ran.result
    if (!id || !path) return ran

    const label = (e.description || e.command).replace(/\s+/g, ' ').trim()
    const job: Job = { id, label, path, startedAt }
    const now = await $.clock.now()
    await update($, board, b => ({
      now,
      jobs: [...b.jobs.filter(j => j.id !== id), job],
    }))
    start($)

    return ran
  })

  // The engine's own word on how a shell ended, exit status included.
  on('prompt.submit', async ($, e, next) => {
    if (e.origin.kind === 'task-notification') {
      const id = /<task-id>([^<]+)<\/task-id>/.exec(e.text)?.[1]?.trim()
      const status = /<status>([^<]+)<\/status>/.exec(e.text)?.[1]?.trim()
      const { jobs } = await read($, board)
      const job = jobs.find(j => j.id === id)

      if (job && status) {
        const endedAt = job.endedAt ?? (await $.clock.now())
        await patch($, job.id, { status, endedAt })
      }
    }

    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const { now, jobs } = await read($, board)
    if (e.props.hasSurvey || jobs.length === 0) return next(e)

    const { Box, Text } = $.ui.resolve(e)
    const columns = e.props.bodyColumns
    const labelWidth = Math.min(28, Math.max(8, Math.floor(columns * 0.28)))
    const barWidth = Math.min(30, Math.max(6, Math.floor(columns * 0.28)))
    const shown = jobs.slice(-Math.max(1, Math.min(MAX_ROWS, e.props.maxRows - 1)))

    return (
      <Box flexDirection="column">
        {shown.map(job => {
          const elapsed = (job.endedAt ?? now) - job.startedAt
          const isEnded = job.endedAt !== undefined
          const hasFailed =
            isEnded && job.status !== undefined && job.status !== 'completed'
          const p = job.progress
          const color = hasFailed ? 'error' : isEnded ? 'success' : 'claude'
          const mark = hasFailed ? '✗' : isEnded ? '✓' : '●'
          const label = `${mark} ${fit(job.label, labelWidth)} `

          if (!p) {
            const word = isEnded ? (job.status ?? 'done') : 'running'

            return (
              <Text wrap="truncate">
                <Text color={color}>{label}</Text>
                <Text dimColor>{`${word} ${clock(elapsed)}`}</Text>
              </Text>
            )
          }

          const { done, left } = bar(p.fraction, barWidth)
          const percent = `${Math.floor(p.fraction * 100)}%`.padStart(4)
          const eta =
            !isEnded && p.fraction > 0 && p.fraction < 1
              ? `<~${clock((elapsed * (1 - p.fraction)) / p.fraction)}`
              : ''
          const timing =
            !isEnded && p.timing ? p.timing : `${clock(elapsed)}${eta}`
          const facts = [percent, p.count, timing, hasFailed && job.status]

          return (
            <Text wrap="truncate">
              <Text color={color}>{label}</Text>
              <Text color={color}>{done}</Text>
              <Text dimColor>{left}</Text>
              <Text>{` ${facts.filter(Boolean).join('  ')}`}</Text>
            </Text>
          )
        })}
        {jobs.length > shown.length && (
          <Text dimColor>{`  +${jobs.length - shown.length} more`}</Text>
        )}
      </Box>
    )
  })
}
