# DLG11: adding and removing MCP servers

## TypeScript

With the server's `mcp_manage` flag on, `DialogMcp` offers `dialog.mcp.add` (ctrl+a) and `dialog.mcp.remove`
(ctrl+d, pressed twice). They save to the project's config through `experimental.mcp.add` and
`experimental.mcp.remove` with `persist` (`packages/tui/src/component/dialog-mcp.tsx`, `dialog-mcp-add.tsx`).

## Rust

The dialog has only connect and disconnect. Both keybinds can be configured but do nothing.

## Reason

The TypeScript feature is behind a flag that is off in releases. Port it before the flag is removed.
