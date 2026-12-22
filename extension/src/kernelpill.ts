/**
 * The kernel status pill in the notebook toolbar: "Python ready",
 * "Running…", "Disconnected – reconnect" and so on, in place of the stock
 * "Python 3 (ipykernel) ○". Pure logic; the widget is in notebookchrome.ts.
 */

/** What a click on the pill does. */
export type PillAction = 'change' | 'reconnect' | 'restart';

export type PillKind = 'ready' | 'busy' | 'starting' | 'restarting' | 'disconnected' | 'none';

export interface IPillState {
  kind: PillKind;
  text: string;
  /** The tooltip. */
  title: string;
  action: PillAction;
}

/**
 * A short name for the kernel's language: "Python" for every Python kernel
 * (ipykernel, Pyodide), else the kernel's display name without its
 * "(ipykernel)"-style suffix.
 */
export function kernelLabel(language: string | undefined, displayName: string | undefined): string {
  const lang = (language ?? '').trim().toLowerCase();
  if (lang === 'python') {
    return 'Python';
  }
  if (lang) {
    return lang[0].toUpperCase() + lang.slice(1);
  }
  const name = (displayName ?? '').replace(/\s*\(.*\)\s*$/, '').trim();
  return name || 'Kernel';
}

/**
 * The pill for a notebook. `status` is the session's kernelDisplayStatus,
 * which mixes the kernel's own status ("idle", "busy", "dead", …) with the
 * connection's ("connecting", "disconnected"); `noKernel` is true when the
 * learner picked "No Kernel" (and, briefly, while the notebook loads).
 */
export function pillState(
  status: string,
  noKernel: boolean,
  label: string,
  displayName = label
): IPillState {
  const change = `${displayName} — click to change the kernel`;
  // Until the first kernel connects JupyterLab names it "No Kernel" too, so
  // "no kernel" only counts once the notebook is past loading.
  const loading = status === '' || status === 'initializing' || status === 'starting';
  if (noKernel && !loading) {
    return {
      kind: 'none',
      text: 'No kernel – choose one',
      title: 'Code cannot run without a kernel; click to choose one',
      action: 'change'
    };
  }
  switch (status) {
    case 'idle':
      return { kind: 'ready', text: `${label} ready`, title: change, action: 'change' };
    case 'busy':
      return { kind: 'busy', text: 'Running…', title: `${displayName} is running code`, action: 'change' };
    case 'restarting':
    case 'autorestarting':
      return {
        kind: 'restarting',
        text: 'Restarting…',
        title: `${displayName} is restarting; variables from before are gone`,
        action: 'change'
      };
    case 'dead':
      return {
        kind: 'disconnected',
        text: 'Stopped – restart',
        title: `${displayName} stopped; click to start it again (variables from before are gone)`,
        action: 'restart'
      };
    case 'disconnected':
      return {
        kind: 'disconnected',
        text: 'Disconnected – reconnect',
        title: `Lost touch with ${displayName}; click to reconnect`,
        action: 'reconnect'
      };
    case 'terminating':
      return { kind: 'starting', text: 'Stopping…', title: `${displayName} is shutting down`, action: 'change' };
    default:
      // "", "initializing", "unknown", "starting", "connecting".
      return { kind: 'starting', text: `Starting ${label}…`, title: change, action: 'change' };
  }
}
