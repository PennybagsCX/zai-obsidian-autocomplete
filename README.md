# ZAI Obsidian Autocomplete

Predictive inline text completion in [Obsidian](https://obsidian.md) powered by **Z.ai GLM models** — the same AI models available through the VibeAround/Codex coding plan. This project bridges the [Copilot Auto Completion](https://github.com/j0rd1smit/obsidian-copilot-auto-completion) Obsidian plugin to Z.ai's GLM models via a lightweight local proxy.

Think of it as Windsurf Cascade-style autocomplete, but inside your Obsidian vault.

## Architecture

```
┌─────────────────────────┐
│   Obsidian Editor       │
│   (typing in a note)    │
└────────────┬────────────┘
             │ ghost text request
             │ POST /v1/chat/completions
             ▼
┌─────────────────────────┐
│   Local Proxy           │
│   :11435                │
│   (proxy.mjs)           │
│                         │
│  - Strips system prompt │
│  - Truncates to 500 ch  │
│  - Converts to Responses│
│    API format           │
│  - Sets reasoning:none  │
└────────────┬────────────┘
             │ POST /v1/responses
             ▼
┌─────────────────────────┐
│   VibeAround Proxy      │
│   :12359                │
│   (Codex runtime)       │
└────────────��────────────┘
             │
             ▼
┌─────────────────────────┐
│   Z.ai GLM Models       │
│   (glm-4.5-air, etc.)   │
└─────────────────────────┘
```

The proxy translates OpenAI-compatible `chat/completions` requests (which the Obsidian plugin sends) into Z.ai's `responses` API format (which VibeAround expects), then wraps the response back in the `THOUGHT/LANGUAGE/ANSWER` format the plugin's chain-of-thought regex requires.

## Prerequisites

- **Node.js** (v18+ recommended)
- **Obsidian** (latest)
- **Copilot Auto Completion** plugin (from Obsidian Community Plugins)
- **Z.ai coding plan** (via VibeAround/Codex) — the same plan used for Codex chat sessions
- **VibeAround proxy** running on `127.0.0.1:12359`

## Installation

### 1. Install the Obsidian Plugin

1. Open Obsidian → Settings → Community Plugins
2. Turn off **Restricted Mode** if enabled
3. Click **Browse** and search for **"Copilot Auto Completion"** (by j0rd1smit)
4. Install and enable it

### 2. Run the Proxy

**Quick start** (foreground):

```bash
node proxy/proxy.mjs 11435
```

**Or use the install script** (sets up launchd auto-start):

```bash
bash scripts/install.sh
```

### 3. Configure the Plugin

In Obsidian → Settings → Copilot Auto Completion, set:

| Setting | Value |
|---------|-------|
| API Provider | OpenAI |
| API Key | `zai-proxy` |
| API URL | `http://127.0.0.1:11435/v1/chat/completions` |
| Model | `glm-4.5-air` |
| Max Tokens | `256` |
| Temperature | `0.3` |
| Delay (ms) | `500` |
| System Message | (leave default or clear it — the proxy strips it anyway) |

### 4. Toggle It On

Click the toggle in the plugin settings or use the command palette (`Cmd+P` → "Copilot Auto Completion: Toggle"). You should see a notification confirming it's active. Start typing in any note — ghost text completions will appear inline.

## How It Works

### Request Flow

1. The Obsidian plugin detects a pause while typing and sends a `POST /v1/chat/completions` request to the local proxy on port `11435`.
2. The proxy extracts the user's text context from the messages, truncates to the last **500 characters** to minimize input tokens and latency.
3. It converts the request to Z.ai's **Responses API** format (`POST /v1/responses`) with:
   - `reasoning.effort: "none"` — disables GLM hidden reasoning tokens for faster responses
   - Model name normalization (e.g., `glm-4.5-air` → `GLM-4.5-Air`)
4. The response is forwarded to VibeAround on `:12359`, which proxies to Z.ai GLM.
5. The proxy extracts the text output and wraps it in the `THOUGHT/LANGUAGE/ANSWER` format the plugin's chain-of-thought regex expects.
6. The plugin parses the `ANSWER` field and renders it as inline ghost text.

### Critical Detail: data.json Format

The Obsidian plugin stores its settings in `<vault>/.obsidian/plugins/copilot-auto-completion/data.json`. This file **must** be wrapped in a `settings` object:

```json
{
  "settings": {
    "apiProvider": "openai",
    "apiKey": "zai-proxy",
    "apiUrl": "http://127.0.0.1:11435/v1/chat/completions",
    "model": "glm-4.5-air",
    "maxTokens": 256,
    "temperature": 0.3,
    "delay": 500
  }
}
```

**If the settings are not wrapped in `{ "settings": { ... } }`, the plugin will silently fail to load on restart and disappear from the plugins list.** This is a critical gotcha — if the plugin vanishes after restarting Obsidian, check this file first.

### Model Mapping

The proxy normalizes model names:

| Plugin Setting | Z.ai Model |
|---------------|------------|
| `glm-4.5-air` | `GLM-4.5-Air` (recommended — fastest) |
| `glm-4.7` | `GLM-4.7` |
| `glm-5` | `GLM-5` |
| `glm-5.1` | `GLM-5.1` |
| `glm-5-turbo` | `GLM-5-Turbo` |

`glm-4.5-air` is recommended for the best latency.

## Auto-Start with launchd

The `scripts/install.sh` script sets up a macOS launchd agent that starts the proxy automatically on login and restarts it if it crashes.

- **Plist**: `~/Library/LaunchAgents/com.zai.obsidian-proxy.plist`
- **Logs**: `/tmp/zai-obsidian-proxy.log`, `/tmp/zai-obsidian-proxy.err`
- **Detailed log**: `/tmp/zai-obsidian-proxy-detailed.log`

Manual control:

```bash
# Load (start)
launchctl load ~/Library/LaunchAgents/com.zai.obsidian-proxy.plist

# Unload (stop)
launchctl unload ~/Library/LaunchAgents/com.zai.obsidian-proxy.plist

# Check status
launchctl list | grep zai
```

## Known Limitations

- **Latency**: 30-60 seconds per completion on some requests due to GLM hidden reasoning tokens. Setting `reasoning.effort: "none"` helps, but the round-trip through VibeAround adds overhead. This is most noticeable on longer completions.
- **No streaming**: The proxy waits for the full response before returning. Inline completions appear all at once rather than character-by-character.
- **Single model at a time**: The proxy maps one model per instance. Run multiple instances on different ports if you need different models simultaneously.

## Troubleshooting

### Plugin disappears on Obsidian restart

Check `<vault>/.obsidian/plugins/copilot-auto-completion/data.json`. The settings **must** be wrapped in `{ "settings": { ... } }`. If the file has settings at the top level without the wrapper, the plugin fails to parse and silently unloads.

### Ghost text appears but is empty

The response from Z.ai may be empty or the `ANSWER:` extraction failed. Check `/tmp/zai-obsidian-proxy-detailed.log` for the actual response content. If `max_output_tokens` is set too low in the request, GLM may spend all tokens on hidden reasoning and return nothing visible.

### No requests reach the proxy

Ensure the plugin is toggled **ON** (check the toggle in settings — toggling off shows a notification, toggling on may not). Verify the API URL in plugin settings points to `http://127.0.0.1:11435/v1/chat/completions`.

### Connection refused on :11435

The proxy isn't running. Start it manually with `node proxy/proxy.mjs 11435` or check if launchd loaded it:

```bash
launchctl list | grep zai
cat /tmp/zai-obsidian-proxy.err
```

### Health check

```bash
curl http://127.0.0.1:11435/health
# Expected: {"status":"ok"}
```

## Uninstall

```bash
bash scripts/uninstall.sh
```

This stops the proxy, removes the launchd agent, and cleans up files. The Obsidian plugin itself remains installed (disable it manually in Obsidian settings).

## License

MIT — see [LICENSE](LICENSE).
