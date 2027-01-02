"""Synthetic packaging negative controls; no user credentials or files."""
import importlib.util
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

script = Path(__file__).parent / "package-fun-run-preview.py"
spec = importlib.util.spec_from_file_location("review_packager", script)
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

with TemporaryDirectory() as tmp:
    path = Path(tmp) / "test.zip"
    for name, contents in [
        ("../outside.js", "not included"),
        ("public/.env.fixture", "not included"),
        ("node_modules/fixture.js", "not included"),
        ("db/fixture.json", "not included"),
        ("public/fixture.js", "gsk_" + "X" * 32),  # invented pattern
        ("public/fixture.txt", "postgresql:" + "//fixture:fake@example.invalid/test"),
    ]:
        with ZipFile(path, "w") as archive:
            archive.writestr(name, contents)
        with ZipFile(path) as archive:
            try:
                mod.verify_bundle(archive)
            except ValueError:
                pass
            else:
                raise AssertionError("Packaging accepted a synthetic negative control")
    with ZipFile(path, "w") as archive:
        archive.writestr("public/example.js", "console.log('fixture only')")
    with ZipFile(path) as archive:
        assert mod.verify_bundle(archive) == ["public/example.js"]
print("Preview packaging privacy: six synthetic rejection controls and one harmless asset passed.")
