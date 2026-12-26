export type Progress = {
  /** 0 to 1 */
  fraction: number
  /** "450/1000", when the output says */
  count?: string
  /** "00:12<00:15, 36.1it/s", as tqdm prints it */
  timing?: string
}

export type Job = {
  id: string
  label: string
  path: string
  startedAt: number
  progress?: Progress
  endedAt?: number
  /** completed, failed or killed; absent when only the exit was seen */
  status?: string
}

export type Board = { now: number; jobs: Job[] }

declare module 'claude-code' {
  interface PluginState {
    'shell-progress': { board: Board }
  }
}
