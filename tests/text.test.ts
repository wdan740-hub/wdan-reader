import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  parseText,
  fraction,
  clampPosition,
  validateSettings,
} from '../src/shared/text';
import { defaults } from '../src/shared/types';
const bytes = (s: string) => new TextEncoder().encode(s);
describe('TXT decoding and paragraph rules (T01–T03)', () => {
  it('strips BOM, normalizes newlines, preserves text including HTML as plain text', () => {
    const result = parseText(
      bytes(
        '\uFEFF第一段\r\n\r\n  第二段  \r第三段\n<script>alert(1)</script>',
      ),
      'utf-8',
    );
    expect(result.paragraphs).toEqual([
      '第一段',
      '  第二段  ',
      '第三段',
      '<script>alert(1)</script>',
    ]);
    expect(result.offsets).toEqual([0, 3, 10, 13]);
    expect(result.totalChars).toBe(result.paragraphs.join('').length);
  });
  it('strictly rejects GB18030 as UTF-8, and decodes a real four-byte GB18030 fixture', () => {
    const raw = readFileSync('tests/fixtures/gb18030.txt');
    expect(() => parseText(raw, 'utf-8')).toThrow('切换编码');
    expect(parseText(raw, 'gb18030').paragraphs).toEqual([
      '中文阅读',
      '𠀀，你好！',
      '第三段',
    ]);
  });
  it('rejects whitespace and malformed encoding', () => {
    expect(() => parseText(bytes(' \n\t\r\n'), 'utf-8')).toThrow('空白');
    expect(() => parseText(new Uint8Array([0x81]), 'gb18030')).toThrow('解码');
    expect(() => parseText(new Uint8Array([0xff]), 'utf-8')).toThrow('解码');
  });
});
describe('character progress and settings (T06–T07)', () => {
  it('tracks beginning, bottom, rereading and invalid records', () => {
    const p = parseText(bytes('一二三\n四五\n六'), 'utf-8');
    expect(
      fraction({ paragraph: 0, atBottom: false }, p.offsets, p.totalChars),
    ).toBe(0);
    expect(
      fraction({ paragraph: 2, atBottom: false }, p.offsets, p.totalChars),
    ).toBeCloseTo(5 / 6);
    expect(
      fraction({ paragraph: 0, atBottom: true }, p.offsets, p.totalChars),
    ).toBe(1);
    expect(
      clampPosition({ paragraph: 999, atBottom: false }, 3).paragraph,
    ).toBe(2);
    expect(
      clampPosition({ paragraph: NaN, atBottom: false }, 3).paragraph,
    ).toBe(0);
    expect(clampPosition({ paragraph: -1, atBottom: false }, 3).paragraph).toBe(
      0,
    );
    expect(validateSettings(defaults)).toEqual(defaults);
    expect(() =>
      validateSettings({ ...defaults, theme: 'other' } as any),
    ).toThrow();
  });
  it('parses about 5 MB and a very long single paragraph', () => {
    const raw = bytes(('长篇正文的中文内容。'.repeat(80) + '\n').repeat(2400));
    expect(raw.length).toBeGreaterThan(5_000_000);
    expect(parseText(raw, 'utf-8').paragraphs).toHaveLength(2400);
    expect(
      parseText(bytes('长'.repeat(500_000)), 'utf-8').paragraphs,
    ).toHaveLength(1);
  });
});

describe('rendering chunks retain persisted paragraph identity', () => {
  it('keeps surrogate pairs intact and round trips a huge paragraph', async () => {
    const { renderingRows } = await import('../src/shared/layout');
    const text = '中'.repeat(1999) + '𠀀' + '文'.repeat(7000);
    const { rows, starts } = renderingRows([text, '第二段']);
    expect(starts).toEqual([0, 5]);
    expect(
      rows
        .filter((r) => r.paragraph === 0)
        .map((r) => r.text)
        .join(''),
    ).toBe(text);
    expect(
      rows.every((r) => !/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/.test(r.text)),
    ).toBe(true);
    expect(rows.filter((r) => r.last)).toHaveLength(2);
  });
});
