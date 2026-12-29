import { app, Menu, type MenuItemConstructorOptions } from 'electron';

export interface MenuActions {
  chooseProject: () => void;
  openEnvFile: () => void;
  reload: () => void;
  zoom: (by: -1 | 0 | 1) => void;
  toggleTerminal: () => void;
  newTerminal: () => void;
  openLogs: () => void;
  devTools: () => void;
}

/** Shortcuts that a shell needs itself, like Ctrl+R and Ctrl+W, are left to it. */
export function setMenu(actions: MenuActions, { terminal }: { terminal: boolean }): void {
  const mac = process.platform === 'darwin';
  const template: MenuItemConstructorOptions[] = [
    ...(mac ? [{ role: 'appMenu' as const }] : []),
    {
      label: 'File',
      submenu: [
        { label: 'Choose project folder…', click: actions.chooseProject },
        { label: 'Open env file', click: actions.openEnvFile },
        { type: 'separator' },
        mac ? { role: 'close' } : { role: 'quit', label: 'Exit' },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { label: 'Reload', accelerator: 'F5', click: actions.reload },
        { type: 'separator' },
        { label: 'Zoom in', accelerator: 'CommandOrControl+Plus', click: () => actions.zoom(1) },
        // The same key without Shift.
        { label: 'Zoom in', accelerator: 'CommandOrControl+=', visible: false, acceleratorWorksWhenHidden: true, click: () => actions.zoom(1) },
        { label: 'Zoom out', accelerator: 'CommandOrControl+-', click: () => actions.zoom(-1) },
        { label: 'Normal size', accelerator: 'CommandOrControl+0', click: () => actions.zoom(0) },
        { type: 'separator' },
        { role: 'togglefullscreen', label: 'Full screen' },
        ...(app.isPackaged ? [] : [{ label: 'Developer tools', click: actions.devTools }]),
      ],
    },
    ...(terminal
      ? [
          {
            label: 'Terminal',
            submenu: [
              { label: 'Show or hide', accelerator: 'Control+`', click: actions.toggleTerminal },
              { label: 'New terminal', accelerator: 'Control+Shift+`', click: actions.newTerminal },
            ],
          },
        ]
      : []),
    { role: 'help', label: 'Help', submenu: [{ label: 'Open the logs', click: actions.openLogs }, ...(mac ? [] : [{ role: 'about' as const, label: 'About Workberry' }])] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
