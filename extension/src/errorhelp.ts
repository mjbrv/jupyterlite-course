/**
 * Friendlier errors: a short explanation of a Python error for a learner, the
 * line of the cell it happened on, and the text of a cell's output for the
 * Copy button. index.ts draws the explanation above the error; this file only
 * works out what it says.
 *
 * Text in backticks (`name`) is shown as code; see formatInline.
 */

/** What the friendly box above an error says. */
export interface IErrorHelp {
  /** What went wrong, in one plain sentence. */
  summary: string;
  /** What to try next. Empty when there is nothing useful to add. */
  hint: string;
}

/** JupyterLab's error output, as saved in the notebook. */
export interface IErrorOutput {
  ename: string;
  evalue: string;
  traceback: string[];
}

/** Colour codes in a traceback, which kernels send for the terminal. */
// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;

export function stripAnsi(text: string): string {
  return text.replace(ANSI, '');
}

/** The traceback as plain text, one frame line per line. */
export function plainTraceback(traceback: readonly string[]): string {
  return stripAnsi(traceback.join('\n'));
}

/**
 * The line of the cell where the error happened, or null when the traceback
 * does not say.
 *
 * IPython names each cell's frames by its run number ("Cell In[3]"). The first
 * such frame is the cell that ran; of its frames the last wins, so when the
 * cell calls a function it defines, the line is the one inside that function.
 * Frames of other cells (a function defined earlier) are skipped: their line
 * numbers belong to that other cell.
 *
 * Kernels without IPython (Pyodide's "<exec>") do not number their cells, so
 * there the first such frame is taken: it is the cell's own top level.
 */
export function errorLine(traceback: readonly string[] | string): number | null {
  const lines = (
    typeof traceback === 'string' ? stripAnsi(traceback) : plainTraceback(traceback)
  ).split('\n');
  const cellFrames: { run: string; line: number }[] = [];
  let plain: number | null = null;
  for (let i = 0; i < lines.length; i++) {
    const text = lines[i];
    // IPython 8: "Cell In[3], line 2" (also "Cell In[3], line 5, in f(x)").
    let m = /\bCell In ?\[\s*(\d*)\s*\], line (\d+)/.exec(text);
    // IPython 7.30 to 8.0: "Input In [3], in <cell line: 2>()".
    m ??= /\bInput In ?\[\s*(\d*)\s*\].*<cell line: (\d+)>/.exec(text);
    // Older IPython, as a plain frame: File "<ipython-input-3-…>", line 2.
    m ??= /File "<ipython-input-(\d+)-[^>]*>", line (\d+)/.exec(text);
    if (m) {
      cellFrames.push({ run: m[1], line: Number(m[2]) });
      continue;
    }
    // Older IPython: "<ipython-input-3-…> in <module>", then "----> 2 code".
    const old = /<ipython-input-(\d+)-[^>]*>/.exec(text);
    if (old) {
      // The frame's code lines are indented; the arrow line starts with dashes.
      for (let j = i + 1; j < lines.length; j++) {
        const arrow = /^-+> ?(\d+)/.exec(lines[j]);
        if (arrow) {
          cellFrames.push({ run: old[1], line: Number(arrow[1]) });
          break;
        }
        if (/^\S/.test(lines[j])) {
          break;
        }
      }
      continue;
    }
    // Other kernels: File "<exec>", line 2 (Pyodide), "<cell>", "<stdin>".
    // Not "<string>": libraries such as dataclasses make code under that name.
    const p = /File "<(?:cell|exec|stdin|input)>", line (\d+)/.exec(text);
    if (p && plain === null) {
      plain = Number(p[1]);
    }
  }
  let found = plain;
  if (cellFrames.length) {
    const run = cellFrames[0].run;
    found = cellFrames.filter(f => f.run === run).pop()!.line;
  }
  return found !== null && found > 0 ? found : null;
}

