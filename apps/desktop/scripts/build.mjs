/**
 * Puts everything the desktop app runs into `build/`: `app` goes into the program itself, `pty` (the
 * terminal's native files) next to it, because Windows cannot load those from inside an archive.
 */
import { build } from 'esbuild';
import { chmod, cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { licenseText, packageFolders } from './licenses.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = join(root, 'build');
const app = join(out, 'app');
const from = (dir) => createRequire(join(dir, 'package.json'));
/** Another server to pack, for a practice run with a pretend Jira. */
const server = process.env.WORKBERRY_SERVER_ENTRY ?? join(root, 'src/server/main.ts');

await rm(out, { recursive: true, force: true });
await mkdir(app, { recursive: true });

const shared = { bundle: true, logLevel: 'warning', legalComments: 'none', metafile: true, absWorkingDir: root };
const { version, productName = 'Workberry' } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const bundles = await Promise.all([
  build({
    ...shared,
    entryPoints: { main: 'src/main/index.ts' },
    outdir: app,
    outExtension: { '.js': '.cjs' },
    platform: 'node',
    format: 'cjs',
    target: 'node24',
    external: ['electron'],
  }),
  build({
    ...shared,
    entryPoints: { 'preload-page': 'src/preload/page.ts', 'preload-frame': 'src/preload/frame.ts' },
    outdir: app,
    outExtension: { '.js': '.cjs' },
    platform: 'node',
    format: 'cjs',
    target: 'node24',
    external: ['electron'],
  }),
  build({
    ...shared,
    entryPoints: { 'server/main': server },
    outdir: app,
    outExtension: { '.js': '.mjs' },
    platform: 'node',
    format: 'esm',
    target: 'node24',
    external: ['pg-native', 'pino-pretty'],
    // Some of the packages inside still call `require`.
    banner: { js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url); import { fileURLToPath as __path } from 'node:url'; import { dirname as __dir } from 'node:path'; const __filename = __path(import.meta.url); const __dirname = __dir(__filename);" },
  }),
  build({
    ...shared,
    entryPoints: { frame: 'src/frame/frame.ts' },
    outdir: join(app, 'frame'),
    platform: 'browser',
    format: 'iife',
    target: 'chrome140',
  }),
]);
await cp(join(root, 'src/frame/index.html'), join(app, 'frame/index.html'));

// The database reads these from beside the file it is in.
const db = join(root, '../../packages/db');
const pglite = dirname(from(db).resolve('@electric-sql/pglite'));
for (const file of ['pglite.wasm', 'pglite.data', 'initdb.wasm']) await cp(join(pglite, file), join(app, 'server', file));
await cp(join(db, 'drizzle'), join(app, 'drizzle'), { recursive: true });

// The web app, built the way it is for a browser.
const web = join(root, '../web');
// As an address, because Windows would take the `D:` of a path for a protocol.
const vite = await import(pathToFileURL(from(web).resolve('vite')).href);
const page = await vite.build({ root: web, logLevel: 'warn', build: { outDir: join(app, 'web'), emptyOutDir: true } });

// The terminal: without its sources, debug files and the leftovers of older Windows versions.
const pty = dirname(from(root).resolve('node-pty/package.json'));
await cp(join(pty, 'lib'), join(out, 'pty/lib'), { recursive: true, filter: (path) => !/\.test\.js$|\.map$/.test(path) });
await cp(join(pty, 'prebuilds'), join(out, 'pty/prebuilds'), { recursive: true, filter: (path) => !path.endsWith('.pdb') });
await cp(join(pty, 'package.json'), join(out, 'pty/package.json'));
await cp(join(pty, 'LICENSE'), join(out, 'pty/LICENSE'));
for (const arch of ['arm64', 'x64']) await chmod(join(out, `pty/prebuilds/darwin-${arch}/spawn-helper`), 0o755);

const packed = [
  ...bundles.flatMap(({ metafile }) => Object.keys(metafile.inputs).map((file) => resolve(root, file))),
  ...page.output.flatMap((chunk) => chunk.moduleIds ?? []),
  join(pty, 'package.json'),
];
const licenses = await licenseText(packageFolders(packed));
await writeFile(join(out, 'THIRD-PARTY-LICENSES.txt'), licenses.text);

await cp(join(root, '.env.example'), join(app, 'env.example'));
await cp(join(root, 'assets/icon.png'), join(app, 'icon.png'));
await writeFile(join(app, 'package.json'), JSON.stringify({ name: 'workberry', productName, version, description: productName, author: productName, main: 'main.cjs' }, null, 2));
console.log(`Built the desktop app ${version} in ${out}, with the licences of ${licenses.count} packages`);
