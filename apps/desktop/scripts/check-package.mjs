/**
 * Runs when the program is packed, before an installer is made of it. An installer for Windows is
 * made on a Mac, too, where nobody would notice that a file for Windows is missing.
 */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const ARCHES = { 1: 'x64', 3: 'arm64' };
const TERMINAL = {
  win32: ['conpty.node', 'conpty_console_list.node', 'conpty/conpty.dll', 'conpty/OpenConsole.exe'],
  darwin: ['pty.node', 'spawn-helper'],
};

export default function checkPackage({ appOutDir, electronPlatformName: platform, arch, packager }) {
  const resources = platform === 'darwin' ? join(appOutDir, `${packager.appInfo.productFilename}.app/Contents/Resources`) : join(appOutDir, 'resources');
  const own = `${platform}-${ARCHES[arch]}`;
  const needed = ['app.asar', 'LICENSE.txt', 'THIRD-PARTY-LICENSES.txt', 'pty/package.json', 'pty/lib/index.js', ...(TERMINAL[platform] ?? []).map((file) => `pty/prebuilds/${own}/${file}`)];
  const missing = needed.filter((file) => !existsSync(join(resources, file)));
  if (missing.length) throw new Error(`The program for ${own} is incomplete: ${missing.join(', ')}`);
  const others = readdirSync(join(resources, 'pty/prebuilds')).filter((folder) => folder !== own);
  if (others.length) throw new Error(`The program for ${own} has files for another computer: ${others.join(', ')}`);
}
