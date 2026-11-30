import { useAuth } from "@clerk/tanstack-react-start";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";

/**
 * Empties the query cache when the signed-in account changes. Sign-out and
 * sign-in happen in the same page, and the cache's keys (`["todos"]`,
 * `["lists"]`, `["user", "me"]`) don't name an account, so without this the
 * next account sees the last one's board and profile until they refetch.
 * The first load (Clerk still loading, then the account the server rendered
 * for) keeps the cache: it already belongs to that account.
 * Rendered once, app-wide, inside ClerkProvider.
 */
export function AccountCacheReset() {
  const { userId } = useAuth();
  const queryClient = useQueryClient();
  // The last account Clerk named: `null` when signed out, `undefined` until
  // Clerk has loaded once.
  const lastUserId = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    if (userId === undefined) return;
    if (lastUserId.current !== undefined && lastUserId.current !== userId) {
      queryClient.clear();
    }
    lastUserId.current = userId;
  }, [userId, queryClient]);

  return null;
}
