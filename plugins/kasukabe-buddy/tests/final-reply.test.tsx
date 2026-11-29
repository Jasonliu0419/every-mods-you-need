import { expect, mock, test } from 'claude-code/testing';
import type { Engine } from 'claude-code/testing';
import type { EventResult, On, RenderSurface, SessionMessage, Shaped } from 'claude-code';

const SESSION = { cwd: '/', surface: 'desktop', isInteractive: false } as const;
const STOP_PATH = '/stop-transcript.jsonl';
const START_PATH = '/start-transcript.jsonl';
const STOP_RESULT = { preventContinuation: true, stopReason: 'Engine result' } as const;
const START_RESULT = { cwd: '/engine-result' };
const ANSWER = 'The final reply.';
const PROMPT_ID = 'prompt-1';
const STOP = {
  stop_hook_active: false, last_assistant_message: ANSWER, transcript_path: STOP_PATH, prompt_id: PROMPT_ID,
};

function replyRowId(id: string, index = 0): string {
  return `${id}-row-${index}`;
}

function assistant(id: string, stop_reason: string, content: object, index = 0): string {
  return JSON.stringify({
    type: 'assistant', isSidechain: false, uuid: replyRowId(id, index), message: { id, stop_reason, content: [content] },
  }) + '\n';
}

function prompt(promptId: string): string {
  return JSON.stringify({
    type: 'user', isSidechain: false, promptId, message: { content: [{ type: 'text', text: 'Please reply.' }] },
  }) + '\n';
}

const INTERIM = prompt(PROMPT_ID) + assistant('msg_interim', 'tool_use', { type: 'text', text: ANSWER })
  + assistant('msg_interim', 'tool_use', { type: 'tool_use' }, 1);
const FINISHED = INTERIM + assistant('msg_final', 'end_turn', { type: 'text', text: 'The\n final\t reply.' });

type Fixture = {
  transcript?: () => string;
  stored?: Shaped<string[]>;
  failure?: 'fs.stat' | 'fs.read' | 'session.info' | 'state.get' | 'state.set';
  stopResult?: () => EventResult<'classic.Stop'>;
};

function setup(on: On, { transcript = () => FINISHED, stored, failure, stopResult = () => STOP_RESULT }: Fixture = {}) {
  const clock = mock.clock(on);
  let value = stored;
  let version = stored === undefined ? 0 : 1;
  let writes = 0;
  let snapshot = '';
  const live: SessionMessage[] = [];
  const stats: string[] = [];
  const reads: { path: string; offset?: number; length?: number }[] = [];
  on('state.get', () => failure === 'state.get' ? { deny: 'state read failed' } : { value: { value, version } });
  on('state.set', (_, e) => {
    if (failure === 'state.set') return { deny: 'state write failed' };
    if (e.ifVersion !== undefined && e.ifVersion !== version) return { value: { isSet: false, version } };
    value = e.value;
    writes++;
    return { value: { isSet: true, version: ++version } };
  });
  on('fs.stat', (_, e) => {
    stats.push(e.path);
    if (failure === 'fs.stat') return { deny: 'stat failed' };
    snapshot = transcript();
    return { value: { kind: 'file', size: snapshot.length, mtimeMs: 0, isLink: false } };
  });
  on('fs.read', (_, { path, offset, length }) => {
    reads.push({ path, offset, length });
    if (failure === 'fs.read') return { deny: 'transcript read failed' };
    // These fixtures are ASCII, so character positions are also byte offsets.
    const start = offset ?? 0;
    return { value: snapshot.slice(start, length === undefined ? undefined : start + length) };
  });
  on('session.info', () => failure === 'session.info' ? { deny: 'session lookup failed' } : { value: { transcriptPath: START_PATH } });
  on('session.messages', (_, e) => {
    if (e.after === undefined) return { value: live.slice(-(e.last ?? 4096)) };
    const i = live.findIndex(row => row.uuid === e.after);
    return { value: i === -1 ? { deny: 'row missing' } : live.slice(i + 1) };
  });
  on('session.start', () => START_RESULT);
  on('session.stop', (_, e) => ({ isTurnRunning: e.isTurnRunning }));
  on('turn.start', (_, e) => ({ turnId: e.turnId }));
  on('theme.set', () => ({ value: { isDrawn: true, requestId: 'theme' } }));
  on('classic.Stop', stopResult);
  const seeReply = (id: string, index = 0) => live.push({
    role: 'assistant', uuid: replyRowId(id, index), text: '', toolUses: [],
  });
  async function startTurn($: Engine, turnId: string, replyId?: string, index = 0) {
    await $.turn.start({ text: '', turnId });
    if (replyId !== undefined) seeReply(replyId, index);
  }
  return { clock, stats, reads, startTurn, seeReply, stored: () => value, writes: () => writes };
}

