"""Chapter 4: the data model as the migrations define it.   python3 report/scripts/ch04_schema.py

Parses services/*/db/migrations/*.sql and platform/db/migrations/*.sql (the source of truth, docs/reference/data-model.md)
and writes report/data/ch04-tables.csv (one row per table) and report/data/ch04-constraints.txt (what the migrations
declare: primary keys, unique indexes, and the count of FOREIGN KEY and CHECK clauses outside comments).
MEASURED: table and column counts (CREATE TABLE bodies plus ALTER TABLE ... ADD COLUMN), key columns, presence of deleted_at, FOREIGN KEY / CHECK counts.
Limit: a regular-expression parse of the SQL; it handles the two styles in the repo (pg_dump output and hand-written)
and was checked by hand against the baseline files.
"""
from __future__ import annotations

import csv
import re
from pathlib import Path

import ott_graph as g

ROOT = g.ROOT
OUT = ROOT / "report" / "data"
MIG = sorted(list((ROOT / "services").glob("*/db/migrations/*.sql")) + list((ROOT / "platform/db/migrations").glob("*.sql")))
OWNER_DB = {  # where the schema lives today, from docs/reference/data-model.md and terraform/live/dev/neon.tf
    "identity": "Supabase", "notification": "Supabase", "ai": "Supabase", "chat": "Neon ott-chat",
    "analytics": "Neon ott-analytics", "public": "Supabase (platform) / Neon ott-analytics (copy)",
}


def strip_sql_comments(sql: str) -> str:
    sql = re.sub(r"--[^\n]*", "", sql)
    sql = re.sub(r"/\*.*?\*/", "", sql, flags=re.S)
    sql = re.sub(r"(?is)comment\s+on\s+.*?;", "", sql)
    return sql


def parse() -> tuple[dict, dict]:
    tables: dict[str, dict] = {}
    notes: dict[str, int] = {"foreign_key": 0, "check": 0, "references": 0}
    for p in MIG:
        raw = p.read_text()
        sql = strip_sql_comments(raw)
        notes["foreign_key"] += len(re.findall(r"(?i)\bforeign\s+key\b", sql))
        notes["check"] += len(re.findall(r"(?i)\bcheck\s*\(", sql))
        notes["references"] += len(re.findall(r"(?i)\breferences\b", sql))
        for m in re.finditer(r"(?is)create\s+table\s+(?:if\s+not\s+exists\s+)?(\w+)\.(\w+)\s*\((.*?)\n\)\s*;", sql):
            schema, name, body = m.group(1), m.group(2), m.group(3)
            cols, pk = [], []
            for line in body.split("\n"):
                line = line.strip().rstrip(",")
                if not line:
                    continue
                low = line.lower()
                if low.startswith("primary key"):
                    pk = [c.strip() for c in re.search(r"\((.*?)\)", line).group(1).split(",")]
                    continue
                if low.startswith(("constraint", "unique", "foreign", "check")):
                    continue
                cm = re.match(r'"?(\w+)"?\s+(.*)', line)
                if cm:
                    cols.append(cm.group(1))
                    if "primary key" in low:
                        pk.append(cm.group(1))
            tables[f"{schema}.{name}"] = dict(schema=schema, table=name, columns=cols, pk=pk, file=str(p.relative_to(ROOT)))
        for m in re.finditer(r"(?is)alter\s+table\s+(?:only\s+)?(\w+)\.(\w+)\s+(add\s+column\s[^;]*);", sql):
            key = f"{m.group(1)}.{m.group(2)}"
            if key in tables:
                for cm in re.finditer(r"(?i)add\s+column\s+(?:if\s+not\s+exists\s+)?\"?(\w+)\"?", m.group(3)):
                    tables[key]["columns"].append(cm.group(1))
                    tables[key]["added"] = tables[key].get("added", 0) + 1
        for m in re.finditer(r"(?is)alter\s+table\s+only\s+(\w+)\.(\w+)\s+add\s+constraint\s+\w+\s+primary\s+key\s*\((.*?)\)", sql):
            key = f"{m.group(1)}.{m.group(2)}"
            if key in tables:
                tables[key]["pk"] = [c.strip() for c in m.group(3).split(",")]
        for m in re.finditer(r"(?is)create\s+unique\s+index\s+(?:if\s+not\s+exists\s+)?(\w+)\s+on\s+(\w+)\.(\w+)", sql):
            key = f"{m.group(2)}.{m.group(3)}"
            if key in tables:
                tables[key].setdefault("unique", []).append(m.group(1))
    return tables, notes


if __name__ == "__main__":
    tables, notes = parse()
    with open(OUT / "ch04-tables.csv", "w", newline="") as fh:
        w = csv.writer(fh)
        w.writerow(["schema", "table", "database", "columns", "primary_key", "deleted_at", "unique_indexes", "migration"])
        for k, t in sorted(tables.items()):
            w.writerow([t["schema"], t["table"], OWNER_DB.get(t["schema"], "?"), len(t["columns"]), "+".join(t["pk"]),
                        "yes" if "deleted_at" in t["columns"] else "no", " ".join(t.get("unique", [])), t["file"]])
    by_schema: dict[str, int] = {}
    for t in tables.values():
        by_schema[t["schema"]] = by_schema.get(t["schema"], 0) + 1
    lines = [f"code commit {g.git_head()}", f"{len(MIG)} migration files, {len(tables)} CREATE TABLE statements",
             "tables per schema: " + ", ".join(f"{k}={v}" for k, v in sorted(by_schema.items())),
             f"FOREIGN KEY clauses outside comments: {notes['foreign_key']}; CHECK clauses: {notes['check']}; REFERENCES: {notes['references']}",
             f"tables without deleted_at: " + ", ".join(sorted(k for k, t in tables.items() if 'deleted_at' not in t['columns'])),
             f"tables without a primary key found: " + (", ".join(sorted(k for k, t in tables.items() if not t['pk'])) or "none"),
             f"total columns: {sum(len(t['columns']) for t in tables.values())}",
             f"columns added by ALTER TABLE ADD COLUMN: {sum(t.get('added', 0) for t in tables.values())} on {sum(1 for t in tables.values() if t.get('added'))} tables"]
    (OUT / "ch04-constraints.txt").write_text("\n".join(lines) + "\n")
    print("\n".join(lines))
