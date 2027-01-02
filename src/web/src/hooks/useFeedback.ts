import { useAuth } from "@clerk/tanstack-react-start";
import { useMutation } from "@tanstack/react-query";
import { apiFetch, type GetToken } from "@/lib/api-fetch";
import type { FeedbackRequest, FeedbackResponse } from "@/lib/feedback";

async function sendFeedback(
  body: FeedbackRequest,
  getToken: GetToken,
): Promise<FeedbackResponse> {
  const response = await apiFetch(getToken, "/feedback", {
    method: "POST",
    body,
  });
  return response.json();
}

/** `POST /feedback`: file an issue in the private inbox. Admins only. */
export function useSendFeedback() {
  const { getToken } = useAuth();
  return useMutation({
    mutationFn: (body: FeedbackRequest) => sendFeedback(body, getToken),
  });
}
