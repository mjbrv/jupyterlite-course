import { SIDE_SIZES, sideAction, sideHeight } from '../src/cellside';

describe('sideAction', () => {
  it('gives code cells a Run button', () => {
    expect(sideAction('code', true, true)).toBe('run');
    expect(sideAction('code', false, true)).toBe('run');
  });

  it('gives markdown a Render button only while it is being edited', () => {
    expect(sideAction('markdown', false, true)).toBe('render');
    expect(sideAction('markdown', true, true)).toBeNull();
  });

  it('gives raw cells nothing', () => {
    expect(sideAction('raw', false, true)).toBeNull();
  });

  it('gives nothing when the setting turns the button off', () => {
    expect(sideAction('code', true, false)).toBeNull();
    expect(sideAction('markdown', false, false)).toBeNull();
  });
});

describe('sideHeight', () => {
  const { action, status, play, gap } = SIDE_SIZES;

  it('is zero for an empty column', () => {
    expect(sideHeight({ action: false, status: false, play: false })).toBe(0);
  });

  it('adds up the rows that show', () => {
    expect(sideHeight({ action: true, status: false, play: false })).toBe(action + gap);
    expect(sideHeight({ action: true, status: true, play: false })).toBe(
      action + status + 2 * gap
    );
    expect(sideHeight({ action: true, status: true, play: true })).toBe(
      action + status + play + 3 * gap
    );
    expect(sideHeight({ action: false, status: false, play: true })).toBe(play + gap);
  });

  it('ignores a status with no button to belong to', () => {
    expect(sideHeight({ action: false, status: true, play: true })).toBe(play + gap);
  });
});
