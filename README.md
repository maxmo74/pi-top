# pi-top

Cross-platform **hardware + local-LLM-server resource monitor** for [Pi](https://pi.dev).

A live glance at CPU / GPU / RAM / swap and your local inference server, right inside the Pi TUI — so you can tell whether your model is saturating the GPU, whether KV cache is eating your RAM, or whether a second model just got loaded when it shouldn't have.

```
🟢 CPU 3% │ GPU 99% │ RAM 78% │ 190/256G │ 67° │ Mac 48.0W │ 2 client proc.
```

- **Footer** — one compact status line, on macOS, `Mac …W` is the system power reported by macmon (not AC wall power). If unavailable, `GPU …W` shows GPU-only draw when reported.
- **GPU memory** — `VRAM 21/24G` means 21 GiB used out of 24 GiB on a discrete GPU. Apple Silicon shares system RAM, so its memory reading stays unlabelled.
- **Missing data** — `—` means no reading. `Server unavailable` means a previously detected server returned no metrics; `0 client proc.` is a measured count. Missing readings do not reset threshold alerts.
- **Detail panel** — toggle with `/pi-top` (hidden by default).
- **Alerts** — toast notifications when RAM pressure, swap, GPU memory, or KV cache cross a threshold (deduplicated, no spam).
- **Setup guidance** — tells you exactly what to install or configure when a source is missing (on launch/reload, and any time via `/pi-top-doctor`).

## Modes: local (default) or remote

By default pi-top reads metrics **from the machine Pi itself runs on** (`macmon`, `/proc`, `nvidia-smi`, `lsof`, `localhost`). That's the simplest setup and what most users want: run `pi` directly on the box that has the GPU / runs the model server.

If your GPU/model server is on a **different machine**, you have two **remote** options (neither needs an agent on the Pi side):

| Mode | Use when | Enable with |
|------|----------|-------------|
| **Local** (default) | Pi runs on the GPU host | *(nothing — just `pi`)* |
| **Daemon** | host not already in Prometheus | `PI_TOP_REMOTE` + run `pi-top serve` on the host |
| **Prometheus** | host already scraped by Prometheus | `PI_TOP_PROM_URL` |

> ⚠️ With no remote mode set, pi-top always shows the machine **Pi runs on**. If you run `pi` on your laptop and SSH to a GPU server, you'll see your laptop — set up **Daemon** or **Prometheus** mode to see the GPU host instead.

## Install

```bash
pi install npm:@maxmo74/pi-top
```

Or from git:

```bash
pi install git:github.com/maxmo74/pi-top@v0.6.2
```

Then `/reload` (or restart Pi). For **remote** monitoring you also run the same package as a daemon on the GPU host — see [Remote hardware via the pi-top daemon](#remote-hardware-via-the-pi-top-daemon-no-prometheus):

```bash
npx @maxmo74/pi-top serve --port 8787     # on the GPU host
```

## Requirements

pi-top auto-detects what it can monitor and **tells you what's missing**. You need at least one source. In **local** mode these run on the machine Pi runs on; in **remote** mode they run on the GPU host (the daemon) or are scraped by Prometheus.

| Platform | Source | Install | Covers | Required? |
|----------|--------|---------|--------|-----------|
| macOS (Apple Silicon) | [`macmon`](https://github.com/vladkens/macmon) | `brew install macmon` | CPU, RAM, swap, GPU util/mem/temp/power | Yes (for hardware) |
| Linux | `/proc` (built-in) | — | CPU, RAM, swap | Yes (built-in) |
| Linux (NVIDIA) | `nvidia-smi` | NVIDIA driver install | GPU util/mem/temp/power | Optional (GPU stats) |
| Linux (AMD) | `amdgpu` sysfs (fallback `rocm-smi`) | amdgpu driver (in-kernel) | GPU util/mem/temp/power | Optional (GPU stats) |

> **AMD + Vulkan:** there is no `vulkan-smi`. pi-top reads AMD GPUs from the **`amdgpu` kernel driver via sysfs**, which reports correctly whether your inference backend is **ROCm/HIP or Vulkan** (llama.cpp Vulkan, LM Studio, etc.) — because both go through the same driver. `rocm-smi` is only a fallback. The **server** section already works with Vulkan, since `llama-server` exposes `/props` + `/metrics` regardless of backend.

### LLM server section (optional)

For the server section (loaded model, active sessions, KV headroom) run one of these **on the same host**, and make sure Pi-top can reach it:

| Server | Default port | What pi-top reads |
|--------|--------------|-------------------|
| [oMLX](https://github.com/cfeda531/OMLX) | `18971` | `/health` (engine pool, model memory) |
| [vLLM](https://github.com/vllm-project/vllm) | `8000` | `/metrics` (`gpu_cache_usage_perc`, request counts) + `/v1/models` |
| [llama.cpp](https://github.com/ggml-org/llama.cpp) (`llama-server`) | `8080` | `/props` (model) + `/metrics` (request counts) |
| [Ollama](https://ollama.com) | `11434` | `/api/ps` (loaded models, VRAM) + `/api/tags` (total) |
| [TGI](https://github.com/huggingface/text-generation-inference) (HF) | `80`/`3000` | `/info` + `/metrics` (`tgi_slot_usage` = KV, queue/batch) |
| **Any OpenAI-compatible** (LM Studio, MLC-LLM, text-gen-webui, …) | varies | `/v1/models` (model id/count) — generic fallback |

### Local server discovery

Start Pi on the inference host, or run `pi-top serve` there and point Pi at the daemon. Neither needs a model-server port for a standard local setup. The collector checks **loopback only**, using read-only API signatures (no inference requests or model loads).

| Collector mode | Where discovery happens |
|---|---|
| Local Pi | On Pi’s machine. With no port set, check oMLX `18971`, vLLM `8000`, llama.cpp `8080`, Ollama `11434`, TGI `3000`, and OpenAI-compatible `1234`, in that preference order. |
| Daemon | On the daemon’s machine, using the same defaults when Pi requests metrics. The Pi client contacts only `PI_TOP_REMOTE`. |
| Prometheus | No server discovery from scrape targets or across ports. Hardware comes from Prometheus; the independent server probe uses the configured host and port (default `localhost:18971`). |

If nothing matches, collection continues and retries discovery with exponential backoff (up to one minute, on poll boundaries). Once selected, only that server is polled. After three consecutive empty or failed samples, the next poll rescans within the configured kind and port limits. `/pi-top-doctor` explicitly rescans, lists matching endpoints, and keeps the current selection if still available.

To narrow local discovery to Ollama, set `PI_TOP_SERVER=ollama` (or pass `--server ollama` on the daemon). To use a custom port, set `PI_TOP_PORT` or pass `--server-port`: **only that port** is probed. A non-loopback `PI_TOP_HOST` also uses a single endpoint (`18971` unless overridden). There is no LAN scan.

If a source is missing, its section is omitted from the UI and pi-top shows a setup notice.

## First run

On launch (and on every `/reload`) pi-top checks what it found and, if anything is missing, shows a notice like:

```
pi-top setup:
  ok   CPU / RAM / GPU (macmon)
  MISSING Server (LLM server @ localhost:18971) — start your server, or set PI_TOP_SERVER / PI_TOP_PORT ...
```

Run **`/pi-top-doctor`** anytime for the full matrix (what's detected, resolved config, alert thresholds, and install hints).

## Commands

| Command | Description |
|---------|-------------|
| `/pi-top` | Toggle the detailed resource panel |
| `/pi-top-status` | Print a one-shot full report |
| `/pi-top-doctor` | Diagnose sources, config, and what to install |

## Configuration

Set via environment variables before launching Pi:

| Variable | Default | Meaning |
|----------|---------|---------|
| `PI_TOP_HOST` | `localhost` | Server host to probe (local mode; ignored in `PI_TOP_REMOTE` mode) |
| `PI_TOP_PORT` | mode-dependent | Pin one server port; see Local server discovery above |
| `PI_TOP_SERVER` | `auto` | `auto` \| `omlx` \| `vllm` \| `llamacpp` \| `ollama` \| `tgi` \| `openai` |
| `PI_TOP_INTERVAL` | `5000` | Poll interval (ms) |
| `PI_TOP_RAM_WARN` | `85` | RAM % for 🟡 |
| `PI_TOP_RAM_CRIT` | `93` | RAM % for 🔴 |
| `PI_TOP_SWAP_WARN_MB` | `2048` | Swap MB for 🔴 |
| `PI_TOP_GPU_MEM_WARN` | `92` | GPU-mem % of total for 🟡 |
| `PI_TOP_KV_WARN` | `90` | KV-cache % for 🟡 (vLLM) |
| `PI_TOP_TEMP_UNIT` | `c` | GPU temperature unit: `c` or `f` (metrics are stored in °C) |
| `PI_TOP_PROM_URL` | _(unset)_ | Prometheus base URL — if set, **hardware comes from Prometheus** (remote mode) |
| `PI_TOP_PROM_TOKEN` | _(unset)_ | Optional bearer token for authenticated Prometheus |
| `PI_TOP_PROM_INSTANCE` | _(unset)_ | Prometheus `instance=~"…"` selector to pick the GPU host |
| `PI_TOP_REMOTE` | _(unset)_ | pi-top **daemon** URL — if set, hardware **and** server come from it (remote mode) |
| `PI_TOP_REMOTE_TOKEN` | _(unset)_ | Bearer token matching the daemon's `--token` |
| `PI_TOP_SHARED` | `off` | `1` = share one local daemon across all Pi processes on this host (see **Multi-Pi**) |
| `PI_TOP_SHARED_PORT` | `8799` | Loopback port for the shared daemon |

Examples:

```bash
# macOS + oMLX (default): nothing to set
pi

# Linux + RTX 3090 + vLLM on :8000
PI_TOP_SERVER=vllm PI_TOP_PORT=8000 PI_TOP_SWAP_WARN_MB=1024 pi

# llama.cpp server on :8080
PI_TOP_SERVER=llamacpp PI_TOP_PORT=8080 pi
```

## Remote hardware via Prometheus (no agent)

If your GPU/model server is on a **different machine** than where Pi runs, pi-top can read hardware metrics from an **existing Prometheus** instead of local tools — so there is **no agent to install** if the host is already scraped. Set `PI_TOP_PROM_URL` and pi-top runs a few PromQL queries against the Prometheus HTTP API.

```bash
PI_TOP_PROM_URL=http://prom:9090 PI_TOP_PROM_INSTANCE="gpuhost.*" pi
```

pi-top auto-detects which metric family Prometheus has and reads CPU/RAM/GPU from whichever exists:

| Family | Source | Covers |
|--------|--------|--------|
| `macmon` | `macmon serve` | Apple Silicon: CPU, RAM, swap, GPU util/mem/temp/power |
| `node_exporter` | Prometheus node exporter | CPU, RAM, swap |
| `dcgm_exporter` | NVIDIA DCGM | GPU util/mem/temp/power |
| `nvidia_gpu_exporter` | NVIDIA (alt) | GPU util/mem/temp/power |

Typical combos: **Mac** = `macmon` alone; **Linux** = `node_exporter` (CPU/RAM) + `dcgm_exporter` or `nvidia_gpu_exporter` (GPU).

> The **server** section (model, sessions, KV) is independent — point `PI_TOP_HOST` at the remote server, or scrape vLLM/llama.cpp into the same Prometheus.

### Install Prometheus on the Mac (Apple Silicon)

Yes — Prometheus and node_exporter both run on macOS via Homebrew, and **macmon has a built-in Prometheus exporter** (so Apple Silicon GPU metrics need no NVIDIA/DCGM):

```bash
brew install prometheus node_exporter

# Export Apple Silicon CPU/GPU/RAM/power in Prometheus format.
# IMPORTANT: macmon defaults to port 9090 (collides with Prometheus) and binds 0.0.0.0.
# Bind localhost and use a non-9090 port:
macmon serve --host 127.0.0.1 --port 9470
#   auto-start at boot (optional): sudo macmon serve --install
#   avoid --processes on any reachable port (it exports process names/pids)
```

`prometheus.yml` scrape config for the Mac:

```yaml
scrape_configs:
  - job_name: gpuhost
    static_configs: [{ targets: ["127.0.0.1:9470", "127.0.0.1:9100"] }] # macmon + node_exporter
```

Exporter discovery retries after an empty startup with exponential backoff (1–60 seconds, on poll boundaries). Once connected, pi-top checks for new exporters every minute. It rejects ambiguous hardware samples instead of mixing hosts or picking an arbitrary GPU. `/pi-top-doctor` reports the issue. Different exporter ports on one host are fine; if several GPUs or duplicate series still match, filter them upstream.

For a single-host Prometheus, just run `PI_TOP_PROM_URL=http://localhost:9090 pi`. For multiple hosts, set `PI_TOP_PROM_INSTANCE` to a regex matching that host's `instance` label (defaults to the scrape target address, e.g. `"127.0.0.1:.*"`).

### Install on Linux (NVIDIA)

```bash
# CPU/RAM/swap
sudo apt install prometheus-node-exporter     # Debian/Ubuntu; brew on macOS
# GPU — pick one:
sudo apt install datacenter-gpu-manager       # then run dcgm-exporter (preferred)
#   or run https://github.com/utkuozdemir/nvidia_gpu_exporter
```

Scrape `:9100` (node_exporter) and the DCGM exporter (`:9400`) in `prometheus.yml`, then point pi-top at it with `PI_TOP_PROM_INSTANCE` set to that host's `instance` label.

### Security

Bind exporters to `127.0.0.1` and reach Prometheus over an **SSH tunnel** (no open port, reuses SSH auth):

```bash
ssh -L 9090:localhost:9090 gpuhost     # then PI_TOP_PROM_URL=http://localhost:9090
```

If you must expose Prometheus directly, put it behind a reverse proxy with auth and set `PI_TOP_PROM_TOKEN`.

## Remote hardware via the pi-top daemon (no Prometheus)

If the GPU host is **not** already scraped by Prometheus, run the **pi-top daemon** on it — it's the *same npm package*, just a different entry point. No build, no extra install beyond `macmon` (macOS) or `nvidia-smi` (Linux).

```bash
# On the GPU / model host (Pi does not need to be installed there):
npx @maxmo74/pi-top serve --port 8787            # or: npm i -g @maxmo74/pi-top && pi-top serve

# On the Pi machine: forward the daemon's loopback port. Leave this running.
ssh -N -L 8787:127.0.0.1:8787 gpuhost

# In another terminal on the Pi machine:
PI_TOP_REMOTE=http://127.0.0.1:8787 pi
```

The daemon runs the same collectors and serves one merged JSON (`GET /metrics`) with **both** hardware and server fields, so it covers everything in one hop. Flags:

| Flag | Default | Meaning |
|------|---------|---------|
| `--host` | `127.0.0.1` | Bind address (keep localhost; tunnel to reach it) |
| `--port` | `8787` | Port |
| `--token` | _(none)_ | Require `Authorization: Bearer <token>`. Prefer setting `PI_TOP_REMOTE_TOKEN` on both ends rather than passing a secret on the command line. Non-loopback binds require authentication; use SSH or TLS to protect the token in transit. |
| `--server` | `auto` | Model server to probe locally: `auto\|omlx\|vllm\|llamacpp\|ollama\|tgi\|openai` |
| `--server-port` | auto | Pin a single model-server port instead of checking local defaults |

Run it at boot with systemd/launchd, or behind an SSH tunnel like the Prometheus mode:

```bash
ssh -L 8787:localhost:8787 gpuhost     # then PI_TOP_REMOTE=http://localhost:8787
```

> **Daemon vs Prometheus:** use the **daemon** when the host isn't in Prometheus; use **Prometheus** (`PI_TOP_PROM_URL`) when it already is. They're mutually exclusive; if both are set, the daemon (`PI_TOP_REMOTE`) wins.

## Running many Pi processes on one host

By default each Pi process runs its own collectors, so N Pi windows mean N× `macmon`/`nvidia-smi`/`/proc` reads, N× server polls, and N× `lsof` every interval. On a single GPU host that's wasteful.

Set **`PI_TOP_SHARED=1`** and all Pi processes on the host share **one** daemon instead: the first Pi to start spawns a detached `pi-top serve` on loopback `:8799`; every other Pi attaches to it. Hardware, server, and `lsof` are then collected **once**, not once-per-Pi.

```bash
PI_TOP_SHARED=1 pi   # in every Pi terminal on this host
```

- The daemon **binds loopback only** and needs no token (same posture as the manual daemon).
- It **self-reaps ~2 minutes** after the last Pi stops polling, so nothing is left orphaned when you close your terminals.
- Spawn uses the same `node` running Pi (`process.execPath`) — no shell or PATH assumptions, so it behaves identically on **macOS and Linux**.
- If the daemon can't start (port busy in a way it can't recover, unsupported env), pi-top silently falls back to in-process collection.
- Opt out with `PI_TOP_SHARED=off` (the default). Use `PI_TOP_SHARED_PORT` to move the port. `/pi-top-doctor` shows `Scope: SHARED local daemon` when active.

This is the local-host counterpart to the remote daemon above: `PI_TOP_REMOTE` points at a daemon on *another* host; `PI_TOP_SHARED` runs and shares one on *this* host.

## Architecture (provider pattern)

Adding a new OS, GPU, or server means implementing one small interface — the UI, polling, detection, and alerts stay untouched:

```
bin/
└── pi-top.ts             # CLI source; prepack emits standalone JavaScript under dist/

extensions/pi-top/
├── index.ts              # orchestrator: detect -> poll -> render -> alert
├── types.ts              # Metrics + HwProvider / ServerProvider interfaces
├── detect.ts             # tool probing
├── connections.ts        # OS-aware client connection count
├── requirements.ts       # requirement matrix + setup notice text
├── runner-local.ts       # child_process Runner (collectors outside Pi)
├── serve.ts              # daemon: serve collectors as JSON over HTTP
└── providers/
    ├── hw-mac.ts         # macOS via macmon
    ├── hw-linux.ts       # Linux via /proc + nvidia
    ├── hw-prometheus.ts  # remote hw via Prometheus PromQL
    ├── hw-remote.ts      # remote hw+server via pi-top daemon
    ├── shared-daemon.ts  # spawn/attach a shared local daemon (multi-Pi dedup)
    ├── proc.ts           # Linux /proc CPU/RAM/swap
    ├── gpu-nvidia.ts     # nvidia-smi
    ├── gpu-amd.ts        # amdgpu sysfs (ROCm + Vulkan) with rocm-smi fallback
    ├── prom.ts           # Prometheus text parser
    ├── prom-client.ts    # Prometheus HTTP/PromQL client
    ├── server-omlx.ts    # oMLX /health
    ├── server-vllm.ts    # vLLM /metrics + /v1/models
    ├── server-llamacpp.ts# llama.cpp /props + /metrics
    ├── server-ollama.ts  # Ollama /api/ps + /api/tags
    ├── server-tgi.ts     # HF TGI /info + /metrics
    ├── server-openai.ts  # generic OpenAI-compatible /v1/models
    └── server-select.ts  # probe + pick server provider
```

- `HwProvider.collect(run)` → partial `Metrics` (system + GPU fields it supports)
- `ServerProvider.collect(run)` → partial `Metrics` (model + connections + KV)

To add, say, AMD GPU support: add `providers/gpu-amd.ts`, detect `rocm-smi` in `index.ts`, and wire it into `hw-linux.ts`.

## Roadmap

- [x] vLLM server provider
- [x] llama.cpp server provider
- [x] **Remote hardware via Prometheus** (`PI_TOP_PROM_URL`) — read a host already scraped by Prometheus, no agent
- [x] **Remote daemon** (`pi-top serve`) — same npm package, different entry; for hosts not already in Prometheus
- [x] **Shared-daemon mode** (`PI_TOP_SHARED=1`) — many Pi processes on one host share one daemon's collectors (auto-spawn + self-reap)
- [x] **AMD GPU** — via amdgpu sysfs (works for ROCm **and Vulkan**), `rocm-smi` fallback
- [x] **Ollama**, **TGI**, and generic **OpenAI-compatible** server providers
- [ ] Multi-GPU aggregation / per-GPU breakdown
- [ ] SGLang provider (Prometheus `sglang:*` metrics)

## Development

Run against a local checkout without installing:

```bash
pi -e ./extensions/pi-top/index.ts
```

## Publishing (maintainers)

Releases go to npm via **GitHub Actions + npm Trusted Publishing** (OIDC) — no npm token is stored in the repo, and published versions carry provenance (same mechanism as the Pi fork).

1. One-time: on npmjs.com → package **Settings → Trusted publishing → Add publisher**:
   - Owner: `maxmo74` · Repository: `pi-top` · Workflow: `publish.yml`
2. Bump `version` in `package.json` + update `CHANGELOG.md`, then:
   ```bash
   git tag v0.4.2 && git push origin v0.4.2
   ```
   The `publish.yml` workflow runs on the `v*` tag and publishes.

> First publish of a brand-new package: npm must know the package before it accepts a trusted publish. Either add the trusted publisher first, or do a one-time `npm login && npm publish` to create it, then rely on CI from then on.

## License

MIT
