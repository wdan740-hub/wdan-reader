import type { Encoding, Position, Settings } from './types';
export function parseText(raw: Uint8Array, encoding: Encoding) {
  if (!['utf-8', 'gb18030'].includes(encoding)) throw new Error('不支持的编码');
  let text: string;
  try {
    text = new TextDecoder(encoding, { fatal: true })
      .decode(raw)
      .replace(/^\uFEFF/, '');
  } catch {
    throw new Error(`无法按 ${encoding.toUpperCase()} 解码，请切换编码并预览`);
  }
  const paragraphs = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .filter((line) => line.trim().length > 0);
  if (!paragraphs.length) throw new Error('文件为空或只有空白，无法导入');
  let totalChars = 0;
  const offsets = paragraphs.map((p) => {
    const start = totalChars;
    totalChars += p.length;
    return start;
  });
  return { paragraphs, offsets, totalChars, text: paragraphs.join('\n') };
}
export function clampPosition(value: Position, count: number): Position {
  const paragraph = Number.isFinite(value.paragraph)
    ? Math.max(0, Math.min(count - 1, Math.trunc(value.paragraph)))
    : 0;
  return { paragraph, atBottom: value.atBottom === true };
}
export function fraction(
  position: Position,
  offsets: number[],
  total: number,
): number {
  if (position.atBottom) return 1;
  return total > 0
    ? (offsets[clampPosition(position, offsets.length).paragraph] ?? 0) / total
    : 0;
}
export function validateSettings(s: Settings): Settings {
  if (
    !s ||
    !['small', 'standard', 'large', 'huge'].includes(s.fontSize) ||
    !['compact', 'standard', 'loose'].includes(s.lineHeight) ||
    !['light', 'dark'].includes(s.theme)
  )
    throw new Error('阅读设置无效');
  return { fontSize: s.fontSize, lineHeight: s.lineHeight, theme: s.theme };
}
