import { createEffect, createMemo, createSignal, Show } from "solid-js"
import { useData } from "../context/data"
import { useClient } from "../context/client"
import { pipe, sortBy } from "remeda"
import { DialogSelect } from "../ui/dialog-select"
import { useDialog } from "../ui/dialog"
import { Keymap } from "../context/keymap"
import { useTheme } from "../context/theme"
import { TextAttributes } from "@opentui/core"
import { useTerminalDimensions } from "../util/terminal-dimensions"
import type { McpServer } from "@opencode/client"
import { useToast } from "../ui/toast"
import { DialogErrorDetails } from "./dialog-error-details"
import { DialogIntegration } from "./dialog-integration"
import { DialogMcpAdd } from "./dialog-mcp-add"
import { useLocation } from "../context/location"

function statusError(status: McpServer["status"]) {
  if (status.status === "failed" || status.status === "needs_auth") return status.error
  return undefined
}

function Status(props: { status: McpServer["status"]; loading: boolean }) {
  if (props.loading || props.status.status === "pending") {
    return <>Connecting …</>
  }
  if (props.status.status === "connected") {
    return <span style={{ attributes: TextAttributes.BOLD }}>Connected ✓</span>
  }
  if (props.status.status === "failed") {
    return <>Failed !</>
  }
  if (props.status.status === "needs_auth") {
    return <>Sign in required →</>
  }
  return <>Disabled ○</>
}