/** Python 3.10 and later add a suggestion: "… Did you mean: 'price'?" */
function suggestion(evalue: string): string | null {
  const m = /Did you mean:? '?([^'?\s][^'?]*)'?\?/.exec(evalue);
  return m ? m[1] : null;
}

function withSuggestion(evalue: string, hint: string): string {
  const s = suggestion(evalue);
  return s ? `Did you mean \`${s}\`? ${hint}` : hint;
}

/** "a str", "an int": the article for a type name. */
function article(name: string): string {
  return /^[aeiou]/i.test(name) ? 'an' : 'a';
}

function cap(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

const JOIN_TEXT =
  'To put text and a number together, turn the number into text with `str(...)`, or use an f-string such as `f"Total: {total}"`.';

function typeError(evalue: string): IErrorHelp {
  let m = /unsupported operand type\(s\) for (.+?): '([\w.]+)' and '([\w.]+)'/.exec(evalue);
  if (m) {
    const [, op, a, b] = m;
    const mixesText = (a === 'str') !== (b === 'str');
    return {
      summary: `\`${op}\` can't be used with ${article(a)} \`${a}\` and ${article(b)} \`${b}\`.`,
      hint: mixesText
        ? JOIN_TEXT
        : 'Check what each value holds with `type(...)` before combining them.'
    };
  }
  m = /can only concatenate (\w+) \(not "([\w.]+)"\) to \1/.exec(evalue);
  if (m) {
    return {
      summary: `${cap(article(m[1]))} \`${m[1]}\` and ${article(m[2])} \`${m[2]}\` can't be joined with \`+\`.`,
      hint: m[1] === 'str' ? JOIN_TEXT : 'Both sides of `+` need to be the same kind of value.'
    };
  }
  m = /'([\w.]+)' object is not callable/.exec(evalue);
  if (m) {
    return {
      summary: `${cap(article(m[1]))} \`${m[1]}\` value is being called like a function.`,
      hint: 'Look for `( )` right after a variable, or a variable that reuses the name of a function (such as `list = …` or `sum = …`).'
    };
  }
  m = /'([\w.]+)' object is not subscriptable/.exec(evalue);
  if (m) {
    return {
      summary: `${cap(article(m[1]))} \`${m[1]}\` value can't be looked into with \`[ ]\`.`,
      hint:
        m[1] === 'NoneType'
          ? 'The value is `None`: check that the function before it returns something.'
          : 'Only lists, strings, dictionaries and similar values can be indexed.'
    };
  }
  m = /'([\w.]+)' object is not iterable/.exec(evalue);
  if (m) {
    return {
      summary: `${cap(article(m[1]))} \`${m[1]}\` value can't be looped over.`,
      hint: 'A `for` loop needs a list, a string, a `range(...)` or similar. To repeat something n times, use `range(n)`.'
    };
  }
  m = /([\w.]+)\(\) missing (\d+) required (?:positional |keyword-only )?arguments?: (.+)/.exec(evalue);
  if (m) {
    return {
      summary: `\`${m[1]}()\` needs more inputs than it was given: ${m[3]} ${m[2] === '1' ? 'is' : 'are'} missing.`,
      hint: 'Check the inputs the function expects, in the line that calls it.'
    };
  }
  m = /([\w.]+)\(\) takes (?:from \d+ to )?(\d+) positional arguments? but (\d+) (?:were|was) given/.exec(evalue);
  if (m) {
    return {
      summary: `\`${m[1]}()\` takes ${m[2]} input${m[2] === '1' ? '' : 's'} but was given ${m[3]}.`,
      hint: 'In a method of a class, `self` counts as one of the inputs.'
    };
  }
  m = /([\w.]+)\(\) got an unexpected keyword argument '(\w+)'/.exec(evalue);
  if (m) {
    return {
      summary: `\`${m[1]}()\` has no option called \`${m[2]}\`.`,
      hint: withSuggestion(evalue, 'Check the spelling of the name before the `=`.')
    };
  }
  return {
    summary: 'A value of the wrong kind was used here.',
    hint: 'Check what each value holds with `type(...)`.'
  };
}

function syntaxError(evalue: string): IErrorHelp {
  const has = (re: RegExp) => re.test(evalue);
  if (has(/was never closed|unexpected EOF|EOF while parsing|incomplete input/)) {
    return {
      summary: 'A bracket or quote is opened but never closed.',
      hint: 'Look for a missing `)`, `]`, `}` or quote on this line or the one above.'
    };
  }
  if (has(/unterminated (?:triple-quoted )?string|EOL while scanning string/)) {
    return {
      summary: 'A piece of text is missing its closing quote.',
      hint: 'Text starts and ends with the same quote mark: `"like this"` or `\'like this\'`.'
    };
  }
  if (has(/expected ':'/)) {
    return {
      summary: 'This line starts a block, so it must end with a colon.',
      hint: 'Lines that start with `if`, `elif`, `else`, `for`, `while`, `def` or `class` end with `:`.'
    };
  }
  if (has(/Missing parentheses in call to 'print'/)) {
    return {
      summary: '`print` needs brackets in Python 3.',
      hint: 'Write `print("hello")` rather than `print "hello"`.'
    };
  }
  if (has(/Perhaps you forgot a comma/)) {
    return {
      summary: 'Python expected a comma between two items.',
      hint: 'Items in a list, a tuple or a function call are separated by commas.'
    };
  }
  if (has(/Maybe you meant '==' |cannot assign to (?:literal|expression|function call|comparison)/)) {
    return {
      summary: 'A single `=` is used where it can\'t store a value.',
      hint: '`=` stores a value in a name; to compare two values, use `==`.'
    };
  }
  if (has(/unmatched '[)\]}]'|closing parenthesis '.' does not match/)) {
    return {
      summary: 'The brackets don\'t pair up.',
      hint: 'Every `(`, `[` and `{` needs its own matching `)`, `]` or `}`.'
    };
  }
  if (has(/invalid character|invalid non-printable character/)) {
    return {
      summary: 'This line has a character Python doesn\'t accept.',
      hint: 'Curly quotes (“ ” ‘ ’) and dashes copied from documents often cause this: retype them as plain `"` or `-`.'
    };
  }
  if (has(/'return' outside function/)) {
    return {
      summary: '`return` can only be used inside a function.',
      hint: 'Indent it under a `def`, or use `print(...)` to show a value instead.'
    };
  }
  return {
    summary: 'Python can\'t read this code: something is missing, misspelled or out of place.',
    hint: 'The `^` mark in the full error points at or just after the problem.'
  };
}

/** Packages that are imported under one name and installed under another. */
const PIP_NAMES: { [name: string]: string } = {
  sklearn: 'scikit-learn',
  cv2: 'opencv-python',
  PIL: 'pillow',
  yaml: 'pyyaml',
  bs4: 'beautifulsoup4',
  dateutil: 'python-dateutil',
  dotenv: 'python-dotenv',
  docx: 'python-docx',
  pptx: 'python-pptx',
  skimage: 'scikit-image',
  Crypto: 'pycryptodome',
  serial: 'pyserial',
  usb: 'pyusb',
  attr: 'attrs',
  jwt: 'PyJWT',
  OpenSSL: 'pyOpenSSL',
  magic: 'python-magic',
  win32api: 'pywin32',
  google: 'google-api-python-client'
};

/** A short explanation of an error, for someone learning Python. */
export function explainError(ename: string, evalue: string): IErrorHelp {
  const value = evalue ?? '';
  let m: RegExpExecArray | null;
  switch (ename) {
    case 'NameError':
      m = /name '([^']+)' is not defined/.exec(value);
      if (m) {
        return {
          summary: `Python doesn't know the name \`${m[1]}\`.`,
          hint: withSuggestion(
            value,
            'Check the spelling, or run the cell that creates it first: cells only know what earlier runs have set up.'
          )
        };
      }
      break;
    case 'UnboundLocalError':
      m = /local variable '([^']+)'/.exec(value);
      return {
        summary: m
          ? `\`${m[1]}\` is used inside a function before it is given a value there.`
          : 'A name is used inside a function before it is given a value there.',
        hint: 'Give it a value earlier in the function, or pass it in as an input.'
      };
    case 'SyntaxError':
      return syntaxError(value);
    case 'IndentationError':
      if (/expected an indented block/.test(value)) {
        return {
          summary: 'The lines after a `:` must be indented.',
          hint: 'Indent the block under it by 4 spaces (or press Tab).'
        };
      }
      if (/unexpected indent/.test(value)) {
        return {
          summary: 'This line is indented when it shouldn\'t be.',
          hint: 'Line it up with the lines around it.'
        };
      }
      return {
        summary: 'The spaces at the start of this line don\'t line up with the lines above.',
        hint: 'Lines in the same block need exactly the same indentation.'
      };
    case 'TabError':
      return {
        summary: 'Tabs and spaces are mixed in the indentation.',
        hint: 'Use spaces only: 4 per level.'
      };
    case 'TypeError':
      return typeError(value);
    case 'ValueError':
      m = /invalid literal for int\(\) with base \d+: (.+)/.exec(value);
      if (m) {
        return {
          summary: `\`int()\` can't turn ${m[1]} into a whole number.`,
          hint: 'It only works on text made of digits, such as `"42"`. For decimals, use `float(...)`.'
        };
      }
      m = /could not convert string to float: (.+)/.exec(value);
      if (m) {
        return {
          summary: `\`float()\` can't turn ${m[1]} into a number.`,
          hint: 'It only works on text that looks like a number, such as `"3.5"`.'
        };
      }
      if (/(?:too many|not enough) values to unpack/.test(value)) {
        return {
          summary: 'The number of names on the left doesn\'t match the number of values on the right.',
          hint: 'For `a, b = values`, `values` must hold exactly two items.'
        };
      }
      return {
        summary: 'The value has the right kind but doesn\'t work here.',
        hint: ''
      };
    case 'IndexError':
      return {
        summary: 'That position doesn\'t exist.',
        hint: 'Positions start at 0, so a list of 3 items has positions 0, 1 and 2; `len(...)` tells you how many there are.'
      };
    case 'KeyError':
      return {
        summary: value
          ? `There is no key \`${value.replace(/^['"]|['"]$/g, '')}\`.`
          : 'That key isn\'t there.',
        hint: 'Check the spelling and the capitals. `.keys()` lists the keys a dictionary has.'
      };
    case 'AttributeError':
      m = /module '([^']+)' has no attribute '([^']+)'/.exec(value);
      if (m) {
        return {
          summary: `The module \`${m[1]}\` has nothing called \`${m[2]}\`.`,
          hint: withSuggestion(
            value,
            'Check the spelling. A file of yours with the same name as the module can also hide it.'
          )
        };
      }
      m = /'([\w.]+)' object has no attribute '([^']+)'/.exec(value);
      if (m) {
        if (m[1] === 'NoneType') {
          return {
            summary: `The value is \`None\`, so it has no \`.${m[2]}\`.`,
            hint: 'A function that returns nothing gives `None`. Methods such as `list.sort()` change the list and return `None`.'
          };
        }
        return {
          summary: `${cap(article(m[1]))} \`${m[1]}\` value has nothing called \`.${m[2]}\`.`,
          hint: withSuggestion(value, '`dir(value)` lists what it has.')
        };
      }
      break;
    case 'ModuleNotFoundError':
      m = /No module named '([^']+)'/.exec(value);
      if (m) {
        const name = m[1].split('.')[0];
        const pkg = PIP_NAMES[name] ?? name;
        return {
          summary: `The package \`${name}\` isn't installed.`,
          hint: `Install it by running \`%pip install ${pkg}\` in a cell, then run this cell again.`
        };
      }
      break;
    case 'ImportError':
      m = /cannot import name '([^']+)' from '([^']+)'/.exec(value);
      if (m) {
        return {
          summary: `\`${m[2]}\` has nothing called \`${m[1]}\` to import.`,
          hint: 'Check the spelling and the capitals.'
        };
      }
      break;
    case 'ZeroDivisionError':
      return {
        summary: 'The code divides by zero.',
        hint: 'Check the number you divide by; it may be 0 or an empty total.'
      };
    case 'FileNotFoundError':
      m = /No such file or directory: '([^']+)'/.exec(value);
      return {
        summary: m ? `There is no file \`${m[1]}\`.` : 'The file isn\'t there.',
        hint: 'Paths start from this notebook\'s folder. Check the name and folder in the file browser.'
      };
    case 'PermissionError':
      return {
        summary: 'Permission was refused to open this file or folder.',
        hint: 'It may be open in another program, or be a folder rather than a file.'
      };
    case 'IsADirectoryError':
      return {
        summary: 'That path is a folder, not a file.',
        hint: 'Add the file\'s name to the path.'
      };
    case 'RecursionError':
      return {
        summary: 'A function keeps calling itself and never stops.',
        hint: 'Make sure it has a case that returns without calling itself again.'
      };
    case 'KeyboardInterrupt':
      return { summary: 'You stopped this cell.', hint: '' };
    case 'AssertionError':
      return {
        summary: value ? 'An `assert` check failed.' : 'An `assert` check failed: the condition was false.',
        hint: ''
      };
    case 'StopIteration':
      return { summary: 'There are no more items to take.', hint: '' };
    case 'OverflowError':
      return { summary: 'A number got too big to work with.', hint: '' };
    case 'MemoryError':
      return {
        summary: 'The computer ran out of memory.',
        hint: 'Try with less data, or restart the kernel to free memory.'
      };
    case 'JSONDecodeError':
      return {
        summary: 'The text isn\'t valid JSON.',
        hint: 'JSON uses double quotes and no trailing commas.'
      };
  }
  return {
    summary: `The code raised \`${ename || 'an error'}\`.`,
    hint: ''
  };
}

