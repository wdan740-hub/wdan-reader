import { useEffect, useRef, useState } from 'react';
import {
  defaults,
  unwrap,
  type Book,
  type BookSummary,
  type Encoding,
  type Preview,
  type Settings,
} from '../shared/types';
import { Reader, type ReaderHandle } from './Reader';
const fontOptions = [
  ['small', '小'],
  ['standard', '标准'],
  ['large', '大'],
  ['huge', '特大'],
] as const;
const lineOptions = [
  ['compact', '紧凑'],
  ['standard', '标准'],
  ['loose', '宽松'],
] as const;
export function App() {
  const [books, setBooks] = useState<BookSummary[]>([]);
  const [book, setBook] = useState<Book | null>(null);
  const [settings, setSettings] = useState<Settings>(defaults);
  const [showSettings, setShowSettings] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [remove, setRemove] = useState<BookSummary | null>(null);
  const [confirmEncoding, setConfirmEncoding] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const reader = useRef<ReaderHandle>(null);
  async function refresh() {
    setBooks(unwrap(await window.reader.list()));
  }
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void run(async () => {
      const s = unwrap(await window.reader.settings());
      setSettings(s);
      await refresh();
      setReady(true);
    });
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = settings.theme;
  }, [settings.theme]);
  async function flush() {
    await reader.current?.flush();
  }
  async function open(id: string) {
    await flush();
    const next = unwrap(await window.reader.open(id));
    setBook(next);
  }
  function importFile() {
    void run(async () => {
      await flush();
      const result = unwrap(await window.reader.chooseFile());
      if (result?.existingId) {
        await window.reader.cancelDraft(result.token);
        await open(result.existingId);
        await refresh();
      } else if (result) setPreview(result);
    });
  }
  async function cancelPreview() {
    if (preview) unwrap(await window.reader.cancelDraft(preview.token));
    setPreview(null);
    setConfirmEncoding(false);
  }
  async function commitPreview() {
    if (!preview) return;
    await flush();
    const id = unwrap(
      await window.reader.confirmImport(preview.token, preview.encoding),
    );
    setPreview(null);
    setConfirmEncoding(false);
    await open(id);
    await refresh();
  }
  function apply<K extends keyof Settings>(key: K, value: Settings[K]) {
    void run(async () => {
      const next = unwrap(
        await window.reader.saveSettings({ ...settings, [key]: value }),
      );
      setSettings(next);
    });
  }
  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">拾</span>
          <div>
            <strong>拾页</strong>
            <span>SHIYE READER</span>
          </div>
        </div>
        <div className="top-actions">
          <span className="local-badge">
            <i /> 只在本机，安心阅读
          </span>
          <button
            className="icon-button"
            aria-label="阅读设置"
            onClick={() => setShowSettings(true)}
          >
            Aa
          </button>
          <button
            className="primary"
            aria-label="打开 TXT"
            disabled={busy || !ready}
            onClick={importFile}
          >
            <span>＋</span> 打开 TXT
          </button>
        </div>
      </header>
      {error && (
        <div className="error-banner" role="alert">
          <span>{error}</span>
          <button onClick={() => setError('')} aria-label="关闭错误提示">
            ×
          </button>
          {!ready && (
            <button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  setSettings(unwrap(await window.reader.settings()));
                  await refresh();
                  setReady(true);
                })
              }
            >
              重试
            </button>
          )}
        </div>
      )}
      {book ? (
        <main className="reader-page">
          <nav className="reader-toolbar">
            <button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await flush();
                  await refresh();
                  setBook(null);
                })
              }
            >
              ← 书架
            </button>
            <h1>{book.title}</h1>
            <button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await flush();
                  setPreview(
                    unwrap(await window.reader.prepareEncoding(book.id)),
                  );
                })
              }
            >
              切换编码
            </button>
          </nav>
          <Reader
            key={`${book.id}:${book.revision}`}
            ref={reader}
            book={book}
            settings={settings}
          />
        </main>
      ) : (
        <main className="library">
          <div className="library-heading">
            <div>
              <p className="eyebrow">YOUR QUIET CORNER</p>
              <h1>
                最近阅读
                <span> / {books.length.toString().padStart(2, '0')}</span>
              </h1>
              <p className="subtitle">翻开一页，把时间留给阅读。</p>
            </div>
            <span className="library-note">本地书架 · TXT</span>
          </div>
          {!ready ? (
            <div className="empty">
              <h2>{busy ? '正在打开本地书架…' : '书架暂时不可用'}</h2>
            </div>
          ) : books.length === 0 ? (
            <div className="empty">
              <div className="book-illustration">
                <span>一页一世界</span>
              </div>
              <p className="eyebrow">A NEW CHAPTER</p>
              <h2>你的下一段旅程，从这里开始</h2>
              <p>
                打开一本 TXT，拾起属于你的安静时光。
                <br />
                阅读进度会自动记住，下次从这里继续。
              </p>
              <button className="primary" disabled={busy} onClick={importFile}>
                ＋ 打开第一本书
              </button>
              <small>支持 UTF-8 / GB18030 · 导入后可离线阅读</small>
            </div>
          ) : (
            <div className="book-grid">
              {books.map((item, index) => (
                <article className="book-card" key={item.id}>
                  <button
                    className={`book-cover cover-${index % 4}`}
                    disabled={busy}
                    onClick={() => void run(() => open(item.id))}
                    aria-label={`继续阅读 ${item.title}`}
                  >
                    <span className="cover-format">TXT / 本地藏书</span>
                    <strong>{item.title}</strong>
                    <span className="cover-line" />
                    <span className="cover-bottom">拾 页 · 阅 读</span>
                  </button>
                  <div className="book-meta">
                    <h2>{item.title}</h2>
                    <button
                      className="remove-button"
                      disabled={busy}
                      aria-label={`移除 ${item.title}`}
                      onClick={() => setRemove(item)}
                    >
                      移除
                    </button>
                  </div>
                  <div className="book-progress">
                    <span style={{ width: `${item.fraction * 100}%` }} />
                  </div>
                  <div className="book-detail">
                    <span>{Math.round(item.fraction * 100)}% 已读</span>
                    <time>
                      {new Date(item.lastRead).toLocaleString('zh-CN', {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </time>
                  </div>
                </article>
              ))}
            </div>
          )}
          <footer className="library-footer">
            <span>拾页 · 让阅读回到简单</span>
            <span>正文与进度仅保存在此设备</span>
          </footer>
        </main>
      )}
      {busy && (
        <div className="busy" role="status">
          正在处理，请稍候…
        </div>
      )}
      {showSettings && (
        <div className="overlay">
          <section
            className="modal settings"
            role="dialog"
            aria-modal="true"
            aria-label="阅读设置"
          >
            <div className="modal-heading">
              <h2>阅读设置</h2>
              <button
                aria-label="关闭设置"
                onClick={() => setShowSettings(false)}
              >
                ×
              </button>
            </div>
            <p className="muted">找到适合你的阅读节奏，对所有书籍生效。</p>
            <fieldset disabled={busy}>
              <legend>字号</legend>
              <div className="segmented">
                {fontOptions.map(([value, label]) => (
                  <button
                    key={value}
                    aria-pressed={settings.fontSize === value}
                    onClick={() => apply('fontSize', value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </fieldset>
            <fieldset disabled={busy}>
              <legend>行距</legend>
              <div className="segmented">
                {lineOptions.map(([value, label]) => (
                  <button
                    key={value}
                    aria-pressed={settings.lineHeight === value}
                    onClick={() => apply('lineHeight', value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </fieldset>
            <fieldset disabled={busy}>
              <legend>外观</legend>
              <div className="segmented">
                {(['light', 'dark'] as const).map((value) => (
                  <button
                    key={value}
                    aria-pressed={settings.theme === value}
                    onClick={() => apply('theme', value)}
                  >
                    {value === 'light' ? '☀ 浅色' : '☾ 深色'}
                  </button>
                ))}
              </div>
            </fieldset>
            <p className="settings-note">设置自动保存 · 当前阅读段落保持不变</p>
          </section>
        </div>
      )}
      {preview && (
        <div className="overlay">
          <section
            className="modal preview"
            role="dialog"
            aria-modal="true"
            aria-label="编码预览"
          >
            <div className="modal-heading">
              <div>
                <p className="eyebrow">TEXT PREVIEW</p>
                <h2>{preview.title}</h2>
              </div>
              <button
                disabled={busy}
                aria-label="取消导入"
                onClick={() => void run(cancelPreview)}
              >
                ×
              </button>
            </div>
            <label className="encoding-label">
              文本编码
              <select
                aria-label="文本编码"
                value={preview.encoding}
                disabled={busy}
                onChange={(e) => {
                  const encoding = e.target.value as Encoding;
                  void run(async () => {
                    setPreview(
                      unwrap(
                        await window.reader.preview(preview.token, encoding),
                      ),
                    );
                  });
                }}
              >
                <option value="utf-8">UTF-8</option>
                <option value="gb18030">GB18030</option>
              </select>
            </label>
            {preview.error ? (
              <p className="preview-error" role="alert">
                {preview.error}
              </p>
            ) : (
              <>
                <p className="muted">
                  共 {preview.paragraphCount.toLocaleString()} 段 ·
                  以下为正文节选，请确认文字显示正确
                </p>
                <pre className="preview-text">{preview.text}</pre>
              </>
            )}
            {confirmEncoding && (
              <p className="preview-error">
                切换编码会重置这本书的阅读进度。确认后将从头开始。
              </p>
            )}
            <div className="modal-actions">
              <button disabled={busy} onClick={() => void run(cancelPreview)}>
                取消
              </button>
              <button
                className="primary"
                disabled={busy || !!preview.error}
                onClick={() => {
                  if (preview.bookId && !confirmEncoding)
                    setConfirmEncoding(true);
                  else void run(commitPreview);
                }}
              >
                {preview.bookId
                  ? confirmEncoding
                    ? '确认重置并切换'
                    : '使用此编码'
                  : '确认导入并阅读'}
              </button>
            </div>
          </section>
        </div>
      )}
      {remove && (
        <div className="overlay">
          <section
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-label="移除书籍"
          >
            <h2>移除《{remove.title}》？</h2>
            <p className="muted">
              将删除本地正文副本和阅读进度。原始 TXT 文件不受影响。
            </p>
            <div className="modal-actions">
              <button disabled={busy} onClick={() => setRemove(null)}>
                取消
              </button>
              <button
                className="danger"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    unwrap(await window.reader.remove(remove.id));
                    setRemove(null);
                    await refresh();
                  })
                }
              >
                确认移除
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
