#!/usr/bin/env python3
import argparse
import fcntl
import json
import os
import re
import select
import shlex
import subprocess
import sys
import tarfile
import time
from pathlib import Path

HOME = Path.home()
DATA_DIR = HOME / ".local" / "share" / "hemiola"
BUILDS_DIR = DATA_DIR / "builds"
STATE_FILE = DATA_DIR / "updater-state.json"
LOG_FILE = DATA_DIR / "updater.log"
LINK = HOME / ".local" / "bin" / "hem"
ORIGIN_RE = re.compile(r"^(?:https://github\.com/|git@github\.com:|ssh://git@github\.com/)Trisert/hemiola\.git$")
PREPEND_PATH = [str(HOME / p) for p in (".cargo/bin", ".blood/toolchains/v0.0.22", ".local/bin")]

def log(msg: str) -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    line = f"{time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())} {msg}"
    print(line, flush=True)
    with LOG_FILE.open("a", encoding="utf-8") as fh:
        fh.write(line + "\n")

def run(cmd: list[str], cwd: Path | None = None, env: dict[str, str] | None = None, capture: bool = False) -> str:
    res = subprocess.run(cmd, cwd=cwd, env=env, text=True, capture_output=capture, check=True)
    return res.stdout.strip() if capture else ""

def git(repo: Path, *args: str, capture: bool = True) -> str:
    return run(["git", "-C", str(repo), *args], capture=capture)

def build_env(sock: Path | None = None, root: Path | None = None) -> dict[str, str]:
    env = os.environ.copy()
    env.pop("CARGO_TARGET_DIR", None)
    if root:
        env["CARGO_TARGET_DIR"] = str(root / "rust/target")
    env["PATH"] = os.pathsep.join(PREPEND_PATH + ([env["PATH"]] if env.get("PATH") else []))
    if sock is not None:
        env["SB_DAEMON_SOCK"] = str(sock)
    if root is not None:
        env["HEMIOLA_ROOT"] = str(root)
    return env

def sock_for(tag: str) -> Path:
    base = DATA_DIR / "sockets"
    sock = base / f"hm-{tag}.sock"
    if len(str(sock).encode()) > 100:
        sock = Path(f"/tmp/hm-{os.getuid()}") / f"s-{tag[:12]}.sock"
    sock.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    if sock.parent.is_symlink() or sock.parent.stat().st_uid != os.getuid() or sock.parent.stat().st_mode & 0o077:
        raise RuntimeError("socket directory must be private")
    return sock

def resolve_link(link: Path) -> Path:
    raw = Path(os.readlink(link))
    return (raw if raw.is_absolute() else link.parent / raw).resolve()

def is_managed(target: Path, repo: Path) -> bool:
    repo_bin = (repo / "rust" / "target" / "release" / "hem").resolve()
    return target == repo_bin or (target.name == "hem" and target.parent.parent == BUILDS_DIR.resolve())

def atomic_symlink(link: Path, target: Path) -> None:
    link.parent.mkdir(parents=True, exist_ok=True)
    tmp = link.parent / f".{link.name}.tmp.{os.getpid()}"
    os.symlink(str(target), tmp)
    try:
        os.replace(tmp, link)
    except BaseException:
        if tmp.is_symlink():
            tmp.unlink()
        raise

def write_state(data: dict) -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    tmp = DATA_DIR / f".updater-state.{os.getpid()}.tmp"
    tmp.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    os.replace(tmp, STATE_FILE)

def validate_repo(repo: Path, local: bool, do_fetch: bool) -> tuple[str, str, bool]:
    if not (repo / ".git").exists():
        raise RuntimeError(f"not a git source install: {repo}")
    origin = git(repo, "remote", "get-url", "origin")
    if not ORIGIN_RE.match(origin):
        raise RuntimeError(f"disallowed origin: {origin}")
    if git(repo, "symbolic-ref", "--short", "HEAD") != "main":
        raise RuntimeError("branch must be main")
    if git(repo, "status", "--porcelain", "--untracked-files=all"):
        raise RuntimeError("working tree is not clean")
    cur_sha = git(repo, "rev-parse", "HEAD")
    if local:
        return cur_sha, cur_sha, False
    if do_fetch:
        git(repo, "fetch", "--no-tags", "origin", "refs/heads/main:refs/remotes/origin/main", capture=False)
    target_sha = git(repo, "rev-parse", "origin/main")
    counts = git(repo, "rev-list", "--left-right", "--count", "HEAD...origin/main").split()
    ahead, behind = int(counts[0]), int(counts[1])
    if ahead and not behind and LINK.is_symlink() and resolve_link(LINK).parent.name.split("-")[0] == cur_sha:
        log(f"installed main is {ahead} local commit(s) ahead; keeping current build")
        return cur_sha, cur_sha, False
    if ahead > 0 or subprocess.run(["git", "-C", str(repo), "merge-base", "--is-ancestor", "HEAD", "origin/main"]).returncode != 0:
        raise RuntimeError(f"local main ahead or diverged (ahead={ahead}, behind={behind})")
    return cur_sha, target_sha, behind > 0

