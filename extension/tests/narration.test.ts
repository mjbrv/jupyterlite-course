import { splitIntoChunks, toSpeakableText } from '../src/narration';

describe('toSpeakableText', () => {
  it('drops markdown syntax but keeps the words', () => {
    expect(
      toSpeakableText('# Hello\n\n- **bold** item\n2. see [the docs](http://x.y)')
    ).toBe('Hello bold item see the docs');
  });

  it('does not read code blocks, images, styles or scripts', () => {
    const source = [
      'Before',
      '```python\nprint("secret")\n```',
      '![a chart](chart.png)',
      '<style>.a { color: red }</style>',
      '<script>alert(1)</script>',
      'after'
    ].join('\n');
    expect(toSpeakableText(source)).toBe('Before after');
  });

  it('drops HTML tags and cell magics', () => {
    expect(toSpeakableText('%%html\n<p class="x">Hi <b>there</b></p>')).toBe(
      'Hi there'
    );
  });

  it('decodes the common HTML entities', () => {
    expect(toSpeakableText('a&nbsp;&lt; b &amp; c')).toBe('a < b & c');
  });

  it('returns an empty string when nothing is speakable', () => {
    expect(toSpeakableText('```\ncode\n```')).toBe('');
  });
});

describe('splitIntoChunks', () => {
  it('keeps short text in one piece', () => {
    expect(splitIntoChunks('One. Two.')).toEqual(['One. Two.']);
  });

  it('splits between sentences, keeps the limit and loses no text', () => {
    const text = Array.from({ length: 20 }, (_, i) => `Sentence ${i}.`).join(' ');
    const chunks = splitIntoChunks(text, 50);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every(c => c.length <= 50 && c.endsWith('.'))).toBe(true);
    expect(chunks.join(' ')).toBe(text);
  });

  it('keeps a single over-long sentence whole', () => {
    const long = 'word '.repeat(50).trim() + '.';
    expect(splitIntoChunks(long, 50)).toEqual([long]);
  });

  it('returns nothing for empty text', () => {
    expect(splitIntoChunks('')).toEqual([]);
  });
});
