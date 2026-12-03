export function renderingRows(paragraphs: string[]) {
  const rows: { text: string; paragraph: number; last: boolean }[] = [];
  const starts: number[] = [];
  paragraphs.forEach((text, paragraph) => {
    starts.push(rows.length);
    for (let start = 0; start < text.length;) {
      let end = Math.min(start + 2000, text.length);
      // A chunk boundary must not split a UTF-16 surrogate pair.
      if (end < text.length && /[\uDC00-\uDFFF]/.test(text[end])) end--;
      rows.push({
        text: text.slice(start, end),
        paragraph,
        last: end === text.length,
      });
      start = end;
    }
  });
  return { rows, starts };
}
