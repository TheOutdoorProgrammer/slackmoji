# Working on Slackmoji

Read [README.md](README.md) first for installation, user-visible behavior, and recovery commands.
This file is the project context for a fresh coding session; no earlier conversation is required.

## Product boundary

Slackmoji adds personal emoji grouping to the existing Slack desktop sidebar on macOS.
It uses native Slack sections and native channel components, with a local emoji editor and a Dock launcher.
It is an unsupported integration with Slack's private renderer internals.
Keep changes reversible and preserve normal Slack behavior when the overlay is disabled.

- Emoji preferences are local and separate per workspace.
- Section moves and collapse state use Slack's native personal settings, which can sync.
- Never rename shared channels, send messages, change memberships, or alter notification settings as a side effect.
- Do not modify or re-sign the installed Slack application, disable its protections, or expose debugging beyond loopback.
- Preserve existing settings across upgrades; add migrations when changing the saved-state format.

## Code map

| File | Responsibility |
| --- | --- |
| `model.mjs` | Pure assignment, membership reconciliation, emoji validation, and sorting rules. |
| `adapter.mjs` | Discover Slack's sidebar/store, transform native rows, decorate icons, move channels, and collapse sections. |
| `editor.mjs` | Emoji editor, search, section selection, ordering controls, export, and the left-rail Collapse all button. |
| `editor.css` | Styles inside the editor's Shadow DOM. |
| `runtime.mjs` | Workspace scope, local storage, lifecycle/cleanup, and global sidebar/rail styles. |
| `targets.mjs` | Validate Slack renderer URLs and loopback debugger targets. |
| `cli.mjs` | Node CDP client, injected bundle, watcher, launcher preparation, and CLI commands. |
| `install.sh` | Installer entry point and prerequisite checks. |
| `install-app.mjs` | Compile/sign/install the launcher and CLI; optionally replace the Dock shortcut. |
| `macos/Launcher.swift` | Prepare the overlay, then replace the launcher process with Slack via `execv`. |
| `macos/Info.plist` | Launcher identity and installation metadata. |
| `macos/pin-dock.js` | Update the pinned Slack shortcut while preserving other Dock entries. |
| `test/` | Node tests using synthetic workspace/channel data. |
| `.github/workflows/test.yml` | Node 22/24 tests, syntax checks, and macOS launcher typechecking. |

There are no npm dependencies or frontend bundler.
The installed app and CLI reference this checkout, so edits can affect the user's running installation after reload.

## Implementation traps

### Injected functions must be self-contained

`cli.mjs` builds the renderer source from factory functions using `.toString()`.
A new module-level import or helper is not automatically available inside the injected renderer.
Keep helper functions inside the relevant factory, or explicitly include and pass them in the bundle.
Model tests alone will not catch a missing browser-side dependency.

The watcher loads source once per process.
After code changes, use `slackmoji reload`; a normal page refresh can still load the old watcher's source.

### Preserve native Slack row behavior

Slack's channel map can keep entries on its prototype chain.
The adapter deliberately uses `for...in`; replacing it with `Object.keys()` or `Object.values()` can hide most channels.

Sidebar rows are class instances with methods and getter-only properties.
Clone their prototypes and property descriptors, then define explicit overrides.
Plain object copies lose native methods, and `Object.assign()` can throw when overriding inherited getters.
Keep native channel rendering, badges, selection, and actions intact.
Native edit/drag mode intentionally bypasses overlay sorting.

Sort by emoji rank first, then All, Just mentions, Muted within each emoji, then current channel name.
Read mute state from Slack's `mutedChannels[id].isMuted` record, not from visible rows.
Resolve Just mentions from `prefs.user.all_notifications_prefs.channels[id].desktop`, falling back to `global.global_desktop` in that same preferences object. The value is `mentions_dms`; mute state takes precedence.
Notification status is live metadata and must not be persisted as an emoji preference or changed by sorting.
Do not log the entire notification preferences object; unrelated fields can contain personal keywords.
Just mentions rows borrow Slack's muted CSS class and get an original plain-bell badge. The overlay marker owns this decoration; cleanup removes the borrowed class only when Slack's native mute attribute is not true.

