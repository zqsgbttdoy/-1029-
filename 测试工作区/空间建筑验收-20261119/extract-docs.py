# 只读提取：pptx 每页文本 / docx 段落文本 / schema 表数 / 权限数
import zipfile, re, sys, io
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8')
root = r'e:\希地工作\trae 文件保存\完整版-监理 - qoder'

def pptx_text(path):
    z = zipfile.ZipFile(path)
    names = sorted([n for n in z.namelist() if re.match(r'ppt/slides/slide\d+\.xml$', n)],
                   key=lambda n: int(re.search(r'slide(\d+)', n).group(1)))
    for n in names:
        xml = z.read(n).decode('utf-8')
        texts = re.findall(r'<a:t>(.*?)</a:t>', xml, re.S)
        print('===== ' + n + ' =====')
        print(' | '.join(t for t in texts if t.strip()))
    print('SLIDE_COUNT', len(names))

def docx_text(path, limit=None):
    z = zipfile.ZipFile(path)
    xml = z.read('word/document.xml').decode('utf-8')
    paras = re.findall(r'<w:p[ >].*?</w:p>', xml, re.S)
    out = []
    for p in paras:
        t = ''.join(re.findall(r'<w:t[^>]*>(.*?)</w:t>', p, re.S))
        if t.strip():
            out.append(t)
    print('===== DOCX ' + path.split('\\')[-1] + ' paras=' + str(len(out)) + ' =====')
    for t in (out if limit is None else out[:limit]):
        print(t)

pptx_text(root + r'\监理现场管理系统-开发汇报.pptx')
docx_text(root + r'\内网部署操作指南-零基础版.docx', 40)
docx_text(root + r'\软件安装操作指南-零基础版.docx', 15)

schema = open(root + r'\补后端\backend\src\main\resources\schema.sql', encoding='utf-8').read()
print('SCHEMA_TABLES', len(re.findall(r'CREATE TABLE', schema, re.I)))
print('SCHEMA_TABLE_NAMES', re.findall(r'CREATE TABLE(?: IF NOT EXISTS)?\s+`?(\w+)`?', schema, re.I))
sp = open(root + r'\补后端\backend\src\main\resources\schema-project-spaces.sql', encoding='utf-8').read()
print('SPACE_UPGRADE_TABLES', re.findall(r'CREATE TABLE(?: IF NOT EXISTS)?\s+`?(\w+)`?', sp, re.I))
perm = open(root + r'\补后端\backend\src\main\resources\admin-full-permissions.sql', encoding='utf-8').read()
print('PERM_INSERT_ROWS', len(re.findall(r'\(\s*\d+\s*,', perm)))
print('SPACE_PERM_LINES', [l.strip() for l in perm.splitlines() if 'space' in l.lower() or '建筑' in l or '空间' in l][:20])