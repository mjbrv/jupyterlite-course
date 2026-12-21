import { isMarkdownPath, redirectCommand } from '../src/mdpreview';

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

describe('redirectCommand', () => {
  it('swaps the execute of a registered command and keeps the rest', () => {
    const label = () => 'Show Markdown Preview';
    const old = jest.fn();
    const registry = { _commands: new Map([['a', { execute: old, label }]]) };
    const next = jest.fn(() => 'done');
    expect(redirectCommand(registry, 'a', next)).toBe(true);
    const cmd = registry._commands.get('a')!;
    expect(cmd.label).toBe(label);
    expect(cmd.execute({ x: 1 })).toBe('done');
    expect(old).not.toHaveBeenCalled();
  });

  it('changes nothing when the command or the table is missing', () => {
    expect(redirectCommand({ _commands: new Map() }, 'a', jest.fn())).toBe(false);
    expect(redirectCommand({}, 'a', jest.fn())).toBe(false);
    expect(redirectCommand(null, 'a', jest.fn())).toBe(false);
  });
});
