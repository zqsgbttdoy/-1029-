from pathlib import Path
from zipfile import ZipFile
import os

ROOT = Path(r"e:\希地工作\trae 文件保存\完整版-监理 - qoder")
OLD = "监理现场管理系统".encode("utf-8")
NEW = "建筑现场管理系统".encode("utf-8")


def rewrite_office_doc(source: Path, destination: Path | None = None):
    destination = destination or source
    temporary = destination.with_name(destination.name + ".rename-tmp")
    changed = 0
    with ZipFile(source, "r") as src, ZipFile(temporary, "w") as dst:
        for info in src.infolist():
            data = src.read(info.filename)
            if info.filename.endswith((".xml", ".rels")):
                count = data.count(OLD)
                if count:
                    data = data.replace(OLD, NEW)
                    changed += count
            dst.writestr(info, data)
    with ZipFile(temporary, "r") as check:
        bad = check.testzip()
        if bad:
            raise RuntimeError(f"Office文档校验失败：{destination} -> {bad}")
    os.replace(temporary, destination)
    print(f"{destination.name}: replaced={changed}")


rewrite_office_doc(ROOT / "软件安装操作指南-零基础版.docx")
rewrite_office_doc(ROOT / "内网部署操作指南-零基础版.docx")
rewrite_office_doc(
    ROOT / "监理现场管理系统-开发汇报.pptx",
    ROOT / "建筑现场管理系统-开发汇报.pptx",
)
rewrite_office_doc(ROOT / "补后端" / "软著申请材料" / "技术栈一页纸汇报.docx")
rewrite_office_doc(
    ROOT / "补后端" / "软著申请材料" / "监理现场管理系统-软件著作权申请文档.docx",
    ROOT / "补后端" / "软著申请材料" / "建筑现场管理系统-软件著作权申请文档.docx",
)