function mountReply($: Engine, requestId: string, surface: RenderSurface = 'desktop', isSummary?: true) {
  return $.ui.mount({
    plugin: 'kasukabe-buddy', component: 'AssistantMessage', surface, requestId,
    props: { text: ANSWER, isFirstOfReply: true, ...(isSummary ? { isSummary } : {}) },
  });
}

async function expectPlain($: Engine, requestId: string, surface?: RenderSurface, isSummary?: true) {
  const ui = await mountReply($, requestId, surface, isSummary);
  expect(await ui.find({ type: 'Box' })).toBeUndefined();
  expect(await ui.keepsBeneath()).toBe(true);
  await ui.unmount();
}

async function expectFramed($: Engine, requestId: string) {
  const ui = await mountReply($, requestId);
  expect((await ui.find({ type: 'Box' }))?.props).toEqual({
    borderStyle: 'round', borderColor: 'border-stronger', backgroundColor: 'surface-2',
    paddingX: 'xl', paddingY: 'lg',
  });
  expect(await ui.keepsBeneath()).toBe(true);
  await ui.unmount();
}

test('Stop frames the recorded desktop reply and leaves identical interim text plain', async ($, on) => {
  const { clock, reads, stored, startTurn } = setup(on);
  await startTurn($, 'turn-1', 'msg_final');
  expect(await $.classic.Stop(STOP)).toEqual(STOP_RESULT);
  await clock.settle();
  expect(stored()).toEqual({ shape: 'finals-3', value: ['msg_final'] });
  expect(reads).toEqual([{ path: STOP_PATH, offset: 0, length: FINISHED.length }]);
  await expectFramed($, 'msg_final-t0');
  await expectFramed($, 'msg_final-t1');
  await expectPlain($, 'msg_interim-t0');
  await expectPlain($, 'msg_final_extra-t0');
});

test('Stop returns before a buffered final reply arrives and frames it on the 250 ms retry', async ($, on) => {
  let transcript = INTERIM;
  const { clock, reads, writes, startTurn } = setup(on, { transcript: () => transcript });
  await startTurn($, 'turn-1', 'msg_final');
  expect(await $.classic.Stop(STOP)).toEqual(STOP_RESULT);
  await clock.settle();
  expect(reads).toHaveLength(1);
  expect(writes()).toBe(0);
  await expectPlain($, 'msg_final-t0');

  transcript = FINISHED;
  await clock.advance(249);
  expect(reads).toHaveLength(1);
  await clock.advance(1);
  expect(reads).toHaveLength(2);
  await expectFramed($, 'msg_final-t0');
});

test('a buffered second answer with identical text does not end the poll on the first turn', async ($, on) => {
  let transcript = prompt(PROMPT_ID) + assistant('msg_first', 'end_turn', { type: 'text', text: 'OK' });
  const { clock, writes, stored, startTurn } = setup(on, { transcript: () => transcript });
  await startTurn($, 'turn-1', 'msg_first');
  await $.classic.Stop({ ...STOP, last_assistant_message: 'OK' });
  await clock.settle();
  await expectFramed($, 'msg_first-t0');

  // The second prompt itself can still be buffered at the first poll.
  await startTurn($, 'turn-2', 'msg_second');
  await $.classic.Stop({ ...STOP, prompt_id: 'prompt-2', last_assistant_message: 'OK' });
  await clock.settle();
  expect(writes()).toBe(1);
  transcript += prompt('prompt-2') + assistant('msg_second', 'end_turn', { type: 'text', text: 'OK' });
  await clock.advance(250);
  expect(stored()?.value).toEqual(['msg_first', 'msg_second']);
  await expectFramed($, 'msg_second-t0');
});

