import { createServer } from 'node:net';

const isFree = (port: number) =>
  new Promise<number | null>((resolve) => {
    const probe = createServer();
    probe.once('error', () => resolve(null));
    probe.listen(port, '127.0.0.1', () => {
      const address = probe.address();
      probe.close(() => resolve(typeof address === 'object' && address ? address.port : null));
    });
  });

/** The same port at every start if possible, because the page's own storage belongs to its address. */
export async function findPort(first = 47_180, tries = 10): Promise<number> {
  for (let port = first; port < first + tries; port++) if (await isFree(port)) return port;
  const any = await isFree(0);
  if (!any) throw new Error('No free port on this computer');
  return any;
}
