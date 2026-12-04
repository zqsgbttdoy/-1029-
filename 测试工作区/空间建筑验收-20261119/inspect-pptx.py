# 只读检查：pptx 版式细节（画布/布局/形状几何/字体），供编辑脚本使用
import io, json, sys
sys.stdout = open(r'e:\希地工作\trae 文件保存\完整版-监理 - qoder\测试工作区\空间建筑验收-20261119\inspect-out.txt', 'w', encoding='utf-8')
from pptx import Presentation
from pptx.util import Emu

path = r'e:\希地工作\trae 文件保存\完整版-监理 - qoder\监理现场管理系统-开发汇报.pptx'
prs = Presentation(path)
print('CANVAS', prs.slide_width, prs.slide_height, 'EMU =', Emu(prs.slide_width).inches, 'x', Emu(prs.slide_height).inches, 'in')
print('SLIDES', len(prs.slides))
print('LAYOUTS', [(i, l.name) for i, l in enumerate(prs.slide_layouts)])

def dump_slide(idx):
    s = prs.slides[idx]
    print('===== SLIDE', idx + 1, 'layout=', s.slide_layout.name, '=====')
    for sh in s.shapes:
        info = {
            'id': sh.shape_id, 'name': sh.name, 'type': str(sh.shape_type),
            'x': sh.left, 'y': sh.top, 'w': sh.width, 'h': sh.height,
        }
        if sh.has_text_frame:
            paras = []
            for p in sh.text_frame.paragraphs:
                runs = []
                for r in p.runs:
                    f = r.font
                    col = None
                    try:
                        if f.color and f.color.type is not None:
                            col = str(f.color.rgb)
                    except Exception:
                        col = 'theme'
                    runs.append({'t': r.text, 'sz': f.size.pt if f.size else None,
                                 'b': f.bold, 'font': f.name, 'col': col})
                paras.append({'lvl': p.level, 'align': str(p.alignment), 'runs': runs})
            info['paras'] = paras
        if sh.shape_type == 13:  # picture
            info['picture'] = True
            try:
                info['img_size'] = sh.image.size
            except Exception:
                pass
        print(json.dumps(info, ensure_ascii=False))

for i in [1, 2, 3, 4, 6, 19, 30]:
    dump_slide(i)

print('DONE')