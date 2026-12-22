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
