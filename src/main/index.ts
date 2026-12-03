import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  protocol,
  net,
  Menu,
} from 'electron';
import { Worker } from 'node:worker_threads';
import { join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { mkdirSync } from 'node:fs';
import type { Reply } from '../shared/types';
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'reader',
    privileges: { standard: true, secure: true, supportFetchAPI: true },
  },
]);
app.setName('拾页阅读器');
app.setPath(
  'userData',
  app.commandLine.getSwitchValue('user-data-dir') ||
    join(app.getPath('appData'), 'ShiyeReader'),
);
// The isolated directory is only used by automated desktop tests.
if (process.env.READER_TEST_DATA && !app.isPackaged)
  app.setPath('userData', process.env.READER_TEST_DATA);
let win: BrowserWindow | undefined;
let worker: Worker;
let nextId = 0;
let workerFailure = '';
const pending = new Map<number, (value: Reply<any>) => void>();
const request = (method: string, ...args: unknown[]): Promise<Reply<any>> => {
  if (workerFailure)
    return Promise.resolve({ ok: false, error: workerFailure });
  return new Promise((resolve) => {
    const id = ++nextId;
    pending.set(id, resolve);
    worker.postMessage({ id, method, args });
  });
};
function failWorker(error: Error) {
  workerFailure = `本地存储不可用，未保存：${error.message}。请重启应用，原数据已保留。`;
  for (const done of pending.values())
    done({ ok: false, error: workerFailure });
  pending.clear();
}
let closing = false;
let quitting = false;
app.on('before-quit', () => {
  quitting = true;
});
function finishClose() {
  win?.destroy();
  if (quitting) app.quit();
}
let closeTimer: ReturnType<typeof setTimeout> | undefined;
app.whenReady().then(async () => {
  mkdirSync(app.getPath('userData'), { recursive: true });
  worker = new Worker(join(__dirname, 'worker.cjs'), {
    workerData: { path: join(app.getPath('userData'), 'reader.sqlite') },
  });
  worker.on('message', ({ id, reply }) => {
    if (id) {
      pending.get(id)?.(reply);
      pending.delete(id);
    }
  });
  worker.on('error', failWorker);
  worker.on('exit', (code) => {
    if (code !== 0) failWorker(new Error(`存储线程退出 (${code})`));
  });
  const rendererRoot = resolve(__dirname, '../renderer');
  protocol.handle('reader', (req) => {
    const url = new URL(req.url);
    const path = resolve(
      rendererRoot,
      '.' +
        decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname),
    );
    if (url.host !== 'app' || !path.startsWith(rendererRoot + sep))
      return new Response('Forbidden', { status: 403 });
    return net.fetch(pathToFileURL(path).href);
  });
  const methods = [
    'list',
    'settings',
    'saveSettings',
    'preview',
    'cancelDraft',
    'confirmImport',
    'prepareEncoding',
    'open',
    'saveProgress',
    'remove',
  ];
  const trusted = (
    event: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent,
  ) =>
    event.sender === win?.webContents &&
    event.senderFrame === win?.webContents.mainFrame;
  for (const method of methods)
    ipcMain.handle(`reader:${method}`, (event, ...args) => {
      if (!trusted(event)) return { ok: false, error: '请求来源无效' };
      return request(method, ...args);
    });
  ipcMain.handle('reader:chooseFile', async (event) => {
    if (!trusted(event) || !win) return { ok: false, error: '请求来源无效' };
    try {
      const result = await dialog.showOpenDialog(win, {
        title: '打开 TXT',
        filters: [{ name: 'TXT 电子书', extensions: ['txt'] }],
        properties: ['openFile'],
      });
      if (result.canceled || !result.filePaths.length)
        return { ok: true, value: null };
      return request('chooseFile', result.filePaths[0]);
    } catch (error) {
      return { ok: false, error: `文件读取失败：${(error as Error).message}` };
    }
  });
  ipcMain.on('reader:flushed', (event) => {
    if (trusted(event) && closing) {
      clearTimeout(closeTimer);
      finishClose();
    }
  });
  function createWindow() {
    win = new BrowserWindow({
      width: 1140,
      height: 820,
      minWidth: 680,
      minHeight: 520,
      title: '拾页阅读器',
      backgroundColor: '#f6f4ef',
      webPreferences: {
        preload: join(__dirname, '../preload/index.cjs'),
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
      },
    });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    win.webContents.session.setPermissionRequestHandler(
      (_contents, _permission, callback) => callback(false),
    );
    win.on('blur', () => win?.webContents.send('reader:flush'));
    win.on('minimize', () => win?.webContents.send('reader:flush'));
    win.on('close', (event) => {
      event.preventDefault();
      if (closing) return;
      closing = true;
      win?.webContents.send('reader:flush');
      // A crashed renderer must not make the application impossible to close.
      closeTimer = setTimeout(finishClose, 3000);
    });
    win.on('closed', () => {
      win = undefined;
      closing = false;
    });
    if (process.env.READER_DEV_URL && !app.isPackaged)
      void win.loadURL(process.env.READER_DEV_URL);
    else void win.loadURL('reader://app/');
  }
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(process.platform === 'darwin'
        ? [
            {
              label: '拾页阅读器',
              submenu: [
                { role: 'about' as const },
                { type: 'separator' as const },
                { role: 'quit' as const },
              ],
            },
          ]
        : []),
      { label: '编辑', submenu: [{ role: 'copy' }, { role: 'selectAll' }] },
      { label: '窗口', submenu: [{ role: 'minimize' }, { role: 'zoom' }] },
    ]),
  );
  createWindow();
  app.on('activate', () => {
    if (!win) createWindow();
  });
});
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
app.on('will-quit', () => {
  void worker?.terminate();
});
