import type { FinalMessageId } from '../types';

const MAX_FINALS = 200;

type TranscriptRow = {
  type?: string;
  isSidechain?: boolean;
  uuid?: string;
  message?: { id?: FinalMessageId; stop_reason?: string | null; content?: unknown };
};
type Block = { type?: string; text?: string } | null;
type Reply = {
  id: FinalMessageId;
  stopReason: string | null | undefined;
  text: string;
  lastRowText: string;
};
export type NewestReply = Reply | 'none' | 'short';

export function squash(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

export function newestReply(tail: string, cut: boolean, rowUuid?: string): NewestReply {
  const rows = tail.split('\n');
  const first = cut ? 1 : 0;
  let reply: Omit<Reply, 'text'> | undefined;
  const texts: string[] = [];

  function finish(): NewestReply {
    return reply === undefined ? 'none' : { ...reply, text: texts.reverse().join('') };
  }

  for (let i = rows.length - 1; i >= first; i--) {
    const line = rows[i]!.trim();
    if (line === '') continue;
    let row: TranscriptRow | null;
    try { row = JSON.parse(line) as TranscriptRow | null; }
    catch { continue; }
    if (row?.isSidechain === true) continue;
    if (row?.type === 'user') {
      // Catch-up cannot treat an answer as final if another main input followed it.
      if (reply !== undefined || rowUuid === undefined) return finish();
      continue;
    }
    if (row?.type !== 'assistant') continue;
    if (reply === undefined && rowUuid !== undefined && row.uuid !== rowUuid) continue;
    const message = row.message;
    if (typeof message?.id !== 'string' || message.id === '') continue;
    if (reply !== undefined && message.id !== reply.id) return finish();
    const blocks: string[] = [];
    if (Array.isArray(message.content)) {
      for (const block of message.content as Block[]) {
        if (block?.type === 'text' && typeof block.text === 'string') blocks.push(block.text);
      }
    }
    // Stop joins text blocks from the last assistant row with newlines.
    reply ??= { id: message.id, stopReason: message.stop_reason, lastRowText: blocks.join('\n') };
    texts.push(blocks.join(''));
  }

  if (cut) return 'short';
  return finish();
}

export function rememberFinalId(list: readonly FinalMessageId[], id: FinalMessageId): FinalMessageId[] {
  return [...list.filter(entry => entry !== id), id].slice(-MAX_FINALS);
}
