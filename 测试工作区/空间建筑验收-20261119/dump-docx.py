# 只读导出：内网部署 docx 全部段落（带下标与样式名），供定位编辑
import sys
sys.stdout = open(r'e:\希地工作\trae 文件保存\完整版-监理 - qoder\测试工作区\空间建筑验收-20261119\docx-dump.txt', 'w', encoding='utf-8')
from docx import Document

path = r'e:\希地工作\trae 文件保存\完整版-监理 - qoder\内网部署操作指南-零基础版.docx'
doc = Document(path)
print('PARAS', len(doc.paragraphs), 'TABLES', len(doc.tables))
for i, p in enumerate(doc.paragraphs):
    t = p.text
    if t.strip():
        print(i, '[' + (p.style.name if p.style is not None else 'None') + ']', t)
for ti, tb in enumerate(doc.tables):
    print('===== TABLE', ti, 'rows=', len(tb.rows), '=====')
    for ri, row in enumerate(tb.rows):
        print('R' + str(ri), ' | '.join(c.text.replace('\n', '⏎') for c in row.cells))
print('DONE')