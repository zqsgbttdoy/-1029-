"""从用户提供的安责险排查 Excel 生成前后端同源题库（需要 xlrd）。"""
import json
import re
from pathlib import Path

import xlrd

ROOT = Path(__file__).resolve().parents[1]
SOURCE = Path(r"e:\微信\xwechat_files\heidai123_aacd\msg\attach\e274a8b6f8e564078b3b0ded6f79bd54\2026-12\Rec\bcd5e7aaf9247c6d\F\2\安责险隐患排查检查清单（房屋建筑类）.xls")
OUTPUT = ROOT / "补后端" / "backend" / "src" / "main" / "resources" / "safety-inspection-questions.json"


def clean(value):
    text = re.sub(r"\s+", " ", str(value or "")).strip()
    # 原表装饰装修第13项把“是否具备”的勾选框误排在题目文本中。
    text = re.sub(r"[¨]", "", text)
    text = re.sub(r"(?<![A-Za-z])o+\s*(?=是|否)", "", text)
    text = re.sub(r"([?？])\s*(?:是|否).*$", r"\1", text)
    return re.sub(r"\s+是(?:\s+否)+\s*$", "", text).strip()


def question_id(category, index):
    return f"{category}-{index:03d}"


book = xlrd.open_workbook(str(SOURCE))
categories = []
metadata = {
    "房屋建筑类": ("building", "房屋建筑", "hazard", "房屋建筑施工现场隐患排查清单"),
    "市政工程类": ("municipal", "市政工程", "hazard", "市政工程施工现场隐患排查清单"),
    "装饰装修类": ("decoration", "装饰装修", "hazard", "装饰装修工程施工现场隐患排查清单"),
}
for sheet in book.sheets():
    if sheet.name == "会展演出、酒店":
        questions = []
        for section_code, start, end, major in [
            ("exhibition", 2, 19, "会展演出、酒店等人员密集行业"),
            ("hotel", 23, 35, "酒店行业"),
        ]:
            for row in range(start, min(end, sheet.nrows)):
                content = clean(sheet.cell_value(row, 1))
                if not content:
                    continue
                index = len(questions) + 1
                questions.append({
                    "id": question_id(section_code, index), "serial": int(sheet.cell_value(row, 0)),
                    "major": major, "minor": "安全生产管理",
                    "content": content, "basis": "", "riskLevel": "一般",
                })
        categories.append({
            "code": "exhibition", "name": "会展演出", "mode": "compliance",
            "description": "按原表“是／否”作答，选择“否”计为隐患；包含原表酒店行业小节。",
            "options": [{"value": "yes", "label": "是"}, {"value": "no", "label": "否"}, {"value": "na", "label": "不适用"}],
            "questions": questions,
        })
        continue

    code, name, mode, description = metadata[sheet.name]
    header = next(row for row in range(sheet.nrows) if clean(sheet.cell_value(row, 0)) == "序号")
    major = minor = basis = risk = ""
    questions = []
    for row in range(header + 1, sheet.nrows):
        serial = clean(sheet.cell_value(row, 0)).rstrip(".．、")
        content = clean(sheet.cell_value(row, 3))
        if not content:
            continue
        current_major = clean(sheet.cell_value(row, 1))
        current_minor = clean(sheet.cell_value(row, 2))
        if current_major:
            major = current_major
        if current_minor:
            minor = current_minor
        basis = clean(sheet.cell_value(row, 4)) or basis
        risk = clean(sheet.cell_value(row, 5)) or risk
        if risk in ("一 般", "一　般"):
            risk = "一般"
        if not serial.isdigit():
            serial = len(questions) + 1
        index = len(questions) + 1
        questions.append({
            "id": question_id(code, index), "serial": int(serial),
            "major": major or "综合检查", "minor": minor or "其他",
            "content": content, "basis": basis, "riskLevel": risk or "一般",
        })
    categories.append({
        "code": code, "name": name, "mode": mode, "description": description,
        "options": [{"value": "hazard", "label": "存在隐患"}, {"value": "safe", "label": "未发现隐患"}, {"value": "na", "label": "不适用"}],
        "questions": questions,
    })

OUTPUT.parent.mkdir(parents=True, exist_ok=True)
OUTPUT.write_text(json.dumps({"version": 1, "source": "安责险隐患排查检查清单（房屋建筑类）.xls", "categories": categories}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print(f"generated {OUTPUT}")
for category in categories:
    print(category["name"], len(category["questions"]))
