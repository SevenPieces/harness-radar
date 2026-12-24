// Ordered atomic advance (RU-13):
// 1. write the dated digest, 2. write temp state beside the state file and
// rename it into place, 3. rebuild the seen-items list. A failure before the
// rename leaves the prior state and last-run date intact.
import { mkdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export function advanceRun({
  outputDir,
  digestFileName,
  digestMarkdown,
  nextState,
  seenItemsMarkdown,
  hooks = {},
} = {}) {
  if (typeof outputDir !== 'string' || outputDir.length === 0) {
    throw new Error('advanceRun: outputDir is required');
  }
  if (typeof digestFileName !== 'string' || digestFileName.length === 0) {
    throw new Error('advanceRun: digestFileName is required');
  }

  mkdirSync(outputDir, { recursive: true });
  const digestPath = path.join(outputDir, digestFileName);
  const statePath = path.join(outputDir, 'harness-radar-state.json');
  const seenItemsPath = path.join(outputDir, 'seen-items.md');

  // 1. Digest first: if this fails, the prior state stays untouched.
  writeFileSync(digestPath, String(digestMarkdown ?? ''), 'utf8');

  // 2. Temp state beside the final state path, optional interruption hook, rename.
  const tempStatePath = path.join(
    outputDir,
    `.harness-radar-state.json.tmp-${process.pid}-${Date.now()}`,
  );
  writeFileSync(tempStatePath, `${JSON.stringify(nextState, null, 2)}\n`, 'utf8');
  try {
    if (hooks && typeof hooks.beforeRename === 'function') {
      hooks.beforeRename();
    }
    renameSync(tempStatePath, statePath);
  } catch (error) {
    try {
      unlinkSync(tempStatePath);
    } catch {
      // best-effort cleanup of the temp file; prior state is still intact
    }
    throw error;
  }

  // 3. Rebuild the seen-items list from the updated state after the rename.
  writeFileSync(seenItemsPath, String(seenItemsMarkdown ?? ''), 'utf8');

  return { digestPath, statePath, seenItemsPath };
}