def stage_archive(repo: Path, sha: str) -> Path:
    BUILDS_DIR.mkdir(parents=True, exist_ok=True)
    stage = BUILDS_DIR / sha
    if stage.exists():
        stage = BUILDS_DIR / f"{sha}-{time.strftime('%Y%m%dT%H%M%SZ', time.gmtime())}-{os.getpid()}"
    tar_path = BUILDS_DIR / f".archive-{stage.name}-{os.getpid()}.tar"
    try:
        git(repo, "archive", "--format=tar", "-o", str(tar_path), sha, capture=False)
        with tarfile.open(tar_path, "r:") as tf:
            for m in tf.getmembers():
                p = m.name
                if not p or p.startswith("/") or "\\" in p or ".." in Path(p).parts:
                    raise RuntimeError(f"unsafe tar path: {p}")
                if m.isdev() or m.islnk():
                    raise RuntimeError(f"disallowed tar entry: {p}")
                if m.issym() and (m.linkname.startswith("/") or ".." in Path(os.path.normpath(os.path.join(os.path.dirname(p), m.linkname))).parts):
                    raise RuntimeError(f"unsafe symlink: {p} -> {m.linkname}")
        stage.mkdir(parents=False, exist_ok=False)
        run(["tar", "-xf", str(tar_path), "-C", str(stage), "--no-same-owner", "--no-same-permissions"])
    finally:
        if tar_path.exists():
            tar_path.unlink()
    return stage

def write_launcher(stage: Path, sock: Path) -> Path:
    bin_path = (stage / "rust" / "target" / "release" / "hem").resolve()
    launcher = stage / "hem"
    body = f"#!/bin/sh\nexport SB_DAEMON_SOCK={shlex.quote(str(sock))}\nexport HEMIOLA_ROOT={shlex.quote(str(stage))}\nexec {shlex.quote(str(bin_path))} \"$@\"\n"
    launcher.write_text(body, encoding="utf-8")
    launcher.chmod(0o755)
    return launcher

