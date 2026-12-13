# Newframe for iPhone

Pays people in dollars, euros, bitcoin, ether, gold and twelve local currencies (pounds, francs, pesos and more; a
token per network in `src/currencies.ts`, all on Base, some on Ethereum; harness builds offer only the five Anvil has)
from accounts moved from the desktop app (Settings, Move to phone). Expo 58, React Native 0.88, expo-router. Design
values come only from `packages/ui` tokens (`src/ui/theme.ts`); lint refuses literal colours and sizes, imports from
other apps, and Keychain access outside `src/keys/`.

## Builds

Each build but `simulator-dev` embeds its JavaScript bundle; `simulator-dev`, the dev loop's, loads it from Metro.
The native project (`ios/`, not committed) is regenerated when
`app.config.ts` or `package.json` changes; harness and release builds each have their own, the other's waiting in
`build/ios-<harness|release>`, so switching kinds rebuilds nothing. Xcode's output is shared by every checkout, one
folder per build kind (`~/Library/Developer/Xcode/DerivedData/newframe-<kind>`, a lock per kind so checkouts take
turns), and its compilations are cached by content for every checkout and kind (`CompilationCache.noindex` beside
them), so a new checkout replays them instead of compiling; Metro keeps its cache between builds. Each build copies its
app to this checkout's `build/<kind>/Newframe.app` (not committed).

| Command (from this folder)     | What                                                             | Identity                                |
| ------------------------------ | ---------------------------------------------------------------- | --------------------------------------- |
| `bun run build:simulator-dev`  | Debug harness build for the Simulator, its JavaScript from Metro | `sh.newframe.mobile.harness`, "NF Test" |
| `bun run build:simulator`      | Harness build for the iOS Simulator                              | same                                    |
| `bun run build:device-harness` | Harness build for a connected iPhone (the phone run)             | same                                    |
| `bun run build:device`         | Release build: live Flash, public network nodes, no harness seam | `sh.newframe.mobile`, team ZTPJ98SJ2Z   |

Harness builds read launch arguments (`-rpcUrl`, `-flashUrl`, `-scanFeed`), are named "NF Test" and carry a striped
"NF TEST" icon (`assets/harness-icon.svg`), so no one takes one for the real app on a home screen. A release bundle that
still carries the harness seam fails `build:device`.

Install the release build on a connected iPhone:

```sh
bun run build:device
xcrun devicectl device install app --device <iPhone UDID> build/device/Newframe.app
```

## Tests

- `bun run test`: the Keychain options, the theme reads tokens, the payload checks and the floor.
- `bun run check:currencies`: every currency token against live Flash (quotes only) and a public exchange rate: what
  Flash values it at, what a hundred dollars buys and sells for. Run it before adding a token to `src/currencies.ts`.
- `bun run visual:harness:mobile -- --device <udid>` (repo root): the desktop dev app and this app against the same
  Anvil, contracts and local Flash stand-in. The phone imports from the desktop's real Move to phone code, read off the
  desktop window by the camera bridge, then pays, converts and receives with funded accounts, checked on Anvil and on
  the desktop. Screenshots (`phone-*` for the phone), accessibility snapshots and `summary.json` go to
  `NEWFRAME_HARNESS_OUTPUT_DIR` or a temporary folder. `--no-build` reuses the last build; `--stage <name>`
  (repeatable) runs some stages, importing first on a fresh install. One phone suite runs on this Mac at a time: a
  second waits for the first (`~/Library/Developer/Xcode/DerivedData/newframe-phone-suite.lock`). However it ends
  (pass, fail, Ctrl-C, SIGTERM), it shuts down the Simulator it booted, and quits Simulator.app if it opened it and no
  other Simulator is booted; a Simulator already booted stays up. The builds stay.

### The dev loop: both apps, driven by hand

