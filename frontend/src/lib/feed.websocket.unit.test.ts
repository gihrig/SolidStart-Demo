import { describe, it, expect, vi, beforeEach, afterEach } from "vite-plus/test";
import { createSignal, flush } from "solid-js";
import { renderHook } from "@solidjs/testing-library";
import { createWebSocketFeed, webSocketUrl } from "./feed.websocket";
import { Channel } from "./channel";

// Mock WebSocket. The Feed connects from onSettled, which renderHook fires by
// mounting the hook — so the socket appears at instances[0] with no public
// bootstrap, and reconnect/disconnect stay private.
class MockWebSocket {
  static instances: MockWebSocket[] = [];
  static OPEN = 1;
  url: string;
  readyState = 0;
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;

  constructor(url: string) {
    this.url = url;
    MockWebSocket.instances.push(this);
  }

  send = vi.fn();
  close = vi.fn(() => {
    this.readyState = 3;
    this.onclose?.();
  });

  // Test helpers
  open() {
    this.readyState = 1;
    this.onopen?.();
  }

  simulateMessage(data: unknown) {
    this.onmessage?.({ data: JSON.stringify(data) });
  }

  simulateRawMessage(data: string) {
    this.onmessage?.({ data });
  }

  simulateError() {
    this.onerror?.();
  }
}

const wire = (action: "subscribe" | "unsubscribe", channel: Channel) =>
  JSON.stringify({ action, ...channel });

// The socket dials the page's own origin; the HTTPS edge routes `/ws` to the
// back-end (ADR-0034).
describe("webSocketUrl", () => {
  it("uses wss: on an https: page", () => {
    expect(webSocketUrl({ protocol: "https:", host: "localhost:3443" })).toBe(
      "wss://localhost:3443/ws",
    );
  });

  it("uses ws: on an http: page", () => {
    expect(webSocketUrl({ protocol: "http:", host: "localhost:3000" })).toBe(
      "ws://localhost:3000/ws",
    );
  });
});

