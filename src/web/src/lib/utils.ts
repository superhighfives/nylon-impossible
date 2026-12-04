import { env } from "cloudflare:workers";
import { verifyListOwnership } from "@nylon-impossible/shared/queries";
import * as Sentry from "@sentry/cloudflare";
import { Effect, Exit, Schedule } from "effect";
import type { User } from "./auth";
import { AuthService, AuthServiceLive, ensureUserExists } from "./auth";
import { type DbClient, getDbClient } from "./db";
import {
  DatabaseError,
  RateLimitedError,
  type UnauthorizedError,
  type UserNotFoundError,
  ValidationError,
} from "./errors";
import { causeToClientError } from "./server-errors";

/**
 * The layer server functions run with: it provides AuthService
 */
export const AppLayer = AuthServiceLive;

/**
 * Run a query (or anything that returns a promise), turning a rejection into
 * a `DatabaseError` tagged with `operation`, which is what Sentry records.
 *
 * @example
 * ```ts
 * const rows = yield* dbTry("getTodos", () => db.select().from(todos));
 * ```
 */
export const dbTry = <A>(operation: string, run: () => PromiseLike<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => new DatabaseError({ operation, cause }),
  });

/**
 * A client-supplied listId only ever passes a UUID-format check at the
 * request boundary, so check it's one of this user's lists before writing
 * it. Resolves with the list's id.
 */
export const requireOwnedListId = (
  db: DbClient,
  userId: string,
  listId: string,
): Effect.Effect<string, DatabaseError | ValidationError> =>
  Effect.gen(function* () {
    const ownedListId = yield* dbTry("verifyListOwnership", () =>
      verifyListOwnership(db, userId, listId),
    );
    if (!ownedListId) {
      return yield* new ValidationError({
        errors: [
          {
            path: "listId",
            message: "listId must reference one of your own lists",
          },
        ],
      });
    }
    return ownedListId;
  });

/**
 * Tries `ensureUserExists` gets before a request fails. It's the first query
 * of every server function and a write, so it goes to the D1 primary, and a
 * transient "Network connection lost" there would otherwise fail a request
 * that would have worked: the row almost always exists already, and the
 * inserts are idempotent. One thing a retry can't redo: demo seeding is gated
 * on the user insert having created the row, so if that attempt drops after
 * the insert, a non-production demo account comes up without its demo todos.
 */
export const ENSURE_USER_ATTEMPTS = 3;

/**
 * Wrapper that combines authentication + database + user creation
 *
 * This is the Effect equivalent of the original `withAuthenticatedUser`.
 * Use this in all server functions to ensure consistent auth pattern.
 *
 * @example
 * ```ts
 * const program = withAuthenticatedUser((user, db) =>
 *   dbTry("getTodos", () =>
 *     db.select().from(todos).where(eq(todos.userId, user.id)),
 *   )
 * );
 *
 * // Run with error handling
 * const result = await Effect.runPromise(
 *   program.pipe(
 *     Effect.provide(AppLayer),
 *     Effect.catchAll(handleError)
 *   )
 * );
 * ```
 */
export const withAuthenticatedUser = <A, E>(
  callback: (user: User, db: DbClient) => Effect.Effect<A, E>,
): Effect.Effect<
  A,
  E | DatabaseError | RateLimitedError | UnauthorizedError | UserNotFoundError,
  AuthService
> =>
  Effect.gen(function* () {
    // Get authenticated user from AuthService
    const authService = yield* AuthService;
    const user = yield* authService.getUser;

    // Per-user rate limit, before the first D1 write (ensureUserExists). It's
    // a guard, not auth, so if the binding itself fails the request goes
    // through (and the failure goes to Sentry) instead of failing.
    const success = yield* Effect.promise(() =>
      env.USER_RATE_LIMIT.limit({ key: user.id }).then(
        (outcome) => outcome.success,
        (error) => {
          Sentry.captureException(error, { tags: { area: "user-rate-limit" } });
          return true;
        },
      ),
    );
    if (!success) {
      return yield* new RateLimitedError({ userId: user.id });
    }

    // Get database client for this request
    const db = yield* Effect.try({
      try: () => getDbClient(env.DB),
      catch: (error) =>
        new DatabaseError({
          operation: "getClient",
          cause: error,
        }),
    });

    // Ensure user exists in database, retrying transient D1 errors. Only the
    // final failure reaches Sentry, so warn about the ones a later attempt
    // may recover from, or a blip on every request would look healthy.
    let attempt = 0;
    yield* dbTry("ensureUserExists", () =>
      ensureUserExists(db, user.id, user.email),
    ).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          attempt++;
          if (attempt < ENSURE_USER_ATTEMPTS) {
            console.warn(
              `ensureUserExists attempt ${attempt} of ${ENSURE_USER_ATTEMPTS} failed, retrying`,
              error.cause,
            );
          }
        }),
      ),
      Effect.retry({
        times: ENSURE_USER_ATTEMPTS - 1,
        schedule: Schedule.exponential("50 millis"),
      }),
    );

    // Execute callback with user and db
    return yield* callback(user, db);
  });

/**
 * Convert an Effect program to a Promise for use in server functions.
 *
 * Runs the effect with AppLayer and, on failure, throws a `ServerFnError`
 * (see ./server-errors) carrying a real message. Throwing the Error directly
 * (rather than letting
 * `Effect.runPromise` reject with a FiberFailure wrapping a messageless
 * `Response`) is what lets TanStack Start serialize a useful message to the
 * client instead of `Error: No error message`.
 *
 * @example
 * ```ts
 * export const getTodos = createServerFn({ method: "GET" }).handler(async () => {
 *   return runEffect(
 *     withAuthenticatedUser((user, db) => ...)
 *   );
 * });
 * ```
 */
export const runEffect = async <A, E>(
  effect: Effect.Effect<A, E, AuthService>,
): Promise<A> => {
  const exit = await Effect.runPromiseExit(
    effect.pipe(Effect.provide(AppLayer)),
  );
  if (Exit.isSuccess(exit)) return exit.value;
  throw causeToClientError(exit.cause);
};
