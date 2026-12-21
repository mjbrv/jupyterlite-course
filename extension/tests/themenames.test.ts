import { isCourseKitLight, oppositeTheme } from '../src/themenames';

describe('oppositeTheme', () => {
  it.each([
    ['Course Kit Light', false, 'Course Kit Dark'],
    ['Course Kit Sepia', false, 'Course Kit Dark'],
    ['Course Kit Sage', false, 'Course Kit Dark'],
    ['Course Kit Dark', true, 'Course Kit Light'],
    ['JupyterLab Light', false, 'JupyterLab Dark'],
    ['JupyterLab Dark', true, 'JupyterLab Light']
  ])('switches %s within its own family', (current, isDark, expected) => {
    expect(oppositeTheme(current, isDark)).toBe(expected);
  });

  it('returns from dark to the light-family theme used last', () => {
    expect(oppositeTheme('Course Kit Dark', true, 'Course Kit Sepia')).toBe(
      'Course Kit Sepia'
    );
    expect(oppositeTheme('Course Kit Dark', true, 'Course Kit Sage')).toBe(
      'Course Kit Sage'
    );
    expect(oppositeTheme('Course Kit Dark', true, 'JupyterLab Light')).toBe(
      'Course Kit Light'
    );
  });

  it('falls back to the Course Kit for other themes or none', () => {
    expect(oppositeTheme('JupyterLab Dark High Contrast', true)).toBe(
      'Course Kit Light'
    );
    expect(oppositeTheme(null, false)).toBe('Course Kit Dark');
  });
});

describe('isCourseKitLight', () => {
  it('knows the light family', () => {
    expect(isCourseKitLight('Course Kit Sage')).toBe(true);
    expect(isCourseKitLight('Course Kit Dark')).toBe(false);
    expect(isCourseKitLight(null)).toBe(false);
  });
});
