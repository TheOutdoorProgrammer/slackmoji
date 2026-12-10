# Slackmoji

Personal channel emojis and sidebar organization for Slack on macOS.

Give channels an emoji, arrange emojis within your native Slack sections, and keep new channels in a temporary Unorganized section until you place them.
The emoji occupies the channel's # or lock slot; hover or keyboard focus reveals Slack's original symbol.
Your coworkers see the original channel names.

Slackmoji includes a Dock launcher that opens Slack with the overlay enabled.
It replaces its own process with Slack, so a launch from the Slackmoji Dock shortcut uses one running app and Slack's normal Quit action.

## Install

Requirements:

- macOS 13 or newer, with Slack installed at `/Applications/Slack.app`.
- Node.js 22 or newer.
- Apple command-line tools, installed with `xcode-select --install`.
- A Slack plan with [custom sidebar sections](https://slack.com/help/articles/212596808-Adjust-your-sidebar-preferences). Create the sections you want before assigning channels.

```sh
git clone https://github.com/TheOutdoorProgrammer/slackmoji.git
cd slackmoji
./install.sh --dock
```

The installer builds `~/Applications/Slackmoji.app`, adds `~/bin/slackmoji`, and replaces the existing pinned Slack shortcut in its current position.
It backs up the Dock preferences before changing them.
Omit `--dock` to leave your Dock alone, then drag Slackmoji.app into it yourself.
If `~/bin` is outside your shell's PATH, use `~/bin/slackmoji` for terminal commands.

Keep this checkout: the installed launcher and command use its runtime files.
After moving it, run the installer again from its new location.
There are no npm dependencies, no account setup, and no login service.

Quit any normally launched Slack instance, then open **Slackmoji** from the Dock.
After that, quit and reopen through that same shortcut.
Opening the original Slack app directly bypasses overlay startup and may leave a separate native Slack Dock tile for that session.

## Use

Click **🎨** beside the workspace name at the top of Slack's channel sidebar.
Select a channel, choose its native section, and choose or paste one emoji.
The emoji arrows set the group order within a section.
Within each emoji group, unmuted conversations come first, followed by muted conversations, with each set sorted alphabetically.
Conversations without an emoji appear below the emoji groups and keep their native icon.
Mute changes update positions automatically.

Choose **Group DMs** in the conversation filter to set an emoji, a local sidebar name, or **Hide from regular sidebar sections**.
Group DMs share the emoji order of the channels in their section. Local names and hiding apply to your Slackmoji sidebar and stay on this device.
Group DMs keep their native Slack section, with unread, unmuted groups temporarily shown in Needs Attention. Unorganized is for unassigned channels.
Find a hidden group DM in the editor to show it in its regular section again.

**❗ Needs Attention** appears above your regular sections for unread channels, DMs, group DMs, and followed threads.
Each unread thread has its own row with the conversation name and the original post's timestamp. Click it to open that specific thread in Slack.
The group excludes muted conversations and their threads. Other notification preferences do not affect the group.
An item you open from Needs Attention stays there while you're viewing it, even after Slack marks it read.
When you switch away, read conversations return to their usual sections and read thread rows disappear. The group disappears when empty.
This temporary view is local to Slackmoji.

**Collapse all**, below More in the far-left navigation rail, collapses the sidebar sections in the current workspace.
It also collapses the temporary Needs Attention and Unorganized sections.
Slack's regular section-collapse settings can sync, while the temporary sections collapse locally.
You can reopen each section using its heading.

Existing custom section assignments are imported on first use with blank emojis.
Unorganized shows joined channels that have no custom Slack section.
Opening a channel from Unorganized keeps the sidebar in place.
Archived channels stay out of Unorganized and the editor.
Renaming a channel keeps its assignment because settings use channel IDs.
Missing, hidden, or unloaded channel rows never count as a departure. A confirmed departure clears the assignment, and the next join starts fresh.

Open **Auto-organize** in the emoji editor to match channel names against regular expressions. Add a destination Slack section and an optional emoji for each rule.
Patterns match the full name without `#`. For example, `task-.*` matches `task-example`, and `sales-.*-warroom` matches `sales-example-warroom`.
The first matching rule applies when you join a channel that would otherwise land in Unorganized.
Use **Preview existing matches** and **Apply** to organize channels that are already there. Channels you have already assigned or moved into custom Slack sections are skipped.
After an automatic move, Slackmoji skips that channel for the rest of its current membership, including if you use Slack’s Undo.
Rule settings and emojis stay local to each workspace. Slack’s native section moves can sync with your other devices.

Use **Export settings** to save a JSON backup before clearing Slack's cache.
Exports contain workspace/channel IDs and preferences, so treat them as private.
Do not commit them or attach them to public issues.

## Commands

| Command | Behavior |
| --- | --- |
| `slackmoji start` | Start Slack with local debugging and enable the overlay. |
| `slackmoji status` | Show overlay state and aggregate counts for open workspaces. |
| `slackmoji disable` | Restore the native sidebar in open workspaces. |
| `slackmoji enable` | Enable the overlay while Slack's debugger is available. |
| `slackmoji reload` | Load updated overlay code and restart its watcher. |
| `slackmoji stop` | Stop the watcher and reopen ordinary Slack without debugging. |

The Dock app handles startup automatically.
Terminal commands are mainly useful for updates and recovery.
The background watcher has no Dock icon and never launches Slack by itself.
It restores the overlay after page reloads and keeps settings separate for each workspace.

## How it works

Slackmoji runs an in-memory adapter around Slack's React sidebar rows.
It keeps native channel components, badges, and section-move actions, with a separate editor for local emoji preferences.
Slack's own edit/drag mode uses native ordering while editing.

Section moves and collapse state are native personal Slack settings and can sync to other devices.
Emojis and emoji order live only in the local Slack renderer, under `slackmoji.v1.<workspace ID>`.
The repository contains no workspace seed, channel inventory, tokens, or user configuration.

The launcher shares Slack's bundle identifier so the pinned shortcut and running Slack process use one Dock tile when launched through it.
It registers no URL handlers, changes no Slack files, and is signed locally with an ad hoc signature.
It resolves Node's executable path during installation; reinstall after changing Node installation locations.
Slack's application remains signed by its original publisher.

## Limits and recovery

This is an unsupported Slack integration.
Slack updates can change private component names or row formats and break the overlay.
Detected adapter errors disable it until you explicitly enable it again.
If Slack displays its own error screen, run `slackmoji disable`, reload Slack, and repair or update the adapter before enabling it.

The launcher enables Electron debugging at **127.0.0.1:9237**.
Any local process that can reach that port can control Slack.
The client verifies that the listener belongs to Slack and is bound only to loopback before connecting.
Use `slackmoji stop` to close the port and return to ordinary Slack.
No security protections or signed application files are modified.

Private lifecycle logs and watcher state live in `~/Library/Application Support/slackmoji/`.
They contain generic lifecycle events and aggregate counts, not messages, credentials, or channel names.
There is no analytics export or remote collection.
The installer stores the original Dock preferences there as `dock-before-slackmoji.plist`.

To remove Slackmoji, run `slackmoji stop`, unpin its Dock shortcut, delete `~/Applications/Slackmoji.app` and `~/bin/slackmoji`, and pin `/Applications/Slack.app` again.
Local emoji settings remain in Slack so reinstalling can recover them.

## Development

For a fresh coding-agent session, start with [AGENTS.md](AGENTS.md).
It maps the implementation, explains the Slack integration traps, and describes safe validation.

```sh
npm test
npm run check
./install.sh
slackmoji reload
```

Tests use invented workspace and channel IDs.
They cover ordering, renames, membership reconciliation, archived channels, saved-state validation, and debugger target restrictions.
Test live UI changes with your own workspace; do not leave real channels just to exercise membership transitions.
Keep screenshots, exports, and personal workspace data out of the repository.

Licensed under MIT.
Slackmoji is an independent project and is not affiliated with Slack.
