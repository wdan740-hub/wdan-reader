import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  mkdtempSync,
  rmSync,
  readFileSync,
  writeFileSync,
  unlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../src/main/store';
import { defaults } from '../src/shared/types';
const bytes = (s: string) => new TextEncoder().encode(s);
let dir: string, path: string, store: Store;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'reader-unit-'));
  path = join(dir, 'test.sqlite');
  store = new Store(path);
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});
describe('SQLite book lifecycle (T04–T09)', () => {
  it('deduplicates raw bytes, isolates same names and restores each book after restart', () => {
    const a = store.import(
      '小说.txt',
      bytes('第一段\n第二段\n第三段'),
      'utf-8',
    );
    const b = store.import('小说.txt', bytes('另一本\n第二段'), 'utf-8');
    store.saveProgress({
      bookId: a,
      revision: 0,
      paragraph: 1,
      atBottom: false,
    });
    expect(
      store.import('重命名.txt', bytes('第一段\n第二段\n第三段'), 'utf-8'),
    ).toBe(a);
    expect(a).not.toBe(b);
    store.saveSettings({
      fontSize: 'huge',
      lineHeight: 'loose',
      theme: 'dark',
    });
    store.close();
    store = new Store(path);
    expect(store.open(a).position).toEqual({ paragraph: 1, atBottom: false });
    expect(store.open(b).position.paragraph).toBe(0);
    expect(store.settings().theme).toBe('dark');
    expect(store.list()).toHaveLength(2);
    expect(store.list()[0]).not.toHaveProperty('paragraphs');
  });
  it('keeps imported content after source deletion and deletes progress with a book', () => {
    const source = join(dir, 'local.txt');
    writeFileSync(source, '中文正文');
    const id = store.import('local.txt', readFileSync(source), 'utf-8');
    unlinkSync(source);
    expect(store.open(id).paragraphs).toEqual(['中文正文']);
    store.remove(id);
    expect(store.list()).toEqual([]);
    expect(store.db.prepare('SELECT * FROM reading_progress').all()).toEqual(
      [],
    );
    expect(store.import('local.txt', bytes('中文正文'), 'utf-8')).not.toBe(id);
  });
  it('repairs out-of-range and missing reading records', () => {
    const id = store.import('a.txt', bytes('一\n二\n三'), 'utf-8');
    store.db
      .prepare('UPDATE reading_progress SET paragraph=999 WHERE book_id=?')
      .run(id);
    expect(store.open(id).position.paragraph).toBe(2);
    expect(
      store.db.prepare('SELECT paragraph FROM reading_progress').get()
        ?.paragraph,
    ).toBe(2);
    store.db.prepare('DELETE FROM reading_progress').run();
    expect(store.open(id).position.paragraph).toBe(0);
  });
  it('preserves completed state and decreases progress on rereading', () => {
    const id = store.import('a.txt', bytes('一\n二\n三'), 'utf-8');
    store.saveProgress({
      bookId: id,
      revision: 0,
      paragraph: 2,
      atBottom: true,
    });
    expect(store.open(id).fraction).toBe(1);
    store.saveProgress({
      bookId: id,
      revision: 0,
      paragraph: 0,
      atBottom: false,
    });
    expect(store.open(id).fraction).toBe(0);
  });
  it('keeps original bytes and resets progress on encoding change; rejects stale writes', () => {
    const raw = readFileSync('tests/fixtures/gb18030.txt');
    const id = store.import('gb.txt', raw, 'gb18030');
    store.saveProgress({
      bookId: id,
      revision: 0,
      paragraph: 1,
      atBottom: false,
    });
    expect(() => store.changeEncoding(id, 'utf-8')).toThrow();
    expect(store.open(id).position.paragraph).toBe(1);
    store.changeEncoding(id, 'gb18030');
    expect(store.open(id).position.paragraph).toBe(0);
    expect(store.findDigest(raw)?.id).toBe(id);
    expect(() =>
      store.saveProgress({
        bookId: id,
        revision: 0,
        paragraph: 1,
        atBottom: true,
      }),
    ).toThrow('正文编码已变化');
    expect(Buffer.from(store.raw(id).raw)).toEqual(raw);
  });
  it('validates settings and rejects invalid imports without leftover records', () => {
    expect(store.settings()).toEqual(defaults);
    expect(() => store.import('bad.pdf', bytes('正文'), 'utf-8')).toThrow(
      '.txt',
    );
    expect(() => store.import('empty.txt', bytes('  '), 'utf-8')).toThrow(
      '空白',
    );
    expect(() =>
      store.import('bad.txt', new Uint8Array([255]), 'utf-8'),
    ).toThrow();
    expect(store.list()).toEqual([]);
    expect(() =>
      store.saveSettings({ ...defaults, fontSize: 'invalid' } as any),
    ).toThrow();
    expect(store.settings()).toEqual(defaults);
  });
});
describe('transactions, failures and migration (T10)', () => {
  it('rolls back import when saving progress fails', () => {
    store.db.exec(
      "CREATE TRIGGER fail BEFORE INSERT ON reading_progress BEGIN SELECT RAISE(ABORT,'disk full'); END;",
    );
    expect(() => store.import('a.txt', bytes('正文'), 'utf-8')).toThrow(
      'disk full',
    );
    expect(store.db.prepare('SELECT * FROM books').all()).toEqual([]);
  });
  it('preserves old book and position on failed re-encoding, deletion, and progress save', () => {
    const id = store.import('a.txt', bytes('第一段\n第二段'), 'utf-8');
    store.saveProgress({
      bookId: id,
      revision: 0,
      paragraph: 1,
      atBottom: false,
    });
    store.db.exec(
      "CREATE TRIGGER fail BEFORE UPDATE ON reading_progress BEGIN SELECT RAISE(ABORT,'disk full'); END;",
    );
    expect(() => store.changeEncoding(id, 'gb18030')).toThrow();
    expect(() =>
      store.saveProgress({
        bookId: id,
        revision: 0,
        paragraph: 0,
        atBottom: false,
      }),
    ).toThrow();
    expect(store.raw(id).encoding).toBe('utf-8');
    const readable = store.open(id);
    expect(readable.paragraphs).toEqual(['第一段', '第二段']);
    expect(readable.saveError).toContain('disk full');
    expect(
      store.db.prepare('SELECT paragraph FROM reading_progress').get()
        ?.paragraph,
    ).toBe(1);
    store.db.exec(
      "CREATE TRIGGER fail_delete BEFORE DELETE ON reading_progress BEGIN SELECT RAISE(ABORT,'disk full'); END;",
    );
    expect(() => store.remove(id)).toThrow();
    expect(store.list()).toHaveLength(1);
  });
  it('initializes schema version and refuses future schemas without deleting them', () => {
    expect(store.db.prepare('PRAGMA user_version').get()?.user_version).toBe(1);
    const futurePath = join(dir, 'future.sqlite');
    const future = new DatabaseSync(futurePath);
    future.exec(
      "PRAGMA user_version=99; CREATE TABLE keep(value TEXT); INSERT INTO keep VALUES('preserved');",
    );
    future.close();
    expect(() => new Store(futurePath)).toThrow('数据库版本');
    const check = new DatabaseSync(futurePath);
    expect(check.prepare('SELECT value FROM keep').get()?.value).toBe(
      'preserved',
    );
    check.close();
  });
});