The sidebar is virtualized and filtered.
Missing DOM rows, collapsed sections, unknown records, and incomplete hydration are not evidence of leaving a channel.
Only a previously observed member's explicit membership change to false clears the binding.
Archived channels stay out of Unorganized and the editor without deleting their saved assignments.
Rejoining after a confirmed departure returns the channel to Unorganized.

### UI placement and lifecycle matter

Emojis replace the native # or lock icon; hover and keyboard focus reveal the original icon without moving the name.
Other native icons and channels without emojis retain their appearance.

The editor lives in Shadow DOM, but icon styling and the far-left rail control live in `runtime.mjs`.
Collapse all belongs below More alongside Home, DMs, and Activity, not in the channel list header.
Slack has an invisible context-menu layer in that rail; incorrect placement can leave a visible button unclickable.
Verify an actual pointer click, not just a direct call to its handler.

Uninstalling the runtime must remove styles, DOM controls, subscriptions, timers, and the render override.
`disable()` persists the user's choice; `disable(false)` is for temporary cleanup/reconnection.
Moving between workspaces must not carry the previous workspace's bindings into the new one.

### The Dock launcher is a process handoff

The launcher shares Slack's bundle identifier and replaces itself with Slack's original executable.
Spawning an independent foreground wrapper instead can produce two Dock icons.
Test from the pinned Slackmoji shortcut, including Quit and reopen.
Launching the original Slack app directly can create a separate Dock tile for that session.

The installer copies Slack's icon locally; do not commit app bundles or copied vendor assets.
It builds an ad hoc signed launcher, leaves Slack untouched, and backs up Dock preferences before `--dock` changes them.
Keep Node's installed path stable rather than embedding a versioned package-manager directory.

## Development and validation

Start with `git status --short` and inspect existing changes before editing.
Fetch and rebase on `origin/main` before starting a change, without discarding someone else's work.
Read the files involved and extend existing factories rather than adding a second injection path.

```sh
npm test
npm run check
sh -n install.sh
```

For model or target-validation changes, add focused synthetic regression tests.
For adapter or UI changes, test the changed flow in the real Slack renderer as well.
If browser automation is available, connect to the already-enabled local debugger at port 9237; do not inspect cookies, tokens, or message bodies.
Scope DOM inspection to the sidebar, editor, and navigation rail.

```sh
slackmoji status
slackmoji reload
```

Check the relevant states: public/private channel icons, hover and keyboard focus, emoji save/order, native section moves, Collapse all, archived/unorganized behavior, and disable/re-enable cleanup.
Test narrower sidebar/window layouts when changing placement or sizing.
Restore temporary assignments made while testing.
Do not join, leave, archive, or rename real channels just to exercise a test; use the model tests for those transitions.
Do not repeatedly restart Slack while the user is working without explaining the need.

For installer or launcher changes, run `./install.sh` and verify the built app.
Use `--dock` only when replacing the user's pinned shortcut is within the requested task.
If the sidebar crashes, disable the overlay, reload Slack, and repair the adapter before enabling it again.

## Public repository hygiene

This repository must remain workspace-neutral.
Never commit real company/customer names, workspace/channel/user IDs, channel inventories, seeds, settings exports, screenshots, logs, credentials, or personal absolute paths.
Use synthetic fixtures such as `T1`, `C1`, and `L1`.
Do not copy private source history into this repository.
Keep diagnostics to generic lifecycle events and aggregate counts; do not add message collection or remote analytics.

Before committing, inspect the complete staged diff and run `git diff --cached --check`.
Run a credential scanner when available and inspect new files for workspace data; `.gitignore` is only a guardrail.
Keep commits focused, update the README when behavior changes, and report what was actually tested.
Push only when the user has authorized publishing the change.
