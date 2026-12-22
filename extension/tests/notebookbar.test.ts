import { kernelLabel, pillState } from '../src/kernelpill';
import { cellsText, savedText, statusLine } from '../src/plainstatus';

describe('kernelLabel', () => {
  it('calls every Python kernel "Python"', () => {
    expect(kernelLabel('python', 'Python 3 (ipykernel)')).toBe('Python');
    expect(kernelLabel('Python', 'Python (Pyodide)')).toBe('Python');
  });
  it('capitalises other languages', () => {
    expect(kernelLabel('julia', 'Julia 1.10')).toBe('Julia');
  });
  it('falls back to the display name without its suffix, then "Kernel"', () => {
    expect(kernelLabel(undefined, 'Python 3 (ipykernel)')).toBe('Python 3');
    expect(kernelLabel('', '')).toBe('Kernel');
  });
});

describe('pillState', () => {
  it.each([
    ['idle', 'ready', 'Python ready', 'change'],
    ['busy', 'busy', 'Running…', 'change'],
    ['starting', 'starting', 'Starting Python…', 'change'],
    ['', 'starting', 'Starting Python…', 'change'],
    ['connecting', 'starting', 'Starting Python…', 'change'],
    ['restarting', 'restarting', 'Restarting…', 'change'],
    ['autorestarting', 'restarting', 'Restarting…', 'change'],
    ['disconnected', 'disconnected', 'Disconnected – reconnect', 'reconnect'],
    ['dead', 'disconnected', 'Stopped – restart', 'restart'],
    ['terminating', 'starting', 'Stopping…', 'change']
  ])('status "%s" is %s: "%s"', (status, kind, text, action) => {
    const s = pillState(status, false, 'Python', 'Python 3 (ipykernel)');
    expect([s.kind, s.text, s.action]).toEqual([kind, text, action]);
  });

  it('asks for a kernel when none is chosen', () => {
    for (const status of ['unknown', 'idle']) {
      const s = pillState(status, true, 'Python');
      expect(s.kind).toBe('none');
      expect(s.action).toBe('change');
    }
  });

  it('says starting, not "no kernel", while the notebook loads', () => {
    for (const status of ['', 'initializing', 'starting']) {
      expect(pillState(status, true, 'Python').text).toBe('Starting Python…');
    }
  });
});

describe('savedText', () => {
  const now = 1_000_000_000;
  it.each([
    [3_000, 'Saved just now'],
    [10_000, 'Saved 10 s ago'],
    [47_000, 'Saved 40 s ago'],
    [61_000, 'Saved 1 min ago'],
    [3 * 3600_000, 'Saved 3 h ago'],
    [30 * 3600_000, 'Saved yesterday'],
    [80 * 3600_000, 'Saved 3 days ago']
  ])('%d ms ago reads "%s"', (ago, text) => {
    expect(savedText(now - ago, false, now)).toBe(text);
  });
  it('says so when there are unsaved changes', () => {
    expect(savedText(now, true, now)).toBe('Unsaved changes');
  });
  it('says nothing when the save time is unknown', () => {
    expect(savedText(null, false, now)).toBe('');
    expect(savedText(NaN, false, now)).toBe('');
  });
  it('treats a save time in the future as just now', () => {
    expect(savedText(now + 5000, false, now)).toBe('Saved just now');
  });
});

describe('cellsText and statusLine', () => {
  it('counts code cells run', () => {
    expect(cellsText(3, 8)).toBe('3 of 8 cells run');
    expect(cellsText(1, 1)).toBe('1 of 1 cell run');
    expect(cellsText(9, 8)).toBe('8 of 8 cells run');
    expect(cellsText(0, 0)).toBe('');
  });
  it('joins only the parts that say something', () => {
    expect(statusLine(['Saved just now', undefined, '', '2 of 5 cells run'])).toBe(
      'Saved just now · 2 of 5 cells run'
    );
  });
});
