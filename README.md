# pi-top

Cross-platform **hardware + local-LLM-server resource monitor** for [Pi](https://pi.dev).

A live glance at CPU / GPU / RAM / swap and your local inference server, right inside the Pi TUI — so you can tell whether your model is saturating the GPU, whether KV cache is eating your RAM, or whether a second model just got loaded when it shouldn't have.

```
🟢 CPU 3% │ GPU 99% │ RAM 78% │ 190/256G │ 67° │ 2c
```

- **Footer** — one compact status line, always visible.
- **Detail panel** — `toggle with /pi-top`, hidden by default.
- **Alerts** — toast notifications when RAM pressure, swap, or GPU memory cross a threshold (deduplicated, no spam).

## Install

```bash
pi install npm:pi-top
```

Or from git:

```bash
pi install git:github.com/maxmo74/pi-top@v0.1.0
```

Then `/reload` (or restart Pi).

## Requirements

pi-top auto-detects what it can monitor. You need at least one source:

| Platform | Source | Install | Covers |
|----------|--------|---------|--------|
| macOS (Apple Silicon) | [`macmon`](https://github.com/vladkens/macmon) | `brew install macmon` | CPU, RAM, swap, GPU util/mem/temp/power |
| Linux | `/proc` (built-in) | — | CPU, RAM, swap |
| Linux (NVIDIA) | `nvidia-smi` | driver install | GPU util/mem/temp/power |

For the **server** section (loaded model, connection count), pi-top currently supports **oMLX** (`/health`). vLLM / Ollama / llama.cpp are planned.

If a source is missing, its section is simply omitted from the UI.

## Commands

| Command | Description |
|---------|-------------|
| `/pi-top` | Toggle the detailed resource panel |
| `/pi-top-status` | Print a one-shot full report |

## Configuration

Set via environment variables before launching Pi:

| Variable | Default | Meaning |
|----------|---------|---------|
| `PI_TOP_HOST` | `localhost` | Server host |
| `PI_TOP_PORT` | `18971` | Server port (oMLX default) |
| `PI_TOP_SERVER` | `omlx` | Server provider (`omlx`; others planned) |
| `PI_TOP_INTERVAL` | `5000` | Poll interval (ms) |
| `PI_TOP_RAM_WARN` | `85` | RAM % for 🟡 |
| `PI_TOP_RAM_CRIT` | `93` | RAM % for 🔴 |
| `PI_TOP_SWAP_WARN_MB` | `2048` | Swap MB for 🔴 |
| `PI_TOP_GPU_MEM_WARN` | `92` | GPU-mem % of total for 🟡 |

Example (a 24 GB RTX 3090 box running vLLM on port 8000 — server section not yet supported, but hardware is):

```bash
PI_TOP_PORT=8000 PI_TOP_RAM_WARN=80 PI_TOP_SWAP_WARN_MB=1024 pi
```

## Architecture (provider pattern)

Adding a new OS, GPU, or server means implementing one small interface — the UI, polling, detection, and alerts stay untouched:

```
extensions/pi-top/
├── index.ts              # orchestrator: detect -> poll -> render -> alert
├── types.ts              # Metrics + HwProvider / ServerProvider interfaces
├── detect.ts             # tool/endpoint probing
├── connections.ts        # OS-aware client connection count
└── providers/
    ├── hw-mac.ts         # macOS via macmon
    ├── hw-linux.ts       # Linux via /proc + nvidia
    ├── proc.ts           # Linux /proc CPU/RAM/swap
    ├── gpu-nvidia.ts     # nvidia-smi
    └── server-omlx.ts    # oMLX /health
```

- `HwProvider.collect(run)` → partial `Metrics` (system + GPU fields it supports)
- `ServerProvider.collect(run)` → partial `Metrics` (model + connections)

To add, say, AMD GPU support: add `providers/gpu-amd.ts`, detect `rocm-smi` in `detect.ts`, and wire it into `hw-linux.ts`.

## Roadmap

- [ ] vLLM, Ollama, llama.cpp server providers
- [ ] AMD GPU (`rocm-smi`)
- [ ] Multi-GPU aggregation / per-GPU breakdown
- [ ] macOS fallback when `macmon` is absent (`vm_stat` / `sysctl`)
- [ ] Sparkline / mini-bar rendering for utilization

## Development

Run against a local checkout without installing:

```bash
pi -e ./extensions/pi-top/index.ts
```

## License

MIT
