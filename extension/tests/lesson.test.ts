import {
  SPEEDS,
  formatClock,
  isLesson,
  lessonSections,
  scrollFraction,
  sectionAt,
  lessonFraction,
  nextSpeed,
  previousStep,
  speedLabel,
  stepLabel,
  stepTitle
} from '../src/lesson';

describe('nextSpeed', () => {
  it('steps up through the speeds and wraps to the slowest', () => {
    expect(nextSpeed(1)).toBe(1.25);
    expect(nextSpeed(1.25)).toBe(1.5);
    expect(nextSpeed(2)).toBe(0.75);
  });

  it('moves a speed that is not in the list to the next one above it', () => {
    expect(nextSpeed(0.5)).toBe(0.75);
    expect(nextSpeed(1.1)).toBe(1.25);
    expect(nextSpeed(3)).toBe(SPEEDS[0]);
  });
});

describe('speedLabel', () => {
  it('drops needless zeros', () => {
    expect(speedLabel(1)).toBe('1×');
    expect(speedLabel(1.25)).toBe('1.25×');
    expect(speedLabel(0.75)).toBe('0.75×');
  });
});

describe('formatClock', () => {
  it('shows minutes and two-digit seconds', () => {
    expect(formatClock(0)).toBe('0:00');
    expect(formatClock(9.9)).toBe('0:09');
    expect(formatClock(65)).toBe('1:05');
    expect(formatClock(600)).toBe('10:00');
  });

  it('reads 0:00 for a length that is not known yet', () => {
    expect(formatClock(NaN)).toBe('0:00');
    expect(formatClock(Infinity)).toBe('0:00');
    expect(formatClock(-1)).toBe('0:00');
  });
});

describe('stepLabel', () => {
  it('counts from one', () => {
    expect(stepLabel(0, 14)).toBe('1 of 14');
    expect(stepLabel(13, 14)).toBe('14 of 14');
  });
});

describe('lessonFraction', () => {
  it('adds the heard part of the current step to the finished steps', () => {
    expect(lessonFraction(0, 4, 0)).toBe(0);
    expect(lessonFraction(1, 4, 0.5)).toBe(0.375);
    expect(lessonFraction(3, 4, 1)).toBe(1);
  });

  it('stays between 0 and 1 for odd input', () => {
    expect(lessonFraction(0, 0, 0.5)).toBe(0);
    expect(lessonFraction(-1, 4, 0.5)).toBe(0);
    expect(lessonFraction(1, 4, NaN)).toBe(0.25);
    expect(lessonFraction(3, 4, 7)).toBe(1);
  });
});

describe('previousStep', () => {
  it('restarts the step once some of it has been heard', () => {
    expect(previousStep(3, true)).toBe(3);
  });

  it('goes back one step otherwise, and stops at the first', () => {
    expect(previousStep(3, false)).toBe(2);
    expect(previousStep(0, false)).toBe(0);
  });
});

describe('stepTitle', () => {
  it('uses a markdown heading', () => {
    expect(stepTitle('markdown', 'Intro\n\n## Your **first** page\n\nText')).toBe(
      'Your first page'
    );
  });

  it('uses an HTML heading, ignoring the tags around it', () => {
    const hero =
      '<div class="course-hero">\n<span class="course-badge">Lesson 1</span>\n' +
      '<h1>HTML &amp; <em>CSS</em></h1>\n<p>Build a page.</p></div>';
    expect(stepTitle('markdown', hero)).toBe('HTML & CSS');
  });

  it('uses a bold lead-in when there is no heading', () => {
    const tip =
      '<div class="course-tip">\n<strong>How this lesson works</strong>\n' +
      'Cells with a round button have narration.</div>';
    expect(stepTitle('markdown', tip)).toBe('How this lesson works');
    expect(stepTitle('markdown', '**Try it:** change the colour.')).toBe(
      'Try it:'
    );
    // Bold text further in is not a lead-in.
    expect(stepTitle('markdown', 'Press <strong>Run</strong> now.')).toBe(
      'Press Run now.'
    );
  });

  it('falls back to the first words, cut at a word', () => {
    const text = 'Every web page is made of elements, and each element has a tag.';
    expect(stepTitle('markdown', text, 30)).toBe('Every web page is made of…');
  });

  it('names a code cell after its first real line', () => {
    expect(stepTitle('code', '%%html\n\n<p>Hello</p>')).toBe('<p>Hello</p>');
    expect(stepTitle('code', '# Add two numbers\nprint(1 + 2)')).toBe(
      'Add two numbers'
    );
  });

  it('never returns an empty name', () => {
    expect(stepTitle('markdown', '')).toBe('Step');
    expect(stepTitle('markdown', '<img src="a.png">')).toBe('Step');
    expect(stepTitle('code', '')).toBe('Code');
  });
});

