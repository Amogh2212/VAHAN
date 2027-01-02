"""Create a minimal, private, dependency-free review bundle.
The input is the branch's working tree; never include .env, DB, logs, raw data,
previous workspaces or node_modules. Requires Python only to build the ZIP.
"""
from pathlib import Path, PurePosixPath
import argparse
import hashlib
import json
import re
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
PUBLIC_EXTENSIONS = {".html", ".css", ".js", ".json", ".svg", ".ttf", ".woff2", ".webp", ".png", ".jpg", ".jpeg", ".txt"}
PRIVATE_TEXT_PATTERNS = [
    rb"(?i)postgres(?:ql)?://[^\s/:]+:[^\s@]+@[^\s/]+",
    rb"gsk_[A-Za-z0-9]{30,}",
    rb"AIza[A-Za-z0-9_-]{35}",
    rb"gh[pousr]_[A-Za-z0-9]{30,}",
    rb"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----",
]
MANIFEST = "PREVIEW-SHA256SUMS.txt"
def verify_bundle(archive):
    names = archive.namelist()
    if len(set(names)) != len(names):
        raise ValueError("Duplicate preview paths")
    for name in names:
        path = PurePosixPath(name)
        if path.is_absolute() or ".." in path.parts or "\\" in name or any(
            part in {".git", "node_modules", "db", "data"} or part.startswith(".env") for part in path.parts
        ):
            raise ValueError("Non-preview path detected")
        if name == MANIFEST:
            continue
        if path.suffix in {".js", ".mjs", ".html", ".json", ".md", ".cmd", ".css", ".txt"}:
            contents = archive.read(name)
            if any(re.search(pattern, contents) for pattern in PRIVATE_TEXT_PATTERNS):
                raise ValueError("Credential-shaped text in preview file: " + name)
    if archive.testzip():
        raise ValueError("ZIP integrity failure")
    return names

