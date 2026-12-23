import { formatDuration, runOutcome, runStatusText, wasSkipped } from '../src/runstatus';

describe('formatDuration', () => {
  it.each([
    [0, '0.0 s'],
    [312, '0.3 s'],
    [9949, '9.9 s'],
    [9950, '10 s'],
    [42_400, '42 s'],
    [59_600, '1 min'],
    [125_000, '2 min 5 s']
  ])('shows %d ms as "%s"', (ms, text) => {
    expect(formatDuration(ms)).toBe(text);
  });

  it('treats a negative or missing time as zero', () => {
    expect(formatDuration(-5)).toBe('0.0 s');
    expect(formatDuration(NaN)).toBe('0.0 s');
  });
});

describe('runOutcome', () => {
  it('is done after a successful run', () => {
    expect(runOutcome(true)).toBe('done');
  });

  it('is an error when the code raised', () => {
    expect(runOutcome(false, 'ZeroDivisionError')).toBe('error');
    expect(runOutcome(false, null)).toBe('error');
  });

  it('is stopped, not an error, when the learner interrupted the cell', () => {
    expect(runOutcome(false, 'KeyboardInterrupt')).toBe('stopped');
  });
});

describe('runStatusText', () => {
  it('says nothing before the first run', () => {
    expect(runStatusText('idle')).toBe('');
  });

  it('describes each state in plain words', () => {
    expect(runStatusText('running')).toBe('Running…');
    expect(runStatusText('done', 312)).toBe('Ran in 0.3 s');
    expect(runStatusText('error')).toBe('Error');
    expect(runStatusText('stopped')).toBe('Stopped');
  });
});

describe('wasSkipped', () => {
  it('tells a cell dropped after an earlier error from a real error', () => {
    expect(wasSkipped(false, { errorName: undefined })).toBe(true);
    expect(wasSkipped(false, { errorName: '' })).toBe(true);
    expect(wasSkipped(false, { errorName: 'ZeroDivisionError' })).toBe(false);
    expect(wasSkipped(true, null)).toBe(false);
    expect(wasSkipped(false, null)).toBe(false);
    expect(runStatusText('skipped')).toBe('Skipped');
  });
});
