import { describe, expect, it } from 'vitest';
import { adfMentionIds, adfToText, textToAdf } from '../src/adf/index';

describe('adfToText', () => {
  it('renders paragraphs, mentions, breaks and lists', () => {
    const doc = {
      type: 'doc',
      version: 1,
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Fixed the ' },
            { type: 'text', text: 'retry', marks: [{ type: 'code' }] },
            { type: 'text', text: ' with ' },
            { type: 'mention', attrs: { id: '1', text: '@Maya' } },
            { type: 'hardBreak' },
            { type: 'text', text: 'second line' },
          ],
        },
        {
          type: 'bulletList',
          content: [
            { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'one' }] }] },
            { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'two' }] }] },
          ],
        },
      ],
    };
    expect(adfToText(doc)).toBe('Fixed the retry with @Maya\nsecond line\n\n- one\n- two');
  });

  it('tolerates missing or non-object input', () => {
    expect(adfToText(undefined)).toBe('');
    expect(adfToText(null)).toBe('');
    expect(adfToText('plain')).toBe('plain');
  });
});

describe('textToAdf', () => {
  it('builds paragraphs and bullet lists', () => {
    const doc = textToAdf('Reviewed PR\n\n- unit tests\n- docs');
    expect(doc.type).toBe('doc');
    expect(doc.content.map((node) => node.type)).toEqual(['paragraph', 'bulletList']);
    expect(adfToText(doc)).toBe('Reviewed PR\n\n- unit tests\n- docs');
  });

  it('round-trips single-newline text as a hard break', () => {
    expect(adfToText(textToAdf('a\nb'))).toBe('a\nb');
  });

  it('never returns an empty document', () => {
    expect(textToAdf('   ').content).toHaveLength(1);
  });
});

describe('textToAdf mentions', () => {
  const people = [
    { accountId: 'acc-1', displayName: 'Maya Lindholm' },
    { accountId: 'acc-2', displayName: 'Maya' },
  ];

  it('turns @Display Name into mention nodes, longest name first', () => {
    const doc = textToAdf('Ping @Maya Lindholm and @maya please', { mentions: people });
    const inline = doc.content[0]!.content!;
    expect(inline.map((n) => n.type)).toEqual(['text', 'mention', 'text', 'mention', 'text']);
    expect(inline[1]!.attrs).toEqual({ id: 'acc-1', text: '@Maya Lindholm' });
    expect(inline[3]!.attrs).toEqual({ id: 'acc-2', text: '@Maya' });
    expect(adfMentionIds(doc)).toEqual(['acc-1', 'acc-2']);
    expect(adfToText(doc)).toBe('Ping @Maya Lindholm and @Maya please');
  });

  it('leaves unknown handles and emails alone', () => {
    const doc = textToAdf('mail someone@example.test or @nobody', { mentions: people });
    expect(doc.content[0]!.content!.map((n) => n.type)).toEqual(['text']);
    expect(adfMentionIds(doc)).toEqual([]);
  });
});