describe("createWebSocketFeed", () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;
  let randomSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    MockWebSocket.instances = [];
    vi.stubGlobal("WebSocket", MockWebSocket);
    // Errors are logged at the socket boundary; keep the output quiet and assertable.
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    // Pin reconnect jitter to its midpoint (factor 1.0) so back-off delays are
    // exact and timer assertions are deterministic.
    randomSpy = vi.spyOn(Math, "random").mockReturnValue(0.5);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    errorSpy.mockRestore();
    randomSpy.mockRestore();
  });

  it("connects to the WebSocket URL on mount", () => {
    renderHook(() => createWebSocketFeed());
    expect(MockWebSocket.instances).toHaveLength(1);
    expect(MockWebSocket.instances[0].url).toBe(`ws://${location.host}/ws`);
  });

  it("opens a single socket for many Subscriptions", () => {
    renderHook(() => {
      const feed = createWebSocketFeed();
      feed.subscribe(() => Channel.posts, vi.fn());
      feed.subscribe(() => Channel.postLike(1), vi.fn());
      return feed;
    });
    expect(MockWebSocket.instances).toHaveLength(1);
  });

  it("sets connected to true when the socket opens", () => {
    const { result } = renderHook(() => createWebSocketFeed());
    expect(result.connected()).toBe(false);

    MockWebSocket.instances[0].open();
    flush();

    expect(result.connected()).toBe(true);
  });

  it("sets connected to false when the socket closes", () => {
    const { result } = renderHook(() => createWebSocketFeed());
    const ws = MockWebSocket.instances[0];
    ws.open();
    flush();
    expect(result.connected()).toBe(true);

    ws.close();
    flush();

    expect(result.connected()).toBe(false);
  });

  it("parses a pushed Event and routes it to the held Channel", () => {
    const handler = vi.fn();
    renderHook(() => createWebSocketFeed().subscribe(() => Channel.postComment(7), handler));
    const ws = MockWebSocket.instances[0];
    ws.open();
    flush();
    handler.mockClear(); // drop the connect resync

    const fakeComment = { id: 42, parent_id: 7, content: "Hello" };
    ws.simulateMessage({ event_type: "post_comment", payload: fakeComment });
    flush();

    expect(handler).toHaveBeenCalledWith({ event_type: "post_comment", payload: fakeComment });
  });

  it("logs a message it cannot parse", () => {
    renderHook(() => createWebSocketFeed());
    const ws = MockWebSocket.instances[0];
    ws.open();
    flush();

    ws.simulateRawMessage("not json");
    flush();

    expect(errorSpy).toHaveBeenCalledWith("Failed to parse WebSocket message:", expect.anything());
  });

  it("sends subscribe with the Channel kind and id when the socket is open", () => {
    renderHook(() => createWebSocketFeed().subscribe(() => Channel.postComment(5), vi.fn()));
    const ws = MockWebSocket.instances[0];
    ws.open();
    flush();

    expect(ws.send).toHaveBeenCalledWith(
      JSON.stringify({ action: "subscribe", kind: "post_comment", id: 5 }),
    );
  });

  it("sends unsubscribe when the Subscription moves off a Channel", () => {
    const [postId, setPostId] = createSignal<number | undefined>(5);
    renderHook(() =>
      createWebSocketFeed().subscribe(() => {
        const id = postId();
        return id === undefined ? undefined : Channel.postComment(id);
      }, vi.fn()),
    );
    const ws = MockWebSocket.instances[0];
    ws.open();
    flush();

    setPostId(undefined);
    flush();

    expect(ws.send).toHaveBeenCalledWith(
      JSON.stringify({ action: "unsubscribe", kind: "post_comment", id: 5 }),
    );
  });

  it("subscribes the server once when two Subscriptions hold the same Channel", () => {
    renderHook(() => {
      const feed = createWebSocketFeed();
      feed.subscribe(() => Channel.postComment(5), vi.fn());
      feed.subscribe(() => Channel.postComment(5), vi.fn());
    });
    const ws = MockWebSocket.instances[0];
    ws.open();
    flush();

    expect(ws.send).toHaveBeenCalledTimes(1);
    expect(ws.send).toHaveBeenCalledWith(wire("subscribe", Channel.postComment(5)));
  });

  it("reports socket errors through onError and logs them at the boundary", () => {
    const onError = vi.fn();
    renderHook(() => createWebSocketFeed().onError(onError));

    MockWebSocket.instances[0].simulateError();
    flush();

    expect(onError).toHaveBeenCalledWith("WebSocket connection error");
    expect(errorSpy).toHaveBeenCalledWith("WebSocket connection error");
  });

  it("does not send subscribe when the socket is not open", () => {
    renderHook(() => createWebSocketFeed().subscribe(() => Channel.postComment(5), vi.fn()));
    // Do NOT open — readyState stays 0.

    expect(MockWebSocket.instances[0].send).not.toHaveBeenCalled();
  });

  it("reconnects 3s after an unintended drop", () => {
    vi.useFakeTimers();
    try {
      renderHook(() => createWebSocketFeed());
      expect(MockWebSocket.instances).toHaveLength(1);

      MockWebSocket.instances[0].open();
      MockWebSocket.instances[0].close(); // the socket drops

      vi.advanceTimersByTime(3000);
      flush();

      expect(MockWebSocket.instances).toHaveLength(2);
      expect(MockWebSocket.instances[1].url).toBe(`ws://${location.host}/ws`);
    } finally {
      vi.useRealTimers();
    }
  });

  it("replays a pending subscription once the socket opens", () => {
    renderHook(() => createWebSocketFeed().subscribe(() => Channel.postComment(5), vi.fn()));
    const ws = MockWebSocket.instances[0];
    // Subscribing before open cannot send yet, but the Subscription is remembered.
    expect(ws.send).not.toHaveBeenCalled();

    ws.open();
    flush();

    expect(ws.send).toHaveBeenCalledWith(wire("subscribe", Channel.postComment(5)));
  });

  it("replays subscriptions onto the new socket after a reconnect", () => {
    vi.useFakeTimers();
    try {
      renderHook(() => createWebSocketFeed().subscribe(() => Channel.postComment(5), vi.fn()));
      const first = MockWebSocket.instances[0];
      first.open();
      flush();
      expect(first.send).toHaveBeenCalledWith(wire("subscribe", Channel.postComment(5)));

      first.close(); // unintended drop
      flush();
      vi.advanceTimersByTime(3000);
      flush();

      const second = MockWebSocket.instances[1];
      second.open();
      flush();

      expect(second.send).toHaveBeenCalledWith(wire("subscribe", Channel.postComment(5)));
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not replay a subscription released before open", () => {
    const [held, setHeld] = createSignal(true);
    renderHook(() =>
      createWebSocketFeed().subscribe(() => (held() ? Channel.postComment(5) : undefined), vi.fn()),
    );
    const ws = MockWebSocket.instances[0];

    setHeld(false);
    flush();
    ws.open();
    flush();

    expect(ws.send).not.toHaveBeenCalledWith(wire("subscribe", Channel.postComment(5)));
  });

  it("backs off exponentially across consecutive drops", () => {
    vi.useFakeTimers();
    try {
      renderHook(() => createWebSocketFeed());
      MockWebSocket.instances[0].open();
      MockWebSocket.instances[0].close(); // drop #1 → 3000

      vi.advanceTimersByTime(2999);
      flush();
      expect(MockWebSocket.instances).toHaveLength(1);
      vi.advanceTimersByTime(1);
      flush();
      expect(MockWebSocket.instances).toHaveLength(2); // reconnect at 3000

      MockWebSocket.instances[1].close(); // drop #2 → 6000 (doubled)
      vi.advanceTimersByTime(5999);
      flush();
      expect(MockWebSocket.instances).toHaveLength(2);
      vi.advanceTimersByTime(1);
      flush();
      expect(MockWebSocket.instances).toHaveLength(3); // reconnect at 6000
    } finally {
      vi.useRealTimers();
    }
  });

  it("resets the back-off after a successful reconnect", () => {
    vi.useFakeTimers();
    try {
      renderHook(() => createWebSocketFeed());
      MockWebSocket.instances[0].open();
      MockWebSocket.instances[0].close(); // drop → 3000

      vi.advanceTimersByTime(3000);
      flush();
      expect(MockWebSocket.instances).toHaveLength(2);
      MockWebSocket.instances[1].open(); // success resets the back-off

      MockWebSocket.instances[1].close(); // next delay is 3000 again, not 6000
      vi.advanceTimersByTime(2999);
      flush();
      expect(MockWebSocket.instances).toHaveLength(2);
      vi.advanceTimersByTime(1);
      flush();
      expect(MockWebSocket.instances).toHaveLength(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("pauses reconnecting after the retry cap and reports it via onError", () => {
    vi.useFakeTimers();
    const onError = vi.fn();
    try {
      renderHook(() => createWebSocketFeed().onError(onError));
      MockWebSocket.instances[0].open(); // reset back-off to 0

      // Six reconnect attempts, each new socket dropping immediately.
      const delays = [3000, 6000, 12000, 24000, 30000, 30000];
      MockWebSocket.instances[0].close(); // drop #1
      delays.forEach((delay, n) => {
        vi.advanceTimersByTime(delay);
        expect(MockWebSocket.instances).toHaveLength(n + 2);
        MockWebSocket.instances[n + 1].close(); // immediate drop
      });

      // The 7th close hits the cap: no new socket, and a paused error surfaces.
      vi.advanceTimersByTime(60000);
      flush();
      expect(MockWebSocket.instances).toHaveLength(7); // 1 initial + 6 retries
      expect(onError).toHaveBeenCalledWith("WebSocket reconnect paused after 6 attempts");
    } finally {
      vi.useRealTimers();
    }
  });
});
