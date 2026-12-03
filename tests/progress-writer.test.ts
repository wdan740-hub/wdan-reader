import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProgressWriter } from '../src/renderer/progress-writer';
import type { ProgressInput } from '../src/shared/types';
const p = (paragraph: number): ProgressInput => ({
  bookId: 'book-a',
  revision: 0,
  paragraph,
  atBottom: false,
});
afterEach(() => vi.useRealTimers());
describe('ordered, throttled and retriable progress (T05/T10)', () => {
  it('coalesces continuous changes to at most one write per second', async () => {
    vi.useFakeTimers();
    const save = vi.fn().mockResolvedValue(undefined);
    const writer = new ProgressWriter(save, () => {});
    writer.update(p(1));
    await vi.advanceTimersByTimeAsync(0);
    for (let index = 2; index < 10; index++) {
      writer.update(p(index));
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(save).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(200);
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1][0].paragraph).toBe(9);
    writer.dispose();
  });
  it('serializes asynchronous writes and flushes latest value before switching books', async () => {
    let finish!: () => void;
    const values: number[] = [];
    const writer = new ProgressWriter(
      async (value) => {
        values.push(value.paragraph);
        if (value.paragraph === 1)
          await new Promise<void>((resolve) => {
            finish = resolve;
          });
      },
      () => {},
    );
    writer.update(p(1));
    const first = writer.flush();
    await Promise.resolve();
    await Promise.resolve();
    writer.update(p(4));
    const second = writer.flush();
    expect(values).toEqual([1]);
    finish();
    await first;
    await second;
    expect(values).toEqual([1, 4]);
    writer.dispose();
  });
  it('retains failed memory position, reports unsaved and supports explicit retry', async () => {
    const save = vi
      .fn()
      .mockRejectedValueOnce(new Error('disk full'))
      .mockResolvedValue(undefined);
    const status = vi.fn();
    const writer = new ProgressWriter(save, status);
    writer.update(p(7));
    await expect(writer.flush()).rejects.toThrow();
    expect(status).toHaveBeenLastCalledWith('未保存');
    await writer.flush();
    expect(save).toHaveBeenLastCalledWith(p(7));
    expect(status).toHaveBeenLastCalledWith('已保存');
    writer.dispose();
  });
});
