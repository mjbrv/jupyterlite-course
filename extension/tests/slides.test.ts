import { CHANNEL, deckPage, findSlides, moveTo, readMessage, slideAction, slidesPath } from '../src/slides';

describe('slidesPath', () => {
  it('sits beside the notebook', () => {
    expect(slidesPath('m1/m1-3.mini-chunking.ipynb')).toBe('m1/m1-3.mini-chunking.slides.html');
    expect(slidesPath('Lab.IPYNB')).toBe('Lab.slides.html');
  });
  it('is only for notebooks', () => {
    expect(slidesPath('notes.md')).toBeUndefined();
    expect(slidesPath('a.ipynb.txt')).toBeUndefined();
  });
});

describe('findSlides', () => {
  /** Finds among these files; listing a folder that is not there fails, as on the server. */
  const find = (notebook: string, ...files: string[]) =>
    findSlides(notebook, async folder => {
      const start = folder ? `${folder}/` : '';
      const inside = [notebook, ...files].filter(f => f.startsWith(start));
      if (!inside.length) {
        throw new Error(`404 ${folder}`);
      }
      return inside.map(f => {
        const [name, ...deeper] = f.slice(start.length).split('/');
        return { name, type: deeper.length ? 'directory' : 'file' };
      });
    });

  it('looks beside the notebook', async () => {
    expect(await find('m1/lab.ipynb', 'm1/lab.slides.html')).toBe('m1/lab.slides.html');
    expect(await find('lab.ipynb', 'lab.slides.html')).toBe('lab.slides.html');
  });
  it("looks in the course's slides folder, in the same folders", async () => {
    expect(await find('m1/lab.ipynb', 'slides/m1/lab.slides.html')).toBe('slides/m1/lab.slides.html');
    expect(await find('lab.ipynb', 'slides/lab.slides.html')).toBe('slides/lab.slides.html');
    expect(await find('a/course/m1/lab.ipynb', 'a/course/slides/m1/lab.slides.html')).toBe(
      'a/course/slides/m1/lab.slides.html'
    );
  });
  it('takes the nearest', async () => {
    expect(await find('m1/lab.ipynb', 'm1/lab.slides.html', 'slides/m1/lab.slides.html')).toBe(
      'm1/lab.slides.html'
    );
    expect(await find('c/m1/lab.ipynb', 'slides/c/m1/lab.slides.html', 'c/slides/m1/lab.slides.html')).toBe(
      'c/slides/m1/lab.slides.html'
    );
  });
  it("does not take another notebook's slides", async () => {
    expect(await find('m1/lab.ipynb', 'slides/m2/lab.slides.html')).toBeUndefined();
    expect(await find('m1/lab.ipynb', 'slides/lab.slides.html')).toBeUndefined();
    expect(await find('m1/lab.ipynb', 'slides')).toBeUndefined(); // a file of that name
    expect(await find('notes.md', 'notes.slides.html')).toBeUndefined();
  });
});

describe('slideAction', () => {
  it('knows the slide keys', () => {
    expect(slideAction({ key: 'ArrowRight' })).toBe('next');
    expect(slideAction({ key: ' ' })).toBe('next');
    expect(slideAction({ key: 'ArrowLeft' })).toBe('previous');
    expect(slideAction({ key: 'Escape' })).toBe('leave');
  });
  it('leaves on Alt+S whatever letter it types', () => {
    expect(slideAction({ key: 'ß', code: 'KeyS', altKey: true })).toBe('leave');
    expect(slideAction({ key: 's', code: 'Semicolon', altKey: true })).toBe('leave'); // Dvorak
    expect(slideAction({ key: 's', code: 'KeyS', altKey: true, ctrlKey: true })).toBe('leave'); // Mac
    expect(slideAction({ key: 's', code: 'KeyS' })).toBeUndefined();
    expect(slideAction({ key: 's', code: 'KeyS', ctrlKey: true })).toBeUndefined();
  });
  it('leaves browser shortcuts and other keys alone', () => {
    expect(slideAction({ key: 'ArrowLeft', altKey: true })).toBeUndefined();
    expect(slideAction({ key: 'Home', ctrlKey: true })).toBeUndefined();
    expect(slideAction({ key: 'toString' })).toBeUndefined();
  });
});

describe('moveTo', () => {
  it('moves within the deck', () => {
    expect(moveTo('next', 0, 3)).toBe(1);
    expect(moveTo('previous', 2, 3)).toBe(1);
    expect(moveTo('previous', 0, 3)).toBe(0);
    expect(moveTo('first', 2, 3)).toBe(0);
    expect(moveTo('last', 0, 3)).toBe(2);
  });
  it('goes on from the last slide into the notebook', () => {
    expect(moveTo('next', 2, 3)).toBe('leave');
  });
  it('only leaves a page without slides when asked to', () => {
    expect(moveTo('next', 0, 0)).toBe(0);
    expect(moveTo('last', 0, 0)).toBe(0);
    expect(moveTo('leave', 0, 0)).toBe('leave');
  });
});

describe('readMessage', () => {
  it('reads what a deck may say', () => {
    expect(readMessage({ channel: CHANNEL, type: 'ready', count: 3 })).toEqual({ type: 'ready', count: 3 });
    expect(readMessage({ channel: CHANNEL, type: 'pong', count: 0 })).toEqual({ type: 'pong', count: 0 });
    expect(readMessage({ channel: CHANNEL, type: 'action', action: 'next' })).toEqual({
      type: 'action',
      action: 'next'
    });
  });
  it('ignores everything else', () => {
    for (const data of [
      null,
      'ready',
      { type: 'ready', count: 3 },
      { channel: CHANNEL, type: 'ready', count: -1 },
      { channel: CHANNEL, type: 'ready', count: 'many' },
      { channel: CHANNEL, type: 'action', action: 'delete' },
      { channel: CHANNEL, type: 'other' }
    ]) {
      expect(readMessage(data)).toBeUndefined();
    }
  });
});

describe('deckPage', () => {
  it('keeps the page and adds a script that parses', () => {
    const page = deckPage('<!DOCTYPE html><p>$& hello</p>');
    expect(page.startsWith('<!DOCTYPE html><p>$& hello</p>')).toBe(true);
    const script = page.slice(page.lastIndexOf('<script>') + 8, page.lastIndexOf('</script>'));
    expect(() => new Function(script)).not.toThrow();
  });
});