export function DialogMcp(props: { initialServer?: string; details?: boolean } = {}) {
  const data = useData()
  const dialog = useDialog()
  const client = useClient()
  const location = useLocation()
  const toast = useToast()
  const theme = useTheme().surface("dialog")
  const shortcuts = Keymap.useShortcuts()
  const dimensions = useTerminalDimensions()
  const current = () => location.ref ?? data.location.default()
  const manage = () => data.location.flag("mcp_manage", current())
  const servers = createMemo(() =>
    pipe(
      data.location.mcp.server.list(current()) ?? [],
      sortBy((server) => server.name),
    ),
  )
  const initial = props.initialServer ? servers().find((server) => server.name === props.initialServer) : undefined
  const [focused, setFocused] = createSignal<string | undefined>(props.initialServer)
  const [detail, setDetail] = createSignal<McpServer | undefined>(
    props.details && initial?.status.status === "failed" ? initial : undefined,
  )
  const [confirming, setConfirming] = createSignal<string>()
  const [loading, setLoading] = createSignal<ReadonlySet<string>>(new Set())

  const statusColor = (status: McpServer["status"]) => {
    if (status.status === "connected") return theme.text.feedback.success.base
    if (status.status === "failed") return theme.text.feedback.error.base
    if (status.status === "needs_auth") return theme.text.feedback.warning.base
    return theme.text.muted
  }

  createEffect(() => {
    if (focused()) return
    const first = servers()[0]
    if (first) setFocused(first.name)
  })

  // Add and remove make the footer too wide for the medium dialog.
  createEffect(() => {
    if (!detail()) dialog.setSize(manage() ? "large" : "medium")
  })
  const errorHint = () => focusedError() !== undefined && (!manage() || dimensions().width >= 76)

  const options = createMemo(() => {
    const loadingMcp = loading()
    return servers().map((server) => {
      const pending = loadingMcp.has(server.name) || server.status.status === "pending"
      const removing = confirming() === server.name
      return {
        value: server.name,
        title: removing ? `Press ${shortcuts.get("dialog.mcp.remove")} again to confirm` : server.name,
        searchText: server.name,
        bg: removing ? theme.background.action.destructive.focused : undefined,
        fg: removing ? theme.text.action.destructive.focused : undefined,
        footer: <Status status={server.status} loading={pending} />,
        footerColor: pending ? theme.text.muted : statusColor(server.status),
      }
    })
  })

  const focusedServer = createMemo(() => servers().find((server) => server.name === focused()))

  const toggleTitle = createMemo(() => {
    const status = focusedServer()?.status.status
    if (status === "connected") return "disconnect"
    if (status === "failed") return "retry"
    if (status === "needs_auth") return "sign in"
    return "connect"
  })

  const focusedError = createMemo(() => {
    const server = focusedServer()
    // Enter starts sign-in for auth-gated integrations instead of showing the auth reason
    if (server?.status.status === "needs_auth" && server.integrationID) return undefined
    return server ? statusError(server.status) : undefined
  })

  const select = (name: string | undefined) => {
    const server = servers().find((entry) => entry.name === name)
    if (!server) return
    if (server.status.status === "needs_auth" && server.integrationID) {
      dialog.replace(() => (
        <DialogIntegration
          integrationID={server.integrationID}
          autoConnect
          onConnected={() => dialog.replace(() => <DialogMcp initialServer={server.name} />)}
        />
      ))
      return
    }
    if (!statusError(server.status)) return
    setDetail(server)
  }

  // Auth-gated servers enter the integration flow; other inactive states retry the connection.
  // The mcp.status.changed event refreshes the list, so no manual sync is needed.
  const toggle = (name: string) => {
    if (loading().has(name)) return
    const server = servers().find((entry) => entry.name === name)
    if (!server || server.status.status === "pending") return
    if (server.status.status === "needs_auth" && server.integrationID) {
      select(name)
      return
    }
    setLoading((prev) => new Set(prev).add(name))
    const target = current()
    const input = { server: name, location: { directory: target.directory } }
    const call =
      server.status.status === "connected"
        ? client.api.experimental.mcp.disconnect(input)
        : client.api.experimental.mcp.connect(input)
    void call.catch(toast.error).finally(() =>
      setLoading((prev) => {
        const next = new Set(prev)
        next.delete(name)
        return next
      }),
    )
  }

  const remove = (name: string) => {
    if (loading().has(name)) return
    if (confirming() !== name) {
      setConfirming(name)
      return
    }
    setConfirming(undefined)
    void client.api.experimental.mcp
      .remove({ server: name, persist: true, location: { directory: current().directory } })
      .then(() => toast.show({ variant: "success", message: `Removed MCP server ${name}` }))
      .catch(toast.error)
  }

  return (
    <box>
      <Show
        when={detail()}
        fallback={
          <DialogSelect
            title="MCP servers"
            searchInTitle
            titlePlaceholder="Search MCP servers"
            options={options()}
            preserveSelection
            focusTarget={props.initialServer}
            onMove={(option) => {
              setFocused(option.value as string)
              setConfirming(undefined)
            }}
            onSelect={(option) => select(option.value as string)}
            actions={[
              {
                title: toggleTitle(),
                command: "dialog.mcp.toggle",
                onTrigger: (option) => {
                  setFocused(option.value as string)
                  toggle(option.value as string)
                },
              },
              {
                title: "add",
                command: "dialog.mcp.add",
                selection: "none",
                hidden: !manage(),
                onTrigger: () => dialog.replace(() => <DialogMcpAdd location={current()} />),
              },
              {
                title: "remove",
                command: "dialog.mcp.remove",
                hidden: !manage(),
                onTrigger: (option) => remove(option.value as string),
              },
            ]}
            footerHints={errorHint() ? [{ title: "view error", label: "enter", group: "primary" }] : []}
          />
        }
      >
        {(server) => (
          <DialogErrorDetails
            title={`MCP server: ${server().name}`}
            error={statusError(server().status) ?? "Unknown MCP connection error"}
            context={`Status: ${server().status.status}\nConfiguration: mcp.servers.${server().name}${
              server().integrationID ? `\nIntegration: ${server().integrationID}` : ""
            }`}
            onBack={() => setDetail(undefined)}
          />
        )}
      </Show>
    </box>
  )
}
