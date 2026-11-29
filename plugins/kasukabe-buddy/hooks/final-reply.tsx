import { atom, read, update } from 'claude-code';
import type { BoxProps, ElementConstructor, EngineInterface, On, SessionMessage } from 'claude-code';
import { newestReply, rememberFinalId, squash } from './finals';
import type { NewestReply } from './finals';
import { FINAL_FRAME } from './look';

const FIRST_TAIL = 64 * 1024;
const MAX_TAIL = 4 * 1024 * 1024;
const RETRY_MS = 250;
const MAX_TRIES = 16;
type StopReply = { rowUuid: string; text: string };
type MainTurn = { startRow?: string | null };
// Discard the old cache of text fingerprints.
const finals = atom({ plugin: 'kasukabe-buddy', key: 'finals' } as const, [], { shape: 'finals-3' });

async function latestRow($: EngineInterface, after?: string): Promise<SessionMessage | null | undefined> {
  const rows = await $.session.messages(after === undefined ? { last: 1 } : { after });
  // A capped "after" response may not include the actual last row.
  if (!Array.isArray(rows) || (after !== undefined && rows.length >= 4096)) return undefined;
  return rows.at(-1) ?? null;
}

async function readNewestReply($: EngineInterface, path: string, rowUuid?: string): Promise<NewestReply> {
  const { size } = await $.fs.stat(path);
  if (size === 0) return 'none';
  for (let span = FIRST_TAIL; ; span *= 4) {
    const offset = Math.max(0, size - span);
    const tail = await $.fs.read(path, { offset, length: size - offset });
    const found = newestReply(tail, offset > 0, rowUuid);
    if (found !== 'short' || span >= MAX_TAIL) return found;
  }
}

function schedulePoll($: EngineInterface, path: string, expected: StopReply | null, attempt = 0): void {
  try {
    $.clock.after(attempt === 0 ? 0 : RETRY_MS, () => {
      void poll($, path, expected, attempt);
    });
  } catch { /* Leave the reply plain if the timer is unavailable. */ }
}

async function poll($: EngineInterface, path: string, expected: StopReply | null, attempt: number): Promise<void> {
  try {
    const reply = await readNewestReply($, path, expected?.rowUuid);
    if (typeof reply === 'object' && reply.stopReason === 'end_turn' && squash(reply.text) !== ''
      && (expected === null || squash(reply.lastRowText) === expected.text)) {
      await update($, finals, list => rememberFinalId(list, reply.id));
      return;
    }
  } catch { /* Retry while the transcript or state is unavailable. */ }
  if (attempt + 1 < MAX_TRIES) schedulePoll($, path, expected, attempt + 1);
}

export async function catchUpFinalReply($: EngineInterface): Promise<void> {
  try {
    const { transcriptPath } = await $.session.info();
    if (transcriptPath === '') return;
    const row = await latestRow($);
    // A new input may already be visible to the session while its transcript row is buffered.
    if (row !== undefined && row?.role !== 'user') schedulePoll($, transcriptPath, null);
  } catch { /* Session start does not depend on transcript access. */ }
}

export function registerFinalReply(on: On): void {
  let activeTurn: MainTurn | undefined;

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      const turn: MainTurn = {};
      activeTurn = turn;
      try {
        const row = await latestRow($);
        // null means the conversation was empty; undefined means the boundary is unknown.
        turn.startRow = row === null ? null : row?.uuid || undefined;
      } catch { /* Without a boundary, Stop leaves the reply plain. */ }
    }
    return next(e);
  });

  on('classic.Stop', async ($, e, next) => {
    const turn = activeTurn;
    const result = await next(e);
    if (result.block !== undefined && result.preventContinuation !== true) return result;
    if (e.agent_id !== undefined || e.transcript_path === '' || turn !== activeTurn) return result;
    const startRow = turn?.startRow;
    const text = squash(e.last_assistant_message ?? '');
    if (startRow === undefined || text === '') return result;

    try {
      // Pin the in-memory row before another turn can replace it, then wait for it on disk.
      const row = await latestRow($, startRow ?? undefined);
      if (turn === activeTurn && row?.role === 'assistant' && row.uuid) {
        schedulePoll($, e.transcript_path, { rowUuid: row.uuid, text });
      }
    } catch { /* Do not guess which transcript row Stop belongs to. */ }
    return result;
  }).catch((_, e, next) => next(e));

  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    if (e.surface !== 'desktop' || e.props.isSummary) return next(e);
    let Box: ElementConstructor<BoxProps>;
    try {
      const ids = await read($, finals);
      if (!ids.some(id => e.requestId.startsWith(id + '-'))) return next(e);
      ({ Box } = $.ui.resolve(e));
    } catch { return next(e); }

    const reply = await next(e);
    try { return <Box {...FINAL_FRAME}>{reply}</Box>; }
    catch { return reply; }
  });
}
