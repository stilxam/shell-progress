import { expect, mock, test } from 'claude-code/testing'

import { parseProgress } from './parse'

const BAND = {
  plugin: 'shell-progress',
  component: 'AbovePrompt',
  requestId: 'shell-progress',
  surface: 'terminal',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns: 100,
    scroll: { offset: 0, bodyRows: 9 },
    view: {},
  },
} as const

test('progress is read from common outputs', () => {
  const tqdm =
    '\r 10%|█         | 1/10 [00:01<00:09,  1.00it/s]\r 45%|████▌     | 450/1000 [00:12<00:15, 36.1it/s]'
  expect(parseProgress(tqdm)).toEqual({
    fraction: 0.45,
    count: '450/1000',
    timing: '00:12<00:15, 36.1it/s',
  })
  expect(parseProgress('\x1b[32m[12/48]\x1b[0m CC main.o\n')?.fraction).toBe(0.25)
  expect(parseProgress('Epoch 3/10\nloss: 0.12\n')?.count).toBe('3/10')
  expect(parseProgress('  1,234,567  78%  10.2MB/s  0:00:03')?.fraction).toBe(0.78)
  expect(parseProgress('built /usr/12/34 on 2026/12/26')).toBe(undefined)
  expect(parseProgress('hello')).toBe(undefined)
})

test('a background shell gets a row, which follows it to its end', async ($, on) => {
  const clock = mock.clock(on)
  const path = '/tmp/x/tasks/b1.output'
  let output = ' 45%|###  | 450/1000 [00:12<00:15, 36.1it/s]'
  let links = `/dev/null\n${path}\n`
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.call', () => ({
    result: {
      stdout: '',
      stderr: '',
      interrupted: false,
      backgroundTaskId: 'b1',
      backgroundOutputPath: path,
    },
  }))
  on('fs.stat', () => ({
    value: { size: output.length, mtimeMs: 0, isFile: true, isDirectory: false } as never,
  }))
  on('fs.read', () => ({ value: output }))
  on('process.run', () => ({
    value: {
      exitCode: 0,
      stdout: links,
      stderr: '',
      isStdoutTruncated: false,
      isStderrTruncated: false,
    },
  }))
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)

    return <Text>engine</Text>
  })

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Bash', command: 'python train.py', description: 'Train' })
  const ui = await $.ui.mount(BAND)
  expect(await ui.find({ type: 'Text', text: /running/ })).toBeDefined()

  await clock.advance(1000)
  expect(await ui.find({ type: 'Text', text: /45% {2}450\/1000 {2}00:12<00:15/ })).toBeDefined()

  output += '\r100%|#####| 1000/1000 [00:27<00:00, 36.1it/s]'
  links = '/dev/null\n'
  await clock.advance(2000)
  expect(await ui.find({ type: 'Text', text: /✓ Train/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /100%/ })).toBeDefined()

  await clock.advance(9000)
  expect(await ui.find({ type: 'Text', text: /engine/ })).toBeDefined()
  await ui.unmount()
})
