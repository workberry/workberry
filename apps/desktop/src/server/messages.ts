import type { OwnWindow } from '@workberry/api/window';

export type ToServer = { type: 'start'; own: OwnWindow } | { type: 'stop' };
export type FromServer = { type: 'listening' };

/** How the server ends when it wants to be started again: its env file changed. */
export const RESTART = 75;
