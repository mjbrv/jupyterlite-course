/**
 * Every pop-up window in koolGee comes from here, so they all look and behave
 * the same. The look is in style/popup.css.
 *
 * - confirmPopup: a yes/no question.
 * - messagePopup, errorPopup: something to read, with a Close button.
 * - askTextPopup: one line of text.
 * - showPopup: any other content, such as a form, with your own buttons.
 * - PopupFrame: only the backdrop and the card, for a window without a title
 *   and buttons, such as the search box.
 *
 * All but PopupFrame are JupyterLab dialogs, so they wait for one another, keep
 * the focus inside and close with Escape. JupyterLab's own dialogs (rename,
 * choose a kernel, …) get the same look from the stylesheet.
 */
import { Dialog } from '@jupyterlab/apputils';
import { Widget } from '@lumino/widgets';

/** small: a question or message; medium: a form; large: wide content. */
export type PopupSize = 'small' | 'medium' | 'large';

export interface IPopupOptions<T> extends Partial<Dialog.IOptions<T>> {
  size?: PopupSize;
}

/** Show a pop-up; the promise gives the button pressed and the body's value. */
export function showPopup<T>(options: IPopupOptions<T>): Promise<Dialog.IResult<T>> {
  const { size = 'small', ...rest } = options;
  const dialog = new Dialog<T>({ hasClose: true, ...rest });
  dialog.addClass('kg-popup');
  dialog.addClass(`kg-popup-${size}`);
  // JupyterLab names the window for screen readers only when its body is text.
  if (typeof rest.title === 'string' && typeof rest.body !== 'string') {
    dialog.node.setAttribute('aria-label', rest.title);
  }
  return dialog.launch();
}

export interface IConfirmOptions {
  title: string;
  body: string;
  /** What the button does, such as "Start over". */
  accept: string;
  /** The answer loses something: the button turns red. */
  danger?: boolean;
  /** Show it at once, over any pop-up that is already open. */
  urgent?: boolean;
}

/** Ask a yes/no question; false when cancelled or closed. */
export async function confirmPopup(options: IConfirmOptions): Promise<boolean> {
  const label = options.accept;
  const result = await showPopup({
    title: options.title,
    body: options.body,
    buttons: [
      Dialog.cancelButton(),
      options.danger ? Dialog.warnButton({ label }) : Dialog.okButton({ label })
    ],
    skipQueue: options.urgent
  });
  return result.button.accept;
}

/** Say something; line breaks in the text are kept. */
export async function messagePopup(title: string, body: string): Promise<void> {
  await showPopup({ title, body, buttons: [Dialog.cancelButton({ label: 'Close' })] });
}

/** The errors on screen or waiting their turn, by title and text. */
const openErrors = new Map<string, Promise<void>>();

/** Say that something went wrong; an error already open is not shown twice. */
export function errorPopup(title: string, error: unknown): Promise<void> {
  console.warn(title, error);
  const body = error instanceof Error ? error.message : String(error);
  const key = JSON.stringify([title, body]);
  let shown = openErrors.get(key);
  if (!shown) {
    shown = messagePopup(title, body).finally(() => openErrors.delete(key));
    openErrors.set(key, shown);
  }
  return shown;
}

export interface IAskTextOptions {
  title: string;
  label: string;
  text?: string;
  placeholder?: string;
  accept?: string;
}

/** Ask for one line of text; null when cancelled or closed. */
export async function askTextPopup(options: IAskTextOptions): Promise<string | null> {
  const result = await showPopup<string>({
    title: options.title,
    body: new TextBody(options),
    buttons: [Dialog.cancelButton(), Dialog.okButton({ label: options.accept ?? 'Save' })],
    focusNodeSelector: 'input',
    size: 'medium'
  });
  return result.button.accept ? (result.value ?? '') : null;
}

class TextBody extends Widget implements Dialog.IBodyWidget<string> {
  constructor(options: IAskTextOptions) {
    super();
    const label = document.createElement('label');
    label.className = 'kg-popup-field';
    this.input = document.createElement('input');
    this.input.type = 'text';
    this.input.value = options.text ?? '';
    this.input.placeholder = options.placeholder ?? '';
    label.append(options.label, this.input);
    this.node.append(label);
  }

  getValue(): string {
    return this.input.value;
  }

  protected onAfterAttach(): void {
    this.input.select();
  }

  private readonly input: HTMLInputElement;
}

const FOCUSABLE = 'input, select, textarea, button, a[href], [tabindex]:not([tabindex="-1"])';

/**
 * The backdrop and card alone. Fill `card`, then open it. Escape or a press
 * outside the card closes it, and the focus goes back where it was.
 */
export class PopupFrame {
  readonly card = document.createElement('div');

  constructor(label: string, className: string) {
    this.backdrop.className = 'kg-popup-backdrop';
    this.card.className = `kg-popup-card ${className}`;
    this.card.setAttribute('role', 'dialog');
    this.card.setAttribute('aria-modal', 'true');
    this.card.setAttribute('aria-label', label);
    // A click on plain text in the card keeps the focus, and so the keys, in it.
    this.card.tabIndex = -1;
    this.backdrop.append(this.card);
    this.backdrop.addEventListener('mousedown', ev => {
      if (ev.target === this.backdrop) {
        this.close();
      }
    });
    this.backdrop.addEventListener('keydown', ev => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        this.close();
      } else if (ev.key === 'Tab') {
        this.keepFocus(ev);
      }
    });
  }

  get isOpen(): boolean {
    return this.backdrop.isConnected;
  }

  /** Does nothing while a dialog is open: that one keeps the focus. */
  open(focus: HTMLElement): void {
    if (!this.isOpen) {
      if (document.querySelector('.jp-Dialog')) {
        return;
      }
      this.restoreFocus = document.activeElement as HTMLElement | null;
      document.body.append(this.backdrop);
    }
    focus.focus();
  }

  /** @param restoreFocus false when what comes next takes the focus itself. */
  close(restoreFocus = true): void {
    if (!this.isOpen) {
      return;
    }
    this.backdrop.remove();
    if (restoreFocus) {
      this.restoreFocus?.focus?.();
    }
    this.restoreFocus = null;
  }

  /** Tab goes round inside the card. */
  private keepFocus(ev: KeyboardEvent): void {
    const nodes = Array.from(this.card.querySelectorAll<HTMLElement>(FOCUSABLE));
    const last = nodes[nodes.length - 1];
    const [from, to] = ev.shiftKey ? [nodes[0], last] : [last, nodes[0]];
    const at = document.activeElement;
    if (to && (at === from || at === this.card)) {
      ev.preventDefault();
      to.focus();
    }
  }

  private readonly backdrop = document.createElement('div');
  private restoreFocus: HTMLElement | null = null;
}
