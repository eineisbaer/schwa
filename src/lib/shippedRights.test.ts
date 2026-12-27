// What the shipped window may load and do: `bun src/lib/shippedRights.test.ts`.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "../..");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const json = (path: string) => JSON.parse(read(path));

/** The code that ships in the windows: no tests, no made-up data. */
const sources = readdirSync(join(root, "src"), {
  recursive: true,
  encoding: "utf8",
})
  .filter((path) => /\.tsx?$/.test(path) && !/\.test\.ts$|^dev\//.test(path))
  .filter((path) => path !== "bindings.ts");
const code = sources.map((path) => read(join("src", path))).join("\n");

// The policy.
const { security } = json("src-tauri/tauri.conf.json").app;
const windows = json("src-tauri/tauri.windows.conf.json").app.security;
const directives = (policy: string) =>
  Object.fromEntries(
    policy.split(";").map((part) => {
      const [name, ...values] = part.trim().split(/\s+/);
      return [name, values.join(" ")];
    }),
  );
const shipped = {
  "default-src": "'none'",
  "script-src": "'self'",
  // react-select adds its styles as elements while it runs.
  "style-src": "'self' 'unsafe-inline'",
  "font-src": "'self'",
  "img-src": "'self'",
  "media-src": "recording:",
  "connect-src": "ipc:",
  "object-src": "'none'",
  "frame-src": "'none'",
  "base-uri": "'none'",
  "form-action": "'none'",
};
assert.deepEqual(directives(security.csp), shipped);
// Windows reaches the app's own schemes under these names.
assert.deepEqual(directives(windows.csp), {
  ...shipped,
  "media-src": "recording: http://recording.localhost",
  "connect-src": "ipc: http://ipc.localhost",
});
// The overlay page has a style element; a nonce for it would switch
// 'unsafe-inline' off.
assert.deepEqual(security.dangerousDisableAssetCspModification, ["style-src"]);
assert.equal(security.freezePrototype, true);
// The dev server reloads by websocket and starts with a script in the page.
const dev = directives(security.devCsp);
assert.equal(dev["script-src"], "'self' 'unsafe-inline'");
assert.match(dev["connect-src"], /ws:\/\/localhost:1420/);
assert.doesNotMatch(security.devCsp, /unsafe-eval|https:|\*/);

// The permissions: each has a caller in the window, and each caller has one.
const callers: Record<string, RegExp> = {
  "core:event:allow-listen": /\blisten(<[^>]*>)?\(/,
  "core:event:allow-unlisten": /\blisten(<[^>]*>)?\(/,
  "core:app:allow-version": /\bgetVersion\(/,
  "core:path:allow-resolve-directory": /\bdesktopDir\(/,
  "core:path:allow-join": /\bjoin\b[^\n]*"@tauri-apps\/api\/path"/,
  "dialog:allow-ask": /\bask\b[^\n]*"@tauri-apps\/plugin-dialog"/,
  "dialog:allow-open": /\bopen\b[^\n]*"@tauri-apps\/plugin-dialog"/,
  "log:allow-log": /plugin:log\|log/,
  "macos-permissions:allow-check-accessibility-permission":
    /\bcheckAccessibilityPermission\(/,
  "macos-permissions:allow-check-microphone-permission":
    /\bcheckMicrophonePermission\(/,
  "macos-permissions:allow-request-accessibility-permission":
    /\brequestAccessibilityPermission\(/,
  "macos-permissions:allow-request-microphone-permission":
    /\brequestMicrophonePermission\(/,
  "opener:allow-open-url": /\bopenUrl\(/,
  "opener:allow-reveal-item-in-dir": /\brevealItemInDir\(/,
  "process:allow-exit": /\bexit\(0\)/,
  "process:allow-restart": /\brelaunch\(\)/,
};

type Permission = string | { identifier: string; allow: { url: string }[] };
const capabilities = readdirSync(join(root, "src-tauri/capabilities")).map(
  (name) => json(`src-tauri/capabilities/${name}`),
);
const granted = (window: string): Permission[] =>
  capabilities
    .filter((capability) => capability.windows.includes(window))
    .flatMap((capability) => capability.permissions);
const id = (permission: Permission) =>
  typeof permission === "string" ? permission : permission.identifier;

assert.deepEqual(granted("main").map(id).sort(), Object.keys(callers).sort());
for (const [permission, call] of Object.entries(callers)) {
  assert.match(code, call, `nothing calls ${permission}`);
}
// The overlay only hears what it is told.
assert.deepEqual(granted("recording_overlay").map(id).sort(), [
  "core:event:allow-listen",
  "core:event:allow-unlisten",
]);

// Web pages only: no mail, phone or file addresses.
const opener = granted("main").find(
  (permission) => id(permission) === "opener:allow-open-url",
);
assert.deepEqual(typeof opener === "object" && opener.allow, [
  { url: "http://*" },
  { url: "https://*" },
]);

// No plugin is installed for the window without being used there, and the
// app cannot update itself.
const { dependencies } = json("package.json");
for (const name of Object.keys(dependencies)) {
  if (!/tauri.*plugin/.test(name)) continue;
  assert.ok(code.includes(`"${name}"`), `nothing imports ${name}`);
}
const manifests =
  read("package.json") +
  read("src-tauri/Cargo.toml") +
  read("src-tauri/src/lib.rs") +
  read("src-tauri/tauri.conf.json");
assert.doesNotMatch(manifests, /tauri[-_]plugin[-_]updater|"updater"/);
assert.equal(
  json("src-tauri/tauri.conf.json").bundle.createUpdaterArtifacts,
  false,
);

console.log("shipped rights: ok");
