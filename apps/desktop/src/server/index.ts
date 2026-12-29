/**
 * Workberry's server inside the desktop app, in a process of its own. It is told where to listen by
 * the main process, works in the folder with the env file, and ends itself to be started again.
 */
import { SETTING_NAMES } from '@workberry/api/env';
import { run, type RunOptions } from '@workberry/api/run';
import tls from 'node:tls';
import { RESTART, type FromServer, type ToServer } from './messages';

/** Company networks often check traffic with a certificate that only the computer knows. */
function trustThisComputer(): void {
  try {
    tls.setDefaultCACertificates([...tls.getCACertificates('default'), ...tls.getCACertificates('system')]);
  } catch (error) {
    console.error('The certificates of this computer could not be read', error);
  }
}

export function serve(options: Pick<RunOptions, 'createJira'> = {}): void {
  // The env file decides. A PORT or NODE_ENV that is set on this computer is about something else.
  for (const name of SETTING_NAMES) delete process.env[name];
  trustThisComputer();

  const parent = process.parentPort;
  const say = (message: FromServer) => parent.postMessage(message);
  let running: Awaited<ReturnType<typeof run>> | null = null;
  const end = async (code: number) => {
    await running?.stop().catch((error: unknown) => console.error(error));
    process.exit(code);
  };

  parent.on('message', ({ data }: { data: ToServer }) => {
    if (data.type === 'stop') return void end(0);
    run({
      ...options,
      own: { ...data.own, restart: () => void end(RESTART) },
      onListening: () => say({ type: 'listening' }),
    }).then(
      (started) => {
        running = started;
      },
      (error: unknown) => {
        console.error(error);
        process.exit(1);
      },
    );
  });
}
