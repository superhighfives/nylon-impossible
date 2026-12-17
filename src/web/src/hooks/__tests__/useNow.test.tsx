import { act, render, screen } from "@testing-library/react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { columnSubline } from "@/components/phone/model";
import { RenderedAtProvider, useNow } from "../useNow";

const TZ = "America/Los_Angeles";
// 23:59 on Wednesday the 16th in Los Angeles, and 00:05 on Thursday.
const BEFORE_MIDNIGHT = new Date("2026-12-17T07:59:00Z");
const AFTER_MIDNIGHT = new Date("2026-12-17T08:05:00Z");

function Today() {
  return <p>{columnSubline("today", useNow(), TZ)}</p>;
}

/**
 * Renders on the "server" before midnight, then hydrates that HTML after
 * midnight, as a page the browser reuses from its cache on back/forward
 * does (Sentry WEB-7). Returns the hydration errors React reported.
 */
async function hydrateAfterMidnight(renderedAt: number | null) {
  vi.setSystemTime(BEFORE_MIDNIGHT);
  const tree = (
    <RenderedAtProvider value={renderedAt}>
      <Today />
    </RenderedAtProvider>
  );
  const container = document.createElement("div");
  container.innerHTML = renderToString(tree);
  document.body.appendChild(container);

  vi.setSystemTime(AFTER_MIDNIGHT);
  const errors: unknown[] = [];
  await act(async () => {
    hydrateRoot(container, tree, {
      onRecoverableError: (error) => errors.push(error),
    });
  });
  return { container, errors };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
});

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = "";
});

describe("useNow", () => {
  it("hydrates a page rendered before midnight, then shows the new day", async () => {
    const { container, errors } = await hydrateAfterMidnight(
      BEFORE_MIDNIGHT.getTime(),
    );
    expect(errors).toEqual([]);
    expect(container.textContent).toBe("Thursday, December 17");
  });

  it("can't match the server's markup without the render time", async () => {
    // The control: what every date did before useNow.
    const { errors } = await hydrateAfterMidnight(null);
    expect(errors).not.toEqual([]);
  });

  it("gives the real time to a component that mounts after hydration", () => {
    vi.setSystemTime(AFTER_MIDNIGHT);
    render(
      <RenderedAtProvider value={BEFORE_MIDNIGHT.getTime()}>
        <Today />
      </RenderedAtProvider>,
    );
    expect(screen.getByText("Thursday, December 17")).toBeInTheDocument();
  });
});
