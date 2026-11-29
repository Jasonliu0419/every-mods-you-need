import { expect, test } from 'claude-code/testing';
import { newestReply, rememberFinalId, squash } from '../hooks/finals';

function assistant(id: string, stop_reason: string, block: object, isSidechain = false): string {
  return JSON.stringify({ type: 'assistant', isSidechain, uuid: `row-${id}`, message: { id, stop_reason, content: [block] } });
}

test('picks the newest main assistant message and joins its split text blocks in order', () => {
  const tail = [
    assistant('msg_old', 'end_turn', { type: 'text', text: 'Wrong turn.' }),
    assistant('msg_latest', 'end_turn', { type: 'thinking' }),
    assistant('msg_latest', 'end_turn', { type: 'text', text: 'First block.\n' }),
    '{"type":"attachment"}',
    assistant('msg_latest', 'end_turn', { type: 'text', text: 'Second block.' }),
    assistant('msg_side', 'end_turn', { type: 'text', text: 'Wrong thread.' }, true),
    '{"type":"api-request-shape"}',
    '{"broken":',
    'null',
    '',
  ].join('\n');

  expect(newestReply(tail, false)).toEqual({
    id: 'msg_latest', stopReason: 'end_turn', text: 'First block.\nSecond block.', lastRowText: 'Second block.',
  });
});

test('reports tool_use when the most recent message is an interim reply', () => {
  const tail = [
    assistant('msg_old', 'end_turn', { type: 'text', text: 'Earlier final.' }),
    assistant('msg_interim', 'tool_use', { type: 'text', text: 'Looking it up.' }),
    assistant('msg_interim', 'tool_use', { type: 'tool_use' }),
  ].join('\n');
  expect(newestReply(tail, false)).toEqual({
    id: 'msg_interim', stopReason: 'tool_use', text: 'Looking it up.', lastRowText: '',
  });
});

test('discards the first line of a truncated tail and asks for more if no main assistant row remains', () => {
  const tail = [
    assistant('msg_cut', 'end_turn', { type: 'text', text: 'Untrusted first line.' }),
    assistant('msg_side', 'end_turn', { type: 'text', text: 'Wrong thread.' }, true),
    '{"type":"system"}',
    'not JSON',
  ].join('\n');
  expect(newestReply(tail, true)).toBe('short');
  const older = assistant('msg_older', 'tool_use', { type: 'tool_use' });
  const fullRow = assistant('msg_full', 'end_turn', { type: 'text', text: 'Complete line.' });
  expect(newestReply(`${tail}\n${older}\n${fullRow}`, true)).toEqual({
    id: 'msg_full', stopReason: 'end_turn', text: 'Complete line.', lastRowText: 'Complete line.',
  });
});

test('returns no result at the start of the file if there is no main assistant row', () => {
  expect(newestReply('{"type":"system"}\n\n{"type":"assistant","message":{}}', false)).toBe('none');
});

test('a complete trailing row still needs a wider window if the group may cross the cut', () => {
  const text = assistant('msg_split', 'end_turn', { type: 'text', text: 'First block.' });
  const trailing = assistant('msg_split', 'end_turn', { type: 'thinking' });
  expect(newestReply(`${text.slice(10)}\n${trailing}\n`, true)).toBe('short');
});

test('a Stop finds its exact assistant row despite later input and never substitutes identical text', () => {
  const user = '{"type":"user"}';
  const old = assistant('msg_old', 'end_turn', { type: 'text', text: 'OK' });
  const latest = assistant('msg_latest', 'end_turn', { type: 'text', text: 'OK' });
  expect(newestReply([user, old, user].join('\n'), false, 'row-msg_latest')).toBe('none');
  expect(newestReply([user, old, user, latest].join('\n'), false, 'row-msg_old')).toEqual({
    id: 'msg_old', stopReason: 'end_turn', text: 'OK', lastRowText: 'OK',
  });
  expect(newestReply([user, old, user].join('\n'), false)).toBe('none');
});

test('the Stop text uses newlines between text blocks within the last row', () => {
  const first = assistant('msg_split', 'end_turn', { type: 'text', text: 'First row.' });
  const last = JSON.stringify({
    type: 'assistant',
    message: {
      id: 'msg_split', stop_reason: 'end_turn',
      content: [{ type: 'text', text: 'One.' }, { type: 'text', text: 'Two.' }],
    },
  });
  expect(newestReply(`${first}\n${last}`, false)).toMatchObject({ lastRowText: 'One.\nTwo.' });
});

test('collapses whitespace for comparing the transcript to the Stop text', () => {
  expect(squash('\n  First line\n\nSecond\t  line  ')).toBe('First line Second line');
  expect(squash(' \n\t')).toBe('');
});

test('keeps only the newest 200 distinct ids without changing the input', () => {
  const list = Object.freeze(Array.from({ length: 200 }, (_, i) => `msg_${i}`));
  const refreshed = rememberFinalId(list, 'msg_0');
  expect(refreshed).toEqual([...list.slice(1), 'msg_0']);
  expect(rememberFinalId(refreshed, 'msg_200')).toEqual([...list.slice(2), 'msg_0', 'msg_200']);
  expect(list[0]).toBe('msg_0');
  expect(list).toHaveLength(200);
});
