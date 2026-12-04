# 更新开发汇报 pptx：补充"建筑详情管理"功能（文字修改 + 新增 2 页真实截图页 + 重排）
import io, sys, struct
from copy import deepcopy
sys.stdout = open(r'e:\希地工作\trae 文件保存\完整版-监理 - qoder\测试工作区\空间建筑验收-20261119\edit-out.txt', 'w', encoding='utf-8')
from pptx import Presentation

ROOT = r'e:\希地工作\trae 文件保存\完整版-监理 - qoder'
PATH = ROOT + r'\监理现场管理系统-开发汇报.pptx'
SHOT = ROOT + r'\测试工作区\空间建筑验收-20261119'
prs = Presentation(PATH)
assert len(prs.slides) == 32, '页数不是 32，终止'

def find_shape(slide, shape_id):
    for sh in slide.shapes:
        if sh.shape_id == shape_id:
            return sh
    raise KeyError(shape_id)

def set_texts(shape, texts):
    """按段落替换文字，保留首个 run 的格式；段落数不足时克隆末段，多余时删除。"""
    tf = shape.text_frame
    while len(tf.paragraphs) < len(texts):
        last = tf.paragraphs[-1]._p
        last.addnext(deepcopy(last))
    while len(tf.paragraphs) > len(texts):
        p = tf.paragraphs[-1]._p
        p.getparent().remove(p)
    for p, t in zip(tf.paragraphs, texts):
        runs = p.runs
        assert runs, '段落无 run: ' + t
        runs[0].text = t
        for r in runs[1:]:
            r._r.getparent().remove(r._r)

# ---------- 既有页文字修改 ----------
s2 = prs.slides[1]
set_texts(find_shape(s2, 6), [
    '系统是什么',
    '• 面向工程监理现场的一体化信息管理系统',
    '• 管理对象：项目、建筑空间、组织人员、工程资料、现场记录',
    '• 业务闭环：填报 → 提交 → 审核 → 留痕 → 统计追溯',
    '• 三端同源：PC 网页端 + 微信小程序端',
])

s3 = prs.slides[2]
set_texts(find_shape(s3, 10), [
    '数据库',
    '• 正式库：MySQL 8.0',
    '• 本地/测试：H2（文件库 / 内存库）',
    '• 建表脚本：schema.sql（30 张表）',
    '• 记录工作流：schema-field-workflow.sql',
    '• 空间升级：schema-project-spaces.sql（4 张空间表）',
    '• 附件目录等以 JSON/TEXT 列存储',
    '• 乐观锁：lock_version 字段',
])

s4 = prs.slides[3]
set_texts(find_shape(s4, 10), ['建项目与组织', '项目台账与建筑空间', '人员/部门/权限'])

s5 = prs.slides[4]
set_texts(find_shape(s5, 6), [
    '项目管理',
    '• 项目台账：在建项目建档与状态',
    '• 建筑详情管理：项目→建筑→楼层→房间四级空间',
    '• 人员管理 / 部门管理：组织与档案',
    '• 权限设置：角色与数据授权',
])
set_texts(find_shape(s5, 10), [
    '现场记录',
    '• 日常巡检 / 旁站检查（免审核，问题关联位置）',
    '• 监理日记 / 监理日志 / 安全日志',
    '• 会议纪要 / 监理月报 / 工作联系单',
    '• 监理通知单（关联监理日记）',
])

s20 = prs.slides[19]
set_texts(find_shape(s20, 9), [
    '• 以检查表方式记录现场巡视',
    '• 保存即为“已保存”，本人可继续补充',
    '• 支持附件上传',
    '• 巡检问题可关联建筑/楼层/房间位置',
])
set_texts(find_shape(s20, 11), [
    '• 免审核：状态为 recorded',
    '• 与日记/日志的审核状态机不同',
    '• 位置可反查，支持只读深链接直达',
])

s31 = prs.slides[30]
set_texts(find_shape(s31, 6), [
    '已完成',
    '• 核心功能开发：项目/组织/目录/记录/审核/统计',
    '• 建筑详情管理：四级空间、空间资料库、问题位置反查',
    '• 附件与工程资料目录关联（多表单已打通）',
    '• 审核留痕与版本机制（驳回冻结、V2/V3 溯源）',
    '• 自动化回归：后端数百项、前端百余项测试',
    '• 真实浏览器逐页验收（含目录关联与空间链路）',
])
print('既有页文字修改完成')