test('a queued prompt does not hide the preceding reply when both land on the retry', async ($, on) => {
  let transcript = prompt(PROMPT_ID);
  const { clock, startTurn, seeReply } = setup(on, { transcript: () => transcript });
  await startTurn($, 'turn-1', 'msg_first');
  await $.classic.Stop({ ...STOP, last_assistant_message: 'First reply.' });
  await clock.settle();
  await expectPlain($, 'msg_first-t0');

  await startTurn($, 'turn-2');
  transcript += assistant('msg_first', 'end_turn', { type: 'text', text: 'First reply.' }) + prompt('prompt-2');
  await clock.advance(250);
  await expectFramed($, 'msg_first-t0');

  seeReply('msg_second');
  transcript += assistant('msg_second', 'end_turn', { type: 'text', text: 'Second reply.' });
  await $.classic.Stop({ ...STOP, prompt_id: 'prompt-2', last_assistant_message: 'Second reply.' });
  await clock.settle();
  await expectFramed($, 'msg_second-t0');
});

test('a main Stop without prompt_id frames the reply identified in the current turn', async ($, on) => {
  const transcript = assistant('msg_no_prompt', 'end_turn', { type: 'text', text: 'Done.' });
  const { clock, startTurn } = setup(on, { transcript: () => transcript });
  await startTurn($, 'turn-1', 'msg_no_prompt');
  expect(await $.classic.Stop({ ...STOP, prompt_id: undefined, last_assistant_message: 'Done.' })).toEqual(STOP_RESULT);
  await clock.settle();
  await expectFramed($, 'msg_no_prompt-t0');
});

test('reused prompt IDs do not make the poll accept a previous identical answer', async ($, on) => {
  let transcript = prompt(PROMPT_ID) + assistant('msg_old_answer', 'end_turn', { type: 'text', text: 'OK' });
  const { clock, startTurn, seeReply } = setup(on, { transcript: () => transcript });
  seeReply('msg_old_answer');
  await startTurn($, 'automated-turn', 'msg_new_answer');
  await $.classic.Stop({ ...STOP, last_assistant_message: 'OK' });
  await clock.settle();
  await expectPlain($, 'msg_old_answer-t0');

  transcript += prompt(PROMPT_ID) + assistant('msg_new_answer', 'end_turn', { type: 'text', text: 'OK' });
  await clock.advance(250);
  await expectFramed($, 'msg_new_answer-t0');
});

test('a Stop with no in-memory reply after the turn boundary does not guess from old text', async ($, on) => {
  const transcript = prompt(PROMPT_ID) + assistant('msg_old_answer', 'end_turn', { type: 'text', text: 'OK' });
  const { clock, startTurn, seeReply, reads } = setup(on, { transcript: () => transcript });
  seeReply('msg_old_answer');
  await startTurn($, 'turn-2');
  expect(await $.classic.Stop({ ...STOP, last_assistant_message: 'OK' })).toEqual(STOP_RESULT);
  await clock.settle();
  expect(reads).toHaveLength(0);
  await expectPlain($, 'msg_old_answer-t0');
});

test('Stop supplies only the last streamed text row and frames both blocks of its message', async ($, on) => {
  const transcript = prompt(PROMPT_ID)
    + assistant('msg_split', 'end_turn', { type: 'text', text: 'First paragraph.' })
    + assistant('msg_split', 'end_turn', { type: 'text', text: 'Last paragraph.' }, 1);
  const { clock, startTurn } = setup(on, { transcript: () => transcript });
  await startTurn($, 'turn-1', 'msg_split', 1);
  await $.classic.Stop({ ...STOP, last_assistant_message: 'Last paragraph.' });
  await clock.settle();
  await expectFramed($, 'msg_split-t0');
  await expectFramed($, 'msg_split-t1');
});

