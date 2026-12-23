import {
  applyChange,
  movePaths,
  withManifest,
  ILessonInfo,
  courseTitle,
  durationLabel,
  greeting,
  lessonFromNotebook,
  lessonStatus,
  minutesIn,
  naturalCompare,
  manifestEntryNumber,
  manifestProblems,
  parseManifest,
  readStore,
  recordVisit,
  searchFolder,
  setDone,
  summarize,
  titleFromPath
} from '../src/course';

const nb = (meta: unknown, cells: Array<[string, string | string[]]>) => ({
  metadata: { course: meta },
  cells: cells.map(([cell_type, source]) => ({ cell_type, source }))
});

describe('lessonFromNotebook', () => {
  it('skips notebooks not marked as lessons', () => {
    expect(lessonFromNotebook('a.ipynb', nb(undefined, [['markdown', '# A']]))).toBeNull();
    expect(lessonFromNotebook('a.ipynb', nb({ audio: 'x.mp3' }, []))).toBeNull();
    expect(lessonFromNotebook('a.ipynb', null)).toBeNull();
  });

  it('takes the title from the first heading and minutes from the title card', () => {
    const lesson = lessonFromNotebook(
      'lessons/lesson-01.ipynb',
      nb({ lesson: true }, [
        ['markdown', ['<span>Lesson 1</span><span>≈ 20 min</span>\n', '<h1>Styling the Web</h1>']],
        ['code', '# not a heading']
      ])
    );
    expect(lesson).toEqual({ path: 'lessons/lesson-01.ipynb', title: 'Styling the Web', minutes: 20 });
  });

  it('prefers the title and minutes in the metadata', () => {
    expect(
      lessonFromNotebook('x.ipynb', nb({ lesson: true, title: ' Intro ', minutes: 15 }, [['markdown', '# Other 5 min']]))
    ).toEqual({ path: 'x.ipynb', title: 'Intro', minutes: 15 });
  });

  it('falls back to the file name, and reads unmarked notebooks when forced', () => {
    expect(lessonFromNotebook('dir/vector_search.ipynb', nb({ lesson: true }, [['code', 'x = 1']]))).toEqual({
      path: 'dir/vector_search.ipynb',
      title: 'Vector search'
    });
    expect(lessonFromNotebook('b.ipynb', nb(undefined, [['markdown', '## Two']]), true)?.title).toBe('Two');
  });
});

describe('minutesIn', () => {
  it.each([
    ['≈ 20 min', 20],
    ['About 45 minutes', 45],
    ['a 10-min read', 10],
    ['<b>5</b> min', 5],
    ['no time here', undefined],
    ['0 min', undefined]
  ])('reads "%s"', (text, minutes) => {
    expect(minutesIn(text)).toBe(minutes);
  });
});

describe('parseManifest', () => {
  it('reads strings and objects, cleaning paths', () => {
    expect(
      parseManifest({
        title: ' AI Engineering ',
        lessons: ['./intro.ipynb', { path: '/rag/1.ipynb', title: 'RAG', minutes: 30 }, { path: '' }, 3, '']
      })
    ).toEqual({
      title: 'AI Engineering',
      lessons: [{ path: 'intro.ipynb' }, { path: 'rag/1.ipynb', title: 'RAG', minutes: 30 }]
    });
  });

  it('rejects files without a lessons list', () => {
    expect(parseManifest({ title: 'x' })).toBeNull();
    expect(parseManifest('nope')).toBeNull();
    expect(parseManifest(null)).toBeNull();
  });
});

declare const require: unknown;

