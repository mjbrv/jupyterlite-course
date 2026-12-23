import { desktopAction } from '../src/desktopapp';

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
