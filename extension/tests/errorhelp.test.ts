import {
  errorLine,
  explainError,
  formatInline,
  hasCopyableText,
  outputsText,
  plainTraceback,
  stripAnsi
} from '../src/errorhelp';
import { runStatusText } from '../src/runstatus';

// What ipykernel 6 with IPython 8 sends, colour codes included.
const IPY8_NAME_ERROR = [
  '\u001b[1;31m---------------------------------------------------------------------------\u001b[0m',
  '\u001b[1;31mNameError\u001b[0m                                 Traceback (most recent call last)',
  '\u001b[1;32mCell In[3], line 2\u001b[0m\n\u001b[0;32m      1\u001b[0m x \u001b[38;5;241m=\u001b[39m \u001b[38;5;241m1\u001b[39m\n\u001b[1;32m----> 2\u001b[0m \u001b[38;5;28mprint\u001b[39m(pirce)\n',
  "\u001b[1;31mNameError\u001b[0m: name 'pirce' is not defined"
];

describe('stripAnsi and plainTraceback', () => {
  it('removes colour codes', () => {
    expect(stripAnsi('\u001b[1;31mNameError\u001b[0m: x')).toBe('NameError: x');
  });

  it('joins the frames into plain lines', () => {
    const text = plainTraceback(IPY8_NAME_ERROR);
    expect(text).toContain('Cell In[3], line 2');
    expect(text).not.toContain('\u001b');
  });
});

describe('errorLine', () => {
  it('reads the cell line from an IPython 8 traceback', () => {
    expect(errorLine(IPY8_NAME_ERROR)).toBe(2);
  });

  it('takes the last cell frame, inside a function the cell defines', () => {
    const tb = [
      'Cell In[4], line 5\n      3     return x / y\n----> 5 f(1, 0)',
      'Cell In[4], line 3, in f(x, y)\n----> 3     return x / y',
      'ZeroDivisionError: division by zero'
    ];
    expect(errorLine(tb)).toBe(3);
  });

  it('keeps the cell line when the error is raised inside a library', () => {
    const tb = [
      'Cell In[2], line 4\n----> 4 int("abc")',
      'File ~/venv/lib/site.py:10, in helper()\n---> 10 raise ValueError',
      'ValueError: bad'
    ];
    expect(errorLine(tb)).toBe(4);
  });

  it('reads a syntax error', () => {
    const tb = ['  Cell In[1], line 1\n    print("hi"\n         ^\n', "SyntaxError: '(' was never closed\n"];
    expect(errorLine(tb)).toBe(1);
  });

  it('reads older IPython formats', () => {
    expect(errorLine(['Input In [7], in <cell line: 3>()\n      1 a = 1'])).toBe(3);
    expect(
      errorLine([
        '<ipython-input-2-0f1e> in <module>\n      1 x = 1\n----> 2 y\n',
        "NameError: name 'y' is not defined"
      ])
    ).toBe(2);
  });

  it('reads Pyodide and plain Python frames', () => {
    expect(
      errorLine('Traceback (most recent call last):\n  File "<exec>", line 6, in <module>\nKeyError: 1')
    ).toBe(6);
  });

  it('skips frames of a function defined in another cell', () => {
    const tb = [
      'Cell In[5], line 2\n      1 x = 5\n----> 2 f()',
      'Cell In[1], line 1, in f()\n----> 1 def f(): return 1 / 0',
      'ZeroDivisionError: division by zero'
    ];
    expect(errorLine(tb)).toBe(2);
  });

  it('does not take a line from code a library made under "<string>"', () => {
    const tb =
      'Traceback (most recent call last):\n' +
      '  File "<exec>", line 4, in <module>\n' +
      '  File "<string>", line 3, in __init__\n' +
      'TypeError: bad';
    expect(errorLine(tb)).toBe(4);
  });

  it('takes the first unnumbered frame, the cell\'s own top level', () => {
    const tb =
      '  File "<exec>", line 7, in <module>\n  File "<exec>", line 2, in f\nZeroDivisionError: x';
    expect(errorLine(tb)).toBe(7);
  });

  it('gives null when the traceback names no line', () => {
    expect(errorLine(['KeyboardInterrupt: '])).toBeNull();
    expect(errorLine([])).toBeNull();
  });
});

