import { lessonButtonIndex } from '../src/toolbarplace';

describe('lessonButtonIndex', () => {
  const stock = [
    'save',
    'insert',
    'cut',
    'copy',
    'paste',
    'run',
    'interrupt',
    'restart',
    'restart-and-run',
    'cellType',
    'spacer',
    'kernelName',
    'executionProgress'
  ];

  it('puts the button right after the cell type list', () => {
    expect(lessonButtonIndex(stock)).toBe(10);
  });

  it('stays after the cell type list when buttons before it are turned off', () => {
    const slim = stock.filter(name => !['cut', 'copy', 'paste'].includes(name));
    expect(lessonButtonIndex(slim)).toBe(7);
    expect(slim[lessonButtonIndex(slim) - 1]).toBe('cellType');
  });

  it('goes before the gap when the cell type list is turned off', () => {
    const names = stock.filter(name => name !== 'cellType');
    expect(names[lessonButtonIndex(names)]).toBe('spacer');
  });

  it('goes last when neither is there', () => {
    expect(lessonButtonIndex(['save', 'run'])).toBe(2);
    expect(lessonButtonIndex([])).toBe(0);
  });
});
