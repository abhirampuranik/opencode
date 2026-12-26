/** @jsxImportSource @opentui/solid */
import { TextareaRenderable } from "@opentui/core"
import { testRender } from "@opentui/solid"
import { expect, test } from "bun:test"
import { onMount } from "solid-js"
import { DialogMcp } from "../../../src/component/dialog-mcp"
import { ConfigProvider } from "../../../src/config"
import { ClientProvider } from "../../../src/context/client"
import { DataProvider, useData } from "../../../src/context/data"
import { Keymap } from "../../../src/context/keymap"
import { LocationProvider, useLocation } from "../../../src/context/location"
import { RouteProvider, useRoute } from "../../../src/context/route"
import { ThemeProvider } from "../../../src/context/theme"
import { DialogProvider, useDialog } from "../../../src/ui/dialog"
import { ToastProvider } from "../../../src/ui/toast"
import { createApi, createEventStream, createFetch, json } from "../../fixture/tui-client"
import { emptyThemeSource } from "../../fixture/fixture"
import { TestTuiContexts } from "../../fixture/tui-environment"
import { createTuiResolvedConfig } from "../../fixture/tui-runtime"

test.each(["enter", "space"])("starts OAuth with %s for an MCP server requiring authentication", async (key) => {
  const fixture = await renderMcp()

  try {
    await fixture.app.waitForFrame((frame) => frame.includes("Sign in required"))
    expect(fixture.app.captureCharFrame()).not.toContain("view error")
    if (key === "enter") fixture.app.mockInput.pressEnter()
    else fixture.app.mockInput.pressKey(" ")
    await fixture.app.waitForFrame((frame) => frame.includes("Waiting for authorization"))

    expect(fixture.oauth).toBe(1)
    expect(fixture.connect).toBe(0)
  } finally {
    fixture.app.renderer.destroy()
  }
})

test("returns to the MCP server list after OAuth completes", async () => {
  const fixture = await renderMcp({ complete: true })

  try {
    await fixture.app.waitForFrame((frame) => frame.includes("Sign in required"))
    fixture.app.mockInput.pressEnter()
    await fixture.app.waitForFrame((frame) => frame.includes("Waiting for authorization"))
    await fixture.app.waitForFrame((frame) => frame.includes("MCP servers"))
  } finally {
    fixture.app.renderer.destroy()
  }
})

test("opens an investigation draft for a failed MCP server at its originating location", async () => {
  const location = { directory: "/projects/example", workspaceID: "workspace_example" }
  const fixture = await renderMcp({ failed: true, location })

  try {
    await fixture.app.waitForFrame((frame) => frame.includes("Failed !"))
    expect(fixture.app.captureCharFrame()).toContain("view error enter")
    fixture.app.mockInput.pressEnter()
    await fixture.app.waitForFrame((frame) => frame.includes("investigate i"))
    fixture.app.mockInput.pressKey("i")
    await fixture.app.waitForFrame((frame) => !frame.includes("MCP server: linear"))

    expect(fixture.route.data.type).toBe("home")
    if (fixture.route.data.type !== "home") throw new Error("Expected investigation to open a new session")
    expect(fixture.route.data.location).toEqual(location)
    expect(fixture.route.data.prompt?.text).toContain("OpenCode component failed in the current project")
    expect(fixture.route.data.prompt?.text).toContain("MCP server: linear")
    expect(fixture.route.data.prompt?.text).toContain("Status: failed")
    expect(fixture.route.data.prompt?.text).toContain("Configuration: mcp.servers.linear")
    expect(fixture.route.data.prompt?.text).toContain("Integration: mcp_linear")
    expect(fixture.route.data.prompt?.text).toContain("MCP error -32000: Connection closed")
    expect(fixture.route.data.prompt?.text).toContain("project and global OpenCode configuration")
    expect(fixture.route.data.prompt?.text).not.toContain(location.directory)
  } finally {
    fixture.app.renderer.destroy()
  }
})

test("adds a local MCP server and removes one after confirming", async () => {
  const fixture = await renderMcp({ manage: true })
  const input = fixture.app.mockInput
  // DialogPrompt focuses its input on a timer, so typing waits for the focus as well as the title.
  const prompt = (title: string) =>
    fixture.app.waitForFrame(
      (frame) => frame.includes(title) && fixture.app.renderer.currentFocusedRenderable instanceof TextareaRenderable,
    )

  try {
    await fixture.app.waitForFrame((frame) => frame.includes("add ctrl+a"))
    input.pressKey("d", { ctrl: true })
    await fixture.app.waitForFrame((frame) => frame.includes("again to confirm"))
    expect(fixture.changes).toEqual([])
    input.pressKey("d", { ctrl: true })
    await fixture.app.waitForFrame((frame) => frame.includes("MCP servers") && fixture.changes.length === 1)

    input.pressKey("a", { ctrl: true })
    await fixture.app.waitForFrame((frame) => frame.includes("Add MCP server"))
    input.pressArrow("down")
    input.pressEnter()
    await prompt("MCP server name")
    await input.typeText("files")
    input.pressEnter()
    await prompt("MCP server command")
    await input.typeText("npx -y 'my server' --root=\"a b\"")
    input.pressEnter()
    await fixture.app.waitForFrame((frame) => frame.includes("MCP servers") && fixture.changes.length === 2)

    expect(fixture.changes).toEqual([
      { method: "DELETE", path: "/api/experimental/mcp/linear", persist: "true" },
      {
        method: "PUT",
        path: "/api/experimental/mcp/files",
        body: { config: { type: "local", command: ["npx", "-y", "my server", "--root=a b"] }, persist: true },
      },
    ])
  } finally {
    fixture.app.renderer.destroy()
  }
})

