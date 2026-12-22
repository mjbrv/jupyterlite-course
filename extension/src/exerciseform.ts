/**
 * The form an author fills in to make a code cell an exercise (right-click a
 * code cell, "Exercise: Make This Cell an Exercise…"). It is the body of a
 * JupyterLab dialog; getValue gives the exercise to store.
 */
import { Widget } from '@lumino/widgets';
import { IExercise, joinHints, splitHints } from './exercise';

interface IField {
  key: 'task' | 'hints' | 'check' | 'solution';
  label: string;
  help: string;
  rows: number;
  code: boolean;
  placeholder: string;
}

const FIELDS: IField[] = [
  {
    key: 'task',
    label: 'Task',
    help: 'What the learner should do. Put names in `backticks` to show them as code.',
    rows: 2,
    code: false,
    placeholder: 'Make `total` hold the sum of the prices, then print it.'
  },
  {
    key: 'hints',
    label: 'Hints',
    help: 'Shown one at a time. Leave a blank line between hints.',
    rows: 4,
    code: false,
    placeholder: 'Python has a built-in that adds up a list.\n\nTry `sum(prices)`.'
  },
  {
    key: 'check',
    label: 'Check (Python)',
    help: "Runs after the learner's code and can use its names. It passes when nothing fails; an assert's message is shown as the reason. Empty: passes when the code runs without errors.",
    rows: 4,
    code: true,
    placeholder: "assert total == 15, f'total is {total}, it should be 15'"
  },
  {
    key: 'solution',
    label: 'Solution',
    help: 'Offered after two tries that did not pass. Optional.',
    rows: 3,
    code: true,
    placeholder: 'prices = [4, 5, 3, 3]\ntotal = sum(prices)\nprint(total)'
  }
];

export class ExerciseForm extends Widget {
  private inputs = new Map<IField['key'], HTMLTextAreaElement>();
  private useCurrent: HTMLInputElement;
  /** The starting code kept when the box is not ticked. */
  private previous: string | null;

  /**
   * @param current The exercise being edited, or null for a new one.
   * @param cellSource The cell's code now, offered as the starting code.
   */
  constructor(
    current: IExercise | null,
    private readonly cellSource: string
  ) {
    super();
    this.addClass('kg-ex-form');
    for (const field of FIELDS) {
      const id = `kg-ex-${field.key}-${Math.random().toString(36).slice(2, 8)}`;
      const label = document.createElement('label');
      label.htmlFor = id;
      label.textContent = field.label;
      const area = document.createElement('textarea');
      area.id = id;
      area.rows = field.rows;
      // JupyterLab's dialog styles size text boxes to one line; keep the rows.
      area.style.minHeight = `${field.rows * 1.5 + 1}em`;
      area.spellcheck = !field.code;
      area.placeholder = field.placeholder;
      area.classList.toggle('kg-ex-form-code', field.code);
      if (current) {
        area.value = field.key === 'hints' ? joinHints(current.hints) : current[field.key];
      }
      // Tab inside a code box indents rather than leaving the dialog.
      if (field.code) {
        area.addEventListener('keydown', ev => {
          if (ev.key === 'Tab' && !ev.shiftKey && !ev.ctrlKey && !ev.altKey) {
            ev.preventDefault();
            area.setRangeText('    ', area.selectionStart, area.selectionEnd, 'end');
          }
        });
      }
      const help = document.createElement('div');
      help.className = 'kg-ex-form-help';
      help.textContent = field.help;
      this.node.append(label, area, help);
      this.inputs.set(field.key, area);
    }
    const starter = document.createElement('label');
    starter.className = 'kg-ex-form-check';
    this.useCurrent = document.createElement('input');
    this.useCurrent.type = 'checkbox';
    // A new exercise starts from what the cell holds; an edited one keeps its
    // starting code unless asked.
    this.useCurrent.checked = !current;
    starter.append(
      this.useCurrent,
      document.createTextNode(" Use the cell's code now as the starting code (Reset puts it back)")
    );
    this.node.append(starter);
    this.previous = current ? current.starter : cellSource;
  }

  getValue(): IExercise {
    const value = (key: IField['key']) => this.inputs.get(key)?.value ?? '';
    return {
      task: value('task'),
      hints: splitHints(value('hints')),
      check: value('check'),
      solution: value('solution'),
      starter: this.useCurrent.checked ? this.cellSource : this.previous
    };
  }
}
