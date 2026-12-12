# pi-top

Cross-platform **hardware + local-LLM-server resource monitor** for [Pi](https://pi.dev).

A live glance at CPU / GPU / RAM / swap and your local inference server, right inside the Pi TUI — so you can tell whether your model is saturating the GPU, whether KV cache is eating your RAM, or whether a second model just got loaded when it shouldn't have.

```
🟢 CPU 3% │ GPU 99% │ RAM 78% │ 190/256G │ 67° │ 2c
```

- **Footer** — one compact status line, always visible.
- **Detail panel** — toggle with `/pi-top` (hidden by default).
- **Alerts** — toast notifications when RAM pressure, swap, GPU memory, or KV cache cross a threshold (deduplicated, no spam).
- **Setup guidance** — tells you exactly what to install or configure when a source is missing (on launch/reload, and any time via `/pi-top-doctor`).

## ⚠️ Requirement: Pi must run on the GPU host

pi-top reads metrics **from the machine Pi itself runs on** (`macmon`, `/proc`, `nvidia-smi`, `lsof`, `localhost`). It has no way to see hardware on a different machine.

- ✅ **Works:** you run `pi` directly on the box that has the GPU / runs the model server.
- ❌ **Doesn't reflect the GPU:** you run `pi` on your laptop and connect over SSH to a remote GPU server, or Pi talks to an inference server on another host. In that case pi-top shows your *local* (laptop) machine, not the GPU host.

> A **remote daemon** (a tiny agent on the GPU host that pi-top queries over the network) is planned to cover the remote case. See [Roadmap](#roadmap).

## Install

```bash
pi install npm:@maxmo74/pi-top
```

Or from git:

```bash
pi install git:github.com/maxmo74/pi-top@v0.2.0
```

Then `/reload` (or restart Pi).

## Requirements

pi-top auto-detects what it can monitor and **tells you what's missing**. You need at least one source, and Pi must be running on the relevant host (see above).

| Platform | Source | Install | Covers | Required? |
|----------|--------|---------|--------|-----------|
| macOS (Apple Silicon) | [`macmon`](https://github.com/vladkens/macmon) | `brew install macmon` | CPU, RAM, swap, GPU util/mem/temp/power | Yes (for hardware) |
| Linux | `/proc` (built-in) | — | CPU, RAM, swap | Yes (built-in) |
| Linux (NVIDIA) | `nvidia-smi` | NVIDIA driver install | GPU util/mem/temp/power | Optional (GPU stats) |

### LLM server section (optional)

For the server section (loaded model, active sessions, KV headroom) run one of these **on the same host**, and make sure Pi-top can reach it:

| Server | Default port | What pi-top reads |
|--------|--------------|-------------------|
| [oMLX](https://github.com/cfeda531/OMLX) | `18971` | `/health` (engine pool, model memory) |
| [vLLM](https://github.com/vllm-project/vllm) | `8000` | `/metrics` (`gpu_cache_usage_perc`, request counts) + `/v1/models` |
| [llama.cpp](https://github.com/ggml-org/llama.cpp) (`llama-server`) | `8080` | `/props` (model) + `/metrics` (request counts) |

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
| `PI_TOP_HOST` | `localhost` | Server host (must be this machine — see requirement above) |
| `PI_TOP_PORT` | `18971` | Server port |
| `PI_TOP_SERVER` | `auto` | `auto` \| `omlx` \| `vllm` \| `llamacpp` |
| `PI_TOP_INTERVAL` | `5000` | Poll interval (ms) |
| `PI_TOP_RAM_WARN` | `85` | RAM % for 🟡 |
| `PI_TOP_RAM_CRIT` | `93` | RAM % for 🔴 |
| `PI_TOP_SWAP_WARN_MB` | `2048` | Swap MB for 🔴 |
| `PI_TOP_GPU_MEM_WARN` | `92` | GPU-mem % of total for 🟡 |
| `PI_TOP_KV_WARN` | `90` | KV-cache % for 🟡 (vLLM) |

Examples:

```bash
# macOS + oMLX (default): nothing to set
pi

# Linux + RTX 3090 + vLLM on :8000
PI_TOP_SERVER=vllm PI_TOP_PORT=8000 PI_TOP_SWAP_WARN_MB=1024 pi

# llama.cpp server on :8080
PI_TOP_SERVER=llamacpp PI_TOP_PORT=8080 pi
```

## Architecture (provider pattern)

Adding a new OS, GPU, or server means implementing one small interface — the UI, polling, detection, and alerts stay untouched:

```
extensions/pi-top/
├── index.ts              # orchestrator: detect -> poll -> render -> alert
├── types.ts              # Metrics + HwProvider / ServerProvider interfaces
├── detect.ts             # tool probing
├── connections.ts        # OS-aware client connection count
├── requirements.ts       # requirement matrix + setup notice text
└── providers/
    ├── hw-mac.ts         # macOS via macmon
    ├── hw-linux.ts       # Linux via /proc + nvidia
    ├── proc.ts           # Linux /proc CPU/RAM/swap
    ├── gpu-nvidia.ts     # nvidia-smi
    ├── prom.ts           # Prometheus text parser
    ├── server-omlx.ts    # oMLX /health
    ├── server-vllm.ts    # vLLM /metrics + /v1/models
    ├── server-llamacpp.ts# llama.cpp /props + /metrics
    └── server-select.ts  # probe + pick server provider
```

- `HwProvider.collect(run)` → partial `Metrics` (system + GPU fields it supports)
- `ServerProvider.collect(run)` → partial `Metrics` (model + connections + KV)

To add, say, AMD GPU support: add `providers/gpu-amd.ts`, detect `rocm-smi` in `index.ts`, and wire it into `hw-linux.ts`.

## Roadmap

- [x] vLLM server provider
- [x] llama.cpp server provider
- [ ] **Remote daemon** — run a tiny agent on the GPU host so pi-top can monitor a remote box when Pi runs elsewhere
- [ ] AMD GPU (`rocm-smi`)
- [ ] Multi-GPU aggregation / per-GPU breakdown
- [ ] macOS fallback when `macmon` is absent (`vm_stat` / `sysctl`)
- [ ] Sparkline / mini-bar rendering for utilization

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
   git tag v0.2.1 && git push origin v0.2.1
   ```
   The `publish.yml` workflow runs on the `v*` tag and publishes.

> First publish of a brand-new package: npm must know the package before it accepts a trusted publish. Either add the trusted publisher first, or do a one-time `npm login && npm publish` to create it, then rely on CI from then on.

## License

MIT
