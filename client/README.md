# Poke Client

[Poke Remote](../README.md) · [Configuration](docs/configuration.md) · [Development](../docs/development.md)

Install the [host](../README.md#導入) first. Run the commands below in `client/`.

<img src="src-tauri/icons/icon.png" alt="Poke icon" width="128" height="128" />

Poke Client is a macOS terminal for people who run multiple AI agent CLIs and shell sessions in parallel.

Each terminal tab has a character and color. The goal is not decoration for its own sake: the character gives each session a recognizable face, and the color gives the terminal a quick visual identity. Together they make it easier to tell sessions apart, avoid selecting the wrong tab, and keep track of concurrent agent work.

Poke also lightly shows when a background session may need you. If a non-active terminal goes quiet, its character changes state so you can notice it without reading every terminal buffer. In other words, Poke helps you know when to poke a session.

![Poke screenshot](docs/images/poke-screenshot.png)

## Concept

AI agent CLI work often means running several long-lived terminal sessions at once: one agent edits code, another runs tests, another investigates logs, and a normal shell stays nearby. Plain terminal tabs can make those sessions feel interchangeable, which increases cognitive load and makes tab selection mistakes easy.

Poke treats each terminal session as something you can recognize at a glance:

- Characters help identify sessions faster than text-only tab titles.
- Per-character colors make terminal backgrounds visually distinct.
- Attention state gives a small visual signal when a background session may need input.
- Terminal links make URLs and local file paths clickable without changing shell output.
- Real PTY-backed tabs keep the app usable as a normal terminal, not a wrapper around agent-specific features.

The product direction is to support human attention around AI agent CLI workflows while staying a normal terminal.

## Connection

At first launch, choose a host and click CONNECT. Use **Poke Client → 接続設定…**
(Command-comma) to change connections. The last successful profile is remembered
locally. Enable automatic connection to skip this screen on subsequent launches.

- **localhost** uses the host installed on this Mac. `server/setup.sh` records its
  location, so the repository can live in any folder. Traffic stays on
  `http://127.0.0.1:8845` and works without a network. If the host is not running,
  the client starts it through the per-user launchd label `local.poke.pwa`, and
  stops it again when the app quits. This disconnects every device using that
  host. A host that was already running is left alone. After a force quit, stop a
  leftover job with `launchctl remove local.poke.pwa`.
- **Remote** accepts the host's `ts.net` name and port (443 by default). Sign in
  to Tailscale on this Mac with the host's account first; see
  [remote access](../docs/remote-access.md). No password is needed: the host
  trusts the Tailscale account. Remote connections never launch a local job,
  preview Mac files, or stage file drops.

The local password is read by Rust from the host installation. Connection settings
contain no password.

Each tab attaches to a named tmux session through a WebSocket. The host owns tab order,
open tabs and character assignments. Selecting a different character preserves the
shell. Changes on other devices arrive on the next two-second poll. A conflicting
save reloads the host version. Confirming a tab close ends its tmux session on all clients. The last tab reconnects to a fresh shell. Closing the window stops a host launched by this client and preserves tmux sessions.
Input during an outage is discarded. Font size and active tab are local.


## Features

- Shared tmux sessions backed by the Poke PWA host
- Multiple terminal tabs, each with its own PTY session
- Character-based tab identity for recognizing sessions at a glance
- Per-character terminal colors to reduce session confusion
- Lightweight attention state for quiet background sessions
- Character picker and external character customization
- Drag-and-drop tab reordering
- Clickable web links. Local mode also supports localhost URLs, `file://` URLs, absolute paths, and `~/` paths
- Local mode supports file drops and hover previews for images, text files and directories under your home directory
- Runtime terminal font size changes with `Command + +` and `Command + -`

Poke does not currently implement AI itself. It is meant to help humans operate AI agent CLIs and normal shells more safely in parallel. Connection preferences are available with Command-comma. Notifications and a command palette are not implemented.

## Requirements

- Node.js 20.19+ or 22.12+
- Rust and Cargo
- macOS, Xcode command line tools and a configured Poke host

On macOS, verify the required tools first:

```sh
node --version
npm --version
cargo --version
rustc --version
xcode-select -p
```

If `cargo` or `rustc` is missing, install Rust:

```sh
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
```

After installation, restart the terminal or load Cargo into the current shell:

```sh
source "$HOME/.cargo/env"
```

If `xcode-select -p` fails on macOS, install Apple's command line tools:

```sh
xcode-select --install
```

## ビルド

Build the Mac app for this machine:

```sh
npm ci
npm run tauri build -- --bundles app
```

The app is created in `src-tauri/target/release/bundle/macos/`. An app built on
your own Mac opens without the warning shown for downloaded copies.

## Run in development

```sh
npm run tauri dev
```

This launches the Tauri desktop app and starts the frontend dev server that the app loads internally.

If this fails with `failed to run 'cargo metadata'`, Cargo is not installed or is not on `PATH`. Run `cargo --version`; if it fails, install Rust using the command above.

## Verify Terminal Behavior

Use the Tauri app for terminal testing:

```sh
npm run tauri dev
```

In the app window, verify:

- A shell prompt appears.
- Typed commands are echoed.
- Command output appears in the terminal.
- The `+` button opens another terminal tab.
- Switching tabs preserves each terminal buffer.
- Confirming a tab close ends its shell on both devices.
- Tabs show character sprites.
- Clicking a character opens the character picker.
- A non-active tab switches to the `needs_you` sprite after 5 seconds without output.
- Activating a `needs_you` tab resets it to the idle sprite.
- In localhost mode, terminal output links open for `https://example.com`, `localhost:1420`, `file:///Users/...`, absolute paths, and `~/...` paths.
- In localhost mode, hovering local file links shows a preview for text files, images, and directories.
- Resizing the window keeps the terminal usable.
- Reopening the app restores the host tabs and reattaches to their shells.

Do not verify PTY behavior by opening the Vite dev server directly in a browser. Browser-only mode does not provide Tauri commands or events, so the Rust host client cannot run there.

## Configuration

Poke creates editable runtime settings under:

```sh
~/Library/Application Support/com.poke.hostclient/
```

See [Configuration](docs/configuration.md) for how to edit terminal settings, character names, character colors, and character images.
