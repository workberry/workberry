/** The frame around the Workberry page: the terminal panel, and the bar at the bottom of the window. */
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import type { Frame, FrameState } from './bridge';
import './frame.css';

declare global {
  interface Window {
    frame: Frame;
  }
}

const { frame } = window;
const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const stage = byId('stage');
const panel = byId('panel');
const handle = byId('handle');
const tabs = byId('tabs');
const screens = byId('screens');
const shellPick = byId<HTMLSelectElement>('shell');
const bar = byId('bar');

const BAR = 30;
const LEAST_PAGE = 160;
const LEAST_PANEL = 120;

const ICONS = {
  terminal: 'M4 17l6-5-6-5M12 19h8',
  down: 'M6 9l6 6 6-6',
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 3h8a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
};

type Child = Node | string | null;
function make<K extends keyof HTMLElementTagNameMap>(tag: K, about: Partial<Omit<HTMLElementTagNameMap[K], 'style'>> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const element = Object.assign(document.createElement(tag), about);
  element.append(...children.filter((child): child is Node | string => child !== null));
  return element;
}
function icon(name: keyof typeof ICONS): SVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [key, value] of Object.entries({ width: 14, height: 14, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': true })) svg.setAttribute(key, String(value));
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg as SVGElement;
}

// ---- Terminals -----------------------------------------------------------------------------------

interface Tab {
  id: number;
  name: string;
  terminal: Terminal;
  fit: FitAddon;
  screen: HTMLElement;
}
const open: Tab[] = [];
let current: Tab | null = null;
let starting = false;
/** What a shell says before its tab is known here: it can be quicker than the answer to `open`. */
const early = new Map<number, string>();

const LOOK = {
  fontFamily: "'Cascadia Mono', Consolas, Menlo, 'DejaVu Sans Mono', monospace",
  fontSize: 13,
  cursorBlink: true,
  scrollback: 5000,
  theme: { background: '#0f172a', foreground: '#e2e8f0', cursor: '#a5b4fc', selectionBackground: '#4338ca99', black: '#1e293b', brightBlack: '#64748b' },
};

/** The way terminals on Windows do it: Ctrl+C copies when something is selected, and stops the program when not. */
function keys(terminal: Terminal) {
  const mac = navigator.userAgent.includes('Mac');
  terminal.attachCustomKeyEventHandler((event) => {
    if (mac || event.type !== 'keydown' || !event.ctrlKey || event.altKey) return true;
    const key = event.key.toLowerCase();
    if (key === 'c' && (event.shiftKey || terminal.hasSelection())) {
      if (terminal.hasSelection()) {
        frame.copy(terminal.getSelection());
        terminal.clearSelection();
      }
      event.preventDefault();
      return false;
    }
    // Left to the window, which pastes into the terminal.
    return key !== 'v';
  });
}

async function addTerminal(shell: string | null = null) {
  if (starting) return;
  starting = true;
  const screen = make('div', { className: 'screen' });
  for (const tab of open) tab.screen.hidden = true;
  screens.querySelector('.problem')?.remove();
  screens.append(screen);
  // Windows draws the lines again itself when the size changes; both doing it garbles them.
  const terminal = new Terminal({ ...LOOK, ...(frame.windowsBuild ? { windowsPty: { backend: 'conpty', buildNumber: frame.windowsBuild } } : {}) });
  const fit = new FitAddon();
  terminal.loadAddon(fit);
  terminal.open(screen);
  fit.fit();
  try {
    const { id, name } = await frame.terminal.open(shell, { cols: terminal.cols, rows: terminal.rows });
    const tab: Tab = { id, name, terminal, fit, screen };
    terminal.write(early.get(id) ?? '');
    early.delete(id);
    terminal.onData((data) => frame.terminal.write(id, data));
    terminal.onResize((size) => frame.terminal.resize(id, size));
    keys(terminal);
    open.push(tab);
    choose(tab);
  } catch (error) {
    terminal.dispose();
    screen.remove();
    if (current) current.screen.hidden = false;
    screens.append(make('p', { className: 'problem' }, `The terminal could not be opened. ${(error as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')}`));
  } finally {
    starting = false;
  }
}

function choose(tab: Tab) {
  current = tab;
  for (const other of open) other.screen.hidden = other !== tab;
  drawTabs();
  tab.fit.fit();
  tab.terminal.focus();
}

function forget(id: number) {
  early.delete(id);
  const index = open.findIndex((tab) => tab.id === id);
  if (index === -1) return;
  const [gone] = open.splice(index, 1);
  gone!.terminal.dispose();
  gone!.screen.remove();
  if (current === gone) current = null;
  const next = open[Math.min(index, open.length - 1)];
  if (next) current ? drawTabs() : choose(next);
  else {
    drawTabs();
    setPanel(false);
  }
}

function drawTabs() {
  tabs.replaceChildren(
    ...open.map((tab, index) => {
      const label = open.length > 1 ? `${index + 1}: ${tab.name}` : tab.name;
      const pick = make('button', { type: 'button', role: 'tab', ariaSelected: String(tab === current), onclick: () => choose(tab) }, label);
      const close = make('button', { type: 'button', className: 'close', title: 'End this terminal', ariaLabel: `End ${label}`, onclick: () => end(tab) }, '×');
      return make('div', { className: tab === current ? 'tab on' : 'tab' }, pick, close);
    }),
  );
}

function end(tab: Tab) {
  frame.terminal.close(tab.id);
  forget(tab.id);
}

frame.terminal.onData((id, data) => {
  const tab = open.find((t) => t.id === id);
  if (tab) tab.terminal.write(data);
  else early.set(id, (early.get(id) ?? '') + data);
});
frame.terminal.onExit(forget);
frame.terminal.onNew(() => void addTerminal());
byId('add').onclick = () => void addTerminal();
byId('hide').append(icon('down'));
byId('hide').onclick = () => setPanel(false);
shellPick.onchange = () => void addTerminal(shellPick.value);

// ---- The height of the panel ----------------------------------------------------------------------

let state: FrameState | null = null;
let height = 280;

const fitting = (wanted: number) => Math.max(LEAST_PANEL, Math.min(wanted, window.innerHeight - BAR - LEAST_PAGE));
const setPanel = (isOpen: boolean) => frame.setPanel({ open: isOpen, height });

function sizeUp() {
  const isOpen = !panel.hidden;
  if (isOpen) panel.style.height = `${fitting(height)}px`;
  frame.pageHeight(window.innerHeight - BAR - (isOpen ? fitting(height) : 0));
  if (isOpen && current) current.fit.fit();
}
window.addEventListener('resize', sizeUp);

handle.onpointerdown = (event) => {
  handle.setPointerCapture(event.pointerId);
  handle.classList.add('moving');
  const from = { y: event.clientY, height: fitting(height) };
  handle.onpointermove = (move) => {
    height = fitting(from.height + from.y - move.clientY);
    sizeUp();
  };
  handle.onlostpointercapture = () => {
    handle.onpointermove = null;
    handle.classList.remove('moving');
    setPanel(true);
  };
};
handle.onkeydown = (event) => {
  const step = { ArrowUp: 20, ArrowDown: -20 }[event.key];
  if (!step) return;
  event.preventDefault();
  height = fitting(height + step);
  setPanel(true);
};

// ---- The bar, and the page behind Workberry -----------------------------------------------------------

function draw(next: FrameState) {
  const before = state;
  state = next;
  height = next.panel.height;
  panel.hidden = !next.panel.open;
  if (!next.terminal && open.length) {
    // Turned off in Settings, which ended the shells behind them.
    for (const tab of open.splice(0)) {
      tab.terminal.dispose();
      tab.screen.remove();
    }
    current = null;
    drawTabs();
  }
  sizeUp();
  if (next.panel.open && !before?.panel.open) {
    if (current) current.terminal.focus();
    else void addTerminal();
  }

  shellPick.hidden = next.shells.length < 2;
  shellPick.replaceChildren(...next.shells.map(({ id, name }) => make('option', { value: id }, name)));
  shellPick.value = next.shell ?? next.shells[0]?.id ?? '';

  const { project } = next;
  const changes = project?.changes ? ` · ${project.changes} changed file${project.changes === 1 ? '' : 's'}` : '';
  bar.replaceChildren(
    ...(next.terminal ? [make('button', { type: 'button', ariaPressed: String(next.panel.open), title: 'Show or hide the terminal (Ctrl+`)', onclick: () => setPanel(!state!.panel.open) }, icon('terminal'), 'Terminal')] : []),
    make('button', { type: 'button', title: project ? `${project.folder}\nClick to choose another folder` : 'The copy of your code that “Start work” makes branches in', onclick: () => void frame.chooseProject() }, icon('folder'), project?.name ?? 'Choose project folder'),
    next.projectProblem
      ? make('span', { className: 'branch wrong', title: next.projectProblem }, next.projectProblem)
      : make('span', { className: 'branch', title: project?.branch ?? '', hidden: !project }, make('b', {}, project?.branch ?? 'no branch'), changes),
    make('span', { className: 'space' }),
    ...(project ? next.editors.map(({ id, name }) => make('button', { type: 'button', title: `Open ${project.name} in ${name}`, onclick: () => void frame.openIn(id) }, `Open in ${name}`)) : []),
  );

  if (next.server === before?.server) return;
  stage.replaceChildren(
    ...(next.server === 'trouble'
      ? [
          make('h1', {}, 'Workberry could not start'),
          make('p', {}, 'Its server ended several times in a row. The log says why.'),
          make('div', { className: 'row' }, make('button', { type: 'button', onclick: () => frame.retry() }, 'Try again'), make('button', { type: 'button', onclick: () => frame.openLogs() }, 'Open the logs')),
        ]
      : [make('p', { hidden: next.server === 'ready' }, 'Starting Workberry…')]),
  );
}

frame.onState(draw);
frame.loaded();
