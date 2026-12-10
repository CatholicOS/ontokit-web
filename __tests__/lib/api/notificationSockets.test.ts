import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLintWebSocket, LintWebSocketManager } from '@/lib/api/lint';
import { createIndexWebSocket, IndexWebSocketManager } from '@/lib/api/indexStatus';
import { createQualityWebSocket } from '@/lib/api/quality';

class Socket {
  static OPEN = 1; static CONNECTING = 0; static CLOSED = 3;
  static instances: Socket[] = [];
  static construct = vi.fn<() => void>();
  readyState = 0;
  onopen: (() => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  addEventListener(type: string, callback: () => void) { if (type === "open") this.onopen = callback; }
  close = vi.fn(() => { this.readyState = 3; });
  constructor(public url: string) {
    Socket.construct();
    Socket.instances.push(this);
  }
  open() { this.readyState = 1; this.onopen?.(); }
  restart() { this.readyState = 3; this.onerror?.(Object.assign(new Event('error'), { url: this.url })); this.onclose?.({ code: 1001 } as CloseEvent); }
  receive(message: unknown) {
    this.onmessage?.(new MessageEvent('message', { data: JSON.stringify(message) }));
  }
}

const retryDelays = [1_000, 2_000, 4_000, 8_000, 16_000];

function expectRetryAfter(delay: number) {
  const attempts = Socket.construct.mock.calls.length;
  expect(vi.getTimerCount()).toBe(1);
  vi.advanceTimersByTime(delay - 1);
  expect(Socket.construct).toHaveBeenCalledTimes(attempts);
  vi.advanceTimersByTime(1);
  expect(Socket.construct).toHaveBeenCalledTimes(attempts + 1);
}

function expectNoRetry() {
  const attempts = Socket.construct.mock.calls.length;
  expect(vi.getTimerCount()).toBe(0);
  vi.advanceTimersByTime(60_000);
  expect(Socket.construct).toHaveBeenCalledTimes(attempts);
}

function exhaustSocketRetries() {
  for (const delay of retryDelays) {
    Socket.instances.at(-1)!.restart();
    expectRetryAfter(delay);
  }
  Socket.instances.at(-1)!.restart();
  expectNoRetry();
}

beforeEach(() => {
  vi.useFakeTimers();
  Socket.instances = [];
  Socket.construct.mockReset();
  vi.stubGlobal('WebSocket', Socket);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('notification socket transport boundaries', () => {
  it.each([['lint', LintWebSocketManager], ['index', IndexWebSocketManager]] as const)(
    '%s stops retries on auth refusal and keeps independent clients isolated', (_name, Manager) => {
      const firstMessages = vi.fn(); const secondMessages = vi.fn();
      const first = new Manager('first', firstMessages, 'first-token');
      const second = new Manager('second', secondMessages, 'second-token');
      first.connect(); second.connect();
      const [a, b] = Socket.instances; a.open(); b.open();
      a.onerror?.(new Event('error')); a.readyState = 3;
      a.onclose?.({ code: 1008 } as CloseEvent);
      vi.advanceTimersByTime(60_000);
      expect(Socket.instances).toHaveLength(2);
      b.onmessage?.({ data: JSON.stringify({ type: 'index_complete', project_id: 'second' }) } as MessageEvent);
      expect(firstMessages).not.toHaveBeenCalled(); expect(secondMessages).toHaveBeenCalledOnce();
      first.disconnect(); second.disconnect();
    },
  );

  it.each([
    ['lint', createLintWebSocket], ['index', createIndexWebSocket], ['quality', createQualityWebSocket],
  ] as const)('%s authenticates at connect and never logs token-bearing events or malformed payloads', (_name, factory) => {
    const logs = [vi.spyOn(console, 'error'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'log')];
    const token = 'sensitive+token &?';
    const ws = factory('project', vi.fn(), undefined, undefined, token);
    expect(new URL(ws.url).searchParams.get('token')).toBe(token);
    ws.onerror?.(Object.assign(new Event('error'), { url: ws.url }));
    ws.onmessage?.({ data: token } as MessageEvent);
    ws.onmessage?.({ data: JSON.stringify({ type: token }) } as MessageEvent);
    const calls = logs.flatMap(log => log.mock.calls);
    // No raw Event, socket, payload or parse exception may reach the console.
    for (const call of calls) expect(call.every(value => typeof value === "string")).toBe(true);
    const output = calls.map(call => call.join(" ")).join("\n");
    expect(output).not.toContain(token);
    expect(output).not.toContain(encodeURIComponent(token));
  });
  it.each([['lint', LintWebSocketManager], ['index', IndexWebSocketManager]] as const)(
    '%s reconnects once after restart, refreshes on open and ignores retired sockets', (_name, Manager) => {
      const message = vi.fn(); const recover = vi.fn();
      const manager = new Manager('project', message, 'token', recover);
      manager.connect(); manager.connect();
      expect(Socket.instances).toHaveLength(1);
      const first = Socket.instances[0]; first.open(); expect(recover).toHaveBeenCalledTimes(1);
      first.restart(); vi.advanceTimersByTime(1000);
      expect(Socket.instances).toHaveLength(2);
      const second = Socket.instances[1]; second.open(); expect(recover).toHaveBeenCalledTimes(2);
      expect(new URL(second.url).searchParams.get('token')).toBe('token');
      first.onmessage?.({ data: JSON.stringify({ type: 'lint_complete' }) } as MessageEvent);
      first.restart(); vi.advanceTimersByTime(1000);
      expect(message).not.toHaveBeenCalled(); expect(Socket.instances).toHaveLength(2);
      second.restart(); manager.disconnect(); vi.advanceTimersByTime(60_000);
      expect(Socket.instances).toHaveLength(2);
    },
  );
});

describe.each([
  ['lint', LintWebSocketManager, { type: 'lint_complete', project_id: 'project', run_id: 'run' }],
  ['index', IndexWebSocketManager, { type: 'index_complete', project_id: 'project' }],
] as const)('%s notification socket retries', (_name, Manager, message) => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('schedules once per error and close pair and resets the exhausted budget on open', () => {
    const onOpen = vi.fn();
    const manager = new Manager('project', vi.fn(), 'token', onOpen);
    manager.connect();
    expect(Socket.instances).toHaveLength(1);
    exhaustSocketRetries();

    manager.connect();
    expect(Socket.instances).toHaveLength(7);
    Socket.instances.at(-1)!.restart();
    expectNoRetry();
    expect(onOpen).not.toHaveBeenCalled();

    manager.connect();
    expect(Socket.instances).toHaveLength(8);
    Socket.instances.at(-1)!.open();
    expect(onOpen).toHaveBeenCalledOnce();
    exhaustSocketRetries();
    manager.disconnect();
  });

  it('uses the same retry budget when every socket construction throws', () => {
    Socket.construct.mockImplementation(() => {
      throw new Error('Synthetic WebSocket constructor failure');
    });
    const manager = new Manager('project', vi.fn(), 'token');
    manager.connect();
    expect(Socket.construct).toHaveBeenCalledOnce();

    for (const delay of retryDelays) {
      expectRetryAfter(delay);
    }

    expect(Socket.instances).toHaveLength(0);
    expectNoRetry();
    manager.disconnect();
  });

  it('closes the active socket and cancels a pending retry on disposal', () => {
    const manager = new Manager('project', vi.fn(), 'token');
    manager.connect();
    const [socket] = Socket.instances;
    socket.open();
    socket.onerror?.(new Event('error'));
    expect(vi.getTimerCount()).toBe(1);

    manager.disconnect();
    expect(socket.close).toHaveBeenCalledOnce();
    expectNoRetry();
  });

  it('ignores late events from a replaced connection without disturbing the current retry', () => {
    const onMessage = vi.fn();
    const onOpen = vi.fn();
    const manager = new Manager('project', onMessage, 'token', onOpen);
    manager.connect();
    const [retired] = Socket.instances;
    retired.restart();
    expectRetryAfter(1_000);
    const replacement = Socket.instances[1];

    retired.receive(message);
    retired.restart();
    expect(onMessage).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);

    replacement.restart();
    retired.open();
    expect(onOpen).not.toHaveBeenCalled();
    expectRetryAfter(2_000);

    const current = Socket.instances[2];
    current.open();
    current.receive(message);
    expect(onOpen).toHaveBeenCalledOnce();
    expect(onMessage).toHaveBeenCalledExactlyOnceWith(message);
    manager.disconnect();
  });
});
