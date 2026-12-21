import { isMarkdownPath } from '../src/mdpreview';

describe('isMarkdownPath', () => {
  it('accepts markdown files in any folder and case', () => {
    expect(isMarkdownPath('guide.md')).toBe(true);
    expect(isMarkdownPath('module_01/guide/git-installation-guide.md')).toBe(true);
    expect(isMarkdownPath('notes/README.MD')).toBe(true);
    expect(isMarkdownPath('a/b.markdown')).toBe(true);
  });

  it('rejects other files, folders and empty paths', () => {
    expect(isMarkdownPath('lesson.ipynb')).toBe(false);
    expect(isMarkdownPath('notes.md/data.txt')).toBe(false);
    expect(isMarkdownPath('.md')).toBe(false);
    expect(isMarkdownPath('md')).toBe(false);
    expect(isMarkdownPath('')).toBe(false);
    expect(isMarkdownPath(null)).toBe(false);
    expect(isMarkdownPath(undefined)).toBe(false);
  });
});
