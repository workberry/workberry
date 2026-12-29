/** The licences of everything that is packed into the desktop app. Most of them ask to come along. */
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const PACKAGE = /^(.*[\\/]node_modules[\\/](?:@[^\\/]+[\\/])?[^\\/]+)[\\/]/;

/** The folders of the packages that these files belong to. */
export function packageFolders(files) {
  return [...new Set(files.map((file) => PACKAGE.exec(file.replace(/^\0+/, '').replace(/\?.*$/, ''))?.[1]).filter(Boolean))];
}

export async function licenseText(folders) {
  const entries = new Map();
  for (const folder of folders) {
    const about = JSON.parse(await readFile(join(folder, 'package.json'), 'utf8'));
    const names = (await readdir(folder)).filter((name) => /^(licen[cs]e|copying|notice)/i.test(name)).sort();
    const texts = await Promise.all(names.map((name) => readFile(join(folder, name), 'utf8')));
    if (!about.license && !texts.length) throw new Error(`${about.name} does not say under which licence it is`);
    entries.set(`${about.name} ${about.version}`, [`Licence: ${about.license ?? 'see below'}`, ...texts.map((text) => text.trim())].join('\n\n'));
  }
  const line = '='.repeat(80);
  const list = [...entries].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, text]) => `${line}\n${name}\n${line}\n\n${text}\n`);
  return { count: entries.size, text: `Workberry contains the work of others. Thank you!\n\n${list.join('\n')}` };
}
