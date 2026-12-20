import { brandTitle } from '../src/title';

describe('brandTitle', () => {
  it.each([
    ['JupyterLab', 'Course Lab'],
    ['JupyterLab (auto-x)', 'Course Lab (auto-x)'],
    ['lesson.ipynb - JupyterLab', 'lesson.ipynb - Course Lab'],
    ['JupyterLab-tips.ipynb - JupyterLab', 'JupyterLab-tips.ipynb - Course Lab']
  ])('turns "%s" into "%s"', (before, after) => {
    expect(brandTitle(before, 'Course Lab')).toBe(after);
  });

  it('inserts brand names containing "$" literally', () => {
    expect(brandTitle('JupyterLab', 'A$&B')).toBe('A$&B');
  });
});
