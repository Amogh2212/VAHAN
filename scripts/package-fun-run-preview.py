"""Create a minimal, private, dependency-free review bundle.
The input is the branch's working tree; never include .env, DB, logs, raw data,
previous workspaces or node_modules. Requires Python only to build the ZIP.
"""
from pathlib import Path
import argparse
import json
import re
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
ALLOWED = [
    "scripts/run-fun-run-preview.mjs",
    "scripts/fixtures/e-dashboard.mjs",
    "scripts/fixtures/dashboard-comparison-data.mjs",
    "lib/dashboard-comparisons.mjs",
    "lib/map-evidence.mjs",
    "lib/state-aggregate-aliases.mjs",
    "docs/fun-run.md",
]
def package(output: Path, revision: str):
    if not re.fullmatch(r"[0-9a-f]{40}", revision):
        raise ValueError("Specify the verified 40-character branch commit SHA.")
    if output.suffix.lower() != ".zip":
        raise ValueError("The output must be a ZIP.")
    output.parent.mkdir(parents=True, exist_ok=True)
    readme = f"""# VAHAN 7-hour fun run — private preview
Branch: 7hr-fun-run ({revision})

Open the extracted folder on Windows and double-click **Open VAHAN Preview.cmd**.
This starts a local review server and opens your browser. Keep the terminal open.
If Node.js is unavailable, install Node.js 22 or newer; no npm install or keys needed.
On Mac/Linux: cd into the folder, run node scripts/run-fun-run-preview.mjs --open.
If port 8475 is busy, close the old preview or pass a different port: 
node scripts/run-fun-run-preview.mjs 8476 --open

Try:
- Overview → Build a question, choose a place/date/fuel, then Use question.
- Insights → Explore this month → All registrations or Electric registrations.
  Search returns the December 29 published aggregate for the exact October or November edition.
- Compare → exact offline examples: Vehicle registrations in Noida in 2024 and 2023.
- RTO Reports → latest January 1 source evidence (2/100); the complete Daily report is withheld.
  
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
                archive.write(path, path.relative_to(ROOT))
        for relative in ALLOWED:
            path=ROOT/relative
            if not path.is_file() or path.is_symlink():
                raise ValueError(f"Missing required review asset: {relative}")
            archive.write(path, relative)
        archive.writestr("README.md",readme)
        archive.writestr("Open VAHAN Preview.cmd","@echo off\r\ncd /d \"%~dp0\"\r\nwhere node >nul 2>&1 || (echo Node.js 22 or newer is required. & pause & exit /b 1)\r\nnode scripts\\run-fun-run-preview.mjs --open\r\npause\r\n")
        archive.writestr("package.json",json.dumps({"name":"vahan-private-preview","private":True,"type":"module","engines":{"node":">=22"}},indent=2)+"\n")
        archive.writestr("PREVIEW-REVISION.txt",revision+"\n")
    with ZipFile(output) as archive:
        if archive.testzip(): raise ValueError("ZIP integrity failure")
        names=archive.namelist()
        if any(name.startswith((".git/","node_modules/","db/","data/")) or ".env" in name for name in names):
            raise ValueError("Non-preview files detected")
    print(f"Private preview bundle: {output} ({output.stat().st_size} bytes, {len(names)} files)")
if __name__ == "__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("output",type=Path)
    parser.add_argument("revision")
    args=parser.parse_args()
    package(args.output,args.revision)
