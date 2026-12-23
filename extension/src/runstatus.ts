/** What the Run button on a code cell is showing. */
export type RunState = 'idle' | 'running' | 'done' | 'error' | 'stopped' | 'skipped';

/** A run time a learner can read at a glance: "0.3 s", "42 s", "2 min 5 s". */
export function formatDuration(ms: number): string {
  const safe = Number.isFinite(ms) && ms > 0 ? ms : 0;
  // Under ten seconds the tenths matter; 9950 ms would already round to "10.0".
  if (safe < 9950) {
    return `${(safe / 1000).toFixed(1)} s`;
  }
  const total = Math.round(safe / 1000);
  if (total < 60) {
    return `${total} s`;
  }
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return seconds ? `${minutes} min ${seconds} s` : `${minutes} min`;
}

/**
 * Whether a run never happened: when a cell fails, the kernel drops the cells
 * queued behind it (Run all) with an "aborted" reply, which JupyterLab reports
 * as a KernelError with no error name. A real error in the code always has
 * one. Other failures (the kernel is gone, say) are not kernel replies, so
 * `kernelReply` must say whether `error` is one.
 */
export function wasSkipped(
  success: boolean,
  error: { errorName?: string | null } | null | undefined,
  kernelReply: boolean
): boolean {
  return !success && kernelReply && !!error && !error.errorName;
}

/**
 * How a finished run ended. Stopping a cell reaches JupyterLab as an error
 * called KeyboardInterrupt; a learner pressed Stop, so it is not shown as one.
 */
export function runOutcome(success: boolean, errorName?: string | null): RunState {
  if (success) {
    return 'done';
  }
  return errorName === 'KeyboardInterrupt' ? 'stopped' : 'error';
}

/**
 * The words shown next to the Run button. Empty until the cell has been run.
 * An error names the cell's line it happened on, when that is known.
 */
export function runStatusText(state: RunState, ms = 0, line: number | null = null): string {
  switch (state) {
    case 'running':
      return 'Running…';
    case 'done':
      return `Ran in ${formatDuration(ms)}`;
    case 'error':
      return line ? `Error on line ${line}` : 'Error';
    case 'stopped':
      return 'Stopped';
    case 'skipped':
      return 'Skipped';
    default:
      return '';
  }
}
