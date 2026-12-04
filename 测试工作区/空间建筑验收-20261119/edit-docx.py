# 同步内网部署 docx 与已更新的 md 一致（30 表 / 老库升级 / 第7步扩展 / 新功能小节 / 错误表）
import sys
from copy import deepcopy
sys.stdout = open(r'e:\希地工作\trae 文件保存\完整版-监理 - qoder\测试工作区\空间建筑验收-20261119\docx-edit-out.txt', 'w', encoding='utf-8')
from docx import Document

PATH = r'e:\希地工作\trae 文件保存\完整版-监理 - qoder\内网部署操作指南-零基础版.docx'
doc = Document(PATH)
P = doc.paragraphs
assert len(P) == 188, '段落数变化，终止'

def set_text(p, text):
    """整段替换文字：优先取非加粗 run 的格式做模板，避免整段变粗。"""
    runs = p.runs
    assert runs, '段落无 run'
    tpl = next((r for r in runs if not r.bold), runs[0])
    new_r = deepcopy(tpl._r)
    for r in list(p._p.findall('.//{http://schemas.openxmlformats.org/wordprocessingml/2006/main}r')):
        r.getparent().remove(r)
    p._p.append(new_r)
    p.runs[0].text = text

def clone_after(anchor_el, template_p, text):
    new = deepcopy(template_p._p)
    anchor_el.addnext(new)
    from docx.text.paragraph import Paragraph
    np = Paragraph(new, template_p._parent)
    set_text(np, text)
    return new

# 1) 第 3 步说明段（24→30 表 + 两个升级脚本）
set_text(P[97], 'ℹ️ 说明：`schema.sql` 已包含系统全部 30 张表（含现场记录工作流所需的列，以及建筑详情管理的 4 张空间表）。 resources 目录下另有 `schema-field-workflow.sql` 与 `schema-project-spaces.sql`，那是给"老库升级"用的迁移脚本，全新安装不需要执行它们（见下方"老库升级"）。')
# 2) 截图占位与成功判据
set_text(P[102], '📷 `[截图占位：SHOW TABLES 列出 30 行、sys_user 中文正常显示]`')
set_text(P[103], '✅ 成功判据：`SHOW TABLES` 列出 30 张表；`sys_user` 能看到 admin、王总监等种子用户且中文不乱码。')
# 3) 老库升级块：插到 P[105]（❌ SOURCE 报找不到文件）之后
cur = P[105]._p
cur = clone_after(cur, P[81], '老库升级（全新安装跳过本段）：若这台电脑已跑过旧版系统、库里已有真实数据，不要重跑 `schema.sql`；停止服务后由数据库管理员依次执行（输入 root 密码；已执行过的脚本跳过）：')
cur = clone_after(cur, P[93], 'SOURCE E:/希地工作/trae 文件保存/完整版-监理 - qoder/补后端/backend/src/main/resources/schema-field-workflow.sql;')
cur = clone_after(cur, P[93], 'SOURCE E:/希地工作/trae 文件保存/完整版-监理 - qoder/补后端/backend/src/main/resources/schema-project-spaces.sql;')
cur = clone_after(cur, P[81], '`schema-project-spaces.sql` 为建筑详情管理新增 4 张空间表（`biz_project_space`、`biz_space_document`、`biz_space_document_location`、`biz_inspection_problem_location`），不改动已有业务表数据。升级后重启服务；若启动报 `Schema-validation: missing table`，说明有脚本漏执行。')
# 4) 第 7 步第 3 条扩展
set_text(P[149], '3. 建真实项目：进入「项目台账」，删除或改名演示项目，建立真实项目。建好项目后可进入「建筑详情管理」按项目维护建筑、楼层、房间与空间资料库（见下方"上线后新功能"）。')
# 5) 新功能小节：插到 P[150]（✅ 确认做完了）之后
cur = P[150]._p
cur = clone_after(cur, P[145], '上线后新功能：建筑详情管理（空间与资料库）')  # Heading 3 模板
cur = clone_after(cur, P[81], '新版在侧栏「项目管理」组新增 建筑详情管理（项目台账下方），无需额外安装或配置；admin 自动拥有权限，普通角色需在「权限设置」中勾选。')
bullets = [
    '四级空间：项目→建筑→楼层→房间；房号为字符串，支持 `001`、`A-301` 等，不同楼层允许同房号；楼层（含地下 B1）与房间（补零）可批量生成，整层房间可复制到其他楼层。',
    '空间资料库：建筑/楼层/房间均可上传资料，一份资料可关联多个位置；勾选父节点表示整个范围、不自动勾选子房间；上级汇总去重，房间视角区分"本房间"与"上级公共资料"。',
    '巡检问题位置关联与反查：电脑端与小程序端填「日常巡检」时问题可关联多个建筑/楼层/房间；在建筑详情管理"巡检问题"页签按空间反查去重后的问题，点来源链接只读定位原记录。',
    '删除保护：存在下级或历史引用的空间不可删除、只能停用；停用后不能新增关联，历史资料与问题保留。',
    '数据库：全新安装第 3 步的 30 张表已含 4 张空间表；老库按第 3 步"老库升级"执行 `schema-project-spaces.sql`。',
]
for b in bullets:
    cur = clone_after(cur, P[111], b)  # List Paragraph 模板
# 6) 错误速查表 missing table 行
tb = doc.tables[5]
set_text(tb.rows[3].cells[1].paragraphs[0], '第 3 步 SQL 没导完（不足 30 张表），或老库漏跑升级脚本')
set_text(tb.rows[3].cells[2].paragraphs[0], '回到第 3 步补齐 SOURCE；老库补跑 `schema-project-spaces.sql`')

doc.save(PATH)
print('已保存')

# 读回核对
doc2 = Document(PATH)
txt = '\n'.join(p.text for p in doc2.paragraphs)
for k in ['30 张表', '老库升级', 'schema-project-spaces.sql', '上线后新功能：建筑详情管理', '四级空间', '巡检问题位置关联与反查', 'biz_inspection_problem_location']:
    print('KEY', k, txt.count(k))
print('24残留', txt.count('24 张表') + txt.count('24 行'))
t5 = doc2.tables[5]
print('错误表R3', ' | '.join(c.text for c in t5.rows[3].cells))
print('PARAS', len(doc2.paragraphs))
print('DONE')