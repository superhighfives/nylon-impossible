import { afterEach, describe, expect, it, vi } from "vitest";
import { apiFetch } from "../api-fetch";
import { API_URL } from "../config";
import { ApiError, messageFromError } from "../toast";

const signedIn = async () => "session-jwt";

function respondWith(response: Response) {
  const fetchMock = vi.fn().mockResolvedValue(response);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("apiFetch", () => {
  it("sends nothing without a session token", async () => {
    const fetchMock = respondWith(new Response("{}"));
    await expect(
      apiFetch(async () => null, "/todos/smart", {
        method: "POST",
        body: { text: "Milk" },
      }),
    ).rejects.toThrow("Not authenticated");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends the token, and the body as JSON", async () => {
    const fetchMock = respondWith(new Response("{}"));
    await apiFetch(signedIn, "/todos/t1/urls", {
      method: "POST",
      body: { url: "https://example.com" },
    });
    expect(fetchMock).toHaveBeenCalledWith(`${API_URL}/todos/t1/urls`, {
      method: "POST",
      headers: {
        Authorization: "Bearer session-jwt",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ url: "https://example.com" }),
    });
  });

  it("defaults to a GET with no body or content type", async () => {
    const fetchMock = respondWith(new Response("{}"));
    await apiFetch(signedIn, "/users/me");
    expect(fetchMock).toHaveBeenCalledWith(`${API_URL}/users/me`, {
      method: "GET",
      headers: { Authorization: "Bearer session-jwt" },
    });
  });

  it("returns the response when it's ok", async () => {
    respondWith(new Response(JSON.stringify({ theme: "dark" })));
    const response = await apiFetch(signedIn, "/users/me");
    expect(await response.json()).toEqual({ theme: "dark" });
  });

  it("throws the given failure message", async () => {
    respondWith(
      new Response(JSON.stringify({ error: "Nope", code: "internal" }), {
        status: 500,
      }),
    );
    const err = await apiFetch(signedIn, "/users/me", {
      method: "PATCH",
      body: { theme: "dark" },
      failure: "Failed to update user",
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(ApiError);
    expect((err as Error).message).toBe("Failed to update user");
  });

  it("without a failure message, throws the API's envelope", async () => {
    respondWith(
      new Response(
        JSON.stringify({
          error: "That doesn't look like a link.",
          code: "invalid_url",
        }),
        { status: 400 },
      ),
    );
    const err = await apiFetch(signedIn, "/todos/t1/urls", {
      method: "POST",
      body: { url: "nope" },
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ code: "invalid_url", status: 400 });
    expect(messageFromError(err, "Couldn’t add the link")).toBe(
      "That doesn't look like a link.",
    );
  });

  it("keeps the rate-limit message for the toast", async () => {
    respondWith(
      new Response(
        JSON.stringify({
          error: "Too many requests. Try again in a minute.",
          code: "rate_limited",
        }),
        { status: 429 },
      ),
    );
    const err = await apiFetch(signedIn, "/todos/smart", {
      method: "POST",
      body: { text: "Milk" },
    }).catch((e: unknown) => e);
    expect(messageFromError(err, "Couldn’t add the todo")).toBe(
      "Too many requests. Try again in a minute.",
    );
  });

  it("a failure the API didn't explain toasts the action's sentence", async () => {
    respondWith(new Response("oops", { status: 502 }));
    const err = await apiFetch(signedIn, "/todos/t1/process", {
      method: "POST",
    }).catch((e: unknown) => e);
    expect(err).toMatchObject({ message: "Request failed (502)", status: 502 });
    expect(messageFromError(err, "Couldn’t retry the link")).toBe(
      "Couldn’t retry the link",
    );
  });
});
