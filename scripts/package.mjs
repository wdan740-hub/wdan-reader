import { packager } from '@electron/packager';
const paths = await packager({
  dir: '.',
  electronZipDir: process.env.ELECTRON_ZIP_DIR,
  out: 'release',
  name: 'ShiyeReader',
  executableName: 'ShiyeReader',
  appBundleId: 'com.wdan.reader',
  overwrite: true,
  asar: true,
  prune: true,
  ignore: [
    /^\/(src|tests|docs|scripts|release|\.git|\.npm-cache|test-results|playwright-report)(\/|$)/,
    /tsconfig\.json/,
    /.*config\.ts/,
  ],
});
console.log(paths.join('\n'));
