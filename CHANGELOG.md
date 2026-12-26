# Changelog

All notable changes to `pi-top` are documented here.

## [0.8.0]

- **Shared-daemon mode is now ON by default.** All Pi processes on one host share a single collector process (auto-spawn + auto-attach + self-reap), so hardware/server/`lsof` are polled once instead of once-per-Pi. Disable with `PI_TOP_SHARED=off`. Loopback-only, no token, silent fallback to in-process collection if the daemon can't start.

## [0.7.1]

- Rename the connection-count label from `N client proc.` to `N sessions` (clearer; same meaning — client processes connected to the server).

## [0.7.0]

- **Shared-daemon mode** (`PI_TOP_SHARED=1`): many Pi processes on one host now share a single set of collectors. The first Pi spawns a detached `pi-top serve` (via `process.execPath`, no shell/PATH assumptions — identical on macOS and Linux); the rest attach to it. This collapses N× hardware + server + `lsof` polling down to 1×. The daemon self-reaps ~2 minutes after the last Pi stops polling, so nothing is left orphaned. Falls back to in-process collection if the daemon can't start. Opt out with `PI_TOP_SHARED=off` (default).

## [0.6.8]

- Retry Prometheus discovery after startup outages and refresh exporter detection every minute.
- Reject ambiguous Prometheus series and mixed hosts with a diagnostic instead of choosing the first value.
- Rescan after three consecutive missing server samples in the extension and daemon, respecting pinned settings.

## [0.6.7]

- Omit absent macmon, AMD and NVIDIA readings instead of displaying zero or converting missing temperatures to 32°F.
- Track RAM, swap, GPU memory and KV alerts independently across missing readings and recovery.
- Distinguish unavailable server metrics from idle clients, detect partial remote samples, and label discrete VRAM separately from unified memory.

## [0.6.6]

- Add `PI_TOP_TEMP_UNIT=c|f` (default `c`) to show GPU temperature in °F. Metrics are still stored internally in °C; only the display converts.

## [0.6.5]

- A sample now stores only the fields a source actually reported: missing sensors render as `—` instead of a misleading `0`, and a vanished sensor can no longer silently clear a live threshold alert (alert state is preserved until a source recovers).
- Single shared footer/widget/status formatter for power and values, so the three views can't drift.

## [0.6.4]

- Prefer Mac system power in the footer and explicitly label GPU-only fallback readings.

## [0.6.3]

- Show GPU power draw in the footer using the existing sample, including fractional watts below 1 W.

## [0.6.2] - 2026-12-12

- Discover inference servers on known loopback ports in local and daemon modes. Retry when none match, keep the selected endpoint stable, and rescan with `/pi-top-doctor`. Explicit ports and Prometheus mode retain single-endpoint probing.

## [0.6.1] - 2026-12-12

- Ship the standalone daemon as JavaScript and test the installed tarball before publishing.
- Require authentication for non-loopback listeners; tokens are accepted in bearer headers, not URLs.
- Serialize polling, mark unavailable snapshots stale, and preserve alert state during outages.
- Distinguish request gauges, client processes, and advertised model counts. Fix TGI model IDs and AMD memory units.

## [0.6.0] - 2026-01-12

### Added
- **Ollama** provider — `/api/ps` (loaded models + VRAM size) and `/api/tags` (total). No KV metric on Ollama, so it fills the oMLX-style model fields.
- **TGI** (Hugging Face Text Generation Inference) provider — `/info` + `/metrics` (`tgi_slot_usage` → KV %, `tgi_queue_size` + `tgi_batch_current_size` → active requests).
- **Generic OpenAI-compatible** provider — `GET /v1/models` catch-all covering LM Studio, MLC-LLM, text-generation-webui, etc. (model id/count only). Selected **last** in auto-detect so it never shadows a specific server, and acts as graceful fallback when a vLLM/llama.cpp server has `/metrics` disabled.
- `PI_TOP_SERVER` now also accepts `ollama`, `tgi`, `openai`.

### Changed
- Auto-detect order: omlx → vllm → tgi → llama.cpp → ollama → generic OpenAI.
- Refreshed package description + keywords and README (server table, config, architecture tree) for the Pi package gallery.

## [0.5.0] - 2026-01-12

### Added
- **AMD GPU support (Linux)** via `providers/gpu-amd.ts`. Primary source is the **`amdgpu` kernel driver via sysfs** (`/sys/class/drm/cardN/device/...`), which reports GPU util/VRAM/temp/power correctly for **both ROCm/HIP and Vulkan** backends (there is no `vulkan-smi`; the driver is the backend-agnostic source). `rocm-smi --showallinfo --json` is a best-effort fallback.
- Auto-detection: on Linux, NVIDIA wins if present, otherwise AMD is probed (sysfs counters or `rocm-smi`). Applies to both the extension and `pi-top serve`.

### Changed
- Requirements matrix / `/pi-top-doctor` now cover AMD with a Vulkan-aware hint.

### Notes
- Server section already worked for AMD+Vulkan (llama.cpp / vLLM expose their own endpoints regardless of GPU backend).
- First GPU only (multi-GPU remains roadmap).

## [0.4.1] - 2026-01-12

### Changed
- Docs only: README rewritten to reflect **local / daemon / Prometheus** modes (the old "Pi must run on the GPU host" requirement is now just the default *local* mode), updated install version, `PI_TOP_HOST` note, and the architecture tree (now lists `bin/`, `serve.ts`, `runner-local.ts`, and the remote providers). No code changes.

## [0.4.0] - 2026-01-12

### Added
- **pi-top daemon** — the same npm package, a second entry point. `pi-top serve` (or `npx @maxmo74/pi-top serve`) runs the existing collectors as a tiny HTTP server and serves a merged JSON (`/metrics`, `/health`) with hardware **and** server fields in one hop. For hosts not already in Prometheus.
- `PI_TOP_REMOTE` / `PI_TOP_REMOTE_TOKEN` — point the Pi extension at a remote daemon; the footer/widget/alerts are unchanged.
- `bin/pi-top.ts` CLI (native TypeScript, Node ≥ 22.18, no build step); bumped `engines` accordingly.
- README: daemon setup, flags, and daemon-vs-Prometheus guidance.

## [0.3.0] - 2026-01-12

### Added
- **Remote hardware via Prometheus** — set `PI_TOP_PROM_URL` and hardware metrics are read from an existing Prometheus (PromQL over the HTTP API), so there is **no agent to install** when the GPU host is already scraped. Auto-detects the metric family: `macmon` (via `macmon serve`), `node_exporter`, `dcgm_exporter`, or `nvidia_gpu_exporter`.
- `PI_TOP_PROM_URL`, `PI_TOP_PROM_TOKEN`, `PI_TOP_PROM_INSTANCE` configuration.
- Prometheus HTTP client (`providers/prom-client.ts`) and provider (`providers/hw-prometheus.ts`).
- `/pi-top-doctor` reports remote (Prometheus) vs local scope.
- README: full Prometheus setup guide, including installing Prometheus + node_exporter + `macmon serve` on macOS (Apple Silicon GPU metrics need no DCGM).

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
