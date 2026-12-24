import { aboutText, desktopAction } from '../src/desktopapp';

describe('desktopAction', () => {
  it('finds nothing in a web browser, or before the window has added its functions', () => {
    expect(desktopAction('choose_folder', {})).toBeUndefined();
    expect(desktopAction('choose_folder', { pywebview: {} })).toBeUndefined();
    expect(desktopAction('choose_folder', { pywebview: { api: {} } })).toBeUndefined();
  });

  it("calls the desktop window's function without arguments", async () => {
    const choose_folder = jest.fn().mockResolvedValue(null);
    await desktopAction('choose_folder', { pywebview: { api: { choose_folder } } })?.();
    expect(choose_folder).toHaveBeenCalledWith();
  });
});

describe('aboutText', () => {
  it('gives the version and the open folder', () => {
    expect(aboutText({ version: '1.2.3', folder: 'C:\\lessons' })).toBe(
      'Version 1.2.3\nFolder: C:\\lessons'
    );
    expect(aboutText(undefined)).toBe('Version unknown\nFolder: unknown');
  });
});
