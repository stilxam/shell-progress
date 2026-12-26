import type { Progress } from '../types'

// CSI sequences (colours, cursor moves) and OSC sequences (titles, links).
const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g
const PERCENT = /(?<![\d.])(\d{1,3}(?:\.\d+)?)\s?%/
// Not a path, a date or a version: nothing wordy on either side.
const COUNT =
  /(?<![\w/.-])(\d+(?:\.\d+)?)([kKMGT]?)(?:\/|\s+\/\s+|\s+of\s+)(\d+(?:\.\d+)?)([kKMGT]?)(?![\w/-]|\.\d)/
const TIMING = /\[\s*(\d[\d:]*<[^\],]+(?:,[^\]]+)?)\]/
const UNIT: Record<string, number> = { '': 1, k: 1e3, K: 1e3, M: 1e6, G: 1e9, T: 1e12 }

const parseLine = (line: string): Progress | undefined => {
  const percent = PERCENT.exec(line)
  const counted = COUNT.exec(line)
  const timing = TIMING.exec(line)?.[1]?.trim()

  let count: string | undefined
  let ratio: number | undefined

  if (counted) {
    const [, a = '', aUnit = '', b = '', bUnit = ''] = counted
    const total = Number(b) * (UNIT[bUnit] ?? 1)
    // "1.2/3.4G" leaves the first unit out.
    const done = Number(a) * (UNIT[aUnit] ?? 1)

    if (total > 1 && done <= total) {
      count = `${a}${aUnit}/${b}${bUnit}`
      ratio = done / total
    }
  }

  const stated = percent ? Number(percent[1]) / 100 : undefined
  const fraction = stated !== undefined && stated <= 1 ? stated : ratio

  return fraction === undefined
    ? undefined
    : { fraction, ...(count && { count }), ...(timing && { timing }) }
}

/** The newest progress in a piece of output; bars redraw a line with \r. */
export const parseProgress = (output: string): Progress | undefined => {
  const lines = output.replace(ANSI, '').split(/[\r\n]+/)

  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const found = parseLine(lines[i] ?? '')
    if (found) return found
  }

  return undefined
}
