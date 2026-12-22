import { ISearchItem, matchScore, mergeRanges, search, splitPath } from '../src/search';
import { crumbs, readMode, showMenu } from '../src/mode';

describe('matchScore', () => {
  it('matches every word, anywhere', () => {
    expect(matchScore('css html', 'HTML and CSS')).not.toBeNull();
    expect(matchScore('css java', 'HTML and CSS')).toBeNull();
  });

  it('ranks the start of the label over the start of a word over the middle', () => {
    const start = matchScore('note', 'Notebook basics')!.score;
    const word = matchScore('note', 'Open notebook')!.score;
    const middle = matchScore('book', 'Open notebook')!.score;
    expect(start).toBeGreaterThan(word);
    expect(word).toBeGreaterThan(middle);
  });

  it('finds letters in order as a last resort, and marks them', () => {
    const m = matchScore('nbk', 'notebook')!;
    expect(m).not.toBeNull();
    expect(m.ranges).toEqual([
      [0, 1],
      [4, 5],
      [7, 8]
    ]);
    expect(m.score).toBeLessThan(matchScore('book', 'notebook')!.score);
  });

  it('finds the tight match even when an earlier letter would not do', () => {
    expect(matchScore('nbk', 'Open notebook')!.ranges).toEqual([
      [5, 6],
      [9, 10],
      [12, 13]
    ]);
  });

  it('does not match letters scattered far apart', () => {
    expect(matchScore('run', 'Load state for the current workspace')).toBeNull();
    expect(matchScore('new', 'Styling the Web')).toBeNull();
  });

  it('prefers the whole-word occurrence for highlighting', () => {
    expect(matchScore('run', 'Rerun: run all')!.ranges).toEqual([[7, 10]]);
  });

  it('needs two letters before matching out of order', () => {
    expect(matchScore('z', 'lazy')!.ranges).toEqual([[2, 3]]);
    expect(matchScore('q', 'lazy')).toBeNull();
  });

  it('matches everything with an empty query', () => {
    expect(matchScore('  ', 'Anything')).toEqual({ score: 0, ranges: [] });
  });
});

describe('mergeRanges', () => {
  it('joins overlapping and touching ranges', () => {
    expect(
      mergeRanges([
        [5, 7],
        [0, 2],
        [2, 3],
        [6, 9]
      ])
    ).toEqual([
      [0, 3],
      [5, 9]
    ]);
  });
});

describe('search', () => {
  const items: ISearchItem[] = [
    { kind: 'command', id: 'run-all', label: 'Run All Cells' },
    { kind: 'lesson', id: 'a.ipynb', label: 'Variables' },
    { kind: 'lesson', id: 'b.ipynb', label: 'Running code' },
    { kind: 'file', id: 'data/run.csv', label: 'run.csv' }
  ];

  it('lists only lessons, in order, with no query', () => {
    expect(search('', items).map(h => h.id)).toEqual(['a.ipynb', 'b.ipynb']);
  });

  it('groups lessons, then files, then commands', () => {
    expect(search('run', items).map(h => h.kind)).toEqual(['lesson', 'file', 'command']);
  });

  it('puts the best match first within a group', () => {
    const lessons: ISearchItem[] = [
      { kind: 'lesson', id: '1', label: 'Bar loops' },
      { kind: 'lesson', id: '2', label: 'Loops' }
    ];
    expect(search('loops', lessons).map(h => h.id)).toEqual(['2', '1']);
  });

  it('finds an item by its hidden text, below label matches', () => {
    const lessons: ISearchItem[] = [
      { kind: 'lesson', id: 'js.ipynb', label: 'First steps', alt: 'lesson-02-javascript.ipynb' },
      { kind: 'lesson', id: 'x.ipynb', label: 'More javascript' }
    ];
    const hits = search('javascript', lessons);
    expect(hits.map(h => h.id)).toEqual(['x.ipynb', 'js.ipynb']);
    expect(hits[1].ranges).toEqual([]);
  });

  it('keeps to each group limit', () => {
    const many: ISearchItem[] = Array.from({ length: 30 }, (_, i) => ({
      kind: 'command' as const,
      id: `c${i}`,
      label: `Command ${i}`
    }));
    expect(search('command', many)).toHaveLength(8);
  });
});

describe('splitPath', () => {
  it('splits off the folder', () => {
    expect(splitPath('a/b/c.ipynb')).toEqual({ name: 'c.ipynb', folder: 'a/b' });
    expect(splitPath('c.ipynb')).toEqual({ name: 'c.ipynb', folder: '' });
  });
});

describe('mode', () => {
  it('reads the stored mode, defaulting to simple', () => {
    expect(readMode('full')).toBe('full');
    expect(readMode('simple')).toBe('simple');
    expect(readMode(null)).toBe('simple');
    expect(readMode('weird', 'full')).toBe('full');
  });

  it('drops Kernel and Tabs from the menu in simple mode only', () => {
    expect(showMenu('jp-mainmenu-kernel', 'simple')).toBe(false);
    expect(showMenu('jp-mainmenu-tabs', 'simple')).toBe(false);
    expect(showMenu('jp-mainmenu-file', 'simple')).toBe(true);
    expect(showMenu('jp-mainmenu-kernel', 'full')).toBe(true);
  });
});

describe('crumbs', () => {
  it('shows the course alone on the home', () => {
    expect(crumbs('Web', 'Intro', 0, 3, 'Home', true)).toEqual({ course: 'Web' });
  });

  it('shows the lesson and its place in the course', () => {
    expect(crumbs('Web', 'CSS', 1, 3, 'css.ipynb', false)).toEqual({
      course: 'Web',
      page: 'CSS',
      position: 'Lesson 2 of 3'
    });
  });

  it('shows any other tab by its label', () => {
    expect(crumbs('Web', undefined, -1, 3, 'notes.md', false)).toEqual({
      course: 'Web',
      page: 'notes.md'
    });
    expect(crumbs('Web', undefined, -1, 3, undefined, false)).toEqual({ course: 'Web' });
  });
});
