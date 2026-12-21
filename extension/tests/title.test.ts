import { brandTitle } from '../src/title';

describe('brandTitle', () => {
  it.each([
    ['JupyterLab', 'koolGee'],
    ['JupyterLab (auto-x)', 'koolGee (auto-x)'],
    ['lesson.ipynb - JupyterLab', 'lesson.ipynb - koolGee'],
    ['JupyterLab-tips.ipynb - JupyterLab', 'JupyterLab-tips.ipynb - koolGee']
  ])('turns "%s" into "%s"', (before, after) => {
    expect(brandTitle(before, 'koolGee')).toBe(after);
  });

  it('inserts brand names containing "$" literally', () => {
    expect(brandTitle('JupyterLab', 'A$&B')).toBe('A$&B');
  });
});