describe('isLesson', () => {
  it('needs an explicit lesson: true', () => {
    expect(isLesson({ lesson: true })).toBe(true);
    expect(isLesson({ lesson: true, other: 1 })).toBe(true);
  });

  it('ignores anything else', () => {
    expect(isLesson(undefined)).toBe(false);
    expect(isLesson(null)).toBe(false);
    expect(isLesson({})).toBe(false);
    expect(isLesson({ lesson: 'yes' })).toBe(false);
    expect(isLesson({ narration: true })).toBe(false);
    expect(isLesson(true)).toBe(false);
  });
});

describe('lessonSections', () => {
  const md = (source: string) => ({ type: 'markdown', source });
  const code = (source: string) => ({ type: 'code', source });

  it('takes # and ## headings from Markdown cells, in order', () => {
    expect(
      lessonSections([
        md('<h1>Styling &amp; the Web</h1>\n<p>Intro</p>'),
        md('Plain text'),
        md("## What you'll learn\n\n- a"),
        code('# not a heading, a comment'),
        md('### Too small to be a part'),
        md('Lead text\n\n## Step 1 · *Your* first HTML')
      ])
    ).toEqual([
      { index: 0, title: 'Styling & the Web' },
      { index: 2, title: "What you'll learn" },
      { index: 5, title: 'Step 1 · Your first HTML' }
    ]);
  });

  it('uses the first heading when a cell has several', () => {
    expect(lessonSections([md('## First\n\n<h2>Second</h2>')])).toEqual([
      { index: 0, title: 'First' }
    ]);
    expect(lessonSections([md('<h2>First</h2>\n\n## Second')])).toEqual([
      { index: 0, title: 'First' }
    ]);
  });

  it('skips # lines inside code blocks', () => {
    expect(
      lessonSections([
        md('Install first:\n\n```bash\n# install the tools\npip install x\n```'),
        md('~~~\n## not this\n~~~\n\n## Real part'),
        md('````\n```\n# still code\n```\n````')
      ])
    ).toEqual([{ index: 1, title: 'Real part' }]);
  });

  it('reads underlined headings but not lists or rules', () => {
    expect(
      lessonSections([
        md('Big title\n========='),
        md('Smaller title\n---\nText'),
        md('- a list item\n---'),
        md('Text\n\n---\n\nmore')
      ])
    ).toEqual([
      { index: 0, title: 'Big title' },
      { index: 1, title: 'Smaller title' }
    ]);
  });

  it('accepts Windows line endings', () => {
    expect(lessonSections([md('## Part one\r\n\r\ntext')])).toEqual([
      { index: 0, title: 'Part one' }
    ]);
  });

  it('finds nothing in a notebook without headings', () => {
    expect(lessonSections([md('text'), code('x = 1')])).toEqual([]);
  });
});

describe('sectionAt', () => {
  const sections = [
    { index: 2, title: 'A' },
    { index: 5, title: 'B' }
  ];

  it('gives the section a cell sits in', () => {
    expect(sectionAt(sections, 2)).toBe(0);
    expect(sectionAt(sections, 4)).toBe(0);
    expect(sectionAt(sections, 5)).toBe(1);
    expect(sectionAt(sections, 99)).toBe(1);
  });

  it('puts cells above the first heading in no section', () => {
    expect(sectionAt(sections, 0)).toBe(-1);
    expect(sectionAt(sections, 1)).toBe(-1);
  });

  it('is -1 with no sections', () => {
    expect(sectionAt([], 3)).toBe(-1);
  });
});

describe('scrollFraction', () => {
  it('measures the scrolled share of the scrollable room', () => {
    expect(scrollFraction(0, 1000, 400)).toBe(0);
    expect(scrollFraction(300, 1000, 400)).toBe(0.5);
    expect(scrollFraction(600, 1000, 400)).toBe(1);
  });

  it('stays between 0 and 1', () => {
    expect(scrollFraction(-20, 1000, 400)).toBe(0);
    expect(scrollFraction(700, 1000, 400)).toBe(1);
  });

  it('counts a lesson that fits on screen as read', () => {
    expect(scrollFraction(0, 400, 400)).toBe(1);
    expect(scrollFraction(0, 300, 400)).toBe(1);
  });
});
