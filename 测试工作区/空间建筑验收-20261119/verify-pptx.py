# 只读核对：新增两页的形状几何 / 图片嵌入 / 填充保留
import sys
sys.stdout = open(r'e:\希地工作\trae 文件保存\完整版-监理 - qoder\测试工作区\空间建筑验收-20261119\verify-out.txt', 'w', encoding='utf-8')
from pptx import Presentation

prs = Presentation(r'e:\希地工作\trae 文件保存\完整版-监理 - qoder\监理现场管理系统-开发汇报.pptx')
print('SLIDES', len(prs.slides))
FRAME = (502920, 1572768, 502920 + 7626096, 1572768 + 4882896)
for idx in (7, 21):
    s = prs.slides[idx]
    print('===== SLIDE', idx + 1, '=====')
    pics = 0
    for sh in s.shapes:
        if sh.shape_type == 13:
            pics += 1
            inside = sh.left >= FRAME[0] and sh.top >= FRAME[1] and sh.left + sh.width <= FRAME[2] and sh.top + sh.height <= FRAME[3]
            print('PIC', sh.image.size, 'box', (sh.left, sh.top, sh.width, sh.height), 'in_frame', inside, 'bytes', len(sh.image.blob))
        elif sh.has_text_frame and sh.text_frame.text.strip():
            print('TXT', sh.shape_id, repr(sh.text_frame.text[:120]))
        else:
            xml = sh._element.xml
            print('SHP', sh.shape_id, sh.name, 'solidFill' in xml or 'gradFill' in xml)
    print('PIC_COUNT', pics)
print('DONE')