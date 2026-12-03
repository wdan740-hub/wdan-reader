import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { basename, extname } from 'node:path';
import {
  defaults,
  type Book,
  type BookSummary,
  type Encoding,
  type Position,
  type ProgressInput,
  type Settings,
} from '../shared/types';
import {
  clampPosition,
  fraction,
  parseText,
  validateSettings,
} from '../shared/text';
type Row = {
  id: string;
  title: string;
  digest: string;
  encoding: Encoding;
  raw: Uint8Array;
  body: string;
  paragraph_count: number;
  total_chars: number;
  revision: number;
  paragraph: number;
  at_bottom: number;
  last_read: number;
  fraction: number;
};
export class Store {
  readonly db: DatabaseSync;
  private cache = new Map<string, ReturnType<typeof parseText>>();
  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(
      'PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000;',
    );
    const version = (
      this.db.prepare('PRAGMA user_version').get() as { user_version: number }
    ).user_version;
    if (version > 1) {
      this.db.close();
      throw new Error('数据库版本比当前应用新，请升级应用；原数据已保留');
    }
    if (!version)
      this.transaction(() =>
        this.db.exec(`
      CREATE TABLE books(id TEXT PRIMARY KEY,title TEXT NOT NULL,digest TEXT NOT NULL UNIQUE,encoding TEXT NOT NULL,raw BLOB NOT NULL,body TEXT NOT NULL,paragraph_count INTEGER NOT NULL,total_chars INTEGER NOT NULL,revision INTEGER NOT NULL DEFAULT 0,created_at INTEGER NOT NULL);
      CREATE TABLE reading_progress(book_id TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,paragraph INTEGER NOT NULL DEFAULT 0,at_bottom INTEGER NOT NULL DEFAULT 0,last_read INTEGER NOT NULL,fraction REAL NOT NULL DEFAULT 0);
      CREATE TABLE settings(id INTEGER PRIMARY KEY CHECK(id=1),value TEXT NOT NULL);
      PRAGMA user_version=1;
    `),
      );
  }
  transaction<T>(run: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = run();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  findDigest(raw: Uint8Array) {
    return this.db
      .prepare('SELECT id FROM books WHERE digest=?')
      .get(createHash('sha256').update(raw).digest('hex')) as
      { id: string } | undefined;
  }
  import(title: string, raw: Uint8Array, encoding: Encoding): string {
    if (extname(title).toLowerCase() !== '.txt')
      throw new Error('请选择 .txt 文件');
    const existing = this.findDigest(raw);
    if (existing) return existing.id;
    const parsed = parseText(raw, encoding);
    const id = randomUUID();
    const now = Date.now();
    this.transaction(() => {
      this.db
        .prepare(
          'INSERT INTO books(id,title,digest,encoding,raw,body,paragraph_count,total_chars,created_at) VALUES(?,?,?,?,?,?,?,?,?)',
        )
        .run(
          id,
          basename(title, extname(title)),
          createHash('sha256').update(raw).digest('hex'),
          encoding,
          raw,
          parsed.text,
          parsed.paragraphs.length,
          parsed.totalChars,
          now,
        );
      this.db
        .prepare('INSERT INTO reading_progress(book_id,last_read) VALUES(?,?)')
        .run(id, now);
    });
    this.cache.clear();
    this.cache.set(id, parsed);
    return id;
  }
  list(): BookSummary[] {
    return (
      this.db
        .prepare(
          'SELECT b.id,b.title,b.encoding,b.paragraph_count,b.total_chars,b.revision,COALESCE(p.last_read,b.created_at) last_read,COALESCE(p.fraction,0) fraction FROM books b LEFT JOIN reading_progress p ON b.id=p.book_id ORDER BY last_read DESC,b.rowid DESC',
        )
        .all() as unknown as Row[]
    ).map((r) => this.summary(r));
  }
  private summary(r: Row): BookSummary {
    return {
      id: r.id,
      title: r.title,
      encoding: r.encoding,
      paragraphCount: r.paragraph_count,
      totalChars: r.total_chars,
      lastRead: r.last_read,
      fraction: r.fraction,
      revision: r.revision,
    };
  }
  private row(id: string): Row {
    if (typeof id !== 'string') throw new Error('书籍编号无效');
    const row = this.db
      .prepare(
        'SELECT b.*,COALESCE(p.paragraph,0) paragraph,COALESCE(p.at_bottom,0) at_bottom,COALESCE(p.last_read,b.created_at) last_read,COALESCE(p.fraction,0) fraction FROM books b LEFT JOIN reading_progress p ON b.id=p.book_id WHERE b.id=?',
      )
      .get(id) as unknown as Row | undefined;
    if (!row) throw new Error('书籍不存在或已移除');
    return row;
  }
  private parsed(row: Row) {
    let parsed = this.cache.get(row.id);
    if (!parsed) {
      const body =
        row.body ??
        (
          this.db.prepare('SELECT body FROM books WHERE id=?').get(row.id) as {
            body: string;
          }
        ).body;
      parsed = parseText(new TextEncoder().encode(body), 'utf-8');
      this.cache.clear();
      this.cache.set(row.id, parsed);
    }
    return parsed;
  }
  open(id: string): Book {
    const row = this.row(id);
    const parsed = this.parsed(row);
    const position = clampPosition(
      { paragraph: row.paragraph, atBottom: !!row.at_bottom },
      parsed.paragraphs.length,
    );
    let saveError: string | undefined;
    try {
      this.saveProgress({ bookId: id, revision: row.revision, ...position });
    } catch (error) {
      saveError = (error as Error).message;
    }
    return {
      ...this.summary(this.row(id)),
      fraction: fraction(position, parsed.offsets, parsed.totalChars),
      paragraphs: parsed.paragraphs,
      offsets: parsed.offsets,
      position,
      saveError,
    };
  }
  raw(id: string) {
    const row = this.row(id);
    return { title: row.title + '.txt', raw: row.raw, encoding: row.encoding };
  }
  changeEncoding(id: string, encoding: Encoding) {
    const row = this.row(id);
    const parsed = parseText(row.raw, encoding);
    this.transaction(() => {
      this.db
        .prepare(
          'UPDATE books SET encoding=?,body=?,paragraph_count=?,total_chars=?,revision=revision+1 WHERE id=?',
        )
        .run(
          encoding,
          parsed.text,
          parsed.paragraphs.length,
          parsed.totalChars,
          id,
        );
      this.db
        .prepare(
          'INSERT INTO reading_progress(book_id,paragraph,at_bottom,last_read,fraction) VALUES(?,0,0,?,0) ON CONFLICT(book_id) DO UPDATE SET paragraph=0,at_bottom=0,last_read=excluded.last_read,fraction=0',
        )
        .run(id, Date.now());
    });
    this.cache.clear();
    this.cache.set(id, parsed);
    return id;
  }
  saveProgress(input: ProgressInput) {
    if (
      !input ||
      !Number.isInteger(input.paragraph) ||
      typeof input.atBottom !== 'boolean'
    )
      throw new Error('阅读位置无效');
    if (typeof input.bookId !== 'string') throw new Error('书籍编号无效');
    // Frequent position writes need only metadata; keep large blobs out of this query.
    const row = this.db
      .prepare(
        'SELECT id,revision,paragraph_count,total_chars FROM books WHERE id=?',
      )
      .get(input.bookId) as unknown as Row | undefined;
    if (!row) throw new Error('书籍不存在或已移除');
    if (input.revision !== row.revision)
      throw new Error('正文编码已变化，请重新打开书籍');
    const parsed = this.parsed(row);
    const pos = clampPosition(input, parsed.paragraphs.length);
    this.db
      .prepare(
        'INSERT INTO reading_progress(book_id,paragraph,at_bottom,last_read,fraction) VALUES(?,?,?,?,?) ON CONFLICT(book_id) DO UPDATE SET paragraph=excluded.paragraph,at_bottom=excluded.at_bottom,last_read=excluded.last_read,fraction=excluded.fraction',
      )
      .run(
        row.id,
        pos.paragraph,
        +pos.atBottom,
        Date.now(),
        fraction(pos, parsed.offsets, parsed.totalChars),
      );
  }
  settings(): Settings {
    const row = this.db
      .prepare('SELECT value FROM settings WHERE id=1')
      .get() as { value: string } | undefined;
    if (!row) return { ...defaults };
    return validateSettings(JSON.parse(row.value));
  }
  saveSettings(value: Settings) {
    const s = validateSettings(value);
    this.db
      .prepare(
        'INSERT INTO settings VALUES(1,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value',
      )
      .run(JSON.stringify(s));
    return s;
  }
  remove(id: string) {
    this.transaction(() => {
      this.db.prepare('DELETE FROM books WHERE id=?').run(id);
    });
    this.cache.delete(id);
  }
  close() {
    this.db.close();
  }
}
