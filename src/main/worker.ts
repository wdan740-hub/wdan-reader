import { parentPort, workerData } from 'node:worker_threads';
import { readFile } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Store } from './store';
import { parseText } from '../shared/text';
import type {
  Encoding,
  Preview,
  ProgressInput,
  Settings,
} from '../shared/types';
const store = new Store(workerData.path);
type Draft = {
  title: string;
  raw: Uint8Array;
  bookId?: string;
  existingId?: string;
};
const drafts = new Map<string, Draft>();
function draft(token: string) {
  const d = drafts.get(token);
  if (!d) throw new Error('导入预览已失效，请重新打开');
  return d;
}
function preview(token: string, encoding: Encoding): Preview {
  const d = draft(token);
  const base = {
    token,
    title: basename(d.title, extname(d.title)),
    encoding,
    bookId: d.bookId,
    existingId: d.existingId,
  };
  try {
    const p = parseText(d.raw, encoding);
    return {
      ...base,
      text: p.text.slice(0, 4000),
      paragraphCount: p.paragraphs.length,
    };
  } catch (error) {
    return {
      ...base,
      text: '',
      paragraphCount: 0,
      error: (error as Error).message,
    };
  }
}
// Each message is awaited before the next one; file reads cannot reorder database writes.
let queue = Promise.resolve();
parentPort!.on(
  'message',
  ({ id, method, args }: { id: number; method: string; args: any[] }) => {
    queue = queue.then(async () => {
      try {
        let value: unknown;
        switch (method) {
          case 'list':
            value = store.list();
            break;
          case 'settings':
            value = store.settings();
            break;
          case 'saveSettings':
            value = store.saveSettings(args[0] as Settings);
            break;
          case 'open':
            value = store.open(args[0]);
            break;
          case 'saveProgress':
            store.saveProgress(args[0] as ProgressInput);
            break;
          case 'remove':
            store.remove(args[0]);
            break;
          case 'chooseFile': {
            const path = args[0] as string;
            if (extname(path).toLowerCase() !== '.txt')
              throw new Error('请选择 .txt 文件');
            const raw = await readFile(path);
            const token = randomUUID();
            drafts.clear();
            drafts.set(token, {
              title: basename(path),
              raw,
              existingId: store.findDigest(raw)?.id,
            });
            value = preview(token, 'utf-8');
            break;
          }
          case 'prepareEncoding': {
            const saved = store.raw(args[0]);
            const token = randomUUID();
            drafts.clear();
            drafts.set(token, { ...saved, bookId: args[0] });
            value = preview(token, saved.encoding);
            break;
          }
          case 'preview':
            value = preview(args[0], args[1]);
            break;
          case 'cancelDraft':
            drafts.delete(args[0]);
            break;
          case 'confirmImport': {
            const d = draft(args[0]);
            value = d.bookId
              ? store.changeEncoding(d.bookId, args[1])
              : store.import(d.title, d.raw, args[1]);
            drafts.delete(args[0]);
            break;
          }
          default:
            throw new Error('不支持的操作');
        }
        parentPort!.postMessage({ id, reply: { ok: true, value } });
      } catch (error) {
        parentPort!.postMessage({
          id,
          reply: { ok: false, error: (error as Error).message },
        });
      }
    });
  },
);
parentPort!.postMessage({ ready: true });
