from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
import hashlib
import json
import shutil

ROOT = Path(r"e:\希地工作\trae 文件保存\完整版-监理 - qoder")
SOURCE = ROOT / "交接包-给网管-20261203-r4"
STAGING = ROOT / "建筑现场管理系统-网管交付包-20261203"
OUTPUT = ROOT / "建筑现场管理系统-网管交付包-20261203.zip"

STAGING.mkdir(parents=True, exist_ok=True)
items = [
    (SOURCE / "01-发布包-supervision-release-1.0.0.zip", "01-发布包-supervision-release-1.0.0.zip"),
    (SOURCE / "02-部署交接清单-先读这份.md", "02-部署交接清单-先读这份.md"),
    (SOURCE / "03-软件安装操作指南-零基础版.docx", "03-软件安装操作指南-零基础版.docx"),
    (SOURCE / "04-内网部署操作指南-零基础版.docx", "04-内网部署操作指南-零基础版.docx"),
    (SOURCE / "05-生产环境部署指南.md", "05-生产环境部署指南.md"),
    (ROOT / "补后端/dist/supervision-source-1.0.0-20261203-r4.zip", "06-源码存档-supervision-source-1.0.0-20261203-r4.zip"),
]
for src, name in items:
    if not src.exists():
        raise SystemExit("缺少文件：" + str(src))
    shutil.copy2(src, STAGING / name)


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


fingerprints = [(name, sha(STAGING / name)) for _, name in items]
readme = [
    "建筑现场管理系统 · 网管交付包（2026-12-03-r4）",
    "",
    "本包已整理为一个可直接转交的ZIP，包含部署发布包、交接清单、Windows操作指南、中文部署参考和可选源码存档。",
    "",
    "给网管：按编号顺序使用——",
    "01 发布包：系统本体（后端JAR、数据库SQL、全部页面、部署脚本、运维文档），部署只用它",
    "02 交接清单：先读这份！包含指纹核对、部署步骤、冒烟清单和安全要求",
    "03/04 Windows本地机装机与部署指南（Linux服务器可跳过，使用01包内docs文档）",
    "05 中文部署补充参考",
    "06 源码存档：可选，部署不需要；用于留存与后续维护",
    "",
    "本版包含：系统品牌统一为“建筑现场管理系统”；安责险问卷提交后，创建人（或admin）可修改全部选项、补填空白题、更新说明和隐患照片，保存后保留原签字并写入操作日志。",
    "",
    "重要提醒：",
    "1. 部署前后核对02清单及下方SHA-256，不一致禁止部署",
    "2. 数据库密码、JWT密钥等由交接方私下提供，不在本包内",
    "3. 外网访问必须HTTPS反向代理，禁止把8081直接暴露公网",
    "4. 上线后立即修改admin初始密码",
    "",
    "文件指纹（SHA-256）：",
    *[f"{name}  {digest}" for name, digest in fingerprints],
]
(STAGING / "00-先看这里.txt").write_bytes(("\n".join(readme) + "\n").encode("utf-8"))

if OUTPUT.exists():
    OUTPUT.unlink()
with ZipFile(OUTPUT, "w", ZIP_DEFLATED, compresslevel=6) as zf:
    for path in sorted(STAGING.iterdir()):
        if path.is_file():
            zf.write(path, path.name)

with ZipFile(OUTPUT) as zf:
    bad = zf.testzip()
    if bad:
        raise SystemExit("交付包压缩校验失败：" + bad)
    names = {i.filename for i in zf.infolist() if not i.is_dir()}
    expected = {p.name for p in STAGING.iterdir() if p.is_file()}
    if names != expected:
        raise SystemExit("交付包条目不一致")
    for name, digest in fingerprints:
        if hashlib.sha256(zf.read(name)).hexdigest() != digest:
            raise SystemExit("交付包内文件指纹不一致：" + name)

result = {
    "zip": str(OUTPUT),
    "bytes": OUTPUT.stat().st_size,
    "sha256": sha(OUTPUT),
    "files": sorted(expected),
    "fingerprints": dict(fingerprints),
}
result_path = ROOT / "测试工作区/品牌改名-20261203/consolidated-handover-result.json"
result_path.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
print(json.dumps(result, ensure_ascii=False, indent=2))
