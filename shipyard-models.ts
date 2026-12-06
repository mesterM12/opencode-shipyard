// OpenCode plugin: registers a Shipyard (CLIProxyAPI-compatible) gateway as the `shipyard`
// provider and discovers its models from the gateway's /v1/models at startup, refreshing
// every 10 minutes. Nothing about the models is hardcoded in OpenCode's config.
//
// Only OpenAI chat models are exposed (owned_by "openai", id "gpt-*", no "gpt-image-*").
// Anthropic models are deliberately left out so Claude stays with Claude Code.
//
// Reads (none of these live in this repo):
//   ~/.config/shipyard-ai/base-url   gateway base URL ending in /v1 (or $SHIPYARD_AI_BASE_URL)
//   ~/.config/shipyard-ai/api-key    gateway client API key
//   ~/.cache/shipyard-ai/codex-models.json   optional Codex catalog (context windows, effort levels)
// Writes:
//   ~/.cache/shipyard-ai/opencode-models.json   last discovered model IDs (offline fallback)
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import type { Plugin } from "@opencode/plugin"

const PROVIDER_ID = "shipyard"
const PROVIDER_NAME = "Shipyard AI Gateway"
const PACKAGE = "@opencode/ai/providers/openai-compatible/responses"
const CONFIG_DIR = join(homedir(), ".config/shipyard-ai")
const CACHE_DIR = join(homedir(), ".cache/shipyard-ai")
const KEY_FILE = join(CONFIG_DIR, "api-key")
const BASE_URL_FILE = join(CONFIG_DIR, "base-url")
const CACHE_FILE = join(CACHE_DIR, "opencode-models.json")
const CODEX_CATALOG = join(CACHE_DIR, "codex-models.json")
const FETCH_TIMEOUT_MS = 3000
const REFRESH_MS = 10 * 60 * 1000

type GatewayModel = { id: string; owned_by?: string }
type CodexModel = {
  slug: string
  display_name?: string
  context_window?: number
  input_modalities?: string[]
  supported_reasoning_levels?: { effort: string }[]
}

const isWanted = (m: GatewayModel) =>
  m.owned_by === "openai" && m.id.startsWith("gpt-") && !m.id.startsWith("gpt-image")

function readText(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8").trim() || undefined
  } catch {
    return undefined
  }
}

function readJson<T>(path: string): T | undefined {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T
  } catch {
    return undefined
  }
}

function readKey(): string | undefined {
  const key = readText(KEY_FILE)
  // Printable ASCII without whitespace: safe to put in a header.
  return key && /^[\x21-\x7e]+$/.test(key) ? key : undefined
}

function readBaseUrl(): string | undefined {
  const raw = process.env.SHIPYARD_AI_BASE_URL?.trim() || readText(BASE_URL_FILE)
  if (!raw) return undefined
  try {
    const url = new URL(raw)
    return url.protocol === "https:" || url.protocol === "http:" ? raw.replace(/\/+$/, "") : undefined
  } catch {
    return undefined
  }
}

function writeCache(baseUrl: string, ids: string[]) {
  try {
    mkdirSync(CACHE_DIR, { recursive: true, mode: 0o700 })
    const tmp = `${CACHE_FILE}.${process.pid}.tmp`
    writeFileSync(tmp, JSON.stringify({ baseUrl, ids, fetchedAt: Date.now() }), { mode: 0o600 })
    renameSync(tmp, CACHE_FILE)
  } catch {}
}

function readCache(baseUrl: string): string[] | undefined {
  const cache = readJson<{ baseUrl?: string; ids?: string[] }>(CACHE_FILE)
  return cache?.baseUrl === baseUrl && Array.isArray(cache.ids) ? cache.ids : undefined
}

async function discover(baseUrl: string, key: string): Promise<string[] | undefined> {
  try {
    const res = await fetch(`${baseUrl}/models`, {
      headers: { Authorization: `Bearer ${key}` },
      // Never forward the key to another host.
      redirect: "error",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    })
    if (!res.ok) return undefined
    const body = (await res.json()) as { data?: GatewayModel[] }
    if (!Array.isArray(body.data)) return undefined
    return body.data.filter(isWanted).map((m) => m.id).sort()
  } catch {
    return undefined
  }
}

// Start from OpenCode's built-in OpenAI entry for the same ID (names, prices, variants),
// then apply the Codex catalog, whose limits match what a Codex-backed gateway serves.
function buildModel(id: string, template: any, codex: CodexModel | undefined) {
  const base = template
    ? structuredClone(template)
    : {
        type: "chat",
        name: codex?.display_name ?? id,
        capabilities: { tools: true, input: ["text"], output: ["text"] },
        variants: [],
        time: { released: 0 },
        cost: [{ input: 0, output: 0, cache: { read: 0, write: 0 } }],
        limit: { context: 128000, output: 128000 },
      }
  const model = { ...base, id, modelID: id, providerID: PROVIDER_ID, status: "active", enabled: true }
  if (codex?.context_window) model.limit = { context: codex.context_window, output: base.limit?.output ?? 128000 }
  if (codex?.input_modalities?.length) model.capabilities = { ...model.capabilities, input: codex.input_modalities }
  if (codex?.supported_reasoning_levels?.length) {
    const known = new Map((base.variants ?? []).map((v: any) => [v.id, v]))
    model.variants = codex.supported_reasoning_levels.map(
      ({ effort }) => known.get(effort) ?? { id: effort, settings: { reasoningEffort: effort } },
    )
  }
  return model
}

export default {
  id: "shipyard-models",
  async setup(ctx) {
    const baseUrl = readBaseUrl()
    const key = readKey()
    if (!baseUrl || !key) return

    let ids = await discover(baseUrl, key)
    if (ids) writeCache(baseUrl, ids)
    else ids = readCache(baseUrl) ?? []

    await ctx.provider.transform((catalog: any) => {
      if (ids.length === 0) return
      const openai = catalog.get("openai")
      const codex = new Map((readJson<{ models: CodexModel[] }>(CODEX_CATALOG)?.models ?? []).map((m) => [m.slug, m]))
      catalog.add({
        info: {
          id: PROVIDER_ID,
          name: PROVIDER_NAME,
          activation: "auto",
          package: PACKAGE,
          settings: { baseURL: baseUrl, apiKey: readKey() ?? key },
        },
        models: ids.map((id) => buildModel(id, openai?.models?.get?.(id), codex.get(id))),
      })
    })

    const timer = setInterval(async () => {
      const k = readKey()
      const next = k ? await discover(baseUrl, k) : undefined
      if (!next || next.join() === ids.join()) return
      ids = next
      writeCache(baseUrl, ids)
      await ctx.provider.reload()
    }, REFRESH_MS)
    timer.unref?.()
    return () => clearInterval(timer)
  },
} satisfies Plugin.Plugin
