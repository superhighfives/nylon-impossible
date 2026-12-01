import { useAuth } from "@clerk/tanstack-react-start";
import { useQueryClient } from "@tanstack/react-query";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
} from "react";
import { API_URL, WS_URL } from "@/lib/config";
import { Sentry } from "@/lib/sentry";

const TODOS_QUERY_KEY = ["todos"];
// Lists change too (a rename, a column hidden on another computer).
const LISTS_QUERY_KEY = ["lists"];

const MAX_RECONNECT_DELAY = 30_000;
const INITIAL_RECONNECT_DELAY = 1_000;

/** The ticket request answered 401: signed out mid-session, not a fault. */
class TicketUnauthorizedError extends Error {}

/**
 * A one-use ticket for opening the socket, so the session token goes in a
 * header rather than the /ws URL. Fetched fresh for every connect.
 */
async function fetchTicket(token: string): Promise<string> {
  const res = await fetch(`${API_URL}/ws/ticket`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) throw new TicketUnauthorizedError();
  if (!res.ok) throw new Error(`POST /ws/ticket failed: ${res.status}`);
  const { ticket } = (await res.json()) as { ticket?: unknown };
  if (typeof ticket !== "string" || !ticket) {
    throw new Error("POST /ws/ticket returned no ticket");
  }
  return ticket;
}

interface WebSocketSync {
  notifyChanged: () => void;
}

export const WebSocketSyncContext = createContext<WebSocketSync>({
  notifyChanged: () => {},
});

export function useWebSocketSync() {
  return useContext(WebSocketSyncContext);
}

export function useWebSocketConnection(): WebSocketSync {
  const { getToken, isSignedIn } = useAuth();
  const queryClient = useQueryClient();
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectDelayRef = useRef(INITIAL_RECONNECT_DELAY);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );

  const notifyChanged = useCallback(() => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "changed" }));
    }
  }, []);

  useEffect(() => {
    if (!isSignedIn) return;

    // Local to this run of the effect. A connect() from an earlier run can
    // still be waiting on getToken or the ticket when the effect runs again
    // (StrictMode in development, isSignedIn flipping), and a ref shared by
    // every run would let it open a second socket nobody closes.
    let active = true;

    function scheduleReconnect() {
      if (!active) return;
      reconnectTimerRef.current = setTimeout(() => {
        reconnectDelayRef.current = Math.min(
          reconnectDelayRef.current * 2,
          MAX_RECONNECT_DELAY,
        );
        connect();
      }, reconnectDelayRef.current);
    }

    async function connect() {
      if (!active) return;

      let token: string | null;
      try {
        token = await getToken();
      } catch (error) {
        // Token fetch failed — log once per attempt and back off so we don't
        // hammer Clerk while auth is unavailable.
        Sentry.captureException(error, {
          tags: { area: "websocket", event: "token-fetch-failed" },
        });
        scheduleReconnect();
        return;
      }
      if (!token || !active) return;

      let ticket: string;
      try {
        ticket = await fetchTicket(token);
      } catch (error) {
        if (!(error instanceof TicketUnauthorizedError)) {
          Sentry.captureException(error, {
            tags: { area: "websocket", event: "ticket-fetch-failed" },
          });
        }
        scheduleReconnect();
        return;
      }
      if (!active) return;

      const ws = new WebSocket(
        `${WS_URL}?ticket=${encodeURIComponent(ticket)}`,
      );

      ws.onopen = () => {
        reconnectDelayRef.current = INITIAL_RECONNECT_DELAY;
        // Fetch latest on connect/reconnect to catch missed changes
        queryClient.invalidateQueries({ queryKey: TODOS_QUERY_KEY });
      };

      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data.type === "sync") {
            queryClient.invalidateQueries({ queryKey: TODOS_QUERY_KEY });
            // While a list change of ours is in flight, a refetch could
            // land before it's saved and undo its optimistic update (a
            // hidden column flashing back). Its onSettled refetches anyway.
            if (!queryClient.isMutating({ mutationKey: LISTS_QUERY_KEY })) {
              queryClient.invalidateQueries({ queryKey: LISTS_QUERY_KEY });
            }
          }
        } catch (error) {
          Sentry.captureException(error, {
            tags: { area: "websocket", event: "parse-error" },
          });
        }
      };

      ws.onclose = () => {
        // A socket that's no longer current (closed by a cleanup, its close
        // event arriving after the next run's socket opened) mustn't clear
        // the live one or start another.
        if (wsRef.current !== ws) return;
        wsRef.current = null;
        scheduleReconnect();
      };

      ws.onerror = () => {
        // onclose will fire after onerror, handling reconnection
      };

      wsRef.current = ws;
    }

    connect();

    return () => {
      active = false;
      clearTimeout(reconnectTimerRef.current);
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [isSignedIn, getToken, queryClient]);

  return { notifyChanged };
}
