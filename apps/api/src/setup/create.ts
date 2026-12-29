/** Makes an env file from an example, with a fresh APP_SECRET. */
import { randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';

/** False when there is one already, which is left alone. */
export async function createEnvFile(example: string, file: string): Promise<boolean> {
  const filled = (await readFile(example, 'utf8')).replace(/^APP_SECRET=\r?$/m, `APP_SECRET=${randomBytes(36).toString('base64url')}`);
  try {
    // `wx` refuses to write over a file; 600 keeps it from other users of this computer.
    await writeFile(file, filled, { flag: 'wx', mode: 0o600 });
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    return false;
  }
}