test('a blocked Stop preserves its result and only the reply after the extra work is framed', async ($, on) => {
  let transcript = prompt(PROMPT_ID) + assistant('msg_provisional', 'end_turn', { type: 'text', text: 'I made the edit.' });
  const blocked = { block: 'Run the tests first.' };
  let result: EventResult<'classic.Stop'> = blocked;
  const { clock, stored, startTurn, seeReply } = setup(on, { transcript: () => transcript, stopResult: () => result });
  await startTurn($, 'turn-1', 'msg_provisional');
  expect(await $.classic.Stop({ ...STOP, last_assistant_message: 'I made the edit.' })).toEqual(blocked);
  await clock.settle();
  await expectPlain($, 'msg_provisional-t0');

  transcript += assistant('msg_check', 'tool_use', { type: 'tool_use' })
    + assistant('msg_checked', 'end_turn', { type: 'text', text: 'Tests passed.' });
  seeReply('msg_checked');
  result = {};
  expect(await $.classic.Stop({ ...STOP, stop_hook_active: true, last_assistant_message: 'Tests passed.' })).toEqual({});
  await clock.settle();
  expect(stored()?.value).toEqual(['msg_checked']);
  await expectFramed($, 'msg_checked-t0');
  await expectPlain($, 'msg_provisional-t0');
});

test('Stop gives up after sixteen attempts when the newest final text does not match', async ($, on) => {
  const { clock, reads, writes, startTurn } = setup(on);
  await startTurn($, 'turn-1', 'msg_final');
  expect(await $.classic.Stop({ ...STOP, last_assistant_message: 'A different reply.' })).toEqual(STOP_RESULT);
  await clock.advance(4_000);
  expect(reads).toHaveLength(16);
  expect(writes()).toBe(0);
  await expectPlain($, 'msg_final-t0');
});

test('subagent Stop and Stop without visible text do not read the transcript', async ($, on) => {
  const { clock, stats, writes, startTurn } = setup(on);
  await startTurn($, 'turn-1', 'msg_final');
  for (const skipped of [
    { ...STOP, agent_id: 'child' },
    { ...STOP, last_assistant_message: ' \n\t' },
    { ...STOP, last_assistant_message: undefined },
  ]) {
    expect(await $.classic.Stop(skipped)).toEqual(STOP_RESULT);
  }
  await clock.advance(4_000);
  expect(stats).toHaveLength(0);
  expect(writes()).toBe(0);
  await expectPlain($, 'msg_final-t0');
});

test('session start catches up on the newest finished message using the engine transcript path', async ($, on) => {
  const { clock, reads } = setup(on);
  expect(await $.session.start(SESSION)).toEqual(START_RESULT);
  await clock.settle();
  expect(reads).toEqual([{ path: START_PATH, offset: 0, length: FINISHED.length }]);
  await expectFramed($, 'msg_final-t0');
  await expectPlain($, 'msg_interim-t0');
});

test('catch-up leaves a blocked reply plain after its continuation is interrupted and the mod reloads', async ($, on) => {
  let transcript = prompt(PROMPT_ID) + assistant('msg_provisional', 'end_turn', { type: 'text', text: 'I made the edit.' });
  const blocked = { block: 'Run the tests first.' };
  const { clock, startTurn } = setup(on, { transcript: () => transcript, stopResult: () => blocked });
  await startTurn($, 'turn-1', 'msg_provisional');
  expect(await $.classic.Stop({ ...STOP, last_assistant_message: 'I made the edit.' })).toEqual(blocked);
  transcript += JSON.stringify({
    type: 'user', promptId: PROMPT_ID, isSidechain: false, isMeta: true,
    message: { content: [{ type: 'text', text: 'Run the tests first.' }] },
  }) + '\n';
  await $.session.stop({ isTurnRunning: true });
  expect(await $.session.start(SESSION)).toEqual(START_RESULT);
  await clock.advance(4_000);
  await expectPlain($, 'msg_provisional-t0');
});

