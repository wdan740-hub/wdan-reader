import type { ProgressInput } from '../shared/types';
// One writer belongs to one mounted book. Writes are ordered, coalesced and retriable.
export class ProgressWriter {
  private pending?: ProgressInput;
  private timer?: ReturnType<typeof setTimeout>;
  private chain: Promise<void> = Promise.resolve();
  private lastAttempt = -Infinity;
  constructor(
    private save: (value: ProgressInput) => Promise<void>,
    private status: (value: string) => void,
  ) {}
  update(value: ProgressInput) {
    this.pending = value;
    this.status('待保存');
    if (!this.timer)
      this.timer = setTimeout(
        () => {
          this.timer = undefined;
          void this.flush().catch(() => {});
        },
        Math.max(0, 1000 - (Date.now() - this.lastAttempt)),
      );
  }
  flush(): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    const run = this.chain
      .catch(() => {})
      .then(async () => {
        const value = this.pending;
        if (!value) return;
        this.pending = undefined;
        this.lastAttempt = Date.now();
        try {
          await this.save(value);
          this.status(this.pending ? '待保存' : '已保存');
        } catch (error) {
          if (!this.pending) this.pending = value;
          this.status('未保存');
          throw error;
        }
      });
    this.chain = run;
    return run;
  }
  dispose() {
    clearTimeout(this.timer);
    this.timer = undefined;
  }
}
