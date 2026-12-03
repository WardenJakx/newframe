# Newframe for iPhone

Pays people in dollars, euros, bitcoin, ether and gold from accounts moved from the desktop app (Settings, Move to
phone). Expo 58, React Native 0.88, expo-router. Design values come only from `packages/ui` tokens (`src/ui/theme.ts`);
lint refuses literal colours and sizes, imports from other apps, and Keychain access outside `src/keys/`.

## Builds

Each build embeds its JavaScript bundle. The native project (`ios/`, not committed) is regenerated when
`app.config.ts`, `package.json` or the build kind changes.

| Command (from this folder)     | What                                                             | Identity                                         |
| ------------------------------ | ---------------------------------------------------------------- | ------------------------------------------------ |
| `bun run build:simulator`      | Harness build for the iOS Simulator                              | `sh.newframe.mobile.harness`, "Newframe Harness" |
| `bun run build:device-harness` | Harness build for a connected iPhone (the phone run)             | same                                             |
| `bun run build:device`         | Release build: live Flash, public network nodes, no harness seam | `sh.newframe.mobile`, team ZTPJ98SJ2Z            |

Harness builds read launch arguments (`-rpcUrl`, `-flashUrl`, `-scan`). A release bundle that still carries the
harness seam fails `build:device`.

Install the release build on a connected iPhone:

```sh
bun run build:device
xcrun devicectl device install app --device <iPhone UDID> build/device/Build/Products/Release-iphoneos/Newframe.app
```

## Tests

- `bun run test`: the Keychain options, the theme reads tokens, the payload checks and the floor.
- `bun run visual:harness:mobile -- --device <udid>` (repo root): builds, reinstalls and drives the app with
  `agent-device` against the desktop harness's Anvil, contracts and local Flash stand-in. Screenshots, accessibility
  snapshots and `summary.json` go to `NEWFRAME_HARNESS_OUTPUT_DIR` or a temporary folder. `--no-build` reuses the
  last build; `--stage <name>` (repeatable) runs some stages, always starting with `import` on a fresh install.

### The phone run (a person present)

`bun run visual:harness:mobile -- --device <iPhone UDID>` with the iPhone unlocked on its cable. The services bind to
the Mac's end of the cable's own network (an `fd…::2` address on a `utun` interface), which the phone reaches with no
local-network prompt; pass `--host <address>` if more than one is found. Import shows the moving code on this Mac's
screen for the phone's camera. Each Pay waits for the owner's face; in `face-id-refused` the owner refuses the sheet.
Once per computer: `sudo DevToolsSecurity -enable`; iOS asks for the passcode before the first UI test.
