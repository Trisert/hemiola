# Hemiola contributor guide

Hemiola is a headless, agent-first music engine. Prioritize reproducible CLI and MCP workflows, expressive performance and audio quality. Studio is a client of the same engine. Preserve its public APIs. Use Italian with the maintainer and English for public engineering artifacts unless requested otherwise.

## Starting a parallel session

1. Read the issue, dependencies, latest comments and applicable nested instructions. Check `git status -sb`, `git worktree list` and `git log -1 --oneline`. Verify that the required features exist on the selected base. Local engine work can be ahead of the published branch. A worktree does not inherit uncommitted changes.
2. Select one open `status:ready` issue. Check for an existing owner, comment with session alias, base SHA, branch, expected files and test plan, move to `status:in-progress`, then recheck for competing claims. Coordinate overlapping shared files explicitly. Never overwrite another session's changes.
3. Use a separate branch and worktree, e.g. `git worktree add -b fix/42-transients ../hemiola-42 <agreed-base-sha>`. Keep the main checkout and its running daemons intact. Give each worktree its own build output, socket, temporary files, sample root and exports. Keep sockets short enough for Unix limits.
4. Track exactly one status label: `backlog → ready → in-progress → review → testing → done`. An unmet dependency belongs in backlog. Mirror the status in Projects when available. P0 = corruption/blocker, P1 = reliability or audible quality, P2 = feature or efficiency, P3 = experiment. Recheck dependencies before promoting work.
5. Hand off the diff, exact test commands, measurements, limitations and a commit or authorized PR. Require independent review and verification before closing. Record any remaining blocker in the issue. Avoid autosquashing, merging, pushing, publishing releases or changing the managed installation without authorization.

## Working with agents

Give Astra the outcome, context, constraints, verification method and stopping conditions. Let it choose the implementation and test alternatives. Keep durable rules here; put task-specific state in the issue. For long work, checkpoint the base SHA, changes, results and unresolved questions. Finish independent work if another part is blocked. Ask before substituting a materially different deliverable.

Example: “Take issue #N on base SHA. Reproduce the failure on synthetic audio, preserve HMP2 compatibility and verify the fix against the baseline. Report the first failing stage and remaining uncertainty. No install or push.”

Challenge assumptions when evidence conflicts with them. When tuning prompts, start from the existing prompt, remove one unnecessary instruction at a time and compare the same tasks at production reasoning settings. Keep required formats and project conventions.

When delegation is authorized, use Gemini Helium High through AGY MCP/ACP for bounded development or independent review. Give each writer disjoint ownership. Ask reviewers for file/line evidence, counterexamples and a discriminating test. Inspect the returned diff or report and reproduce key claims independently. A completed tool call alone proves neither correctness nor delivery. Never pass private recordings, credentials or sensitive logs to external agents.

