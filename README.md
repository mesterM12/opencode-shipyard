# opencode-shipyard

An [OpenCode](https://opencode.ai) plugin that adds a self-hosted
[CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI)-style gateway ("Shipyard") as the
`shipyard` provider, with its model list **discovered from the gateway** instead of written into
`opencode.jsonc`.

- **Discovery:** at startup it reads `GET <base-url>/models` (3 s timeout) and refreshes every
  10 minutes, reloading the provider when the list changes. If the gateway is unreachable it uses
  the last list it saw.
- **GPT only:** it keeps models with `owned_by: "openai"` whose ID starts with `gpt-`, and drops
  `gpt-image-*`. Anthropic models are left out on purpose, so Claude is used through Claude Code.
- **Metadata:** names, prices and reasoning variants come from OpenCode's built-in OpenAI entry for
  the same ID. If `~/.cache/shipyard-ai/codex-models.json` exists (a Codex model catalog filtered to
  the gateway's models), its context windows, input types and reasoning levels take precedence,
  because a Codex-backed gateway serves those limits.

Tested with OpenCode 2.4.5. The plugin uses OpenCode's `provider.transform` plugin hook.

## Setup

1. Save the gateway's client API key (not the management key):

   ```sh
   mkdir -p ~/.config/shipyard-ai && chmod 700 ~/.config/shipyard-ai
   (umask 077; read -rs key && printf '%s' "$key" > ~/.config/shipyard-ai/api-key)
   ```

2. Clone this repository somewhere permanent and run the installer with your gateway URL:

   ```sh
   git clone https://github.com/mesterM12/opencode-shipyard.git ~/.local/share/opencode-shipyard
   ~/.local/share/opencode-shipyard/install.sh https://your-gateway.example/v1
   ```

   The installer symlinks `shipyard-models.ts` into `~/.config/opencode/plugins/` and saves the URL
   to `~/.config/shipyard-ai/base-url`. `SHIPYARD_AI_BASE_URL` overrides that file.

3. Optionally make it the default model in `~/.config/opencode/opencode.jsonc`, and remove any
   hand-written `shipyard` provider block:

   ```jsonc
   { "model": "shipyard/gpt-6.2-sol" }
   ```

4. Restart OpenCode's background service and check the list:

   ```sh
   opencode service restart
   opencode models | grep '^shipyard/'
   ```

## Files

| Path | Purpose |
| --- | --- |
| `~/.config/shipyard-ai/base-url` | Gateway base URL ending in `/v1` |
| `~/.config/shipyard-ai/api-key` | Gateway client API key, read on every refresh |
| `~/.cache/shipyard-ai/codex-models.json` | Optional Codex catalog for limits and effort levels |
| `~/.cache/shipyard-ai/opencode-models.json` | Last discovered model IDs, mode 600 |

The key is only sent to the configured gateway; redirects are refused. Update with `git pull`.
