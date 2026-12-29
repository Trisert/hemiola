# Isolating PsychoScript timeouts

The rollback test exercises the production session API with a one-note v1
fixture. It verifies revision and hash guards, the specific thrown error,
snapshot restore, and a cold and cached render. The full demo remains in
the host and daemon integration suites.

The separate profiling test evaluates the original demo and the control
at both tempos. It measures `Runtime::compile` and `Runtime::execute` on
the compiled program separately, with the same limits used by `run_guest`.
PsychoScript 0.10.3 starts the 8000 ms wall clock at VM execution. Slow
compilation can increase request latency without consuming that VM budget.

Run each command with and without `--release` on an idle host:

```sh
cargo test --manifest-path rust/Cargo.toml --locked --release --lib script_apply_rollback_snapshot_render -- --test-threads=1
cargo test --manifest-path rust/Cargo.toml --locked --release --lib profile_rollback_guests -- --ignored --nocapture --test-threads=1
```

The profile is opt-in because it intentionally exercises the slow case.
It reports a failed execution even when later cases succeed.

## Full demo at 100 BPM (#36)

Run the profile three times per build, sequentially. On Linux, `cpu_wait_ms`
reports thread CPU and runnable queue delay from `/proc/thread-self/schedstat`
in that order. Blocked time is separate; these counters need not sum to elapsed
time. Rendering and hashing happen outside the VM timer.

`fraction` runs the demo setup and one conversion without querying tracks.
`exact` changes only the query endpoint in the test converter, using the
known rational for this eight-second fixture. It checks the entire song
(including event timestamps) and the BLAKE3 digest of little-endian f32 PCM
against the original when execution succeeds. A timeout still fails the test.

At 120 BPM the endpoint is the integer 4. At 100 BPM, `8 / 2.4` becomes
`3.3333333333333335`. The bundled Fraction parser divides by 10 and compares
`0.33333333333333337` to `1 / 3` with strict equality. The search therefore
continues until the denominator exceeds 10,000,000 (3,333,335 iterations).
`queryArc` constructs a TimeSpan for each of four tracks, repeating that work.
The exact endpoint removes this search. This test does not justify rounding
arbitrary song boundaries or passing fraction objects to custom patterns.