ALLOWED = [
    "scripts/run-fun-run-preview.mjs",
    "scripts/fixtures/e-dashboard.mjs",
    "scripts/fixtures/dashboard-comparison-data.mjs",
    "scripts/fixtures/review-map.mjs",
    "scripts/fixtures/review-guide.mjs",
    "scripts/fixtures/review-reliability.mjs",
    "scripts/fixtures/review-rto-period.mjs",
    "lib/dashboard-comparisons.mjs",
    "lib/registration-side-exclusion.mjs",
    "lib/map-evidence.mjs",
    "lib/map-state-trend.mjs",
    "lib/state-aggregate-aliases.mjs",
    "docs/fun-run.md",
]
def package(output: Path, revision: str, map_data: Path | None = None):
    if not re.fullmatch(r"[0-9a-f]{40}", revision):
        raise ValueError("Specify the verified 40-character branch commit SHA.")
    if output.suffix.lower() != ".zip":
        raise ValueError("The output must be a ZIP.")
    output.parent.mkdir(parents=True, exist_ok=True)
    readme = f"""# VAHAN 7-hour fun run — private preview
Branch: 7hr-fun-run ({revision})

Open the extracted folder on Windows and double-click **Open VAHAN Preview.cmd**.
This starts a local review server and opens the private Review Guide. Choose Open full preview to enter the website. Keep the terminal open.
If Node.js is unavailable, install Node.js 22 or newer; no npm install or keys needed.
The launcher verifies the packaged files against a SHA-256 integrity manifest before opening. This detects accidental file changes, not a cryptographic signature.
On Mac/Linux: cd into the folder, run node scripts/run-fun-run-preview.mjs --open.
If port 8475 is busy, close the old preview or pass a different port: 
node scripts/run-fun-run-preview.mjs 8476 --open

Try:
- Overview → Build a question, choose a place/date/fuel, then Use question. To try an exact office, select Uttar Pradesh, Choose RTO and Noida; the 2024 example uses labelled fixture counts.
- Overview → Latest India displays the published national story without a registration request; How the data works explains evidence and limitations.
- Overview → Saved questions: explicitly save and reuse editable drafts, kept only on this browser.
- Insights → Sources & methodology → Check consistency across saved views. Compare captured Map and report observation windows (not a live check). The state-scope audit displays captured all-vehicle or combined battery EV counts without implying independent saved evidence.
- Insights → State performance → select a state name, then stage a question or (in Biggest Movers) a comparison. Captured state examples work after explicit Search/Compare; other months are held.
- Insights → Explore this month → All registrations or Electric registrations.
  Search returns the December 29 published aggregate for the exact October or November edition.
- Map → View all 36 states → Download current state EV-share CSV; observation times and missing values are retained. Try the query EV registrations across all states to view captured battery-EV counts, then open a state’s exact setup in Dashboard. The registration-only view is not an EV-share export.
- Compare → exact offline examples: Vehicle registrations in Noida in 2024 and 2023. Switch the chart to Difference to see B minus A month by month, or use Print comparison for the saved evidence brief.
- Review Guide → Data confidence → Simulate busy source/delayed update/expired refresh/unavailable data. These intentionally invented Noida examples exercise real UI behavior, not real registrations. During a simulated delayed update, visit another page and return to Dashboard to see the same original job resume.
- RTO Reports → latest January 1 source evidence (2/100); the complete Daily report is withheld. Review Guide → Try simulated monthly calendar: fictional RTO, 8 of 31 days, missing days and a signed correction; not actual registrations.
  
This is an offline review, not the running production system. Stored Insights and 
national counts reproduce the published historical release; other supported examples
are explicitly labelled fixtures. No production VAHAN fetch, database access, or Groq
requests run here. Unrecognized query scopes are held instead of returning invented
numbers. Map may not have independent fixture data for all filters.
"""
    with ZipFile(output, "w", ZIP_DEFLATED) as archive:
        # Only the deliberate public asset tree from the reviewed source.
        for path in sorted((ROOT/"public").rglob("*")):
            if path.is_file() and not path.is_symlink() and not any(p.startswith(".") for p in path.relative_to(ROOT/"public").parts):
                if path.suffix.lower() not in PUBLIC_EXTENSIONS:
                    raise ValueError("Unexpected file type in public preview assets: " + path.name)
                archive.write(path, path.relative_to(ROOT))
        for relative in ALLOWED:
            path=ROOT/relative
            if not path.is_file() or path.is_symlink():
                raise ValueError(f"Missing required review asset: {relative}")
            archive.write(path, relative)
        if map_data is not None:
            if map_data.name!="review-map-data.json" or not map_data.is_file():raise ValueError("Only derived review-map-data.json can be packaged")
            raw_map=json.loads(map_data.read_text(encoding="utf-8"))
            if set(raw_map)!={"version","sourceSnapshotSha256","source","editions"} or not isinstance(raw_map["editions"],list):
                raise ValueError("Map data must be the minimal derived aggregate schema")
            for edition in raw_map["editions"]:
                if set(edition)!={"month","observedFrom","observedAt","nationalTotal","nationalEV","states"}:
                    raise ValueError("Unexpected edition fields; do not package raw receipts")
                if not isinstance(edition["states"],list) or len(edition["states"])!=36 or any(
                    not isinstance(row,dict) or set(row)!={"state","total","evTotal"} for row in edition["states"]):
                    raise ValueError("Only 36 public state aggregates may be packaged")
            archive.writestr("review-map-data.json",json.dumps(raw_map,separators=(",",":"))+"\n")
            readme += "\nThe Map includes verified December 31 state aggregates for "+", ".join(e["month"] for e in raw_map["editions"])+". State trends flag uncaptured months as missing. This is a different observation window from the December 29 published Insights. It is not a claim that both snapshots match. No raw source receipt or RTO-level rows are included.\n"
        archive.writestr("README.md",readme)
        archive.writestr("Open VAHAN Preview.cmd","@echo off\r\ncd /d \"%~dp0\"\r\nwhere node >nul 2>&1 || (echo Node.js 22 or newer is required. & pause & exit /b 1)\r\nnode scripts\\run-fun-run-preview.mjs --open\r\npause\r\n")
        archive.writestr("package.json",json.dumps({"name":"vahan-private-preview","private":True,"type":"module","engines":{"node":">=22"}},indent=2)+"\n")
        archive.writestr("PREVIEW-REVISION.txt",revision+"\n")
    with ZipFile(output, "a", ZIP_DEFLATED) as archive:
        names = verify_bundle(archive)
        manifest = "".join(hashlib.sha256(archive.read(name)).hexdigest() + "  " + name + "\n" for name in sorted(names))
        archive.writestr(MANIFEST, manifest)
    with ZipFile(output) as archive:
        names = verify_bundle(archive)
        actual = "".join(hashlib.sha256(archive.read(name)).hexdigest() + "  " + name + "\n" for name in sorted(names) if name != MANIFEST)
        if archive.read(MANIFEST).decode("utf-8") != actual:
            raise ValueError("Preview integrity manifest does not match")

    print(f"Private preview bundle: {output} ({output.stat().st_size} bytes, {len(names)} files)")
if __name__ == "__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("output",type=Path)
    parser.add_argument("revision")
    parser.add_argument("--map-data",type=Path)
    args=parser.parse_args()
    package(args.output,args.revision,args.map_data)
