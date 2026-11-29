import type { EngineInterface, Register } from 'claude-code';
import { catchUpFinalReply, registerFinalReply } from './final-reply';
import { buildColors, lookTiers } from './look';

function log($: EngineInterface, message: string): void {
  try { $.ui.log(message); } catch { /* Logging must not prevent a session. */ }
}

async function applyLook($: EngineInterface): Promise<void> {
  const { colors, problems } = buildColors();
  const unpainted = problems.find(line => line.startsWith("Desktop won't paint"));
  if (unpainted !== undefined) log($, unpainted);
  for (const tier of lookTiers(colors)) {
    try { await $.theme.set(tier); return; }
    catch (error) { log($, String(error)); }
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await applyLook($);
    const result = await next(e);
    await catchUpFinalReply($);
    return result;
  });
  registerFinalReply(on);
};