describe('manifestProblems', () => {
  it('finds nothing wrong with a good file', () => {
    expect(
      manifestProblems({
        $schema: 'https://example.com/course.schema.json',
        title: 'AI Engineering',
        lessons: ['intro.ipynb', { path: 'rag/1.ipynb', title: 'RAG', minutes: 30 }]
      })
    ).toEqual([]);
  });

  it('names each problem so the author can fix it', () => {
    expect(manifestProblems([])).toEqual(['It should be an object: { "lessons": [ ... ] }.']);
    expect(manifestProblems({ title: 'x', lesson: ['a.ipynb'] })).toEqual([
      'Unknown field "lesson": use "title" and "lessons".',
      '"lessons" is missing: list the lesson notebooks, in order.'
    ]);
    expect(manifestProblems({ lessons: [] })).toEqual([
      '"lessons" is empty: list the lesson notebooks, in order.'
    ]);
    expect(
      manifestProblems({
        title: '',
        lessons: ['notes.md', 3, { path: '' }, { path: 'a.ipynb', name: 'A', minutes: 0, title: 5 }]
      })
    ).toEqual([
      '"title" should be some text.',
      'Entry 1 in "lessons" ("notes.md") is not a notebook: its path should end in .ipynb.',
      'Entry 2 in "lessons" should be a notebook path or { "path": ... }.',
      'Entry 3 in "lessons" has no notebook path.',
      'Entry 4 in "lessons" has unknown field "name": use "path", "title" and "minutes".',
      'Entry 4 in "lessons": "title" should be some text.',
      'Entry 4 in "lessons": "minutes" should be a number above 0.'
    ]);
  });

  it('reports a notebook listed twice, and keeps it once', () => {
    const json = { lessons: ['a.ipynb', 'b.ipynb', { path: './a.ipynb', title: 'Again' }] };
    expect(manifestProblems(json)).toEqual([
      'Entry 3 in "lessons" ("./a.ipynb") repeats entry 1: list each notebook once.'
    ]);
    expect(parseManifest(json)!.lessons.map(l => l.path)).toEqual(['a.ipynb', 'b.ipynb']);
  });

  it('numbers an entry by its place in the file', () => {
    const json = { lessons: [3, 'a.ipynb', { path: '/b.ipynb' }] };
    expect(manifestEntryNumber(json, 'a.ipynb')).toBe(2);
    expect(manifestEntryNumber(json, 'b.ipynb')).toBe(3);
    expect(manifestEntryNumber(json, 'c.ipynb')).toBe(0);
    expect(manifestEntryNumber(null, 'a.ipynb')).toBe(0);
  });

  it('agrees with the schema in docs/ on which fields exist', () => {
    // Jest runs in Node; the extension's types do not include it.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const schema = (require as (p: string) => any)('../../docs/course.schema.json');
    expect(Object.keys(schema.properties).sort()).toEqual(['$schema', 'lessons', 'title']);
    const entry = schema.properties.lessons.items.oneOf[1];
    expect(Object.keys(entry.properties).sort()).toEqual(['minutes', 'path', 'title']);
  });
});

describe('progress', () => {
  it('keeps the furthest point, and reaching the end does not mark it done', () => {
    let store = recordVisit({}, 'a', 0.5, 7, 100);
    expect(store.a).toEqual({ fraction: 0.5, cell: 7, seen: 100, done: false });
    store = recordVisit(store, 'a', 0.2, 2, 200);
    expect(store.a).toEqual({ fraction: 0.5, cell: 2, seen: 200, done: false });
    store = recordVisit(store, 'a', 1, 30, 300);
    expect(store.a).toEqual({ fraction: 1, cell: 30, seen: 300, done: false });
    // Done by hand stays done when the learner scrolls back up.
    store = setDone(store, 'a', true, 350);
    store = recordVisit(store, 'a', 0, 0, 400);
    expect(store.a.done).toBe(true);
  });

  it('clamps nonsense readings', () => {
    expect(recordVisit({}, 'a', NaN, -3, 1).a).toEqual({ fraction: 0, cell: 0, seen: 1, done: false });
    expect(recordVisit({}, 'a', 5, 2.7, 1).a.fraction).toBe(1);
  });

  it('marks done by hand, and not done keeps the place', () => {
    let store = recordVisit({}, 'a', 0.4, 7, 1);
    store = setDone(store, 'a', true, 5);
    expect(lessonStatus(store.a)).toBe('done');
    store = setDone(store, 'a', false, 6);
    expect(store.a).toEqual({ fraction: 1, cell: 7, seen: 6, done: false });
    expect(lessonStatus(store.a)).toBe('started');
    expect(setDone({}, 'b', false, 6)).toEqual({});
    expect(lessonStatus(undefined)).toBe('new');
    expect(lessonStatus(recordVisit({}, 'b', 0.1, 0, 1).b)).toBe('started');
  });

  it('reads back only well-formed entries', () => {
    expect(
      readStore({
        good: { fraction: 0.4, cell: 3, seen: 9, done: false },
        bad: { fraction: '1' },
        worse: null
      })
    ).toEqual({ good: { fraction: 0.4, cell: 3, seen: 9, done: false } });
    expect(readStore('x')).toEqual({});
  });
});

