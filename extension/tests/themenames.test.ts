import { oppositeTheme } from '../src/themenames';

describe('oppositeTheme', () => {
  it.each([
    ['Course Kit Light', false, 'Course Kit Dark'],
    ['Course Kit Dark', true, 'Course Kit Light'],
    ['JupyterLab Light', false, 'JupyterLab Dark'],
    ['JupyterLab Dark', true, 'JupyterLab Light']
  ])('switches %s within its own family', (current, isDark, expected) => {
    expect(oppositeTheme(current, isDark)).toBe(expected);
  });

  it('falls back to the Course Kit for other themes or none', () => {
    expect(oppositeTheme('JupyterLab Dark High Contrast', true)).toBe(
      'Course Kit Light'
    );
    expect(oppositeTheme(null, false)).toBe('Course Kit Dark');
  });
});
