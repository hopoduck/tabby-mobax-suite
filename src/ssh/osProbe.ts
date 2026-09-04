// Probes which OS distribution a server runs, over the SSH session's own one-shot exec channel
// (the same russh mechanism the stats bar uses — see runStatsCommand). russh-dependent; verified
// by manual QA, not unit tests. The parsing it feeds (`osIconSlug`) is unit-tested on its own.
//
// This exists separately from the status bar's combined stats command because the Sessions list
// must learn a server's distro even when the status bar is switched off — the settings tab
// promises a disabled status bar sends no polling traffic, so the icon cannot ride along on it.

import { OS_PROBE_COMMAND } from '../logic/serverStats';
import { osIconSlug } from '../logic/osIcon';
import { runStatsCommand } from './statsExec';

// The trailing `echo "@@END"` is the sentinel runStatsCommand waits on (statsExec END_MARKER) to
// know the output is complete — it must be printed last.
const OS_PROBE = `${OS_PROBE_COMMAND}; echo "@@END"`;

/**
 * Returns an OS_ICONS slug for the server, or `null` when the probe could not complete (channel
 * error, timeout, exec disabled) or the OS is unrecognised. Callers should treat `null` as
 * "unknown" and keep whatever icon they already have rather than caching the miss.
 */
export async function probeServerOs(
  sshSession: unknown,
  timeoutMs = 4000,
): Promise<string | null> {
  const out = await runStatsCommand(sshSession, OS_PROBE, timeoutMs);
  return out === null ? null : osIconSlug(out);
}
