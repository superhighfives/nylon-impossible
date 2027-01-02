import { API_URL } from "@/lib/config";
import { apiErrorFrom } from "@/lib/toast";

export type GetToken = () => Promise<string | null>;

export interface ApiFetchOptions {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  /** Sent as JSON. */
  body?: unknown;
  /**
   * The message to throw when the response isn't ok. Without it, the error
   * is the API's own envelope (`apiErrorFrom`), so a toast can show an
   * `invalid_url` or rate-limit message.
   */
  failure?: string;
}

/**
 * A signed-in request to the API. Sends nothing without a session token, so
 * there's never a `Bearer null`.
 */
export async function apiFetch(
  getToken: GetToken,
  path: string,
  { method = "GET", body, failure }: ApiFetchOptions = {},
): Promise<Response> {
  const token = await getToken();
  if (!token) throw new Error("Not authenticated");
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(`${API_URL}${path}`, {
    method,
    headers,
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  if (!response.ok) {
    throw failure ? new Error(failure) : await apiErrorFrom(response);
  }
  return response;
}
