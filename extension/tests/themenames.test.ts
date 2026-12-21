import {
  COURSE_THEMES,
  findCourseTheme,
  themeButtonIcon
} from '../src/themenames';

describe('COURSE_THEMES', () => {
  it('lists only the four Course Kit themes, Light first and Dark last', () => {
    expect(COURSE_THEMES.map(t => t.name)).toEqual([
      'Course Kit Light',
      'Course Kit Sepia',
      'Course Kit Sage',
      'Course Kit Dark'
    ]);
  });

  it('builds Sepia and Sage on the light theme with their own variant', () => {
    expect(findCourseTheme('Course Kit Sepia')).toMatchObject({
      mode: 'light',
      variant: 'sepia'
    });
    expect(findCourseTheme('Course Kit Sage')).toMatchObject({
      mode: 'light',
      variant: 'sage'
    });
    expect(findCourseTheme('Course Kit Dark')).toMatchObject({
      mode: 'dark',
      variant: null
    });
  });

  it('does not know the stock JupyterLab themes', () => {
    expect(findCourseTheme('JupyterLab Light')).toBeUndefined();
    expect(findCourseTheme(null)).toBeUndefined();
  });
});

describe('themeButtonIcon', () => {
  it.each([
    ['Course Kit Light', true, 'sun'],
    ['Course Kit Sepia', true, 'book'],
    ['Course Kit Sage', true, 'leaf'],
    ['Course Kit Dark', false, 'moon']
  ])('shows the icon of %s', (name, isLight, icon) => {
    expect(themeButtonIcon(name, isLight)).toBe(icon);
  });

  it('falls back to sun or moon for stock themes or none', () => {
    expect(themeButtonIcon('JupyterLab Light', true)).toBe('sun');
    expect(themeButtonIcon('JupyterLab Dark', false)).toBe('moon');
    expect(themeButtonIcon(null, true)).toBe('sun');
  });
});
