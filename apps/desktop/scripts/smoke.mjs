/**
 * Starts a finished Workberry the way a new person would, with an empty folder of its own, and checks
 * that the setup guide and the terminal come up. `pnpm smoke <the program>`
 */
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [program] = process.argv.slice(2);
if (!program) throw new Error('Which program? For example: pnpm smoke release/mac-arm64/Workberry.app/Contents/MacOS/Workberry');
const PORT = 9339;
const PATIENCE_MS = 60_000;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

const home = await mkdtemp(join(tmpdir(), 'workberry-smoke-'));
await writeFile(join(home, 'desktop.json'), JSON.stringify({ panel: { open: true, height: 260 } }));
const child = spawn(program, [`--remote-debugging-port=${PORT}`], { env: { ...process.env, WORKBERRY_HOME: home }, stdio: ['ignore', 'pipe', 'pipe'] });
let said = '';
for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => (said += data));
const gone = new Promise((done) => child.once('exit', done));

/** Runs an expression in the page whose address fits. */
async function ask(fits, expression) {
  const pages = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = pages.find(({ url }) => fits(url));
  if (!page) return null;
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  try {
    return await new Promise((done, fail) => {
      socket.onerror = () => fail(new Error('The page went away'));
      socket.onopen = () => socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }));
      socket.onmessage = ({ data }) => done(JSON.parse(data).result?.result?.value ?? null);
    });
  } finally {
    socket.close();
  }
}

async function until(what, check) {
  let last;
  for (const end = Date.now() + PATIENCE_MS; Date.now() < end; await wait(250)) {
    if (child.exitCode !== null) throw new Error(`Workberry ended by itself with ${child.exitCode}`);
    last = await check().catch((error) => error.message);
    if (last === true) return console.log(`ok: ${what}`);
  }
  throw new Error(`Not seen: ${what}. Last: ${last}`);
}

const guide = (url) => url.startsWith('http://127.0.0.1:');
const frame = (url) => url.includes('frame/index.html');
let problem = null;
try {
  await until('the setup guide', () => ask(guide, `/Connect Jira/.test(document.body.innerText)`));
  await until('a terminal with a prompt', () => ask(frame, `[...document.querySelectorAll('.xterm-rows > div')].some((row) => row.innerText.trim().length > 0)`));
  await until('the env file', async () => /^JIRA_SITE_URL=/m.test(await readFile(join(home, '.env'), 'utf8')));
} catch (error) {
  problem = error;
}
child.kill();
await Promise.race([gone, wait(5000)]);
await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }).catch(() => {});
if (problem) {
  console.error(`${problem.message}\n${said.slice(-2000)}`);
  process.exit(1);
}
console.log('Workberry starts.');
process.exit(0);
