import { expect, test } from 'claude-code/testing'

import { isServiceCommand, shellLabel, shellOutcome } from '../hooks/shell'

test('shell: a nonempty description names the command', () => {
  expect(shellLabel('npm run build', '  Run the\n unit tests  ')).toBe('Run the unit tests')
})

test('shell: empty or missing descriptions use the first command without shell plumbing', () => {
  expect(shellLabel('npm run build', ' \t ')).toBe('npm run build')
  expect(shellLabel('npm run build 2>&1 | tail -5', undefined)).toBe('npm run build')
  expect(shellLabel('cd /a && make', undefined)).toBe('cd /a')
  expect(shellLabel('echo hello>log.txt', undefined)).toBe('echo hello')
  expect(shellLabel('echo >log.txt hello', undefined)).toBe('echo hello')
  expect(shellLabel('npm test > >(tee build.log)', undefined)).toBe('npm test')
  expect(shellLabel('echo hi > /tmp/$(printf "%s" test)', undefined)).toBe('echo hi')
})

test('shell: a heredoc delimiter and body do not appear in the label', () => {
  expect(shellLabel("cat <<-'EOF'\n\tsecret body\n\tEOF\nls", undefined)).toBe('cat')
})

test('shell: long labels are shortened and empty commands are named bash', () => {
  expect(shellLabel(`echo ${'x'.repeat(70)} | head`, undefined)).toBe(`echo ${'x'.repeat(54)}…`)
  expect(shellLabel('', undefined)).toBe('bash')
})

test('shell: a completed run with zero or no exit code is done', () => {
  expect(shellOutcome('completed', 0)).toEqual({ status: 'done' })
  expect(shellOutcome('completed', undefined)).toEqual({ status: 'done' })
})

test('shell: every nonzero exit gives its number and a failure without one has no note', () => {
  expect(shellOutcome('failed', 2)).toEqual({ status: 'failed', note: 'exit 2' })
  expect(shellOutcome('completed', 3)).toEqual({ status: 'failed', note: 'exit 3' })
  expect(shellOutcome('failed', undefined)).toEqual({ status: 'failed' })
})

test('shell: a killed run is failed even with a zero exit code', () => {
  expect(shellOutcome('killed', undefined)).toEqual({ status: 'failed', note: 'killed' })
  expect(shellOutcome('killed', 0)).toEqual({ status: 'failed', note: 'killed' })
})

const services = [
  'expo start', 'npx expo start', 'bunx expo start', 'pnpm exec expo start', 'yarn expo start',
  'expo run:ios', 'expo run:android',
  'cd "/a b/App" && npx expo start --dev-client > /tmp/metro.log 2>&1',
  'env CI=1 MODE="local run" pnpm dev > dev.log',
  'react-native start', 'react-native run-ios', 'react-native run-android',
  'npx react-native start', 'npx react-native run-ios', 'npx react-native run-android',
  'bunx react-native start', 'bunx react-native run-ios', 'bunx react-native run-android',
  'metro', 'npx metro',
  ...['npm', 'pnpm', 'yarn', 'bun'].flatMap(pm => ['dev', 'start', 'serve', 'preview'].map(script => `${pm} run ${script}`)),
  'pnpm dev', 'yarn dev', 'bun dev', 'npm start', 'yarn start', 'pnpm start',
  ...['', 'npx ', 'bunx '].flatMap(prefix => ['vite', 'vite dev', 'vite serve', 'vite preview', 'next dev', 'next start'].map(cmd => prefix + cmd)),
  'vite --host 0.0.0.0',
  'xcrun simctl boot Sample', 'xcrun simctl list devices',
  'open -a Simulator', 'open -a "Simulator"', 'open -a Simulator.app', 'emulator -avd Sample',
  'npx -y expo start --dev-client', 'npx --yes vite', 'bunx --bun vite dev',
  'yarn react-native start', 'pnpm react-native start', 'yarn vite', 'bun vite',
  '~/Library/Android/sdk/emulator/emulator -avd Pixel_8', './node_modules/.bin/expo start',
  '/usr/bin/xcrun simctl boot ABC', './node_modules/.bin/vite',
]

for (const command of services) test(`shell: recognizes service ${command}`, () => {
  expect(isServiceCommand(command)).toBe(true)
})

const otherCommands = [
  'npm test', 'npm run build', 'npx expo export', 'expo prebuild', 'xcodebuild -scheme App', 'vitest',
  'next build', 'vite build', 'until [ -f x ]; do sleep 30; done', 'git push', '',
  'echo "expo start"', 'npm run devtools',
  'npx -y expo export', 'yarn react-native build-android', 'yarn vite build',
  './node_modules/.bin/vitest', 'npx --yes tsc', 'yarn test', 'pnpm install',
]

for (const command of otherCommands) test(`shell: keeps tracking ${JSON.stringify(command)}`, () => {
  expect(isServiceCommand(command)).toBe(false)
})
