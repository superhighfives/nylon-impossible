import { vi } from "vitest";

export const verifyToken = vi.fn().mockResolvedValue({ sub: "user_test_123" });

// A stable mock fn so tests can configure the user Clerk returns. Reset + set
// per test as needed.
export const mockGetUser = vi.fn().mockResolvedValue({
  emailAddresses: [{ emailAddress: "test@example.com" }],
});

export const createClerkClient = vi.fn(() => ({
  users: {
    getUser: mockGetUser,
  },
}));
