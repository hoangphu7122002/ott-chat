"""Shared import-graph builder for the ott-chat report scripts (chapters 4 and 7).

Pure standard library. Reads the TypeScript sources under a repository root, resolves every import to a file
inside the repository (using the `paths` of tsconfig.base.json and the `exports` of kernel and platform), and
returns the file-level import graph. Tests (any path with a `tests/` or `dist/` segment) are left out of the
main graph, the same exclusion .dependency-cruiser.cjs uses, and are available separately.

Method limits (see chapter 7): imports are found with a regular expression, not a TypeScript parser, so an
import inside a template string or a comment-looking string could be miscounted; dynamic import() with a
non-literal argument is not seen. The cross-check against dependency-cruiser (scripts/ch07_depcruise.sh) shows
whether this matters: it agrees on the number of resolved internal edges.
"""
from __future__ import annotations

import json
import re
import subprocess
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]  # the repository root (report/scripts/..)
SRC_DIRS = ["kernel/src", "platform/src", "services", "clients/web/src", "clients/admin/src", "tools/keepalive/src"]
EXTS = (".ts", ".tsx")
IMPORT_RE = re.compile(
    r"""(?:^|[;\n])\s*(?:import|export)\s+(?P<type>type\s+)?(?:[^'";]*?\s+from\s+)?['"](?P<spec>[^'"]+)['"]"""
    r"""|\bimport\(\s*['"](?P<dyn>[^'"]+)['"]\s*\)""",
    re.S,
)


def git_head(root: Path = ROOT) -> str:
    try:
        # the last commit that touched code: the report commits do not change what is measured
        return subprocess.check_output(
            ["git", "-C", str(root), "log", "-1", "--format=%h", "--", "services", "kernel", "platform", "clients", "tools"],
            text=True,
        ).strip()
    except Exception:  # noqa: BLE001
        return "unknown"


def is_test(rel: str) -> bool:
    parts = rel.split("/")
    return "tests" in parts or "dist" in parts or "node_modules" in parts


def list_sources(root: Path = ROOT, tests: bool = False) -> list[str]:
    out: list[str] = []
    for d in SRC_DIRS:
        base = root / d
        if not base.exists():
            continue
        for p in base.rglob("*"):
            if p.suffix in EXTS and p.is_file():
                rel = p.relative_to(root).as_posix()
                if "node_modules" in rel.split("/"):
                    continue
                if is_test(rel) == tests or (tests and is_test(rel)):
                    out.append(rel)
    return sorted(set(out))


def load_aliases(root: Path = ROOT) -> list[tuple[str, str]]:
    cfg = json.loads((root / "tsconfig.base.json").read_text())
    paths = cfg["compilerOptions"]["paths"]
    rules = []
    for pat, targets in paths.items():
        rules.append((pat.rstrip("*"), targets[0].rstrip("*")))
    rules.sort(key=lambda r: -len(r[0]))  # longest prefix first
    return rules


PKG_MAP = {
    "@ott/kernel": "kernel/src/index.ts",
    "@ott/platform": "platform/src/index.ts",
    "@ott/platform/postgres": "platform/src/postgres/index.ts",
    "@ott/platform/http": "platform/src/http/index.ts",
    "@ott/platform/storage": "platform/src/storage/index.ts",
}


