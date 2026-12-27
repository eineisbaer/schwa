// Run with: bun src/release.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(path, "utf8");
const app = JSON.parse(read("src-tauri/tauri.conf.json"));

assert.equal(app.productName, "Schwa");
assert.equal(app.mainBinaryName, "schwa");
// Recordings and permissions hang on this one.
assert.equal(app.identifier, "com.eineisbaer.transcriber2");
// A certificate only one Mac has would stop everyone else from building.
assert.equal(app.bundle.macOS.signingIdentity, "-");

const version = "1.0.0";
assert.equal(app.version, version);
assert.equal(JSON.parse(read("package.json")).version, version);
assert.match(
  read("src-tauri/Cargo.toml"),
  new RegExp(`^name = "handy"\\nversion = "${version}"$`, "m"),
);
assert.match(
  read("src-tauri/Cargo.lock"),
  new RegExp(`^name = "handy"\\nversion = "${version}"$`, "m"),
);

for (const page of ["index.html", "preview.html", "overlay-preview.html"])
  assert.match(read(page), /<title>Schwa\b/, page);

console.log("release: all assertions passed");
