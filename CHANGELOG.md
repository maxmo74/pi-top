# Changelog

All notable changes to `pi-top` are documented here.

## [0.2.0] - 2026-01-12

### Added
- **vLLM server provider** — `/metrics` (`vllm:gpu_cache_usage_perc`, request counts) + `/v1/models`. KV cache shown as a percentage.
- **llama.cpp server provider** — `/props` (model) + `/metrics` (request counts).
- **Server auto-detection** — `PI_TOP_SERVER=auto` (new default) probes oMLX / vLLM / llama.cpp signatures on the configured host:port.
- **KV-cache metric + alert** (`PI_TOP_KV_WARN`, default 90%).
- **Setup notice** — on launch/reload, pi-top tells you exactly which sources are missing and how to install/configure them.
- **`/pi-top-doctor`** command — full matrix of detected sources, resolved config, alert thresholds, and install hints.
- **Prometheus text parser** helper (`providers/prom.ts`).

### Changed
- Published as scoped package `@maxmo74/pi-top`.
- Server section shows the model name without a redundant `(1/1)` count for single-model servers.

### Documented
- Prominent requirement: **Pi must run on the GPU host** — pi-top reads local hardware only. Remote monitoring via a daemon is on the roadmap.

## [0.1.0] - 2026-01-12

Initial release.

### Added
- Cross-platform resource monitor as a Pi extension (footer status + toggleable detail panel + threshold alerts).
- Provider-based architecture (`HwProvider` / `ServerProvider`) for easy extension to new OS/GPU/server combinations.
- macOS hardware provider via `macmon` (CPU, RAM, swap, GPU util/mem/temp/power).
- Linux hardware provider via `/proc` (CPU, RAM, swap) + `nvidia-smi` (GPU).
- oMLX server provider via `/health` (loaded model, model count, memory ceiling, live connection count).
- Auto-detection of available sources at session start; unavailable sections are omitted.
- Commands `/pi-top` (toggle detail panel) and `/pi-top-status` (full report).
- Configuration via `PI_TOP_*` environment variables.