class Resolver:
    def __init__(self, root: Path = ROOT):
        self.root = root
        self.aliases = load_aliases(root)

    def _try(self, base: str) -> str | None:
        cands = [base]
        if base.endswith(".js"):
            cands += [base[:-3] + ".ts", base[:-3] + ".tsx"]
        cands += [base + ".ts", base + ".tsx", base + "/index.ts", base + "/index.tsx"]
        for c in cands:
            if (self.root / c).is_file():
                return c
        return None

    def resolve(self, src: str, spec: str) -> tuple[str, str]:
        """Return ('file', path) | ('external', package) | ('builtin', name) | ('unresolved', spec)."""
        if spec.startswith("node:"):
            return "builtin", spec
        if spec.startswith("."):
            base = (Path(src).parent / spec).as_posix()
            norm = str(Path(base))  # collapses ..
            r = self._try(norm.replace("\\", "/"))
            return ("file", r) if r else ("unresolved", spec)
        if spec in PKG_MAP:
            return "file", PKG_MAP[spec]
        for prefix, target in self.aliases:
            if spec.startswith(prefix) and prefix != "":
                r = self._try(target + spec[len(prefix):])
                if r:
                    return "file", r
        if spec.startswith("@ott/") or any(spec.startswith(p) for p, _ in self.aliases if p.endswith("/")):
            return "unresolved", spec
        pkg = "/".join(spec.split("/")[:2]) if spec.startswith("@") else spec.split("/")[0]
        return "external", pkg


def parse_imports(text: str) -> list[tuple[str, bool]]:
    """(specifier, is_type_only) for every static import/export-from and literal dynamic import."""
    # blank out comments so commented-out imports are not counted
    text = re.sub(r"/\*.*?\*/", lambda m: "\n" * m.group(0).count("\n"), text, flags=re.S)
    text = re.sub(r"(?m)^\s*//.*$", "", text)
    found = []
    for m in IMPORT_RE.finditer(text):
        spec = m.group("spec") or m.group("dyn")
        if spec:
            found.append((spec, bool(m.group("type"))))
    return found


def component_of(path: str) -> str:
    """Map a repository path to a component name: <service>/<layer>, kernel, platform/<sub>, clients/<x>."""
    p = path.split("/")
    if p[0] == "kernel":
        return "kernel"
    if p[0] == "platform":
        sub = p[2] if len(p) > 3 else "(root)"
        return f"platform/{sub}"
    if p[0] == "clients":
        return f"clients/{p[1]}"
    if p[0] == "tools":
        return f"tools/{p[1]}"
    if p[0] == "services":
        svc = p[1]
        if p[2] == "contract":
            return f"{svc}/contract"
        if p[2] == "internal":
            layer = p[3]
            if layer == "adapters":
                return f"{svc}/adapters-{'in' if p[4] == 'inbound' else 'out' if p[4] == 'outbound' else p[4]}"
            return f"{svc}/{layer}"
        return f"{svc}/{p[2]}"
    return p[0]


def layer_of(comp: str) -> str:
    """Generic layer name used to aggregate across services."""
    if "/" in comp and comp.split("/")[0] in {"ai", "analytics", "chat", "identity", "moderation", "notification", "realtime"}:
        return comp.split("/", 1)[1]
    return comp


def service_of(path: str) -> str | None:
    p = path.split("/")
    return p[1] if p[0] == "services" and len(p) > 2 else None


def build(root: Path = ROOT, tests: bool = False):
    """Return (files, edges, externals, unresolved). edges: {(src,dst): {'type_only': bool}}."""
    res = Resolver(root)
    files = list_sources(root, tests=tests)
    edges: dict[tuple[str, str], dict] = {}
    ext: dict[str, set[str]] = defaultdict(set)  # package -> files
    builtin: dict[str, set[str]] = defaultdict(set)
    unresolved: list[tuple[str, str]] = []
    for f in files:
        text = (root / f).read_text(encoding="utf-8", errors="replace")
        for spec, tonly in parse_imports(text):
            kind, tgt = res.resolve(f, spec)
            if kind == "file":
                if tgt == f:
                    continue
                if not tests and is_test(tgt):
                    continue
                e = edges.setdefault((f, tgt), {"type_only": True})
                e["type_only"] = e["type_only"] and tonly
            elif kind == "external":
                ext[tgt].add(f)
            elif kind == "builtin":
                builtin[tgt].add(f)
            else:
                unresolved.append((f, spec))
    return files, edges, ext, builtin, unresolved