/** Escape text for HTML and show `backticked` parts as code. */
export function formatInline(text: string): string {
  const escaped = text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
  return escaped.replace(/`([^`]+)`/g, '<code>$1</code>');
}

/** One saved output of a code cell, in the shape nbformat gives it. */
export interface IOutputLike {
  output_type: string;
  text?: string | string[];
  data?: { [mime: string]: unknown };
  ename?: string;
  evalue?: string;
  traceback?: string[];
}

/**
 * Whether an output has text worth copying. A picture's text/plain is only a
 * stand-in such as "<Figure size 640x480 with 1 Axes>", so it does not count;
 * a table's does, since its text/plain is the table.
 */
export function hasCopyableText(type: string, mimes: readonly string[]): boolean {
  if (type === 'stream' || type === 'error') {
    return true;
  }
  return mimes.includes('text/plain') && !mimes.some(m => m.startsWith('image/'));
}

function joinText(value: unknown): string {
  if (Array.isArray(value)) {
    return value.join('');
  }
  return typeof value === 'string' ? value : '';
}

/**
 * Everything a cell printed or returned, as plain text, for the Copy button.
 * Pictures and other rich output are left out; an error gives its full
 * traceback, so it can be pasted into a question.
 */
export function outputsText(outputs: readonly IOutputLike[]): string {
  const parts: string[] = [];
  for (const out of outputs) {
    switch (out.output_type) {
      case 'stream':
        parts.push(joinText(out.text));
        break;
      case 'execute_result':
      case 'display_data': {
        if (!hasCopyableText(out.output_type, Object.keys(out.data ?? {}))) {
          break;
        }
        const text = joinText(out.data?.['text/plain']);
        if (text) {
          parts.push(text.endsWith('\n') ? text : text + '\n');
        }
        break;
      }
      case 'error': {
        const tb = plainTraceback(out.traceback ?? []).trim();
        parts.push((tb || `${out.ename}: ${out.evalue}`) + '\n');
        break;
      }
    }
  }
  return parts.join('').replace(/\n+$/, '');
}
