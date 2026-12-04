from pathlib import Path
from zipfile import ZipFile
import hashlib
import json
import re

ROOT = Path(r"e:\希地工作\trae 文件保存\完整版-监理 - qoder")
OLD = "监理现场管理系统".encode("utf-8")
results = []


def record(name, ok, detail=""):
    results.append({"name": name, "ok": ok, "detail": detail})


def sha(data):
    return hashlib.sha256(data).hexdigest()


release_manifest = json.loads((ROOT / "补后端/dist/release-package-manifest.json").read_text(encoding="utf-8"))
release_zip = ROOT / "补后端/dist/supervision-release-1.0.0.zip"
release_errors = []
with ZipFile(release_zip) as zf:
    release_entries = {i.filename.replace("\\", "/"): i for i in zf.infolist() if not i.is_dir()}
    for group in ("backend", "sql", "frontend", "deploy", "docs"):
        for name, expected in release_manifest[group].items():
            if name not in release_entries:
                release_errors.append(name + ":missing")
            elif sha(zf.read(release_entries[name])) != expected:
                release_errors.append(name + ":hash")
    for name, info in release_entries.items():
        if name.startswith("frontend/") and name.endswith((".html", ".js")):
            if OLD in zf.read(info):
                release_errors.append(name + ":old-brand")
record("发布包66个文件指纹与品牌全部通过", not release_errors and len(release_entries) == 66, {"entries": len(release_entries), "errors": release_errors})

source_manifest = json.loads((ROOT / "补后端/dist/source-package-manifest.json").read_text(encoding="utf-8"))
source_zip = ROOT / "补后端/dist/supervision-source-1.0.0-20261203-r4.zip"
source_errors = []
with ZipFile(source_zip) as zf:
    source_entries = {i.filename.replace("\\", "/"): i for i in zf.infolist() if not i.is_dir()}
    for name, expected in source_manifest["files"].items():
        if name not in source_entries:
            source_errors.append(name + ":missing")
        elif sha(zf.read(source_entries[name])) != expected["sha256"]:
            source_errors.append(name + ":hash")
record("源码包346个文件指纹全部通过", not source_errors and len(source_entries) == source_manifest["fileCount"], {"entries": len(source_entries), "errors": source_errors})

handover_dir = ROOT / "交接包-给网管-20261203-r4"
readme = (handover_dir / "00-先看这里.txt").read_text(encoding="utf-8")
checks = re.findall(r"^(\d{2}-.+?)  ([0-9a-f]{64})$", readme, re.MULTILINE)
handover_errors = []
for name, expected in checks:
    path = handover_dir / name
    if not path.exists() or sha(path.read_bytes()) != expected:
        handover_errors.append(name)
record("交接包清单6项文件指纹全部通过", not handover_errors and len(checks) == 6, {"checks": len(checks), "errors": handover_errors})

handover_zip = ROOT / "交接包-给网管-20261203-r4.zip"
with ZipFile(handover_zip) as zf:
    handover_entries = {i.filename.replace("\\", "/"): i for i in zf.infolist() if not i.is_dir()}
    zip_errors = []
    for path in handover_dir.iterdir():
        if path.is_file() and path.name not in handover_entries:
            zip_errors.append(path.name + ":missing")
        elif path.is_file() and sha(zf.read(handover_entries[path.name])) != sha(path.read_bytes()):
            zip_errors.append(path.name + ":hash")
record("交接包ZIP内7项文件与目录一致", not zip_errors and len(handover_entries) == 7, {"entries": len(handover_entries), "errors": zip_errors})

summary = {
    "passed": sum(x["ok"] for x in results),
    "total": len(results),
    "results": results,
    "sha256": {
        "release": sha(release_zip.read_bytes()),
        "source": sha(source_zip.read_bytes()),
        "handover": sha(handover_zip.read_bytes()),
        "jar": release_manifest["backend"]["backend/supervision-site-management-1.0.0.jar"],
    },
}
out = ROOT / "测试工作区/品牌改名-20261203/package-check-results.json"
out.write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
print(json.dumps(summary, ensure_ascii=False, indent=2))
if summary["passed"] != summary["total"]:
    raise SystemExit(1)
