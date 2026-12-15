import { execFileSync } from 'child_process';
import { mkdirSync, existsSync, cpSync, rmSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, '..');
const outDir = join(rootDir, 'dist');
const tscBin = join(rootDir, 'node_modules', 'typescript', 'bin', 'tsc');

console.log('Building Electron files...');

// Start clean so files from removed modules don't linger
rmSync(join(outDir, 'electron'), { recursive: true, force: true });

// `--rootDir .` pins the layout: electron/main.ts -> dist/electron/main.js
const tsc = (entry, module, out = 'dist') =>
  execFileSync(process.execPath, [tscBin, entry, '--rootDir', '.', '--outDir', out, '--module', module, '--target', 'es2022', '--moduleResolution', 'node', '--esModuleInterop', 'true', '--skipLibCheck'], {
    cwd: rootDir,
    stdio: 'inherit',
  });

// Main process (ES modules)
tsc('electron/main.ts', 'esnext');
// Preload (CommonJS for Electron's preload loader). tsc emits the preload's whole
// import graph, so compile it apart and copy only preload.js: otherwise shared
// modules would be re-emitted as CommonJS over the ESM main build.
const preloadTmp = join(outDir, '.preload-tmp');
rmSync(preloadTmp, { recursive: true, force: true });
try {
  tsc('electron/preload.ts', 'commonjs', 'dist/.preload-tmp');
  cpSync(join(preloadTmp, 'electron/preload.js'), join(outDir, 'electron/preload.js'));
} finally {
  rmSync(preloadTmp, { recursive: true, force: true });
}
mkdirSync(join(outDir, 'electron/visualTutor'), { recursive: true });
cpSync(join(rootDir, 'electron/visualTutor/preload.cjs'), join(outDir, 'electron/visualTutor/preload.cjs'));

mkdirSync(join(outDir, 'electron/capture'), { recursive: true });
cpSync(join(rootDir, 'electron/capture/preload.cjs'), join(outDir, 'electron/capture/preload.cjs'));

// Copy assets next to the build
const assetsSource = join(rootDir, 'assets');
if (existsSync(assetsSource)) {
  mkdirSync(join(outDir, 'assets'), { recursive: true });
  cpSync(assetsSource, join(outDir, 'assets'), { recursive: true });
}

console.log('Electron build completed!');
mkdirSync(join(outDir, 'electron/browser'), { recursive: true });
for (const asset of ['preload.cjs', 'toolbar.html', 'toolbar.js']) {
  cpSync(join(rootDir, 'electron/browser', asset), join(outDir, 'electron/browser', asset));
}
