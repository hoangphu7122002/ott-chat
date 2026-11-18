import { describe, expect, it } from 'vitest';
import { connectionReducer, initialConnectionState } from './connection';
import type { ConnectionEvent, ConnectionState } from './connection';

const run = (start: ConnectionState, ...events: ConnectionEvent['type'][]): ConnectionState =>
  events.reduce((state, type) => connectionReducer(state, { type }), start);

describe('connectionReducer', () => {
  it('starts quiet when the browser is online and no socket has opened yet', () => {
    expect(initialConnectionState(true).phase).toBe('hidden');
  });

  it('starts offline when the page loads with no network', () => {
    expect(initialConnectionState(false).phase).toBe('offline');
  });

  it('stays quiet through a socket that never opened (nothing was lost)', () => {
    const state = run(initialConnectionState(true), 'socket-closed', 'socket-closed');
    expect(state.phase).toBe('hidden');
  });

  it('goes offline when an open socket closes, and restored when it opens again', () => {
    const open = run(initialConnectionState(true), 'socket-open');
    expect(open.phase).toBe('hidden');
    const dropped = run(open, 'socket-closed');
    expect(dropped.phase).toBe('offline');
    expect(run(dropped, 'socket-open').phase).toBe('restored');
  });

  it('goes offline on the browser offline event even while the socket still looks open', () => {
    const open = run(initialConnectionState(true), 'socket-open');
    expect(run(open, 'browser-offline').phase).toBe('offline');
  });

  it('is not restored by the browser coming back while the socket is still down', () => {
    const state = run(
      initialConnectionState(true),
      'socket-open',
      'browser-offline',
      'socket-closed',
      'browser-online',
    );
    expect(state.phase).toBe('offline');
    expect(run(state, 'socket-open').phase).toBe('restored');
  });

  it('is restored by the browser coming back when the socket never dropped', () => {
    const state = run(initialConnectionState(true), 'socket-open', 'browser-offline', 'browser-online');
    expect(state.phase).toBe('restored');
  });

  it('is restored by the browser coming back when no socket ever opened', () => {
    expect(run(initialConnectionState(false), 'browser-online').phase).toBe('restored');
  });

  it('hides "restored" once it has been shown, and only then', () => {
    const restored = run(initialConnectionState(false), 'browser-online');
    expect(run(restored, 'restored-expired').phase).toBe('hidden');
    const offline = initialConnectionState(false);
    expect(run(offline, 'restored-expired').phase).toBe('offline');
    expect(run(initialConnectionState(true), 'restored-expired').phase).toBe('hidden');
  });

  it('goes straight back to offline if the connection drops while "restored" is showing', () => {
    const restored = run(initialConnectionState(false), 'browser-online');
    expect(run(restored, 'browser-offline').phase).toBe('offline');
  });

  it('does not call a deliberate stop (sign-out) a reconnection', () => {
    const dropped = run(initialConnectionState(true), 'socket-open', 'socket-closed');
    const stopped = run(dropped, 'socket-stopped');
    expect(stopped.phase).toBe('hidden');
    expect(stopped.hadOpen).toBe(false);
    // ...and the next session starts clean: a socket that has not opened yet is quiet.
    expect(run(stopped, 'socket-closed').phase).toBe('hidden');
  });

  it('keeps the browser offline even after a deliberate socket stop', () => {
    const state = run(initialConnectionState(true), 'socket-open', 'browser-offline', 'socket-stopped');
    expect(state.phase).toBe('offline');
  });
});
