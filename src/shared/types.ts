export type Encoding = 'utf-8' | 'gb18030';
export type Settings = {
  fontSize: 'small' | 'standard' | 'large' | 'huge';
  lineHeight: 'compact' | 'standard' | 'loose';
  theme: 'light' | 'dark';
};
export const defaults: Settings = {
  fontSize: 'standard',
  lineHeight: 'standard',
  theme: 'light',
};
export type Position = { paragraph: number; atBottom: boolean };
export type BookSummary = {
  id: string;
  title: string;
  encoding: Encoding;
  paragraphCount: number;
  totalChars: number;
  lastRead: number;
  fraction: number;
  revision: number;
};
export type Book = BookSummary & {
  paragraphs: string[];
  offsets: number[];
  position: Position;
  saveError?: string;
};
export type Preview = {
  token: string;
  title: string;
  encoding: Encoding;
  text: string;
  paragraphCount: number;
  error?: string;
  existingId?: string;
  bookId?: string;
};
export type ProgressInput = Position & { bookId: string; revision: number };
export type Reply<T> = { ok: true; value: T } | { ok: false; error: string };
export interface ReaderAPI {
  list(): Promise<Reply<BookSummary[]>>;
  settings(): Promise<Reply<Settings>>;
  saveSettings(settings: Settings): Promise<Reply<Settings>>;
  chooseFile(): Promise<Reply<Preview | null>>;
  preview(token: string, encoding: Encoding): Promise<Reply<Preview>>;
  cancelDraft(token: string): Promise<Reply<void>>;
  confirmImport(token: string, encoding: Encoding): Promise<Reply<string>>;
  prepareEncoding(bookId: string): Promise<Reply<Preview>>;
  open(bookId: string): Promise<Reply<Book>>;
  saveProgress(input: ProgressInput): Promise<Reply<void>>;
  remove(bookId: string): Promise<Reply<void>>;
  onFlush(callback: () => Promise<void>): () => void;
}
export function unwrap<T>(reply: Reply<T>): T {
  if (!reply.ok) throw new Error(reply.error);
  return reply.value;
}