Use one Simulator of your own (`xcrun simctl list devices`; leave other people's alone), and never two at once, nor
two phone suites. Once per checkout:
`bun install`, `bun run newframe rebuild:natives`, `forge soldeer install` in `newframe-contracts`, and the root
`.env`. An agent's sandbox must be off for these commands: Electron's renderers and the Simulator need it.

```sh
bun run dev:mobile -- --device <Simulator UDID>    # add --no-build to reuse the last phone build
```

It builds both apps, starts Anvil (seeded), the local Safe and Flash stand-ins and the camera bridge on free ports,
adds the accounts below and the people to a throwaway copy of the desktop dev profile, opens the desktop dev app in a
real window, and installs this app fresh on the Simulator, open on Welcome with nothing imported (`--stage import`
and other stage names run those first). On a Simulator the app is the debug build (`simulator-dev`), and its
JavaScript comes from this checkout's own Metro, on a free port the app is told at launch (`-RCT_jsLocation`). It prints, and keeps in `node_modules/.newframe-mobile-loop.json` (with the
run's token, required on the bridge and desktop routes), every URL and the agent-device options. Ctrl-C or
`bun run mobile stop` stops everything: the apps, the services, Metro and the Simulator the loop booted, as the suite
does. Stop it when you are done. The loop takes the checkout's harness lock only while it builds, so `visual:harness:newframe` and
`:extension` still run beside it (their own ports and profile).

| Account (desktop name) | Address (Anvil default mnemonic)                                                                           | Holds                 | On the phone |
| ---------------------- | ---------------------------------------------------------------------------------------------------------- | --------------------- | ------------ |
| Main                   | index 10                                                                                                   | 1,962.10 USDC, 10 ETH | Can send     |
| Savings                | index 11                                                                                                   | 500 USDC, 1 ETH       | Can send     |
| Spending               | index 15                                                                                                   | 2 ETH, no stablecoin  | Can send     |
| Watched                | index 14, added by the harness                                                                             | nothing               | Receive only |
| Local Safe             | the harness's Safe on Anvil, added by the harness                                                          | nothing               | Receive only |
| AirGap, Ledger         | the first of each in the developer's Newframe dev profile, when it has one (the run says when it has none) |                       | Receive only |

People: Maya (100 USDC, 10 ETH), Theo, Priya, Sam, Lena, Corner Coffee. Prices from the stand-in: $2,400 an ether.

**Edits.** Keep the loop up while you work; test in full once, at the end.

| Change                                                              | Do                                                                                                                                                                                                     |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| JavaScript or UI (`src/`)                                           | Save: fast refresh shows it on the phone in a second or two, its state kept. Then `bun run typecheck` and `bun run test` here, `bunx oxlint <files>`, and `bun run mobile phone screenshot <file.png>` |
| A flow                                                              | `bun run mobile stage <name>`: that stage of the phone suite on the apps as they are, importing first if nothing is (the loop loads `harness/mobile` once: start it again after editing a stage)       |
| Native or config (`app.config.ts`, a native module, `package.json`) | `bun run mobile reload`: rebuilds the debug app and installs it over the old one, keeping what it imported                                                                                             |
| The desktop (the app, `packages/ui`, `assets`)                      | Save: the desktop app rebuilds and launches again on the same profile, unlocked, as `bun run dev` does; the phone, the services and the bridge stay up                                                 |
| Once, before pushing                                                | Stop the loop, then the phone suite, alone on this Mac: `bun run visual:harness:mobile -- --device <Simulator UDID>`                                                                                   |
| Going onto the phone                                                | `bun run build:device`, only then                                                                                                                                                                      |

Drive it with `bun run mobile` (repo root, `harness/mobile/cli.ts`):

| Do                             | Command                                                                                                                   |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| state and what the camera sees | `bun run mobile status`                                                                                                   |
| read the phone                 | `bun run mobile phone snapshot` / `bun run mobile phone screenshot /tmp/p.png`                                            |
| tap, type on the phone         | `bun run mobile phone press 'role=button label="Send"' --settle`, `bun run mobile phone fill 'id=who-input' 0x… --settle` |
| start the phone app again      | `bun run mobile launch` (keeps the loop's launch arguments); `bun run mobile reload` after a native edit                  |
| read the desktop               | `bun run mobile desktop shot /tmp/d.png` / `bun run mobile desktop aria`                                                  |
| click, type on the desktop     | `bun run mobile desktop click button "Main menu"`, `bun run mobile desktop fill "Newframe password" …`                    |
| hold a code up to the phone    | `bun run mobile show '<code>'` (several: a moving code); `bun run mobile putdown`                                         |
| stop the loop                  | `bun run mobile stop`                                                                                                     |

Playwright owns the desktop app's DevTools connection, so `desktop …` goes through the loop (`harness/mobile/control.ts`),
which brings the window to the front first, as a person's click does (the Move to phone code hides in the background).

**The camera bridge** (`harness/mobile/bridge.ts`). The Simulator has no camera and Xcode offers no way to feed one
(Xcode 26 and 27: no capture devices, no `simctl` camera command; the third-party tools inject a library into the app).
So the harness build, given `-scanFeed <bridge>`, reads `GET /frame` ten times a second in place of its camera. While
the phone looks, the bridge screenshots every desktop window and decodes whatever QR code they show, so any code the
desktop shows (Settings, Move to phone; a receive code) reaches the phone's scanner as if the phone were pointed at
the screen. A code held up with `show` wins until `putdown`. To pipe a fresh desktop code into the Simulator:

1. Phone: `bun run mobile phone press 'role=button label="Import from Newframe"' --settle` (or Accounts, Import from
   Newframe, or the Scan button for any code).
2. Desktop: `bun run mobile desktop click button "Main menu"`, `desktop click button Settings`,
   `desktop click button "Move to phone"`, fill the password if asked, `desktop click button "Show QR code"`.
3. `bun run mobile status` shows `framesRead` climbing; the phone's percentage fills and it asks for the password
   (`.env` `NEWFRAME_HARNESS_PASSWORD`).

### The phone run

`bun run visual:harness:mobile -- --device <iPhone UDID>` with the iPhone unlocked on its cable, Settings → Developer
→ Enable UI Automation on, and Auto-Lock at Never.

- The harness first builds agent-device's UI-test runner for the phone, signed with the team in `app.config.ts`
  (about 25 s), and passes it to every agent-device command.
- The phone reaches the services at the Mac's end of the cable's own network (an `fd…::2` address on a `utun`
  interface), with no local-network prompt; pass `--host <address>` if more than one is found. The Mac cannot reach
  that address itself, so the services listen on every address and the Mac's own calls go to `[::1]`.
- Import redraws the desktop's moving code on this Mac's screen (the bridge's `/screen` page) for the phone's camera,
  and answers the camera prompt. `--inject-scan` points the app at the camera bridge instead, so the stages run with
  no one holding the phone up.
- Face ID needs the owner: the terminal says when (`>>> Look at the phone to turn on Face ID`, `>>> Look at the phone
  to pay`, and in `face-id-refused` `>>> Refuse Face ID now`).

Measured on an iPhone 12: device-harness build 346 s cold; install 2 s; open with launch arguments 2 to 10 s; reading
the screen 0.4 to 0.7 s; a tap 2.6 to 7.2 s; typing 4.8 s; an injected import to the Face ID screen about 36 s.
Once per computer: `sudo DevToolsSecurity -enable`; iOS asks for the passcode before the first UI test.
