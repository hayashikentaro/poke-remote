# Configuration

This client supports local overrides for the eight built-in IDs. Additional custom IDs are excluded from the shared character picker.

Poke reads editable runtime settings from the app config directory.

On macOS, the directory is:

```sh
~/Library/Application Support/com.poke.hostclient/
```

The app creates default files in this directory when it starts. The data bundled inside the app is treated as a fallback.

Restart Poke after manually editing configuration files.

## App Settings

The main app settings file is:

```sh
~/Library/Application Support/com.poke.hostclient/config.json
```

Current schema:

```json
{
  "terminal": {
    "fontSize": 18
  }
}
```

`terminal.fontSize` controls the terminal font size in pixels.

Valid range:

- minimum: `10`
- maximum: `32`

While Poke is running, `Command + +` and `Command + -` also change this value and save it back to `config.json`.

## Characters

Character settings live under:

```sh
~/Library/Application Support/com.poke.hostclient/characters/
```

Each character uses one folder:

```text
characters/
  kiri/
    character.json
    icon_32x32.png
    idle_32x32_6f.png
    needs_you_32x32_8f.png
```

### character.json

`character.json` can define the character identity and colors:

```json
{
  "id": "kiri",
  "name": "Kiri",
  "primary": "#b36df2",
  "terminalBackground": "#201326"
}
```

Fields:

- `id`: stable character id. For built-in characters, the folder name is used even if this is omitted.
- `name`: display name shown on the tab and character picker.
- `primary`: main character accent color.
- `terminalBackground`: terminal and active tab background color.

Color values must be hex colors such as `#201326`.

For built-in character folders, fields can be omitted. Missing values fall back to the built-in defaults.

### Images

Poke looks for these image files in each character folder:

```text
icon_32x32.png
idle_32x32_6f.png
needs_you_32x32_8f.png
```

Expected format:

- PNG
- 32 x 32 px sprite source
- `idle_32x32_6f.png`: 6 animation frames
- `needs_you_32x32_8f.png`: 8 animation frames

For built-in characters, image files are optional. If an image is missing, Poke uses the bundled fallback image for that character.

## Shared character IDs

The picker uses Mugi, Rune, Kiku, Sora, Nagi, Yuzu, Haru and Kiri. The host
keeps a ninth compatibility ID, `void`, for previously saved workspaces. New
tabs pick an unused standard character at random. Adding a folder does not
extend this list. Local names, images and theme overrides stay on this Mac.
Only the ID assigned to a session is shared. The `_load_failed` folder is a
fallback for failed definitions, separate from the shared list.

## Connection settings

Use Command-comma to select the server. The last successful endpoint and
automatic connection choice are kept in the WebView profile. The local
host reads its password from its private installation. Hosts reached through
Tailscale need no password. `server/setup.sh` records the location of the local
host in `host-directory`, next to `config.json`. Do not put
credentials in `config.json` or `character.json`.

## Notes

- Do not edit files inside the installed app bundle for customization.
- Edit files under `~/Library/Application Support/com.poke.hostclient/`.
- Manual file edits require an app restart.
- Runtime font size changes through keyboard shortcuts are saved automatically.
