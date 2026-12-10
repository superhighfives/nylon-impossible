import { takesServerCopy } from "@nylon-impossible/shared/sync-merge";
import fixtures from "@nylon-impossible/shared/sync-merge-fixtures.json";
import { describe, expect, it } from "vitest";

// The same file the iPhone's SyncMergeTests loads, so both keep the same copy.
describe("takesServerCopy", () => {
  for (const fixture of fixtures.cases) {
    it(fixture.name, () => {
      expect(
        takesServerCopy(
          {
            updatedAt: new Date(fixture.local.updatedAt),
            synced: fixture.local.synced,
          },
          { updatedAt: new Date(fixture.remote) },
        ),
      ).toBe(fixture.takes);
    });
  }
});