describe('explainError', () => {
  it('explains an unknown name, with Python\'s suggestion', () => {
    const help = explainError('NameError', "name 'pirce' is not defined. Did you mean: 'price'?");
    expect(help.summary).toBe("Python doesn't know the name `pirce`.");
    expect(help.hint).toMatch(/^Did you mean `price`\?/);
  });

  it('suggests str() when text and a number are added', () => {
    const help = explainError('TypeError', "unsupported operand type(s) for +: 'int' and 'str'");
    expect(help.summary).toBe("`+` can't be used with an `int` and a `str`.");
    expect(help.hint).toContain('str(...)');
    expect(explainError('TypeError', 'can only concatenate str (not "int") to str').hint).toContain(
      'f-string'
    );
  });

  it('explains common type errors', () => {
    expect(explainError('TypeError', "'int' object is not callable").summary).toContain(
      'called like a function'
    );
    expect(
      explainError('TypeError', "greet() missing 1 required positional argument: 'name'").summary
    ).toBe("`greet()` needs more inputs than it was given: 'name' is missing.");
    expect(
      explainError('TypeError', 'add() takes 2 positional arguments but 3 were given').summary
    ).toBe('`add()` takes 2 inputs but was given 3.');
    expect(explainError('TypeError', 'can only concatenate str (not "int") to str').summary).toBe(
      "A `str` and an `int` can't be joined with `+`."
    );
    expect(explainError('TypeError', "'int' object is not iterable").summary).toBe(
      "An `int` value can't be looped over."
    );
  });

  it('explains syntax errors by their message', () => {
    expect(explainError('SyntaxError', "'(' was never closed").summary).toContain('never closed');
    expect(explainError('SyntaxError', "expected ':'").summary).toContain('colon');
    // Python 3.12 says this for an unclosed bracket at the end of a cell.
    expect(explainError('SyntaxError', 'incomplete input').summary).toContain('never closed');
    expect(explainError('SyntaxError', 'invalid syntax').summary).toContain("can't read");
  });

  it('explains indentation', () => {
    expect(
      explainError('IndentationError', "expected an indented block after 'if' statement on line 1")
        .summary
    ).toContain('indented');
  });

  it('names the missing package and how to install it', () => {
    const help = explainError('ModuleNotFoundError', "No module named 'sklearn.linear_model'");
    expect(help.summary).toBe("The package `sklearn` isn't installed.");
    expect(help.hint).toContain('%pip install scikit-learn');
    expect(explainError('ModuleNotFoundError', "No module named 'pandas'").hint).toContain(
      '%pip install pandas'
    );
  });

  it('explains missing keys, positions and attributes', () => {
    expect(explainError('KeyError', "'age'").summary).toBe('There is no key `age`.');
    expect(explainError('IndexError', 'list index out of range').hint).toContain('start at 0');
    expect(
      explainError('AttributeError', "'NoneType' object has no attribute 'append'").summary
    ).toBe('The value is `None`, so it has no `.append`.');
    expect(
      explainError('AttributeError', "'str' object has no attribute 'uper'. Did you mean: 'upper'?")
        .hint
    ).toMatch(/^Did you mean `upper`\?/);
  });

  it('says a stop was the learner\'s own', () => {
    expect(explainError('KeyboardInterrupt', '')).toEqual({
      summary: 'You stopped this cell.',
      hint: ''
    });
  });

  it('falls back to naming the error', () => {
    expect(explainError('CustomError', 'boom')).toEqual({
      summary: 'The code raised `CustomError`.',
      hint: ''
    });
  });
});

describe('formatInline', () => {
  it('escapes HTML and shows backticks as code', () => {
    expect(formatInline('Use `a < b` & <b>not</b> this')).toBe(
      'Use <code>a &lt; b</code> &amp; &lt;b&gt;not&lt;/b&gt; this'
    );
  });
});

describe('outputsText', () => {
  it('joins printed text, results and errors', () => {
    const text = outputsText([
      { output_type: 'stream', text: ['hello\n', 'world\n'] },
      { output_type: 'execute_result', data: { 'text/plain': '42', 'text/html': '<b>42</b>' } },
      { output_type: 'display_data', data: { 'image/png': 'abc' } },
      { output_type: 'error', ename: 'NameError', evalue: 'x', traceback: IPY8_NAME_ERROR }
    ]);
    expect(text.startsWith('hello\nworld\n42\n')).toBe(true);
    expect(text).toContain("NameError: name 'pirce' is not defined");
    expect(text).not.toContain('\u001b');
    expect(text.endsWith('\n')).toBe(false);
  });

  it('leaves out the stand-in text of a picture but keeps a table\'s', () => {
    expect(hasCopyableText('display_data', ['image/png', 'text/plain'])).toBe(false);
    expect(hasCopyableText('execute_result', ['text/html', 'text/plain'])).toBe(true);
    expect(hasCopyableText('stream', [])).toBe(true);
    expect(
      outputsText([
        {
          output_type: 'display_data',
          data: { 'image/png': 'x', 'text/plain': '<Figure size 640x480 with 1 Axes>' }
        }
      ])
    ).toBe('');
  });

  it('is empty when there is nothing to copy', () => {
    expect(outputsText([])).toBe('');
    expect(outputsText([{ output_type: 'display_data', data: { 'image/png': 'x' } }])).toBe('');
  });
});

describe('runStatusText with a line', () => {
  it('names the line of an error', () => {
    expect(runStatusText('error', 0, 3)).toBe('Error on line 3');
    expect(runStatusText('error', 0, null)).toBe('Error');
    expect(runStatusText('done', 400, 3)).toBe('Ran in 0.4 s');
  });
});
