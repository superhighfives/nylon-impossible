/**
 * captureMacWindow's choice between the capture helper and screencapture,
 * and the lines its failures read as (#875), with fake `open` and
 * `screencapture` on PATH. The real helper needs the Mac mini's Screen
 * Recording grant, so it isn't here. The Mac VM's cases use a fake `tart`
 * that runs the "guest" command here.
 *
 *   bun run marketing:test
 */

import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach, test } from "node:test";
import {
  captureHelperPath,
  captureMacWindow,
  HELPER_NO_PERMISSION,
  helperError,
  prepareMac,
} from "./mac";

const dir = mkdtempSync(join(tmpdir(), "mac-capture-"));
const bin = join(dir, "bin");
const calls = join(dir, "calls");
const helper = join(dir, "NylonCapture.app");
const dest = join(dir, "shot.png");
mkdirSync(bin);

// `open -W -n -g <app> --args <window> <dest>`: does what FAKE_HELPER says.
writeFileSync(
  join(bin, "open"),
  `#!/bin/sh
echo "open $*" >> "${calls}"
while [ "$1" != --args ]; do shift; done
case "$FAKE_HELPER" in
  ok) echo png > "$3" ;;
  no-permission|no-window) echo "$FAKE_HELPER" > "$3.error" ;;
esac
`,
);
// `screencapture -x -o -l <window> <dest>`
writeFileSync(
  join(bin, "screencapture"),
  `#!/bin/sh
echo "screencapture $*" >> "${calls}"
if [ "$FAKE_SCREENCAPTURE" = fail ]; then echo "could not create image from window" >&2; exit 1; fi
[ "$FAKE_SCREENCAPTURE" = nothing ] && exit 0
eval "out=\\\${$#}"; echo png > "$out"
`,
);
// `tart exec [-i] <vm> <cmd>...`: runs <cmd> here; the VM's scale is FAKE_SCALE.
writeFileSync(
  join(bin, "tart"),
  `#!/bin/sh
echo "tart $*" >> "${calls}"
shift; [ "$1" = -i ] && shift; shift
[ "$1" = osascript ] && { echo "\${FAKE_SCALE:-2}"; exit 0; }
exec "$@"
`,
);
chmodSync(join(bin, "open"), 0o755);
chmodSync(join(bin, "screencapture"), 0o755);
chmodSync(join(bin, "tart"), 0o755);
const PATH = process.env.PATH;
process.env.PATH = `${bin}:${PATH}`;

beforeEach(() => {
  rmSync(calls, { force: true });
  rmSync(dest, { force: true });
  rmSync(helper, { recursive: true, force: true });
  delete process.env.FAKE_HELPER;
  delete process.env.FAKE_SCREENCAPTURE;
  delete process.env.FAKE_SCALE;
  delete process.env.NYLON_MAC_VM;
});
after(() => {
  process.env.PATH = PATH;
  rmSync(dir, { recursive: true, force: true });
});

const called = () => readFileSync(calls, "utf8").trim().split("\n");

test("with the helper installed, it captures through `open`, as its own process", () => {
  mkdirSync(helper);
  process.env.FAKE_HELPER = "ok";
  captureMacWindow("42", dest, helper);
  assert.deepEqual(called(), [`open -W -n -g ${helper} --args 42 ${dest}`]);
  assert.equal(readFileSync(dest, "utf8"), "png\n");
});

test("without it, screencapture takes the window, shadowless", () => {
  captureMacWindow("42", dest, helper);
  assert.deepEqual(called(), [`screencapture -x -o -l 42 ${dest}`]);
  assert.equal(readFileSync(dest, "utf8"), "png\n");
});

test("a helper without the permission fails with the one line, and leaves no report behind", () => {
  mkdirSync(helper);
  process.env.FAKE_HELPER = "no-permission";
  assert.throws(() => captureMacWindow("42", dest, helper), {
    message: HELPER_NO_PERMISSION,
  });
  assert.equal(existsSync(`${dest}.error`), false);
  assert.equal(existsSync(dest), false);
});

test("a helper that writes nothing fails rather than passing a missing image on", () => {
  mkdirSync(helper);
  process.env.FAKE_HELPER = "nothing";
  assert.throws(() => captureMacWindow("42", dest, helper), {
    message: "the capture helper wrote no image",
  });
});

test("screencapture without the permission says the helper is missing, and how to build it", () => {
  process.env.FAKE_SCREENCAPTURE = "fail";
  assert.throws(() => captureMacWindow("42", dest, helper), {
    message: `no capture helper at ${helper}, and screencapture has no Screen Recording permission: \`foreman.sh install\` builds the helper`,
  });
});

test("the helper's reports map to one line each", () => {
  assert.equal(
    helperError("7", "no-permission"),
    "the capture helper has no Screen Recording permission: System Settings → Privacy & Security → Screen & System Audio Recording",
  );
  assert.equal(
    helperError("7", "no-window"),
    "the capture helper found no window 7 on screen",
  );
  assert.equal(
    helperError("7", "SCStreamError 3"),
    "the capture helper failed: SCStreamError 3",
  );
});

test("the helper's path comes from foreman.sh, else the foreman's default", () => {
  assert.equal(
    captureHelperPath({ NYLON_CAPTURE_HELPER: "/x/H.app" }),
    "/x/H.app",
  );
  assert.match(captureHelperPath({}), /\/\.foreman\/bin\/NylonCapture\.app$/);
});

test("in the Mac VM, screencapture runs in the guest and the PNG comes back, helper or not", () => {
  mkdirSync(helper);
  mkdirSync("/tmp/nylon", { recursive: true });
  writeFileSync("/tmp/nylon/shot.png", "last shot\n");
  process.env.NYLON_MAC_VM = "vm";
  captureMacWindow("42", dest, helper);
  assert.deepEqual(called(), [
    'tart exec vm sh -c rm -f "$2" && screencapture -x -o -l "$1" "$2" sh 42 /tmp/nylon/shot.png',
    "screencapture -x -o -l 42 /tmp/nylon/shot.png",
    "tart exec vm cat /tmp/nylon/shot.png",
  ]);
  assert.equal(readFileSync(dest, "utf8"), "png\n");
  rmSync("/tmp/nylon/shot.png", { force: true });
});

test("in the Mac VM, a capture that writes nothing fails, and never passes the last shot off as this one", () => {
  mkdirSync("/tmp/nylon", { recursive: true });
  writeFileSync("/tmp/nylon/shot.png", "last shot\n");
  process.env.NYLON_MAC_VM = "vm";
  process.env.FAKE_SCREENCAPTURE = "nothing";
  assert.throws(() => captureMacWindow("42", dest, helper), {
    message: /^screencapture in the Mac VM failed: /,
  });
  assert.equal(existsSync(dest), false);
});

test("a Mac VM at 1× stops the Mac shots before anything is built or copied, and says why", () => {
  process.env.NYLON_MAC_VM = "vm";
  process.env.FAKE_SCALE = "1";
  assert.throws(() => prepareMac(join(dir, "Nylon.app"), dir), {
    message:
      /^the Mac VM vm is at 1×, not 2×: start it with the patched Tart and TART_DISPLAY_PPI=220/,
  });
  assert.equal(called().length, 1);
});
