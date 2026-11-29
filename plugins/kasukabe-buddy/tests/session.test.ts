import { expect, mock, test } from 'claude-code/testing';
import type { On, ThemeSetArgs } from 'claude-code';
import { buildColors, SOUND, STYLE } from '../hooks/look';

function setup(on: On, refuses: (look: ThemeSetArgs) => boolean) {
  const calls: ThemeSetArgs[] = [];
  const logs: string[] = [];
  mock.clock(on, { now: 1_000_000 });
  on('session.start', (_, e) => ({ cwd: e.cwd }));
  on('prompt.submit', (_, e) => ({ text: e.text, origin: e.origin }));
  on('turn.complete', (_, e) => ({ text: e.answer }));
  on('theme.set', (_, e) => {
    calls.push(e);
    return refuses(e) ? { deny: 'build refused look' } : { value: { isDrawn: true, requestId: 'theme' } };
  });
  on('ui.log', (_, e) => { logs.push(e.text); return { value: undefined }; });
  return { calls, logs };
}

test('sets the whole look once at session start', async ($, on) => {
  const { calls, logs } = setup(on, () => false);
  expect(await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: false })).toEqual({ cwd: '/' });
  expect(calls, logs.join('\n')).toEqual([{ colors: buildColors().colors, style: STYLE, sound: SOUND }]);
  await $.prompt.submit({ text: 'Hello', wait: false, origin: { kind: 'composer' } });
  await $.turn.complete({ answer: 'Hi', reason: 'answer', durationMs: 100, isAborted: false, turnId: 't1' });
  expect(calls.length).toBe(1);
});
test('drops sound when the build refuses it', async ($, on) => {
  const { calls, logs } = setup(on, look => look.sound !== undefined);
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: false });
  expect(calls.length).toBe(2);
  expect(calls[0]?.sound).toEqual(SOUND);
  expect(calls[1]).toEqual({ colors: buildColors().colors, style: STYLE });
  expect(logs.length).toBe(1);
});
test('drops style and sound when the build refuses style', async ($, on) => {
  const { calls, logs } = setup(on, look => look.style !== undefined);
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: false });
  expect(calls.length).toBe(3);
  expect(calls[2]).toEqual({ colors: buildColors().colors });
  expect(logs.length).toBe(2);
});
test('session start still succeeds when every set is refused', async ($, on) => {
  const { calls, logs } = setup(on, () => true);
  expect(await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: false })).toEqual({ cwd: '/' });
  expect(calls.length).toBe(3);
  expect(logs.length).toBe(3);
});
