import { createContext, useContext, useSyncExternalStore } from "react";

/** The epoch ms the server rendered the page at, from the root loader. */
const RenderedAtContext = createContext<number | null>(null);
export const RenderedAtProvider = RenderedAtContext.Provider;

const subscribe = () => () => {};

/**
 * The time to render dates from. On the server and while the browser
 * hydrates, it's the server's render time, so both draw the same markup. A
 * page the browser reuses from its cache on back/forward can be hours old:
 * rendered before midnight and hydrated after it, its "Wednesday" against the
 * browser's "Thursday" was a hydration error (Sentry WEB-7). React renders
 * again with the real time straight after hydrating, and a component that
 * mounts later gets the real time at once.
 */
export function useNow(): Date {
  const renderedAt = useContext(RenderedAtContext);
  const hydrating = useSyncExternalStore(
    subscribe,
    () => false,
    () => true,
  );
  return hydrating && renderedAt !== null ? new Date(renderedAt) : new Date();
}
