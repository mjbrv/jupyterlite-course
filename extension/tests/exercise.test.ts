import {
  doneLabel,
  exerciseKeys,
  feedback,
  hintButtonLabel,
  IExercise,
  isSolved,
  joinHints,
  moveSolved,
  readExercise,
  readSolved,
  setSolved,
  solutionReady,
  splitHints,
  wrapCheck,
  writeExercise
} from '../src/exercise';

const EX: IExercise = {
  task: 'Make `total` the sum.',
  hints: ['Use a built-in.', 'Try `sum(prices)`.'],
  check: 'assert total == 15',
  solution: 'total = sum(prices)',
  starter: 'total = ___'
};

describe('readExercise and writeExercise', () => {
  it('reads what writeExercise stores', () => {
    expect(readExercise({ exercise: writeExercise(EX) })).toEqual(EX);
  });

  it('is null without an exercise', () => {
    expect(readExercise(undefined)).toBeNull();
    expect(readExercise({ narration: true })).toBeNull();
    expect(readExercise({ exercise: 'yes' })).toBeNull();
  });

  it('fills in missing parts and drops bad hints', () => {
    expect(readExercise({ exercise: { hints: ['a', 3, ' ', ' b '] } })).toEqual({
      task: '',
      hints: ['a', 'b'],
      check: '',
      solution: '',
      starter: null
    });
  });

  it('keeps "no starting code" apart from an empty one', () => {
    expect(readExercise({ exercise: { starter: '' } })?.starter).toBe('');
    expect(writeExercise({ ...EX, starter: null })).not.toHaveProperty('starter');
  });

  it('leaves empty parts out of the metadata but keeps the starter', () => {
    expect(writeExercise({ task: ' ', hints: [' '], check: '', solution: '\n', starter: '' })).toEqual({
      starter: ''
    });
  });
});

describe('hints in one box', () => {
  it('splits on blank lines and keeps multi-line hints', () => {
    expect(splitHints('one\nstill one\n\n  two \n\n\n')).toEqual(['one\nstill one', 'two']);
    expect(splitHints(joinHints(EX.hints))).toEqual(EX.hints);
  });
});

describe('wrapCheck', () => {
  it('indents the check into a function that removes itself', () => {
    const code = wrapCheck('x = total\r\n\r\nassert x == 15  \n');
    expect(code).toBe(
      'def __koolgee_check():\n    x = total\n\n    assert x == 15\ntry:\n    __koolgee_check()\nfinally:\n    del __koolgee_check\n'
    );
  });

  it('runs nothing for an empty check', () => {
    expect(wrapCheck('  \n')).toContain('def __koolgee_check():\n    pass\n');
  });
});

describe('feedback', () => {
  it('passes', () => {
    expect(feedback({ kind: 'pass' })).toMatchObject({ solved: true, counts: false });
  });

  it('shows the assert message as the reason', () => {
    expect(
      feedback({ kind: 'fail', ename: 'AssertionError', evalue: 'total is 12, it should be 15' })
    ).toEqual({ solved: false, counts: true, message: 'total is 12, it should be 15' });
    expect(feedback({ kind: 'fail', ename: 'AssertionError', evalue: '' }).message).toContain(
      'not right yet'
    );
  });

  it('names a variable the learner has not made', () => {
    expect(
      feedback({ kind: 'fail', ename: 'NameError', evalue: "name 'total' is not defined" }).message
    ).toBe("`total` doesn't exist yet: your code needs to create it.");
  });

  it('does not count a missing kernel or a stop as a try', () => {
    expect(feedback({ kind: 'no-kernel' }).counts).toBe(false);
    expect(feedback({ kind: 'busy' }).counts).toBe(false);
    const other = feedback({ kind: 'not-python', language: 'javascript' });
    expect(other).toMatchObject({ solved: false, counts: false });
    expect(other.message).toContain('runs javascript');
    expect(feedback({ kind: 'fail', ename: 'KeyboardInterrupt', evalue: '' }).counts).toBe(false);
    expect(feedback({ kind: 'code-error' }).counts).toBe(true);
  });
});

describe('solutionReady and hintButtonLabel', () => {
  it('offers the solution after two tries that did not pass', () => {
    expect(solutionReady(EX, 1, false)).toBe(false);
    expect(solutionReady(EX, 2, false)).toBe(true);
    expect(solutionReady(EX, 3, true)).toBe(false);
    expect(solutionReady({ ...EX, solution: ' ' }, 5, false)).toBe(false);
  });

  it('counts the hints out', () => {
    expect(hintButtonLabel(0, 2)).toBe('Show hint 1 of 2');
    expect(hintButtonLabel(1, 2)).toBe('Show hint 2 of 2');
    expect(hintButtonLabel(2, 2)).toBeNull();
    expect(hintButtonLabel(0, 1)).toBe('Show hint');
    expect(hintButtonLabel(0, 0)).toBeNull();
  });
});

describe('solved exercises', () => {
  it('records, forgets and reads back', () => {
    let store = readSolved(null);
    store = setSolved(store, 'a.ipynb', 'c1', true);
    store = setSolved(store, 'a.ipynb', 'c1', true);
    store = setSolved(store, 'a.ipynb', 'c2', true);
    expect(store).toEqual({ 'a.ipynb': ['c1', 'c2'] });
    expect(isSolved(store, 'a.ipynb', 'c2')).toBe(true);
    store = setSolved(setSolved(store, 'a.ipynb', 'c1', false), 'a.ipynb', 'c2', false);
    expect(store).toEqual({});
  });

  it('drops malformed records', () => {
    expect(readSolved({ 'a.ipynb': ['x', 1, 'x'], b: 'no', c: [] })).toEqual({ 'a.ipynb': ['x'] });
    expect(readSolved([1])).toEqual({});
  });

  it('follows a renamed notebook', () => {
    expect(moveSolved({ 'a.ipynb': ['x'] }, 'a.ipynb', 'b.ipynb')).toEqual({ 'b.ipynb': ['x'] });
    expect(moveSolved({ 'a.ipynb': ['x'] }, 'z.ipynb', 'b.ipynb')).toEqual({ 'a.ipynb': ['x'] });
  });

  it('keys exercises by what they ask, telling twins apart by order', () => {
    const keys = exerciseKeys([EX, { ...EX, task: 'Other' }, EX]);
    expect(keys[0]).toMatch(/^x[0-9a-z]+$/);
    expect(keys[1]).not.toBe(keys[0]);
    expect(keys[2]).toBe(`${keys[0]}-1`);
    expect(exerciseKeys([EX])).toEqual([keys[0]]);
  });

  it('says how many are done', () => {
    expect(doneLabel(2, 4)).toBe('2 of 4 done');
  });
});
