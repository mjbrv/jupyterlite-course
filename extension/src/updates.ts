/**
 * The "a newer koolGee is available" notice: what it says and when it shows.
 *
 * The server answers `GET <base>/koolgee/update` (the koolgee package's server extension).
 * JupyterLite and plain JupyterLab have no such route, so there is no notice there.
 */

/** The server's answer, as koolgee/updates.py builds it. */
export interface IUpdateStatus {
  current: string;
  latest: string | null;
  update_available: boolean;
  channel: string;
  command: string | null;
  download_url: string | null;
}

export interface IUpdateNotice {
  message: string;
  /** The button: open the download page, or copy the update command. */
  action: { label: string; kind: 'open' | 'copy'; value: string } | null;
}

/** The browser remembers the last version it announced, so each one shows once. */
export const LAST_ANNOUNCED_KEY = 'koolgee:update-announced';

/** The parts of JupyterLab's server settings that fetchUpdateStatus needs. */
export interface IUpdateServer {
  baseUrl: string;
  token: string;
  init: RequestInit;
  fetch: (input: RequestInfo, init?: RequestInit) => Promise<Response>;
}

/**
 * Ask the koolgee server extension for its update status; null when there is no
 * answer (JupyterLite, plain JupyterLab, or the request failed).
 */
export async function fetchUpdateStatus(
  server: IUpdateServer
): Promise<IUpdateStatus | null> {
  const headers: Record<string, string> = {};
  if (server.token) {
    headers['Authorization'] = `token ${server.token}`;
  }
  const url = server.baseUrl.replace(/\/?$/, '/') + 'koolgee/update';
  try {
    // The browser's fetch must not be called as a method of the settings object, or it
    // throws "Illegal invocation"; JupyterLab's own requests use call(null, ...) too.
    const response = await server.fetch.call(null, url, { ...server.init, headers });
    if (!response.ok) {
      return null;
    }
    const status: unknown = await response.json();
    return isUpdateStatus(status) ? status : null;
  } catch {
    return null;
  }
}

export function isUpdateStatus(value: unknown): value is IUpdateStatus {
  const v = value as IUpdateStatus;
  return (
    !!v &&
    typeof v === 'object' &&
    typeof v.current === 'string' &&
    typeof v.update_available === 'boolean'
  );
}

export function shouldAnnounce(
  status: IUpdateStatus,
  lastAnnounced: string | null
): boolean {
  return status.update_available && !!status.latest && status.latest !== lastAnnounced;
}

export function updateNotice(status: IUpdateStatus, brand = 'koolGee'): IUpdateNotice {
  const head = `${brand} ${status.latest} is available (you have ${status.current}).`;
  if (status.download_url) {
    return {
      message: `${head} Download the new installer and run it; your notebooks and settings stay.`,
      action: { label: 'Download', kind: 'open', value: status.download_url }
    };
  }
  if (status.command) {
    return {
      message: `${head} Close ${brand}, then run: ${status.command}`,
      action: { label: 'Copy command', kind: 'copy', value: status.command }
    };
  }
  return { message: head, action: null };
}
