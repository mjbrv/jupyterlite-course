import { ILessonInfo, setDone } from '../src/course';
import { lessonEnd } from '../src/lessonend';
import { readLabels, sidebarLabel } from '../src/sidebarlabels';

const lessons: ILessonInfo[] = [
  { path: 'a', title: 'A' },
  { path: 'b', title: 'B' },
  { path: 'c', title: 'C' }
];

describe('lessonEnd', () => {
  it('offers to mark a lesson complete until it is done', () => {
    const end = lessonEnd(lessons, {}, 'a');
    expect(end.done).toBe(false);
    expect(end.courseDone).toBe(false);
  });

  it('goes on to the next lesson not done yet', () => {
    let store = setDone({}, 'a', true, 1);
    expect(lessonEnd(lessons, store, 'a')).toMatchObject({
      done: true,
      next: lessons[1],
      nextNumber: 2
    });
    store = setDone(store, 'b', true, 2);
    expect(lessonEnd(lessons, store, 'a').next).toBe(lessons[2]);
  });

  it('wraps round to a lesson left behind earlier in the course', () => {
    const store = setDone(setDone({}, 'b', true, 1), 'c', true, 2);
    expect(lessonEnd(lessons, store, 'c')).toMatchObject({
      next: lessons[0],
      nextNumber: 1,
      courseDone: false
    });
  });

  it('says the course is done once every lesson is', () => {
    let store = {};
    for (const l of lessons) {
      store = setDone(store, l.path, true, 1);
    }
    expect(lessonEnd(lessons, store, 'b')).toMatchObject({
      next: null,
      nextNumber: 0,
      courseDone: true
    });
  });

  it('handles a path that is not in the course', () => {
    expect(lessonEnd(lessons, {}, 'x')).toMatchObject({
      done: false,
      next: lessons[0]
    });
  });
});

describe('sidebarLabel', () => {
  it('uses short names for known panels', () => {
    expect(sidebarLabel('filebrowser', '', 'File Browser (Ctrl+Shift+F)')).toBe('Files');
    expect(sidebarLabel('kg-lessons', '', 'Lessons')).toBe('Lessons');
  });
  it('falls back to the title, then the tooltip without its shortcut', () => {
    expect(sidebarLabel('x', 'Git', 'Git (Ctrl+G)')).toBe('Git');
    expect(sidebarLabel('x', '', 'Git (Ctrl+G)')).toBe('Git');
    expect(sidebarLabel('x', '', '')).toBe('');
  });
  it('cuts long names', () => {
    expect(sidebarLabel('x', '', 'A Very Long Panel Name Indeed')).toBe('A Very Long…');
    expect(sidebarLabel('x', '', 'A Very Long Panel Name Indeed', Infinity)).toBe(
      'A Very Long Panel Name Indeed'
    );
  });
});

describe('readLabels', () => {
  it('shows labels unless folded', () => {
    expect(readLabels(null)).toBe(true);
    expect(readLabels('on')).toBe(true);
    expect(readLabels('off')).toBe(false);
  });
});
