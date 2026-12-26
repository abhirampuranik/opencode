import type { LocationRef } from "@opencode/client"
import { createSignal, Match, Switch } from "solid-js"
import { useClient } from "../context/client"
import { useData } from "../context/data"
import { useDialog } from "../ui/dialog"
import { DialogPrompt } from "../ui/dialog-prompt"
import { DialogSelect } from "../ui/dialog-select"
import { useToast } from "../ui/toast"
import { DialogMcp } from "./dialog-mcp"

/** Asks for a server's type, name and URL or command, then saves it to the project's config. */
export function DialogMcpAdd(props: { location: LocationRef }) {
  const client = useClient()
  const data = useData()
  const dialog = useDialog()
  const toast = useToast()
  const [type, setType] = createSignal<"remote" | "local">()
  const [name, setName] = createSignal<string>()
  const [busy, setBusy] = createSignal(false)

  const back = () => dialog.replace(() => <DialogMcp />)
  const warn = (message: string) => toast.show({ variant: "warning", message })

  const submitName = (value: string) => {
    const next = value.trim()
    if (!next) return
    if (data.location.mcp.server.list(props.location)?.some((server) => server.name === next))
      return warn(`MCP server ${next} already exists`)
    setName(next)
  }

  const submitServer = (value: string) => {
    const server = name()
    const target = value.trim()
    if (!server || !target) return
    if (type() === "remote" && !URL.canParse(target)) return warn(`Invalid URL: ${target}`)
    setBusy(true)
    void client.api.experimental.mcp
      .add({
        server,
        config:
          type() === "remote" ? { type: "remote", url: target } : { type: "local", command: splitCommand(target) },
        persist: true,
        location: { directory: props.location.directory },
      })
      .then(() => {
        toast.show({ variant: "success", message: `Added MCP server ${server} to the project config` })
        back()
      })
      .catch((error) => {
        setBusy(false)
        toast.error(error)
      })
  }

  return (
    <Switch>
      <Match when={!type()}>
        <DialogSelect
          title="Add MCP server"
          renderFilter={false}
          options={[
            { title: "Remote", description: "Connect to a URL", value: "remote" as const },
            { title: "Local", description: "Run a command", value: "local" as const },
          ]}
          onSelect={(option) => setType(option.value)}
          onCancel={back}
        />
      </Match>
      <Match when={!name()}>
        <DialogPrompt title="MCP server name" placeholder="my-server" onConfirm={submitName} onCancel={back} />
      </Match>
      <Match when={type() === "remote"}>
        <DialogPrompt
          title="MCP server URL"
          placeholder="https://example.com/mcp"
          busy={busy()}
          busyText="Saving…"
          onConfirm={submitServer}
          onCancel={back}
        />
      </Match>
      <Match when={type() === "local"}>
        <DialogPrompt
          title="MCP server command"
          placeholder="npx -y @modelcontextprotocol/server-everything"
          busy={busy()}
          busyText="Saving…"
          onConfirm={submitServer}
          onCancel={back}
        />
      </Match>
    </Switch>
  )
}

/** Splits a command line on spaces outside quotes. Commands run without a shell, so nothing else is interpreted. */
function splitCommand(input: string) {
  return (input.match(/(?:"[^"]*"|'[^']*'|[^\s"'])+/g) ?? []).map((part) =>
    part.replace(/"([^"]*)"|'([^']*)'/g, (_, double, single) => double ?? single),
  )
}