# ---------- 新增页：复制"项目台账"页版式 ----------
def png_size(path):
    with open(path, 'rb') as f:
        head = f.read(24)
    assert head[:8] == b'\x89PNG\r\n\x1a\n'
    w, h = struct.unpack('>II', head[16:24])
    return w, h

TEMPLATE = prs.slides[6]  # 项目台账页（图 + 功能要点 + 关联/限制 版式）
FRAME = dict(x=502920, y=1572768, w=7626096, h=4882896)

def new_feature_slide(title, subtitle, img_path, points, limits):
    slide = prs.slides.add_slide(prs.slide_layouts[6])  # Blank
    for sh in TEMPLATE.shapes:
        if sh.shape_type == 13:  # 图片单独插入
            continue
        slide.shapes._spTree.append(deepcopy(sh._element))
    # 图片等比缩放居中放入图框
    iw, ih = png_size(img_path)
    scale = min(FRAME['w'] / iw, FRAME['h'] / ih)
    w, h = int(iw * scale), int(ih * scale)
    x = FRAME['x'] + (FRAME['w'] - w) // 2
    y = FRAME['y'] + (FRAME['h'] - h) // 2
    slide.shapes.add_picture(img_path, x, y, w, h)
    # 文案（复制来的形状 id 与模板一致）
    set_texts(find_shape(slide, 2), [title])
    set_texts(find_shape(slide, 3), [subtitle])
    set_texts(find_shape(slide, 7), ['▲ 系统真实运行界面'])
    set_texts(find_shape(slide, 9), points)
    set_texts(find_shape(slide, 11), limits)
    return slide

new_feature_slide(
    '建筑详情管理',
    '项目 → 建筑 → 楼层 → 房间：四级空间与空间资料库',
    SHOT + r'\03-桌面-房间资料与公共资料.png',
    [
        '• 四级空间树：项目→建筑→楼层→房间',
        '• 房号为字符串，支持 101、B1-02 等编号',
        '• 楼层批量复制房间；搜索显示完整路径',
        '• 空间资料库：一份资料关联多个位置并去重',
    ],
    [
        '• 上级位置为公共范围，不自动代选子房间',
        '• 有下级或被引用的空间禁删，只能停用',
    ],
)
new_feature_slide(
    '巡检问题位置关联与反查',
    '问题定位到建筑 / 楼层 / 房间，支持按空间反查',
    SHOT + r'\05-桌面-楼层问题反查.png',
    [
        '• 巡检问题可关联建筑/楼层/房间位置',
        '• PC 端与小程序端均支持位置选择',
        '• 空间页按楼层/建筑反查关联问题',
        '• 问题可跳转位置详情，只读深链接直达',
    ],
    [
        '• 位置引用计入删除保护（含历史引用）',
        '• 小程序端位置选择待真机验收',
    ],
)
print('新增 2 页完成，当前页数', len(prs.slides))

# ---------- 重排：A 插到项目台账(原第7页)后，B 插到日常巡检(原第20页)后 ----------
sldIdLst = prs.slides._sldIdLst
ids = list(sldIdLst)
a, b = ids[32], ids[33]
sldIdLst.remove(a)
sldIdLst.remove(b)
sldIdLst.insert(7, a)    # 0 基下标 7 = 第 8 页（项目台账之后）
sldIdLst.insert(21, b)   # 日常巡检此时在下标 20，B 放其后
print('重排完成')

prs.save(PATH)
print('已保存', PATH)

# ---------- 读回核对 ----------
prs2 = Presentation(PATH)
print('重开页数', len(prs2.slides))
for i, s in enumerate(prs2.slides):
    title = ''
    for sh in s.shapes:
        if sh.has_text_frame and sh.text_frame.text.strip():
            title = sh.text_frame.text.strip().split('\n')[0]
            break
    print(i + 1, title)
keys = ['建筑详情管理', '巡检问题位置关联与反查', 'schema-project-spaces.sql', '四级空间', '房号为字符串', '反查']
alltext = '\n'.join(sh.text_frame.text for s in prs2.slides for sh in s.shapes if sh.has_text_frame)
for k in keys:
    print('KEY', k, alltext.count(k))
print('DONE')