test.each([100, 80, 64])("keeps the footer on one row for a failed MCP server at %i columns", async (width) => {
  const fixture = await renderMcp({ manage: true, failed: true, width, newDesigns: true })

  try {
    await fixture.app.waitForFrame((frame) => /add ctrl\+a .*retry space .*remove ctrl\+d/.test(frame))
    expect(fixture.app.captureCharFrame().includes("view error enter")).toBe(width >= 80)
    fixture.app.mockInput.pressEnter()
    await fixture.app.waitForFrame((frame) => frame.includes("MCP server: linear"))
  } finally {
    fixture.app.renderer.destroy()
  }
})

test("hides add and remove without the mcp_manage flag", async () => {
  const fixture = await renderMcp()

  try {
    await fixture.app.waitForFrame((frame) => frame.includes("Sign in required"))
    expect(fixture.app.captureCharFrame()).not.toContain("ctrl+a")
  } finally {
    fixture.app.renderer.destroy()
  }
})

async function renderMcp(options?: {
  manage?: boolean
  width?: number
  newDesigns?: boolean
  failed?: boolean
  complete?: boolean
  location?: { directory: string; workspaceID?: string }
}) {
  const events = createEventStream()
  let oauth = 0
  let connect = 0
  let polls = 0
  let route!: ReturnType<typeof useRoute>
  const changes: unknown[] = []
  const calls = createFetch(async (url, request) => {
    const location = {
      ...(options?.location ?? { directory: process.cwd() }),
      project: { id: "proj_test", directory: process.cwd(), canonical: process.cwd() },
    }
    if (url.pathname === "/api/location") return json(location)
    if (url.pathname === "/api/experimental/flag")
      return json({ location, data: { mcp_manage: options?.manage ?? false } })
    if (url.pathname.match(/^\/api\/experimental\/mcp\/[^/]+$/)) {
      changes.push(
        request.method === "PUT"
          ? { method: request.method, path: url.pathname, body: await request.json() }
          : { method: request.method, path: url.pathname, persist: url.searchParams.get("persist") },
      )
      return new Response(null, { status: 204 })
    }
    if (url.pathname === "/api/mcp")
      return json({
        location,
        data: [
          {
            name: "linear",
            status: options?.failed
              ? { status: "failed", error: "MCP error -32000: Connection closed" }
              : { status: "needs_auth", error: "Authentication required" },
            integrationID: "mcp_linear",
          },
        ],
      })
    if (url.pathname === "/api/integration")
      return json({
        location,
        data: [
          {
            id: "mcp_linear",
            name: "linear",
            methods: [{ type: "oauth", id: "mcp_linear", label: "linear" }],
            connections: [],
          },
        ],
      })
    if (url.pathname === "/api/integration/mcp_linear/connect/oauth" && request.method === "POST") {
      oauth++
      return json({
        location,
        data: {
          attemptID: "attempt_linear",
          mode: "auto",
          url: "https://linear.example.com/oauth",
          instructions: "Authorize linear in your browser.",
        },
      })
    }
    if (url.pathname === "/api/integration/mcp_linear/connect/oauth/attempt_linear") {
      if (request.method === "DELETE") return new Response(null, { status: 204 })
      polls++
      return json({ location, data: { status: options?.complete && polls > 1 ? "complete" : "pending" } })
    }
    if (url.pathname === "/api/experimental/mcp/linear/connect" && request.method === "POST") {
      connect++
      return new Response(null, { status: 204 })
    }
    return undefined
  }, events)

  function Probe() {
    const data = useData()
    const dialog = useDialog()
    const location = useLocation()
    route = useRoute()
    onMount(() => {
      if (options?.location) location.set(options.location)
      void Promise.all([
        data.location.mcp.server.sync(options?.location),
        data.location.integration.sync(options?.location),
        data.location.flags.sync(options?.location),
      ]).then(() => dialog.replace(() => <DialogMcp />))
    })
    return null
  }

  const app = await testRender(
    () => (
      <TestTuiContexts>
        <ConfigProvider
          config={createTuiResolvedConfig({ experimental: { "new-designs": options?.newDesigns ?? false } })}
        >
          <Keymap.Provider>
            <ToastProvider>
              <RouteProvider initialRoute={{ type: "session", sessionID: "ses_existing" }}>
                <ClientProvider api={createApi(calls.fetch)}>
                  <DataProvider directory={process.cwd()}>
                    <LocationProvider>
                      <ThemeProvider mode="dark" source={emptyThemeSource}>
                        <DialogProvider>
                          <Probe />
                        </DialogProvider>
                      </ThemeProvider>
                    </LocationProvider>
                  </DataProvider>
                </ClientProvider>
              </RouteProvider>
            </ToastProvider>
          </Keymap.Provider>
        </ConfigProvider>
      </TestTuiContexts>
    ),
    { width: options?.width ?? 100, height: 30, kittyKeyboard: true },
  )
  app.renderer.start()
  return {
    app,
    changes,
    get route() {
      return route
    },
    get oauth() {
      return oauth
    },
    get connect() {
      return connect
    },
  }
}
