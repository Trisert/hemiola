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