describe('summarize', () => {
  const lessons: ILessonInfo[] = [
    { path: '1', title: 'One', minutes: 10 },
    { path: '2', title: 'Two', minutes: 20 },
    { path: '3', title: 'Three', minutes: 30 }
  ];

  it('starts with the first lesson', () => {
    expect(summarize(lessons, {})).toEqual({
      total: 3,
      done: 0,
      next: lessons[0],
      resume: false,
      minutesLeft: 60
    });
  });

  it('carries on with the unfinished lesson seen most recently', () => {
    let store = setDone({}, '1', true, 10);
    store = recordVisit(store, '3', 0.3, 4, 30);
    store = recordVisit(store, '2', 0.1, 1, 20);
    const s = summarize(lessons, store);
    expect(s.next?.path).toBe('3');
    expect(s.resume).toBe(true);
    expect(s.done).toBe(1);
    expect(s.minutesLeft).toBe(50);
  });

  it('has nothing next once all are done, and no total when a lesson has no time', () => {
    let store = {};
    for (const l of lessons) {
      store = setDone(store, l.path, true, 1);
    }
    expect(summarize(lessons, store)).toEqual({ total: 3, done: 3, next: null, resume: false });
    expect(summarize([{ path: 'x', title: 'X' }], {}).minutesLeft).toBeUndefined();
  });
});

describe('wording', () => {
  it.each([
    [5, 'about 5 min'],
    [60, 'about 1 h'],
    [80, 'about 1 h 20 min'],
    [0, 'about 1 min']
  ])('durationLabel(%d)', (m, text) => {
    expect(durationLabel(m)).toBe(text);
  });

  it.each([
    [7, 'Good morning'],
    [13, 'Good afternoon'],
    [21, 'Good evening'],
    [2, 'Good evening']
  ])('greeting(%d)', (h, text) => {
    expect(greeting(h)).toBe(text);
  });

  it('names lessons and courses from paths', () => {
    expect(titleFromPath('a/lesson-01_html-and-css.ipynb')).toBe('Lesson 01 html and css');
    expect(courseTitle('Given', 'D:\\x')).toBe('Given');
    expect(courseTitle(undefined, 'D:\\MJ_Projects\\Python-for-AI-Engineering')).toBe('Python for AI Engineering');
    expect(courseTitle(undefined, 'D:\\')).toBe('Your course');
    expect(courseTitle(undefined, '')).toBe('Your course');
  });

  it('sorts like people count and skips hidden folders', () => {
    expect(['lesson-10', 'lesson-2', 'Lesson-1'].sort(naturalCompare)).toEqual(['Lesson-1', 'lesson-2', 'lesson-10']);
    expect(searchFolder('lessons')).toBe(true);
    expect(searchFolder('.ipynb_checkpoints')).toBe(false);
    expect(searchFolder('node_modules')).toBe(false);
    expect(searchFolder('_build')).toBe(false);
  });
});

describe('applyChange', () => {
  const entry = { fraction: 0.5, cell: 2, seen: 1, done: false };

  it('writes one lesson onto what another tab stored', () => {
    const stored = { other: { fraction: 1, cell: 9, seen: 5, done: true } };
    expect(applyChange(stored, 'mine', entry)).toEqual({ ...stored, mine: entry });
    expect(stored).not.toHaveProperty('mine');
  });

  it('removes a lesson that was unmarked', () => {
    expect(applyChange({ a: entry, b: entry }, 'a', undefined)).toEqual({ b: entry });
  });
});

describe('movePaths', () => {
  const p = (cell: number) => ({ fraction: 0.5, cell, seen: 1, done: false });

  it('moves a renamed notebook', () => {
    expect(movePaths({ 'a.ipynb': p(1), 'b.ipynb': p(2) }, 'a.ipynb', 'c.ipynb')).toEqual({
      'c.ipynb': p(1),
      'b.ipynb': p(2)
    });
  });

  it('moves everything under a renamed folder, and only that', () => {
    expect(
      movePaths({ 'l/1.ipynb': p(1), 'l/x/2.ipynb': p(2), 'lx/3.ipynb': p(3) }, 'l', 'lessons')
    ).toEqual({ 'lessons/1.ipynb': p(1), 'lessons/x/2.ipynb': p(2), 'lx/3.ipynb': p(3) });
  });

  it('leaves the store alone when nothing moves', () => {
    const store = { 'a.ipynb': p(1) };
    expect(movePaths(store, 'b.ipynb', 'c.ipynb')).toBe(store);
    expect(movePaths(store, 'a.ipynb', 'a.ipynb')).toBe(store);
  });
});

describe('withManifest', () => {
  it("lays course.json's title and minutes over the notebook's", () => {
    const info = { path: 'a', title: 'From heading', minutes: 5 };
    expect(withManifest(info, { path: 'a', title: 'Warm-up' })).toEqual({
      path: 'a',
      title: 'Warm-up',
      minutes: 5
    });
    expect(withManifest(info, { path: 'a', minutes: 30 }).minutes).toBe(30);
    expect(withManifest(info, undefined)).toBe(info);
  });
});
