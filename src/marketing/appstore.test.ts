/**
 * appstore.ts: its headlines cover every shot the capture takes, and a
 * missing capture leaves no images behind.
 */

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { compose, missingCopy } from "./appstore";

test("every iPhone and Mac shot in manifest.json has a headline", () => {
  assert.deepEqual(missingCopy(), []);
});

test("a missing capture fails and leaves no partial set", async () => {
  const dir = mkdtempSync(join(tmpdir(), "appstore-"));
  try {
    const out = join(dir, "out");
    await assert.rejects(compose(join(dir, "no-captures"), out));
    assert.equal(existsSync(out), false);
    assert.equal(existsSync(`${out}.partial`), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
