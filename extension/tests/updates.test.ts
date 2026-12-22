import {
  isUpdateStatus,
  IUpdateStatus,
  shouldAnnounce,
  updateNotice
} from '../src/updates';

const status = (over: Partial<IUpdateStatus> = {}): IUpdateStatus => ({
  current: '0.3.0',
  latest: '0.4.0',
  update_available: true,
  channel: 'pip',
  command: 'python -m pip install --upgrade koolgee',
  download_url: null,
  ...over
});

describe('isUpdateStatus', () => {
  it('accepts the server answer and rejects anything else', () => {
    expect(isUpdateStatus(status())).toBe(true);
    expect(isUpdateStatus({ message: 'Not Found' })).toBe(false);
    expect(isUpdateStatus(null)).toBe(false);
  });
});

describe('shouldAnnounce', () => {
  it('announces a newer version once', () => {
    expect(shouldAnnounce(status(), null)).toBe(true);
    expect(shouldAnnounce(status(), '0.3.5')).toBe(true);
    expect(shouldAnnounce(status(), '0.4.0')).toBe(false);
  });

  it('stays quiet when up to date or PyPI could not be reached', () => {
    expect(shouldAnnounce(status({ update_available: false, latest: '0.3.0' }), null)).toBe(false);
    expect(shouldAnnounce(status({ update_available: false, latest: null }), null)).toBe(false);
  });
});

describe('updateNotice', () => {
  it('sends installer users to the download page', () => {
    const notice = updateNotice(
      status({ channel: 'installer', command: null, download_url: 'https://example.test/latest' })
    );
    expect(notice.message).toContain('koolGee 0.4.0 is available (you have 0.3.0)');
    expect(notice.action).toEqual({
      label: 'Download',
      kind: 'open',
      value: 'https://example.test/latest'
    });
  });

  it('gives pip and uv users the command to copy', () => {
    const notice = updateNotice(status({ channel: 'uv-tool', command: 'uv tool upgrade koolgee' }));
    expect(notice.message).toContain('run: uv tool upgrade koolgee');
    expect(notice.action).toEqual({
      label: 'Copy command',
      kind: 'copy',
      value: 'uv tool upgrade koolgee'
    });
  });

  it('uses the brand name it is given', () => {
    expect(updateNotice(status(), 'My Lab').message).toMatch(/^My Lab 0\.4\.0/);
  });
});
