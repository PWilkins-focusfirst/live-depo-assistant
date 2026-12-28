#!/usr/bin/env node
/**
 * Builds Live Deposition Assistant.app on this Mac and puts it in Applications.
 *
 * Building it here, rather than downloading it, means macOS opens it without an Apple
 * developer certificate. A signed installer for clients comes in Phase 3 (SPEC §6).
 *
 * `--build-only` stops after building, which also works on Linux for checking the bundle.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { packager } from "@electron/packager";

const NAME = "Live Deposition Assistant";
const BUNDLE_ID = "ai.focusfirst.live-depo-assistant";
const buildOnly = process.argv.includes("--build-only");
const root = fileURLToPath(new URL("..", import.meta.url));
const target = join("/Applications", `${NAME}.app`);
const run = (cmd, ...args) => execFileSync(cmd, args, { stdio: ["ignore", "ignore", "inherit"] });

if (!buildOnly) {
  if (process.platform !== "darwin") throw new Error("The app installs on a Mac only.");
  if (spawnSync("pgrep", ["-f", `${target}/Contents/MacOS/`]).status === 0) {
    console.error(`${NAME} is open. Close it, then run this again.`);
    process.exit(1);
  }
}

console.log("Building the app. The first time takes a few minutes…");
const [out] = await packager({
  dir: root,
  out: join(tmpdir(), "live-depo-assistant-build"),
  overwrite: true,
  quiet: true,
  name: NAME,
  platform: "darwin",
  arch: process.arch,
  appBundleId: BUNDLE_ID,
  appCategoryType: "public.app-category.business",
  icon: join(root, "assets", "icon.icns"),
  extendInfo: {
    NSMicrophoneUsageDescription:
      "Live Deposition Assistant listens to your microphone and the deposition app to show a live transcript.",
  },
  // Only the compiled app and its one runtime dependency go in the bundle.
  ignore: (p) => p !== "" && !/^\/(package\.json$|dist($|\/src)|node_modules($|\/(?!\.)))/.test(p),
});
const built = join(out, `${NAME}.app`);
if (buildOnly) {
  console.log(built);
  process.exit(0);
}

// Apple silicon only runs signed apps. "-" is a local signature that needs no Apple account.
run("codesign", "--force", "--deep", "--sign", "-", built);
run("codesign", "--verify", "--deep", built);
if (existsSync(target)) rmSync(target, { recursive: true });
run("ditto", built, target);
rmSync(out, { recursive: true, force: true });
// macOS ties the microphone permission to the exact build, so clear the old answer and let it ask again.
spawnSync("tccutil", ["reset", "Microphone", BUNDLE_ID], { stdio: "ignore" });
console.log(`\nDone. ${NAME} is in your Applications folder. Opening it now.`);
run("open", target);
