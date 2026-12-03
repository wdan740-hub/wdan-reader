import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { fraction } from '../shared/text';
import { renderingRows } from '../shared/layout';
import {
  unwrap,
  type Book,
  type Position,
  type Settings,
} from '../shared/types';
import { ProgressWriter } from './progress-writer';
export type ReaderHandle = { flush: () => Promise<void> };
export const Reader = forwardRef<
  ReaderHandle,
  { book: Book; settings: Settings }
>(({ book, settings }, ref) => {
  const scroll = useRef<HTMLDivElement>(null);
  const position = useRef<Position>(book.position);
  const restoring = useRef(true);
  const [isRestoring, setIsRestoring] = useState(true);
  const [status, setStatus] = useState(book.saveError ? '未保存' : '已保存');
  const [percent, setPercent] = useState(
    fraction(book.position, book.offsets, book.totalChars),
  );
  const [width, setWidth] = useState(700);
  const writer = useMemo(
    () =>
      new ProgressWriter(
        async (value) => unwrap(await window.reader.saveProgress(value)),
        setStatus,
      ),
    [book.id, book.revision],
  );
  // Split pathological single paragraphs for rendering only. Persisted anchors stay paragraph based.
  const { rows, starts } = useMemo(
    () => renderingRows(book.paragraphs),
    [book.paragraphs],
  );
  const size = { small: 17, standard: 20, large: 24, huge: 28 }[
    settings.fontSize
  ];
  const leading = { compact: 1.6, standard: 1.9, loose: 2.3 }[
    settings.lineHeight
  ];
  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroll.current,
    overscan: 5,
    estimateSize: (index) =>
      Math.max(
        1,
        Math.ceil(
          rows[index].text.length / Math.max(1, Math.floor(width / size)),
        ),
      ) *
        size *
        leading +
      (rows[index].last ? 22 : 0),
    paddingStart: 32,
    paddingEnd: 64,
  });
  function sample() {
    if (restoring.current || !scroll.current) return;
    const el = scroll.current;
    const top = el.scrollTop;
    const item = virtual.getVirtualItems().find((item) => item.end > top + 1);
    if (!item) return;
    const next = {
      paragraph: rows[item.index].paragraph,
      atBottom: el.scrollHeight - top - el.clientHeight <= 3,
    };
    const changed =
      next.paragraph !== position.current.paragraph ||
      next.atBottom !== position.current.atBottom;
    position.current = next;
    setPercent(fraction(next, book.offsets, book.totalChars));
    if (changed)
      writer.update({ bookId: book.id, revision: book.revision, ...next });
  }
  useLayoutEffect(() => {
    const el = scroll.current!;
    const observer = new ResizeObserver(() =>
      setWidth(Math.min(760, Math.max(1, el.clientWidth - 96))),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    restoring.current = true;
    setIsRestoring(true);
    virtual.measure();
    const anchor = position.current;
    const target = starts[anchor.paragraph] ?? 0;
    let frame = 0;
    let stableFrames = 0;
    let raf = 0;
    const restore = () => {
      if (!scroll.current) return;
      if (anchor.atBottom)
        virtual.scrollToOffset(virtual.getTotalSize(), { align: 'end' });
      else if (anchor.paragraph === 0) virtual.scrollToOffset(0);
      else virtual.scrollToIndex(target, { align: 'start' });
      // Finish when the measured target stays aligned, rather than after an arbitrary delay.
      const el = scroll.current;
      const targetElement = el.querySelector<HTMLElement>(
        `[data-index="${target}"]`,
      );
      const aligned = anchor.atBottom
        ? !!el.querySelector(`[data-index="${rows.length - 1}"]`) &&
          el.scrollHeight - el.scrollTop - el.clientHeight <= 3
        : anchor.paragraph === 0
          ? el.scrollTop === 0
          : !!targetElement &&
            Math.abs(
              targetElement.getBoundingClientRect().top -
                el.getBoundingClientRect().top,
            ) <= 1;
      stableFrames = aligned ? stableFrames + 1 : 0;
      if (++frame < 30 && stableFrames < 3)
        raf = requestAnimationFrame(restore);
      else {
        restoring.current = false;
        setIsRestoring(false);
        sample();
      }
    };
    raf = requestAnimationFrame(restore);
    return () => {
      cancelAnimationFrame(raf);
      restoring.current = true;
    };
  }, [width, size, leading, book.id, book.revision]);
  useImperativeHandle(ref, () => ({ flush: () => writer.flush() }), [writer]);
  useEffect(() => {
    if (book.saveError)
      writer.update({
        bookId: book.id,
        revision: book.revision,
        ...book.position,
      });
    const flush = () => writer.flush().catch(() => {});
    const off = window.reader.onFlush(flush);
    const visibility = () => {
      if (document.hidden) void flush();
    };
    document.addEventListener('visibilitychange', visibility);
    return () => {
      off();
      document.removeEventListener('visibilitychange', visibility);
      writer.dispose();
    };
  }, [writer]);
  return (
    <>
      <div
        className="reader-scroll"
        ref={scroll}
        onScroll={() => requestAnimationFrame(sample)}
        data-testid="reader-scroll"
        aria-busy={isRestoring}
        style={{ fontSize: size, lineHeight: leading }}
      >
        <article
          className="reading-content"
          aria-label="书籍正文"
          style={{ height: virtual.getTotalSize() }}
        >
          {virtual.getVirtualItems().map((item) => (
            <div
              key={item.key}
              ref={virtual.measureElement}
              data-index={item.index}
              data-paragraph={rows[item.index].paragraph}
              className="paragraph"
              style={{
                transform: `translateY(${item.start}px)`,
                paddingBottom: rows[item.index].last ? 22 : 0,
              }}
            >
              {rows[item.index].text}
            </div>
          ))}
        </article>
      </div>
      <footer className="reading-footer">
        <span>
          {book.encoding.toUpperCase()} <span className="dot">·</span> 本地副本
        </span>
        <span className={status === '未保存' ? 'error-text' : ''} role="status">
          {status}
          {status === '未保存' && (
            <button onClick={() => void writer.flush().catch(() => {})}>
              重试保存
            </button>
          )}
        </span>
        <span data-testid="progress">{(percent * 100).toFixed(1)}%</span>
        <div
          className="reading-progress"
          style={{ width: `${percent * 100}%` }}
        />
      </footer>
    </>
  );
});
