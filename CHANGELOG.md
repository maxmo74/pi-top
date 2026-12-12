# Changelog

All notable changes to `pi-top` are documented here.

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
