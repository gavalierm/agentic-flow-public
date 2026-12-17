#!/usr/bin/env node
// SessionStart, a block of the boot context after the first (P-021), one per hook entry (hooks.json:
// `session-start-part.mjs 1` to `5`). The harness shows a hook output over 10 000 chars only as a 2 KB preview, so
// session-start.mjs gives the first block and writes the others (scripts/boot.mjs splitBoot, writeBootParts); this hook
// runs beside it, waits for that write and gives block `part` of the rest. Nothing to give: no output.
import { readHookInput, emit, contextOutput, isMain } from '../scripts/hooks-io.mjs';
import { loadContext } from '../scripts/config.mjs';
import { waitBootParts, BOOT_PART_CHARS } from '../scripts/boot.mjs';

export const HOOK_META = { event: 'SessionStart', class: 'boot', limit: `${BOOT_PART_CHARS} chars per part`, principles: ['P-021', 'P-022'] };

export function run(input, part = 1, { startedAt = Date.now() } = {}) {
  let ctx;
  try {
    ctx = loadContext({ project: input.cwd && !process.env.CLAUDE_PROJECT_DIR ? input.cwd : undefined, requireBrain: false });
  } catch {
    return {}; // session-start.mjs reports the context error
  }
  if (!ctx.brainDir || !input.session_id) return {};
  // The sibling processes of one start begin together: a write older than this process by 5 s is of an earlier start.
  const parts = waitBootParts(ctx.brainDir, input.session_id, { since: startedAt - 5000 });
  const text = parts?.[part - 1];
  return text ? contextOutput('SessionStart', text) : {};
}

if (isMain(import.meta.url)) {
  const part = Math.max(1, Number.parseInt(process.argv[2] || '1', 10) || 1);
  try {
    emit(run(readHookInput(), part));
  } catch (err) {
    emit(contextOutput('SessionStart', `## Workflow\nworkflow: session-start-part ${part} failed (${err.message}); the first block of the start names the file with the whole start`));
  }
}
