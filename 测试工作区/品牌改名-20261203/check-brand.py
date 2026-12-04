from pathlib import Path
from html.parser import HTMLParser
from zipfile import ZipFile
import json
import re

ROOT = Path(r"e:\希地工作\trae 文件保存\完整版-监理 - qoder")
OLD = "监理现场管理系统"
NEW = "建筑现场管理系统"
results = []


def record(name, ok, detail=""):
    results.append({"name": name, "ok": ok, "detail": detail})


class BrandParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.in_title = False
        self.title = ""
        self.h1 = []
        self.h2 = []
        self._capture = None
        self._buffer = []

    def handle_starttag(self, tag, attrs):
        if tag == "title":
            self.in_title = True
            self.title = ""
        if tag in ("h1", "h2"):
            self._capture = tag
            self._buffer = []

    def handle_data(self, data):
        if self.in_title:
            self.title += data
        if self._capture:
            self._buffer.append(data)

    def handle_endtag(self, tag):
        if tag == "title":
            self.in_title = False
        if self._capture == tag:
            text = "".join(self._buffer).strip()
            (self.h1 if tag == "h1" else self.h2).append(text)
            self._capture = None
            self._buffer = []


html_files = sorted((ROOT / "补后端").glob("*.html"))
old_runtime_hits = []
missing_title = []
missing_brand = []
for path in html_files:
    text = path.read_text(encoding="utf-8")
    if OLD in text:
        old_runtime_hits.append(path.name)
    parser = BrandParser()
    parser.feed(text)
    if NEW not in parser.title:
        missing_title.append(path.name)
    if path.name != "file-reference.html" and NEW not in text:
        missing_brand.append(path.name)

record("30个HTML页面均无旧系统名", not old_runtime_hits and len(html_files) == 30, {"files": len(html_files), "oldHits": old_runtime_hits})
record("30个HTML页面标题均为新系统名", not missing_title, {"missing": missing_title})
record("登录页/侧边栏/欢迎页品牌均为新系统名", not missing_brand, {"missing": missing_brand})

for path in (ROOT / "补后端" / "assets").glob("*.js"):
    if OLD in path.read_text(encoding="utf-8"):
        old_runtime_hits.append("assets/" + path.name)
for path in (ROOT / "scripts").glob("*.ps1"):
    if OLD in path.read_text(encoding="utf-8"):
        old_runtime_hits.append("scripts/" + path.name)
record("前端JS与启停脚本无旧系统名", not old_runtime_hits, {"oldHits": old_runtime_hits})

office_docs = [
    ROOT / "软件安装操作指南-零基础版.docx",
    ROOT / "内网部署操作指南-零基础版.docx",
    ROOT / "建筑现场管理系统-开发汇报.pptx",
    ROOT / "补后端" / "软著申请材料" / "技术栈一页纸汇报.docx",
    ROOT / "补后端" / "软著申请材料" / "建筑现场管理系统-软件著作权申请文档.docx",
]
office_errors = []
for path in office_docs:
    if not path.exists():
        office_errors.append(path.name + ":missing")
        continue
    with ZipFile(path) as zf:
        if zf.testzip():
            office_errors.append(path.name + ":corrupt")
        xml = b"".join(zf.read(n) for n in zf.namelist() if n.endswith((".xml", ".rels")))
    if OLD.encode("utf-8") in xml or NEW.encode("utf-8") not in xml:
        office_errors.append(path.name + ":brand")
record("5份当前交付Office文档内容与压缩包完整", not office_errors, {"errors": office_errors})

summary = {"passed": sum(x["ok"] for x in results), "total": len(results), "results": results}
out = ROOT / "测试工作区" / "品牌改名-20261203" / "brand-check-results.json"
out.write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
print(json.dumps(summary, ensure_ascii=False, indent=2))
if summary["passed"] != summary["total"]:
    raise SystemExit(1)
