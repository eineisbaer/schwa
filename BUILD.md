# Building Schwa

For a Mac with an Apple chip. Schwa is built on [Handy](https://github.com/cjpais/Handy), which
also builds for other systems; this fork is only tried on the Mac.

## You need

- Xcode (the full app; with only the Command Line Tools the build works, but Apple
  Intelligence is left out)
- [Rust](https://rustup.rs/). `rust-toolchain.toml` picks the version.
- [Bun](https://bun.sh/)
- CMake: `brew install cmake`

## Once after cloning

```bash
bun install
```

## Run while developing

```bash
bun run tauri dev
```

The interface alone, with made-up data: `bun run dev`, then open
`http://localhost:1420/preview.html`.

## Build the app

```bash
bun run tauri build --no-bundle
bun run tauri bundle --bundles app
open src-tauri/target/release/bundle/macos/Schwa.app
```

The first line compiles and takes several minutes, the second only packs and signs.

The icon is drawn in `src-tauri/icons/Schwa.icon` (Icon Composer) and packed by hand into
`src-tauri/icons/Assets.car`, so that building needs no Xcode 26. After a change:

```bash
mkdir -p /tmp/schwa-icon && cp -R src-tauri/icons/Schwa.icon /tmp/schwa-icon/Icon.icon
xcrun actool /tmp/schwa-icon/Icon.icon --compile /tmp/schwa-icon --app-icon Icon \
  --include-all-app-icons --platform macosx --target-device mac \
  --minimum-deployment-target 26.0 --output-partial-info-plist /tmp/schwa-icon/icon.plist
cp /tmp/schwa-icon/Assets.car src-tauri/icons/
```

## Signing

By default the app is signed ad hoc, which needs no certificate. macOS then sees every new
build as a different app: Accessibility may still look allowed in System Settings although
the new build no longer has it. To clear that one entry and allow it again:

```bash
tccutil reset Accessibility com.eineisbaer.transcriber2
```

With a code signing certificate of your own in the keychain, permissions survive a rebuild.
Name it when packing:

```bash
APPLE_SIGNING_IDENTITY="Your certificate name" bun run tauri bundle --bundles app
```

## Checks

```bash
bun x tsc --noEmit
bun run lint
bun x prettier --check .
bun run check:translations
bun run check:color-fallbacks
cd src-tauri && cargo fmt -- --check && cargo test --locked --lib
```

Frontend tests run one file at a time, for example `bun src/reader/search.test.ts`.
