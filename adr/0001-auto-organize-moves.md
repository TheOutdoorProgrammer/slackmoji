# Use Slack’s native section action for auto-organization

## Status

Accepted.

## Context

Newly joined channels can be sorted by name into existing Slack sections. Slackmoji already moves channels through the desktop editor, which opens the native context menu to obtain its move handler. Opening that menu in the background would move the sidebar and interrupt the user. Slack’s public method reference covers channel administration, while its custom-section guide documents the desktop and mobile controls.

## Considered options

- Use the editor’s context-menu path. This reuses the current integration but requires visible scrolling and menu interaction.
- Simulate section membership in the overlay. This avoids a native action but makes the section placement local to Slackmoji and can disagree with Slack on other devices.
- Dispatch the desktop app’s existing section-move action. This uses Slack’s current workspace session, native error handling, and Undo. It depends on an internal action that Slack can change.

## Decision

Discover and dispatch the same named Slack action used for native section moves. Automatic moves wait for a safe sidebar state and use the native action directly. If it is unavailable, the move stays queued. Interactive moves can still use the context-menu path.

Store ordered rules, pending moves, and completed memberships per workspace. Run user-entered patterns in a time-limited worker. Write the local emoji and completion record after Slack confirms the destination. A confirmed departure clears the completion record. An explicit preview and Apply covers existing eligible channels.

## Consequences

- Native placement can sync through Slack. Regex patterns and channel emojis stay local.
- Successful moves are skipped on subsequent evaluations, including after Undo within the same membership.
- Slack internals and the renderer’s ability to run a local worker remain compatibility dependencies.