OpenAI references: [Astra prompting](https://developers.openai.com/api/docs/guides/latest-model/gpt-6.3-astra#prompting-best-practices), [AGENTS.md](https://developers.openai.com/codex/agent-configuration/agents-md), [worktrees](https://developers.openai.com/codex/environments/git-worktrees). Model capabilities depend on the active runtime. Claim listening only when audio was actually available to the model or a listener.

## Engine boundaries

- Rust owns hosting, PsychoScript compilation, validation, render plans, sample preparation, scheduling, CLI, MCP, daemon, analysis and updating. Blood supplies production DSP. Check the pinned toolchain and `engine/package.lock` before building. Keep Hemiola free of Python scripts and dependencies.
- Preserve generative PsychoScript sources, legacy v1 scripts, HMP2 v1/v2 layouts, native stereo and the browser mono compatibility bridge. Test changes through the real path: `shared/daw.js` → ProjectIR → Rust packing → Blood → PCM. A parameter accepted by JS can still disappear before packing. Inspect emitted flags, defaults and invalid values, especially master compressor bypass (bit 1).
- Keep experimental backends opt-in. Compare SFZ playback with production handling of zones, velocity, loops and round robin. Keep SF2, expression and convolution regression coverage. Prefer realistic phrasing and dynamics over adding presets without evaluation.
- Maintain strict validation, bounded allocations and caches, sample-root containment, content-based fingerprints, atomic outputs, rollback and revision guards. Compare warm and cold results after changing samples, sends, bus routes, sidechain keys and master settings. Respect limits in the checked-out engine; do not silently truncate long projects.

## Build and verification

Use the pinned Rust and Blood tools on `PATH`. From the repository root, as applicable:

```sh
export HEMIOLA_ROOT="$PWD"
export TMPDIR="$(mktemp -d "$HOME/.cache/hem.XXXXXXXX")"
export SB_DAEMON_SOCK="$TMPDIR/d.sock"
export HEMIOLA_SAMPLES="$TMPDIR/samples"
mkdir -p "$HEMIOLA_SAMPLES"
cargo build --manifest-path rust/Cargo.toml --release --locked
cargo test --manifest-path rust/Cargo.toml --release --locked --lib -- --test-threads=1
bun tests/daw-dsl.mjs
rust/target/release/hem guide start
git diff --check
```

Check `README.md` and test prerequisites for the current branch. Run `bun tests/rust-host.mjs` with a current debug binary for host changes, `bun tests/daemon-mcp.mjs` for protocol changes and `bun test ./tests/electronic.mjs` where available for electronic DSP. Test browser parity when changing shared code. Report missing dependencies and debug-only failures separately. Reproduce timeouts in isolation before changing limits. Do not mask a slow script by raising every RPC timeout.

Only stop the daemon you started. A stop timeout, stale PID file and live daemon are distinct conditions; check process identity and socket ownership before cleanup. Never use global process kills. Preserve old version-specific launchers, sockets and saved sessions. Only run the managed update procedure on an explicit update request such as “Aggiorna Hemiola”.

## Music and performance workflow

- Use Hemiola MCP for composition and iteration. Check `engine_info` compatibility, DSP version and sample root. Use the guide and instrument catalog. Strictly validate before `song_script`, inspect selectively, use guarded `song_patch` when supported, save a named snapshot, render, then analyze the actual WAV. Keep editable sources and versioned exports outside the repository. A temporary daemon snapshot is insufficient for durable recovery.
- Preserve the approved take. Document which files and engine revision are needed to reproduce it. Distinguish note transcription, additive HSP1 resynthesis and phase-preserving processing of supplied PCM. The latter requires source audio. Never present it as independent instrumental synthesis. Use only authorized local sources; keep recordings, derived profiles and private paths out of public issues, fixtures and commits.
- Benchmark one heavy job at a time. Record commit, toolchains, architecture, sample rate, frames, workload, cache state, CPU, peak RSS and wall time. Separate validation, preparation, rendering, encoding and analysis. Report actual tokenizer and input/output/cache counts separately. Avoid sending full scores or logs where a targeted inspection suffices.

## Audio fault isolation and anti-patterns

1. Capture timestamps, device, playback format and listener description. Preserve the reference and failing render. Compare aligned, loudness-matched PCM with several seconds of pre-roll. Change one variable at a time. Check stereo, mono and encoded playback. A short abrupt preview can change perception.
2. Measure clipping, true peak, loudness, dropouts, transient timing and band energy. Zero clipped samples does not exclude distortion. Chroma, timbre, bass and onset scores are diagnostics, never percentages of perceived fidelity. Avoid global EQ or lowering every kick on the basis of one excerpt.
3. Inspect HSP1 phase resets at unmatched births, frequency tracking during sweeps, residual band edges and noise-off controls. A phase-preserving control can narrow the fault; it does not prove a specific cause. For STFT use the actual overlap sum: periodic Hann analysis and synthesis with hop N/8 yields 3, N/4 yields 1.5. Test unity, edges, silence and impulses. Check that complementary stems sum back to input within a stated tolerance.
4. Compare pre-Blood planes, pre-master mix, master and PCM16. Check gain, pan, compressor, limiter, fade and quantization before interpreting residuals. Compressor bypass still leaves the soft limiter. Compare dense and paged buffers near 4096-frame boundaries. Repeat with synthetic fixtures and a separate numerical reference. Never infer a compiler defect from pre-alpha status or a single nonzero residual.
5. For a suspected Blood bug, minimize to a standalone synthetic reproducer with expected/actual output, platform, flags, package lock, toolchain version and tolerances. Compare supported native/WASM paths and isolated toolchains where possible. Separate Hemiola routing errors from DSP library and compiler defects. Get approval before external reporting.
