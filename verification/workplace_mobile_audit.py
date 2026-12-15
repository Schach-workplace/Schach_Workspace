"""Check the M01 documentation baseline from the repository root. No network or writes."""

from collections import Counter
from graphlib import TopologicalSorter
from pathlib import Path
import re

BASE = Path("docs/workplace-mobile-audit")
MASTER = BASE.parent / "workplace-mobile-feature-parity-uiux-revamp-plan.md"


def table(text):
    for line in text.splitlines():
        if line.startswith("| ") and line.endswith(" |"):
            yield line[2:-2].split(" | ")


def check_routes(rows):
    # This repository uses literal registrations or a variable prefix plus suffix.
    # Stop on unknown syntax so new forms are reviewed rather than silently skipped.
    source = {}
    fallbacks = 0
    for path in Path("backend/platform").glob("*.go"):
        if path.name.endswith("_test.go"):
            continue
        aliases = {}
        for number, line in enumerate(path.read_text(encoding="utf8").splitlines(), 1):
            alias = re.search(r'(\w+)\s*(?::=|=)\s*"(/api/[^"]*)"', line)
            if alias:
                aliases[alias[1]] = alias[2]
            if not line.strip().startswith("s.route("):
                continue
            if 's.route("/api/", func(' in line:
                fallbacks += 1
                continue
            entry = re.fullmatch(r's\.route\((.+), (?:s\.)?(\w+)\)', line.strip())
            if not entry:
                entry = re.match(r's\.route\((".*?"), (func)\(', line.strip())
            assert entry, (path, number)
            key = "".join(x.strip('"') if x.startswith('"') else aliases[x]
                          for x in entry[1].split("+"))
            assert key not in source, key
            source[key] = (entry[2], path.as_posix(), number)
    assert fallbacks == 1
    registered = {}
    for ident, route, handler, _ in rows:
        if not ident.startswith("<a "):
            continue
        verb, url = re.search(r"\*\*(\w+)\*\* <code>([^<]+)</code>", route).groups()
        key = f"{verb} {url}"
        assert key not in registered, key
        path, number = re.search(r"\(\.\./\.\./(.+?)#L(\d+)\)", route).groups()
        name = handler.split()[0]
        registered[key] = (name, path, int(number))
        path, number = re.search(r"\(\.\./\.\./(.+?)#L(\d+)\)", handler).groups()
        line = Path(path).read_text(encoding="utf8").splitlines()[int(number) - 1]
        assert re.search(r"\b" + name + r"\(", line), ident
    assert source == registered, source.items() ^ registered.items()
    assert len(source) == 265


def main():
    if not __debug__:
        raise RuntimeError("Run with Python assertions enabled")
    plan = MASTER.read_text(encoding="utf8")
    docs = {p.stem: p.read_text(encoding="utf8") for p in BASE.glob("*.md")}
    assert len(docs) == 9
    check_routes(table(docs["routes"]))
    features = [r for r in table(docs["parity"]) if r[0].startswith("<a ")]
    gaps = [r[0][-7:] for r in features]
    assert sorted(gaps) == [f"GAP-{i:03}" for i in range(1, 145)]
    assert len({r[1] for r in features}) == 22
    findings = next(r for r in table(plan) if r[0] == "Module" and "Missing" in r[1])
    module_rows = {r[0]: r for r in table(plan) if "parity.md#gap-" in str(r)}
    for index, platform in enumerate(("Android", "iOS"), 4):
        counts = Counter(r[index] for r in features)
        summary = next(r for r in table(plan) if r[0] == platform and len(r) == 9)
        for col, label in enumerate(("Missing", "Partially Implemented",
                                     "UI/UX Improvement Required"), 1):
            expected = {r[0][-3:]: r[1] for r in features if r[index] == label}
            listed = [(n, name) for name, row in module_rows.items()
                      for n in re.findall(r"#gap-(\d+)", row[col])]
            assert sorted(listed) == sorted(expected.items()), label
            assert counts[label] == int(summary[col + 1])
            assert f"({counts[label]})" in findings[col]
        assert counts["Not Verified"] == int(summary[5])
        assert len(features) == int(summary[1])
    tasks = {r[0]: r for r in table(docs["tasks"]) if re.fullmatch(r"M\d\d-T\d\d", r[0])}
    headings = re.findall(r"^### (M\d\d-T\d\d) ", docs["tasks"], re.M)
    assert sorted(headings) == sorted(tasks) and len(tasks) == 41
    subtasks = re.findall(r"^- (M\d\d-T\d\d-ST\d\d) ", docs["tasks"], re.M)
    assert sorted(subtasks) == sorted(f"{t}-ST0{i}" for t in tasks for i in (1, 2))
    cases = [r for r in table(docs["cases"]) if r[0].startswith("TC-")]
    ids = {r[0] for r in cases}
    assert len(cases) == len(ids) == 402
    graph = {}
    for task, (_, _, _, dep, state, span) in tasks.items():
        section = docs["tasks"].split("### " + task + " ")[1].split("### ")[0]
        assert f"**{state}**" in section, task
        deps = dep.replace("M05-*", ",".join(t for t in tasks if t.startswith("M05")))
        graph[task] = [s.strip() for s in deps.split(",") if s.strip().startswith("M")]
        count = int(span[-3:])
        assert {c for c in ids if task in c} == {f"TC-{task}-{i:03}" for i in range(1, count + 1)}
        if task.startswith("M05"):
            assigned = set(re.findall(r"GAP-\d+", section.split("- Scope")[1].splitlines()[0]))
            covered = Counter(re.search(r"GAP-\d+", r[1])[0] for r in cases if task in r[0])
            assert covered == Counter({g: 2 for g in assigned}), task
    assert set(TopologicalSorter(graph).static_order()) == set(tasks)
    mapped = Counter(re.search(r"GAP-\d+", r[1])[0] for r in cases if r[0].startswith("TC-M05"))
    assert mapped == Counter({g: 2 for g in gaps})
    for doc, pattern, count in (("events", "TC-M06-T02", 46), ("gates", "TC-M06-T04", 20),
                                ("gates", "TC-M07-T01", 10)):
        refs = re.findall(pattern + r"-\d+", docs[doc])
        assert len(refs) == count and set(refs) == {f"{pattern}-{i:03}" for i in range(3, count + 3)}
        assert set(refs) <= ids
    tracker = [r for r in table(plan) if re.fullmatch("M[0-9]{2}", r[0]) and r[1].isdigit()]
    assert len(tracker) == 10
    for milestone, total, done, active, pending, blocked, pct, tests in tracker:
        states = Counter(r[4] for t, r in tasks.items() if t.startswith(milestone))
        assert sum(states.values()) == int(total) == sum(map(int, (done, active, pending, blocked)))
        assert states["Completed"] == int(done) and states["Not Started"] == int(pending)
        assert states["Blocked"] == int(blocked)
        assert abs(float(pct.rstrip("%")) - 100 * int(done) / int(total)) < 0.51
        assert sum(c.startswith("TC-" + milestone) for c in ids) == int(tests.split()[0])
    print("Reconciled 265 routes, 144 outcomes, 41 tasks, 82 subtasks and 402 case definitions.")
    print("Recorded case states", dict(Counter(r[11] for r in cases)))


if __name__ == "__main__":
    main()