def verify_mcp(launcher: Path, stage: Path, env: dict[str, str], timeout: float = 15.0) -> None:
    err_path = stage / "mcp-verify.stderr"
    with err_path.open("w+", encoding="utf-8") as errf:
        proc = subprocess.Popen([str(launcher), "mcp"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=errf, cwd=stage, env=env)
        buf = b""
        fd = proc.stdout.fileno()
        def send(obj: dict) -> None:
            proc.stdin.write((json.dumps(obj) + "\n").encode())
            proc.stdin.flush()
        def recv(req_id: int) -> dict:
            nonlocal buf
            deadline = time.monotonic() + timeout
            while True:
                while b"\n" in buf:
                    line, buf = buf.split(b"\n", 1)
                    if line.strip():
                        msg = json.loads(line.decode("utf-8"))
                        if msg.get("id") == req_id:
                            return msg
                wait = deadline - time.monotonic()
                if wait <= 0 or not select.select([fd], [], [], wait)[0]:
                    raise TimeoutError(f"MCP response timeout for id={req_id}")
                chunk = os.read(fd, 4096)
                if not chunk:
                    raise RuntimeError("MCP server exited before responding")
                buf += chunk
        try:
            send({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2024-11-05", "capabilities": {}, "clientInfo": {"name": "hemiola-updater", "version": "1"}}})
            r1 = recv(1)
            if "error" in r1 or not isinstance(r1.get("result"), dict):
                raise RuntimeError(f"MCP initialize failed: {r1}")
            send({"jsonrpc": "2.0", "method": "notifications/initialized"})
            send({"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": "engine_info", "arguments": {}}})
            r2 = recv(2)
            res = r2.get("result")
            if "error" in r2 or not isinstance(res, dict) or res.get("isError"):
                raise RuntimeError(f"engine_info call failed: {r2}")
            info = res.get("structuredContent")
            if not isinstance(info, dict):
                texts = [c.get("text", "") for c in res.get("content", []) if isinstance(c, dict) and c.get("type") == "text"]
                info = next((json.loads(t) for t in texts if t.strip().startswith("{")), None)
            if not isinstance(info, dict) or info.get("compatible") is not True:
                raise RuntimeError(f"incompatible engine_info: {res}")
            log(f"verified DSP {info.get('dspVersion')} daemon PID {info['daemon']['pid']}")
        finally:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait(timeout=3)
            proc.stdin.close()
            proc.stdout.close()

def apply_update(repo: Path, local: bool) -> None:
    if not LINK.is_symlink():
        raise RuntimeError(f"{LINK} is not a symlink")
    old_target = resolve_link(LINK)
    if not is_managed(old_target, repo):
        raise RuntimeError(f"refusing to replace unmanaged symlink target: {old_target}")
    cur_sha, target_sha, has_update = validate_repo(repo, local, do_fetch=True)
    if old_target.is_file() and old_target.parent.name.split('-')[0] == target_sha and not has_update:
        log(f"up-to-date at {cur_sha} ({old_target})")
        return
    stage = stage_archive(repo, target_sha)
    sock = sock_for(stage.name[:24])
    env = build_env(sock, stage)
    run(["cargo", "build", "--release", "--locked"], cwd=stage / "rust", env=env)
    run(["cargo", "test", "--release", "--locked"], cwd=stage / "rust", env=env)
    launcher = write_launcher(stage, sock)
    run([str(launcher), "doctor"], cwd=stage, env=env)
    run([str(launcher), "check", "examples/v2-headless.js", "--strict"], cwd=stage, env=env)
    verify_mcp(launcher, stage, env)
    if resolve_link(LINK) != old_target or git(repo, "rev-parse", "HEAD") != cur_sha or git(repo, "status", "--porcelain"):
        raise RuntimeError("installation changed during build; switch cancelled")
    if not local:
        git(repo, "merge", "--ff-only", "--no-overwrite-ignore", target_sha, capture=False)
    write_state({"repo":str(repo), "previous": str(old_target), "current": str(launcher), "old_sha": cur_sha, "new_sha": target_sha, "local": local, "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())})
    atomic_symlink(LINK, launcher)
    log(f"switched {LINK}: {old_target} -> {launcher} ({cur_sha[:12]} -> {target_sha[:12]}, old daemon retained)")

def rollback(repo: Path) -> None:
    if not STATE_FILE.exists():
        raise RuntimeError(f"no saved state: {STATE_FILE}")
    state = json.loads(STATE_FILE.read_text(encoding="utf-8"))
    prev = Path(state["previous"]).resolve()
    if not prev.exists() or not is_managed(prev, repo):
        raise RuntimeError(f"invalid rollback target: {prev}")
    if not LINK.is_symlink():
        raise RuntimeError(f"{LINK} is not a symlink")
    cur = resolve_link(LINK)
    if not is_managed(cur, repo) or cur != Path(state["current"]):
        raise RuntimeError(f"refusing to rollback unmanaged symlink target: {cur}")
    atomic_symlink(LINK, prev)
    write_state({"repo":str(repo), "previous": str(cur), "current": str(prev), "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())})
    log(f"rolled back {LINK}: {cur} -> {prev} (old daemon retained)")

def main() -> int:
    ap = argparse.ArgumentParser(description="Hemiola git source updater")
    ap.add_argument("--repo", type=Path, default=Path(__file__).resolve().parents[1])
    ap.add_argument("--local", action="store_true", help="test clean committed local HEAD without fetch")
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--check", action="store_true")
    g.add_argument("--apply", action="store_true")
    g.add_argument("--rollback", action="store_true")
    args = ap.parse_args()
    repo = args.repo.resolve()
    try:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        lock = (DATA_DIR / "update.lock").open("a")
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if args.rollback:
            if args.local:
                raise RuntimeError("--local cannot be combined with --rollback")
            rollback(repo)
        elif args.check:
            cur, target, avail = validate_repo(repo, args.local, do_fetch=True)
            print(f"head={cur} target={target} update={avail} local={args.local}")
        else:
            apply_update(repo, args.local)
    except Exception as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
