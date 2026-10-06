import { useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { getAccessToken, refreshSession } from './api';

/**
 * One Socket.IO connection per tab, authenticated with the same in-memory JWT as
 * REST. The server closes it when the token expires; we refresh and reconnect.
 * Live events are deltas: pages load the full state over REST and reload it
 * after a reconnect, because events sent while disconnected are not replayed.
 */
let socket = null;
const statusListeners = new Set();
const setStatus = (connected) => statusListeners.forEach((listener) => listener(connected));

export function connectRealtime() {
  if (socket) return socket;
  socket = io({
    path: '/socket.io', // same origin; Vite proxies it to the API
    transports: ['websocket'],
    auth: (cb) => cb({ token: getAccessToken() }), // read fresh on every (re)connect
  });
  socket.on('connect', () => setStatus(true));
  socket.on('disconnect', (reason) => {
    setStatus(false);
    // Server-side disconnect (e.g. token expired): get a new token, then reconnect
    if (reason === 'io server disconnect') {
      refreshSession().then(() => socket?.connect(), () => {});
    }
  });
  socket.on('connect_error', (error) => {
    setStatus(false);
    if (error.message === 'unauthorized') {
      refreshSession().then(() => socket?.connect(), () => {});
    }
  });
  return socket;
}

export function disconnectRealtime() {
  socket?.close();
  socket = null;
  setStatus(false);
}

export function useSocketConnected() {
  const [connected, setConnected] = useState(Boolean(socket?.connected));
  useEffect(() => {
    statusListeners.add(setConnected);
    return () => statusListeners.delete(setConnected);
  }, []);
  return connected;
}

/** Calls the latest handler without resubscribing on every render */
function useLatest(value) {
  const ref = useRef(value);
  ref.current = value;
  return ref;
}

/**
 * Live events for one build: `build` (status/steps/deployment changed) and `log`
 * (command output as it happens). Joins the build's room (the server checks
 * ownership) and re-joins after every reconnect, calling onReconnect to catch up.
 */
export function useBuildStream(buildId, { onBuild, onLog, onReconnect }) {
  const handlers = useLatest({ onBuild, onLog, onReconnect });
  useEffect(() => {
    const s = connectRealtime();
    const join = () => s.emit('subscribe', { buildId });
    const onBuildEvent = (data) => data.buildId === buildId && handlers.current.onBuild?.(data);
    const onLogEvent = (data) => data.buildId === buildId && handlers.current.onLog?.(data.chunk);
    const onConnect = () => {
      join();
      handlers.current.onReconnect?.();
    };
    s.on('build', onBuildEvent);
    s.on('log', onLogEvent);
    s.on('connect', onConnect);
    if (s.connected) join();
    return () => {
      s.emit('unsubscribe', { buildId });
      s.off('build', onBuildEvent);
      s.off('log', onLogEvent);
      s.off('connect', onConnect);
    };
  }, [buildId, handlers]);
}

/** Status changes of any of the current user's builds (dashboard, project pages) */
export function useUserBuildEvents(onBuild) {
  const handler = useLatest(onBuild);
  useEffect(() => {
    const s = connectRealtime();
    const listener = (data) => handler.current?.(data);
    const onConnect = () => handler.current?.(null); // reconnected: caller reloads
    s.on('build', listener);
    s.on('connect', onConnect);
    return () => {
      s.off('build', listener);
      s.off('connect', onConnect);
    };
  }, [handler]);
}