test('the transcript tail grows fourfold past a large trailing row and never starts by reading the whole file', async ($, on) => {
  const transcript = FINISHED + JSON.stringify({ type: 'api-request-shape', payload: 'x'.repeat(1_300_000) }) + '\n';
  const { clock, reads, startTurn } = setup(on, { transcript: () => transcript });
  await startTurn($, 'turn-1', 'msg_final');
  await $.classic.Stop(STOP);
  await clock.settle();
  expect(reads.map(({ length }) => length)).toEqual([64 * 1024, 256 * 1024, 1024 * 1024, transcript.length]);
  await expectFramed($, 'msg_final-t0');
});

test('session catch-up widens a tail that contains the last row but cuts an earlier row of the reply', async ($, on) => {
  const transcript = prompt(PROMPT_ID)
    + assistant('msg_wide', 'end_turn', { type: 'text', text: 'x'.repeat(70_000) })
    + assistant('msg_wide', 'end_turn', { type: 'thinking' }, 1);
  const { clock, reads } = setup(on, { transcript: () => transcript });
  await $.session.start(SESSION);
  await clock.settle();
  expect(reads.map(({ length }) => length)).toEqual([64 * 1024, transcript.length]);
  await expectFramed($, 'msg_wide-t0');
});

test('terminal, VS Code, mobile and summary rows stay plain even for a recorded reply', async ($, on) => {
  const { clock, startTurn } = setup(on);
  await startTurn($, 'turn-1', 'msg_final');
  await $.classic.Stop(STOP);
  await clock.settle();
  for (const surface of ['terminal', 'vscode', 'mobile'] as const) {
    await expectPlain($, 'msg_final-t0', surface);
  }
  await expectPlain($, 'msg_final-t0', 'desktop', true);
});

test('a failed transcript read leaves Stop intact and the row plain', async ($, on) => {
  const { clock, startTurn } = setup(on, { failure: 'fs.read' });
  await startTurn($, 'turn-1', 'msg_final');
  expect(await $.classic.Stop(STOP)).toEqual(STOP_RESULT);
  await clock.advance(4_000);
  await expectPlain($, 'msg_final-t0');
});

test('a failed transcript stat leaves session start intact and the row plain', async ($, on) => {
  const { clock } = setup(on, { failure: 'fs.stat' });
  expect(await $.session.start(SESSION)).toEqual(START_RESULT);
  await clock.advance(4_000);
  await expectPlain($, 'msg_final-t0');
});

test('a failed session lookup leaves session start intact and the row plain', async ($, on) => {
  const { clock } = setup(on, { failure: 'session.info' });
  expect(await $.session.start(SESSION)).toEqual(START_RESULT);
  await clock.advance(4_000);
  await expectPlain($, 'msg_final-t0');
});

test('a failed state write leaves Stop intact and the row plain', async ($, on) => {
  const { clock, startTurn } = setup(on, { failure: 'state.set' });
  await startTurn($, 'turn-1', 'msg_final');
  expect(await $.classic.Stop(STOP)).toEqual(STOP_RESULT);
  await clock.advance(4_000);
  await expectPlain($, 'msg_final-t0');
});

test('a failed state read leaves session start intact and a recorded row plain', async ($, on) => {
  const { clock } = setup(on, {
    failure: 'state.get', stored: { shape: 'finals-3', value: ['msg_final'] },
  });
  expect(await $.session.start(SESSION)).toEqual(START_RESULT);
  await clock.advance(4_000);
  await expectPlain($, 'msg_final-t0');
});

test('discards old finals-2 fingerprints even when their request id prefix would match', async ($, on) => {
  const oldFingerprint = '16:3ad3bfea:2cd5ddb3';
  const { clock, stored, startTurn } = setup(on, { stored: { shape: 'finals-2', value: [oldFingerprint] } });
  await expectPlain($, `${oldFingerprint}-t0`);
  await startTurn($, 'turn-1', 'msg_final');
  await $.classic.Stop(STOP);
  await clock.settle();
  expect(stored()).toEqual({ shape: 'finals-3', value: ['msg_final'] });
  await expectPlain($, `${oldFingerprint}-t0`);
  await expectFramed($, 'msg_final-t0');
});
