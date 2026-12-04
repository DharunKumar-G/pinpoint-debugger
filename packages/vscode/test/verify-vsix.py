"""Check the release allowlist and extract the verified extension for the editor smoke test."""
import json
import sys
import zipfile
from pathlib import Path

expected = {
    "[Content_Types].xml", "extension.vsixmanifest", "extension/package.json",
    "extension/extension.cjs", "extension/readme.md", "extension/LICENSE.txt",
    "extension/THIRD_PARTY_NOTICES.md",
}
with zipfile.ZipFile(sys.argv[1]) as archive:
    entries = archive.namelist()
    if sorted(entries) != sorted(expected):
        raise ValueError(f"Unexpected VSIX contents: {entries}")
    manifest = json.loads(archive.read("extension/package.json"))
    assert manifest["main"] == "./extension.cjs"
    assert manifest["version"] == "0.1.0"
    assert "pinpoint.openCase" in [c["command"] for c in manifest["contributes"]["commands"]]
    if len(sys.argv) == 3:
        archive.extractall(Path(sys.argv[2]))
