/* 建筑详情管理：项目隔离、懒加载空间树及资料/问题反查。 */
(function () {
  'use strict';
  if (!App.requireAuth()) return;
  App.initTopbar();
  const $ = id => document.getElementById(id), esc = v => App.escape(v == null ? '' : v), types = SpacePicker.labels;
  const categories = ['图纸', '施工资料', '验收资料', '检测报告', '现场照片', '其他'];
  let projectId = null, projects = [], node = null, tab = 'info', page = 1, filter = {}, generation = 0, detailSeq = 0, tabSeq = 0, rootSummary = {}, members = [];
  const cache = new Map(), expanded = new Set(), treePages = new Map();
  let treeSearch = '', searchPage = 1, searchResult = null, ancestorPage = 1;
  const token = App.getToken(), valid = g => g === generation && token === App.getToken();
  const fail = e => { $('bmError').textContent = e.message || String(e); };
  const run = fn => async e => { try { await fn(e); } catch (e) { fail(e); } };
  const api = (path, method = 'GET', body, headers) => App.apiFetch(path, { method, body, headers });
  const button = (action, label, cls = '') => '<button type="button" data-action="' + action + '" class="' + cls + '">' + esc(label) + '</button>';
  const stats = data => { $('bmStats').innerHTML = [['buildingCount', '建筑'], ['floorCount', '楼层'], ['roomCount', '房间'], ['documentCount', '资料（去重）'], ['problemCount', '问题（去重）']].map(([key, label]) => '<div class="bm-stat"><span>' + label + '</span><strong>' + (data[key] || 0) + '</strong></div>').join(''); };
  const pager = result => '<div class="bm-pager"><button type="button" data-list-page="-1"' + (page <= 1 ? ' disabled' : '') + '>上一页</button><span>共 ' + result.total + ' 项 · 第 ' + page + ' 页</span><button type="button" data-list-page="1"' + (page * result.pageSize >= result.total ? ' disabled' : '') + '>下一页</button></div>';
  const locations = record => (record.spaceSnapshots || []).map(s => '<span class="bm-location">' + esc(s.path) + '</span>').join('');
  // 问题行展示所属检查项的结果与问题数量；旧接口数据无该字段时不显示
  const checkResultLabels = { unchecked: '未检查', compliant: '符合', noncompliant: '不符合' };
  const checkMeta = d => (d.checkResult ? ' · 检查结果：' + esc(checkResultLabels[d.checkResult] || d.checkResult) : '') + (d.problemCount != null ? ' · 问题数量：' + esc(d.problemCount) : '');
  async function loadProjects() {
    for (let p = 1; ; p++) {
      const result = await App.apiGetPage('/projects', { pageNum: p, pageSize: 100 }); projects.push(...result.list);
      if (projects.length >= result.total || !result.list.length) break;
    }
    $('bmProject').innerHTML = '<option value="">请选择项目</option>' + projects.map(p => '<option value="' + p.id + '">' + esc(p.name) + '</option>').join('');
    const requested = Number(new URLSearchParams(location.search).get('projectId'));
    if (projects.length === 1 || projects.some(p => p.id === requested)) { $('bmProject').value = requested || projects[0].id; await changeProject(); }
  }
  async function changeProject() {
    generation++; detailSeq++; tabSeq++; projectId = Number($('bmProject').value) || null; node = null; page = 1; filter = {}; rootSummary = {}; members = [];
    cache.clear(); expanded.clear(); treePages.clear(); treeSearch = ''; searchResult = null; $('bmSearch').value = ''; $('bmActions').innerHTML = ''; $('bmError').textContent = '';
    $('bmTitle').textContent = projects.find(p => p.id === projectId)?.name || '请选择项目'; $('bmPath').textContent = ''; stats({});
    if (!projectId) { $('bmTree').innerHTML = '<p class="bm-empty">请先选择项目</p>'; $('bmTabContent').innerHTML = '<p class="bm-empty">选择项目后开始管理。</p>'; return; }
    const g = generation;
    await Promise.all([loadTree(null), selectNode(null)]);
    if (!valid(g)) return;
    try { const result = await api('/field/projects/' + projectId + '/member-options'); if (valid(g)) { members = result; if (tab === 'problems') await renderTab(); } } catch (e) { if (valid(g)) fail(e); }
  }
  async function loadTree(parentId, nextPage = 1) {
    const g = generation, key = parentId || 0, request = (treePages.get(key)?.request || 0) + 1;
    const previous = treePages.get(key); treePages.set(key, { ...previous, request });
    const result = await App.apiGetPage('/project-spaces', { projectId, parentId, pageNum: nextPage, pageSize: 30 });
    if (!valid(g) || treePages.get(key)?.request !== request) return;
    result.list.forEach(n => cache.set(n.id, n));
    treePages.set(key, { request, ids: nextPage === 1 ? result.list.map(n => n.id) : (previous?.ids || []).concat(result.list.map(n => n.id)), total: result.total, page: nextPage }); drawTree();
  }
  function treeRow(n) {
    return '<div class="bm-tree-row' + (node?.id === n.id ? ' selected' : '') + '">' + (n.nodeType === 'room' ? '<span>·</span>' : '<button type="button" aria-label="展开' + esc(n.name) + '" data-expand="' + n.id + '">' + (expanded.has(n.id) ? '−' : '+') + '</button>')
      + '<button class="bm-node' + (!n.effectiveActive ? ' bm-disabled' : '') + '" type="button" data-node="' + n.id + '">' + esc(n.nodeType === 'room' ? n.code : n.name) + (!n.effectiveActive ? '（停用）' : '') + '</button><small>' + types[n.nodeType] + '</small></div>';
  }
  function branch(parentId) {
    const value = treePages.get(parentId || 0); if (!value?.ids) return '<p class="bm-muted">正在加载…</p>';
    return '<ul>' + value.ids.map(id => { const n = cache.get(id); return '<li>' + treeRow(n) + (expanded.has(id) ? branch(id) : '') + '</li>'; }).join('')
      + (value.ids.length < value.total ? '<li><button type="button" data-more="' + (parentId || 0) + '">加载更多</button></li>' : '') + (!value.ids.length ? '<li class="bm-muted">暂无下级空间</li>' : '') + '</ul>';
  }
  function drawTree() {
    if (treeSearch && searchResult) $('bmTree').innerHTML = searchResult.list.map(n => '<div>' + treeRow(n) + '<small>' + esc(n.path) + '</small></div>').join('') + '<div class="bm-pager"><button type="button" data-search-page="-1"' + (searchPage === 1 ? ' disabled' : '') + '>上页</button><span>' + searchPage + '</span><button type="button" data-search-page="1"' + (searchPage * 30 >= searchResult.total ? ' disabled' : '') + '>下页</button></div>';
    else $('bmTree').innerHTML = branch(null);
  }
  async function searchTree() {
    if (!projectId) return;
    treeSearch = $('bmSearch').value.trim(); const g = generation, search = treeSearch, p = searchPage;
    if (!treeSearch) { searchResult = null; drawTree(); return; }
    const result = await App.apiGetPage('/project-spaces/search', { projectId, keyword: search, pageNum: p, pageSize: 30 });
    if (!valid(g) || search !== treeSearch || p !== searchPage) return;
    searchResult = result; result.list.forEach(n => cache.set(n.id, n)); drawTree();
  }
  async function selectNode(id) {
    if (!projectId) return;
    const g = generation, request = ++detailSeq; tabSeq++; $('bmActions').innerHTML = ''; $('bmTabContent').textContent = '正在加载…';
    const [value, summary] = await Promise.all([id ? api('/project-spaces/' + id) : Promise.resolve(null), api('/project-spaces/' + (id ? id + '/summary' : 'summary?projectId=' + projectId))]);
    if (!valid(g) || request !== detailSeq) return;
    node = value; rootSummary = summary; page = 1; ancestorPage = 1; filter = {}; stats(summary);
    if (node) cache.set(node.id, node);
    $('bmKind').textContent = node ? types[node.nodeType] + (!node.effectiveActive ? ' · 已停用或上级停用' : '') : '项目空间';
    $('bmTitle').textContent = node ? (node.nodeType === 'room' ? node.code + ' · ' + node.name : node.name) : projects.find(p => p.id === projectId)?.name;
    $('bmPath').textContent = node?.path || '选择左侧空间，查看资料与巡检问题';
    let actions = '';
    if (summary.canManageStructure) {
      if (!node || node.nodeType !== 'room' && node.effectiveActive) actions += button('create', '＋ 新建' + (!node ? '建筑' : node.nodeType === 'building' ? '楼层' : '房间'), 'bm-primary');
      if (node) actions += button('edit', '编辑') + button('status', node.status === 'active' ? '停用' : '启用') + button('delete', '删除', 'bm-danger');
      if (node?.effectiveActive && node.nodeType !== 'room') actions += button('batch', '批量创建');
      if (node?.effectiveActive && node.nodeType === 'floor') actions += button('copy', '复制房间到其他层');
    }
    if (node?.effectiveActive && summary.canUpload) actions += button('upload', '上传资料');
    $('bmActions').innerHTML = actions; drawTree(); await renderTab();
  }
  async function refresh() {
    if (!projectId) return;
    cache.clear(); treePages.clear(); expanded.clear(); searchResult = null; treeSearch = ''; $('bmSearch').value = '';
    await loadTree(null); await selectNode(node?.id || null);
  }
  function filterForm(isDocs) {
    const scopes = node ? [['self', node.nodeType === 'room' ? '本房间' : '仅本级'], ...(node.nodeType !== 'room' ? [['subtree', '本级及下级']] : []), ['ancestors', isDocs ? '上级公共资料' : '上级范围问题']] : [['subtree', '项目全部']];
    if (!filter.scope) filter.scope = node?.nodeType === 'room' ? 'self' : 'subtree';
    return '<form class="bm-filter" id="bmFilter"><label>查看范围<select name="scope">' + scopes.map(([v, text]) => '<option value="' + v + '"' + (filter.scope === v ? ' selected' : '') + '>' + text + '</option>').join('') + '</select></label>'
      + '<label>' + (isDocs ? '资料名称' : '问题内容') + '<input name="keyword" value="' + esc(filter.keyword) + '" placeholder="关键词"></label>'
      + (isDocs ? '<label>分类<select name="category"><option value="">全部分类</option>' + categories.map(c => '<option' + (filter.category === c ? ' selected' : '') + '>' + c + '</option>').join('') + '</select></label>' : '<label>发现人<select name="foundById"><option value="">全部人员</option>' + members.map(m => '<option value="' + m.userId + '"' + (String(filter.foundById) === String(m.userId) ? ' selected' : '') + '>' + esc(m.userName) + '</option>').join('') + '</select></label>')
      + '<label>起始日期<input type="date" name="from" value="' + esc(filter.from) + '"></label><label>截止日期<input type="date" name="to" value="' + esc(filter.to) + '"></label><button class="bm-primary">查询</button><button type="button" data-action="reset-filter">重置</button></form>';
  }
  async function renderTab() {
    const request = ++tabSeq, g = generation, selectedId = node?.id;
    document.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
    const host = $('bmTabContent'); if (!projectId) return;
    host.textContent = '正在加载…';
    if (tab === 'info') {
      const data = node?.nodeType === 'room' ? { list: [], total: 0, pageSize: 20 } : await App.apiGetPage('/project-spaces', { projectId, parentId: selectedId, pageNum: page, pageSize: 20 });
      if (!valid(g) || request !== tabSeq) return;
      data.list.forEach(n => cache.set(n.id, n));
      host.innerHTML = (node ? '<dl class="bm-info">' + [['编码 / 房间号', node.code], ['名称', node.name], ['用途', node.spaceUse || '—'], ['面积', node.area == null ? '—' : node.area + ' ㎡'], ['排序', node.sortOrder], ['状态', node.effectiveActive ? '启用' : '停用或上级停用'], ['备注', node.description || '—']].map(([k, v]) => '<div><dt>' + k + '</dt><dd>' + esc(v) + '</dd></div>').join('') + '</dl>' : '<p class="bm-muted">按建筑 → 楼层 → 房间逐级维护。房间号支持前导零和字母。</p>')
        + (node?.nodeType === 'room' ? '<p class="bm-empty">房间是最小空间单位，可切换到资料库或巡检问题。</p>' : '<h3>下级空间</h3><div class="bm-cards">' + data.list.map(n => '<button type="button" class="bm-card" data-node="' + n.id + '"><small>' + types[n.nodeType] + (!n.effectiveActive ? ' · 停用' : '') + '</small><strong>' + esc(n.nodeType === 'room' ? n.code : n.name) + '</strong><small>资料 ' + n.documentCount + ' · 问题 ' + n.problemCount + '</small></button>').join('') + '</div>' + (!data.total ? '<p class="bm-empty">暂无下级空间，有管理权限的人员可点击右上角新建。</p>' : pager(data)));
      return;
    }
    const isDocs = tab === 'documents'; const form = filterForm(isDocs);
    const params = { projectId, spaceId: selectedId, ...filter, pageNum: page, pageSize: 20 }; if (isDocs) params.name = filter.keyword;
    const endpoint = isDocs ? '/space-documents' : '/project-spaces/' + (selectedId ? selectedId + '/' : '') + 'inspection-problems';
    const [data, ancestors] = await Promise.all([
      App.apiGetPage(endpoint, params),
      node?.nodeType === 'room' && filter.scope === 'self' ? App.apiGetPage(endpoint, { ...params, scope: 'ancestors', pageNum: ancestorPage }) : Promise.resolve(null)
    ]);
    if (!valid(g) || request !== tabSeq) return;
    const heads = isDocs ? ['资料 / 关联位置', '分类 / 大小', '上传人 / 时间', '操作'] : ['问题说明 / 位置', '来源巡检 / 检查项', '发现人 / 巡检日期'];
    const table = result => '<div class="bm-table-wrap"><table class="bm-table"><thead><tr>' + heads.map(h => '<th>' + h + '</th>').join('') + '</tr></thead><tbody>'
      + result.list.map(d => isDocs ? '<tr><td><p>' + esc(d.name) + '</p>' + locations(d) + '</td><td>' + esc(d.category) + '<small class="bm-location">' + (d.fileSize / 1024).toFixed(1) + ' KB</small></td><td>' + esc(d.uploaderName) + '<small class="bm-location">' + esc(String(d.createTime || '').replace('T', ' ').slice(0, 19)) + '</small></td><td><div class="bm-actions"><button type="button" data-file="' + d.id + '">打开</button><button type="button" data-download="' + d.id + '">下载</button>' + (d.canEdit ? '<button type="button" data-doc-edit="' + d.id + '">编辑</button><button type="button" class="bm-danger" data-doc-delete="' + d.id + '">移除</button>' : '') + '</div></td></tr>'
        : '<tr><td><p>' + esc(d.description || '未填写问题说明') + '</p>' + locations(d) + '</td><td><a href="' + esc(d.sourceUrl) + '">' + esc(d.inspectionCode || '查看巡检') + '</a><small class="bm-location">' + esc(d.checkContent) + checkMeta(d) + '</small></td><td>' + esc(d.foundByName) + '<small class="bm-location">' + esc(d.inspectionDate) + '</small></td></tr>').join('')
      + (!result.total ? '<tr><td colspan="' + heads.length + '" class="bm-empty">当前范围暂无数据</td></tr>' : '') + '</tbody></table></div>';
    host.innerHTML = form + '<p class="bm-muted">' + (filter.scope === 'ancestors' ? '以下数据直接关联上级范围，不计为本房间独立资料或问题。' : '按当前范围去重展示；同一资料或问题不会因关联多个房间而重复计数。') + '</p>'
      + (ancestors ? '<h3>' + (isDocs ? '本房间资料' : '本房间问题') + '</h3>' : '') + table(data) + pager(data)
      + (ancestors ? '<section aria-label="上级公共范围"><h3>' + (isDocs ? '上级公共资料' : '上级范围问题') + '</h3><p class="bm-muted">直接关联建筑或楼层，实际归属见完整位置；不计为本房间独立资料或问题。</p>' + table(ancestors)
        + '<div class="bm-pager"><button type="button" data-ancestor-page="-1"' + (ancestorPage <= 1 ? ' disabled' : '') + '>上一页</button><span>共 ' + ancestors.total + ' 项 · 第 ' + ancestorPage + ' 页</span><button type="button" data-ancestor-page="1"' + (ancestorPage * 20 >= ancestors.total ? ' disabled' : '') + '>下一页</button></div></section>' : '');
    $('bmFilter').onsubmit = run(async e => { e.preventDefault(); filter = Object.fromEntries(new FormData(e.target)); page = 1; ancestorPage = 1; await renderTab(); });
    host._documents = isDocs ? new Map(data.list.concat(ancestors?.list || []).map(d => [d.id, d])) : new Map();
  }
  function modal(title, content, save, saveLabel = '保存') {
    const dialog = document.createElement('dialog'); dialog.className = 'bm-dialog';
    dialog.innerHTML = '<form><div class="bm-dialog-head"><h3>' + esc(title) + '</h3><button type="button" data-close>关闭</button></div><div class="bm-dialog-body">' + content + '<p class="bm-error" role="alert"></p></div><div class="bm-dialog-foot"><button type="button" data-close>取消</button>' + (save ? '<button class="bm-primary" type="submit">' + esc(saveLabel) + '</button>' : '') + '</div></form>';
    document.body.appendChild(dialog); const form = dialog.querySelector('form'); let busy = false, dirty = false; const g = generation;
    const result = { el: dialog, dirty: () => { dirty = true; }, valid: () => dialog.isConnected && valid(g), close: () => { dialog.close(); dialog.remove(); }, error: e => { dialog.querySelector('.bm-error').textContent = e.message || String(e); } };
    const cancel = () => { if (!busy && (!dirty || window.confirm('放弃尚未保存的修改？'))) result.close(); };
    dialog.querySelectorAll('[data-close]').forEach(b => b.onclick = cancel); dialog.oncancel = e => { e.preventDefault(); cancel(); }; form.oninput = () => { dirty = true; };
    form.onsubmit = async e => {
      e.preventDefault(); if (busy || !save || !result.valid()) return;
      busy = true; result.error(''); const submit = form.querySelector('[type=submit]'); submit.disabled = true;
      try { if (await save(Object.fromEntries(new FormData(form)), result) !== false) { result.close(); if (valid(g)) await refresh(); } }
      catch (e) { result.error(e); }
      finally { busy = false; submit.disabled = false; }
    };
    dialog.showModal(); return result;
  }
  const input = (name, label, value = '', extra = '') => '<label>' + label + '<input name="' + name + '" value="' + esc(value) + '" ' + extra + '></label>';
  function editNode(edit) {
    const current = edit ? node : null, parent = edit ? node.parentId : node?.id || null, type = edit ? node.nodeType : !node ? 'building' : node.nodeType === 'building' ? 'floor' : 'room';
    const pid = projectId;
    modal((edit ? '编辑' : '新建') + types[type], '<div class="bm-form-grid">' + input('code', type === 'room' ? '房间号 *' : '编码 *', current?.code, 'required maxlength="64"') + input('name', '名称' + (type === 'room' ? '' : ' *'), current?.name, (type === 'room' ? '' : 'required ') + 'maxlength="100"')
      + input('spaceUse', '用途', current?.spaceUse, 'maxlength="100"') + input('area', '面积（㎡）', current?.area, 'type="number" min="0" step="0.01" max="999999999999.99"') + input('sortOrder', '排序', current?.sortOrder || 0, 'type="number" step="1"') + '<label class="wide">备注<textarea name="description" maxlength="1000">' + esc(current?.description) + '</textarea></label></div><p class="bm-hint">编码/房号在同级内唯一；不会改变历史关联。项目、父节点和类型创建后不可修改。</p>',
      async values => api('/project-spaces' + (current ? '/' + current.id : ''), current ? 'PUT' : 'POST', { ...values, area: values.area === '' ? null : Number(values.area), sortOrder: Number(values.sortOrder) || 0, projectId: pid, parentId: parent, nodeType: type, lockVersion: current?.lockVersion }));
  }
  async function batch(copy) {
    const base = node, pid = projectId, g = generation, floorMode = base.nodeType === 'building'; let templates = [], targets = [], preview = [];
    if (copy) {
      for (let p = 1; ; p++) {
        const data = await App.apiGetPage('/project-spaces', { projectId: pid, parentId: base.id, pageNum: p, pageSize: 100, selectable: true }); templates.push(...data.list);
        if (!valid(g) || node !== base) return;
        if (templates.length > 500) throw new Error('源楼层房间超过单批 500 个上限');
        if (templates.length >= data.total || !data.list.length) break;
      }
      if (!templates.length) throw new Error('当前楼层没有可复制的启用房间');
    }
    const m = modal(copy ? '复制房间基础配置' : '批量创建' + (floorMode ? '楼层' : '房间'), '<p class="bm-hint">先生成预览，可修改每个编码、名称和排序。整批成功或整体回滚；每批最多 500 项。</p><div class="bm-form-grid">'
      + (copy ? '<div class="wide"><button type="button" data-targets>选择目标楼层</button><p class="bm-hint" data-target-label>尚未选择目标</p></div>' : floorMode ? input('below', '地下层数', 0, 'type="number" min="0" max="100"') + input('above', '地上层数', 1, 'type="number" min="0" max="500"') : input('prefix', '房号前缀', base.code, 'maxlength="50"') + input('start', '起始序号', 1, 'type="number" min="0" max="999999"') + input('count', '房间数量', 10, 'type="number" min="1" max="500"') + input('digits', '序号位数（补零）', 2, 'type="number" min="1" max="8"'))
      + '</div><p class="bm-hint">' + (copy ? '只复制房间信息，不复制资料与巡检问题。房号会先保留原号，请在预览中修改。' : '地下层示例 B1；房间示例：前缀 3 + 序号 01 = 301。') + '</p><button type="button" data-preview>生成预览</button><div class="bm-preview"></div>', async (_values, ctx) => {
        if (!preview.length) throw new Error('请先生成并核对预览');
        ctx.el.querySelectorAll('[data-preview-index]').forEach(row => { const n = preview[Number(row.dataset.previewIndex)]; n.code = row.querySelector('[data-code]').value.trim(); n.name = row.querySelector('[data-name]').value.trim(); n.sortOrder = Number(row.querySelector('[data-sort]').value) || 0; });
        const keys = new Set(); for (const n of preview) { const k = n.parentId + ':' + n.code.toUpperCase(); if (!n.code || keys.has(k)) throw new Error('预览中存在空编码或重复房号：' + n.code); keys.add(k); }
        await api('/project-spaces/batch', 'POST', { projectId: pid, nodes: preview });
      }, '确认批量创建');
    if (copy) m.el.querySelector('[data-targets]').onclick = async () => {
      try { const result = await SpacePicker.open({ projectId: pid, types: ['floor'], ids: targets.map(n => n.id), snapshots: targets.map(n => ({ spaceId: n.id, path: n.path })), valid: m.valid });
        if (result && m.valid()) { m.dirty(); targets = result.ids.filter(id => id !== base.id).map(id => ({ id, path: result.snapshots.find(s => s.spaceId === id).path })); m.el.querySelector('[data-target-label]').textContent = targets.map(n => n.path).join('；') || '尚未选择目标'; preview = []; m.el.querySelector('.bm-preview').innerHTML = ''; }
      } catch (e) { m.error(e); }
    };
    m.el.querySelector('[data-preview]').onclick = () => {
      try {
        if (!m.valid()) return;
        m.dirty(); const v = Object.fromEntries(new FormData(m.el.querySelector('form'))); preview = []; m.el.querySelector('.bm-preview').innerHTML = '';
        const add = (parentId, nodeType, code, name, sortOrder, extra = {}) => preview.push({ projectId: pid, parentId, nodeType, code, name, sortOrder, ...extra });
        if (copy) targets.forEach(target => templates.forEach(t => add(target.id, 'room', t.code, t.name, t.sortOrder, { spaceUse: t.spaceUse, area: t.area, description: t.description })));
        else if (floorMode) { const below = Number(v.below), above = Number(v.above); if (![below, above].every(n => Number.isInteger(n) && n >= 0 && n <= 500) || below + above > 500) throw new Error('楼层数量无效，单批最多 500 层'); for (let i = below; i >= 1; i--) add(base.id, 'floor', 'B' + i, 'B' + i + '层', -i); for (let i = 1; i <= above; i++) add(base.id, 'floor', String(i), i + '层', i); }
        else { const start = Number(v.start), count = Number(v.count), digits = Number(v.digits); if (!Number.isInteger(start) || start < 0 || !Number.isInteger(count) || count < 1 || count > 500 || !Number.isInteger(digits) || digits < 1 || digits > 8) throw new Error('序号、数量或补零位数无效'); for (let i = 0; i < count; i++) { const code = v.prefix + String(start + i).padStart(digits, '0'); add(base.id, 'room', code, code, i); } }
        if (!preview.length || preview.length > 500) { preview = []; throw new Error('请选择目标或填写数量，单批必须为 1–500 项'); }
        m.el.querySelector('.bm-preview').innerHTML = '<table class="bm-table"><thead><tr><th>目标</th><th>编码 / 房号</th><th>名称</th><th>排序</th></tr></thead><tbody>' + preview.map((n, i) => '<tr data-preview-index="' + i + '"><td>' + esc(targets.find(t => t.id === n.parentId)?.path || base.name) + '</td><td><input data-code aria-label="第' + (i + 1) + '项编码" maxlength="64" required value="' + esc(n.code) + '"></td><td><input data-name aria-label="第' + (i + 1) + '项名称" maxlength="100" value="' + esc(n.name) + '"></td><td><input data-sort aria-label="第' + (i + 1) + '项排序" type="number" value="' + n.sortOrder + '"></td></tr>').join('') + '</tbody></table>'; m.error('');
      } catch (e) { m.error(e); }
    };
  }
  function documentForm(existing) {
    const pid = projectId, initial = node; let selected = existing ? { ids: existing.spaceIds, snapshots: existing.spaceSnapshots } : { ids: initial ? [initial.id] : [], snapshots: initial ? [{ spaceId: initial.id, path: initial.path }] : [] };
    let queue = [], retryKey = null;
    const m = modal(existing ? '编辑空间资料' : '上传空间资料', '<div class="bm-form-grid">' + input('name', existing ? '资料名称 *' : '统一资料名称（留空使用文件名）', existing?.name, (existing ? 'required ' : '') + 'maxlength="200"')
      + '<label>资料分类<select name="category">' + categories.map(c => '<option' + (existing?.category === c ? ' selected' : '') + '>' + c + '</option>').join('') + '</select></label><label class="wide">说明<textarea name="description" maxlength="1000">' + esc(existing?.description) + '</textarea></label>'
      + (!existing ? '<label class="wide">文件 *<input type="file" name="files" multiple required accept=".jpg,.jpeg,.png,.gif,.bmp,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.zip,.rar"></label>' : '<p class="wide bm-hint">原文件：' + esc(existing.fileName) + '。文件不覆盖，上传新版请新建资料。</p>')
      + '<div class="wide"><button type="button" data-locations>选择关联位置</button><div class="ic-space-tags" data-selected></div></div></div><p class="bm-hint">同一文件可关联多个建筑、楼层或房间；失败项保留，可重试。</p><p class="bm-upload-status" aria-live="polite"></p>', async (v, ctx) => {
        if (!selected.ids.length) throw new Error('请至少选择一个关联位置');
        if (existing) { await api('/space-documents/' + existing.id, 'PUT', { ...existing, ...v, projectId: pid, spaceIds: selected.ids }); return; }
        const files = Array.from(ctx.el.querySelector('[type=file]').files); if (!files.length && !queue.length) throw new Error('请选择文件');
        if (!queue.length) queue = files.map(file => ({ file, key: 'space-doc-' + (globalThis.crypto?.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + '-' + Math.random().toString(36).slice(2) + '-' + Math.random().toString(36).slice(2)), done: false, values: { name: v.name, category: v.category, description: v.description } }));
        const status = ctx.el.querySelector('.bm-upload-status');
        const locked = ctx.el.querySelectorAll('input,select,textarea,[data-locations]'); locked.forEach(el => el.disabled = true);
        try {
          const requestedKey = retryKey; retryKey = null;
          for (const entry of queue.filter(q => !q.done && (!requestedKey || q.key === requestedKey))) {
            if (!ctx.valid()) throw new Error('项目或账号已切换，请重新打开');
            status.textContent = '正在保存 ' + entry.file.name + '…';
            try {
              if (!entry.uploaded) entry.uploaded = await App.uploadFile(entry.file);
              if (!ctx.valid()) throw new Error('项目或账号已切换');
              if (!entry.body) entry.body = { projectId: pid, name: entry.values.name.trim() || entry.file.name, category: entry.values.category, description: entry.values.description, fileName: entry.uploaded.name, filePath: entry.uploaded.url, spaceIds: selected.ids.slice() };
              await api('/space-documents', 'POST', entry.body, { 'Idempotency-Key': entry.key }); entry.done = true; entry.error = '';
            } catch (e) { entry.error = e.message; }
          }
        } finally { locked.forEach(el => el.disabled = false); }
        status.innerHTML = queue.map(q => '<span class="bm-location">' + (q.done ? '已保存：' : '失败：') + esc(q.file.name) + (q.error ? ' — ' + esc(q.error) : '') + (!q.done ? ' <button type="button" data-retry="' + q.key + '">重试此文件</button>' : '') + '</span>').join('');
        status.querySelectorAll('[data-retry]').forEach(b => { b.onclick = () => { retryKey = b.dataset.retry; ctx.el.querySelector('form').requestSubmit(); }; });
        if (queue.some(q => !q.done)) { ctx.el.querySelectorAll('[name=name],[name=category],[name=description]').forEach(el => el.disabled = true); ctx.error('部分文件未保存，可单独重试或点击保存重试全部失败项；本批次使用开始上传时的资料信息，重选文件可开启新批次。'); return false; }
      });
    const draw = () => { m.el.querySelector('[data-selected]').innerHTML = selected.snapshots.map(s => '<span>' + esc(s.path) + '</span>').join('') || '<span>未选择位置</span>'; }; draw();
    m.el.querySelector('[data-locations]').onclick = async () => {
      try { if (queue.length) throw new Error('上传已开始，请完成或关闭本批次后再修改位置'); const result = await SpacePicker.open({ projectId: pid, ...selected, valid: m.valid }); if (result && m.valid()) { selected = result; m.dirty(); draw(); } } catch (e) { m.error(e); }
    };
    if (!existing) m.el.querySelector('[type=file]').onchange = () => {
      m.dirty(); if (queue.length) { m.error('重选文件将开启新上传批次，已成功保存的资料保持不变。'); queue = []; retryKey = null; }
      m.el.querySelectorAll('[name=name],[name=category],[name=description]').forEach(el => el.disabled = false);
      m.el.querySelector('.bm-upload-status').textContent = '';
    };
  }
  async function openFile(d, download) {
    if (download) { await App.downloadFile(d.filePath, d.fileName); return; }
    const ext = (d.filePath.split('.').pop() || '').toLowerCase();
    if (!['jpg', 'jpeg', 'png', 'gif', 'bmp', 'pdf'].includes(ext)) { await App.downloadFile(d.filePath, d.fileName); return; }
    const g = generation, url = await App.fileUrl(d.filePath);
    if (!valid(g)) return;
    modal(d.name, ext === 'pdf' ? '<iframe class="bm-preview-frame" title="PDF预览" src="' + esc(url) + '"></iframe>' : '<img class="bm-preview-img" alt="' + esc(d.name) + '" src="' + esc(url) + '">');
  }
  $('bmProject').onchange = run(changeProject); $('bmRefresh').onclick = run(refresh); $('bmRoot').onclick = run(() => selectNode(null));
  $('bmSearchForm').onsubmit = run(e => { e.preventDefault(); searchPage = 1; return searchTree(); });
  document.querySelector('.bm-content').onclick = run(async e => {
    const b = e.target.closest('button'); if (!b || !projectId) return;
    if (b.dataset.node) { await selectNode(Number(b.dataset.node)); return; }
    if (b.dataset.expand) { const id = Number(b.dataset.expand); if (treeSearch) { await selectNode(id); return; } if (expanded.has(id)) expanded.delete(id); else { expanded.add(id); if (!treePages.get(id)?.ids) await loadTree(id); } drawTree(); return; }
    if (b.dataset.more != null) { const id = Number(b.dataset.more); await loadTree(id || null, treePages.get(id).page + 1); return; }
    if (b.dataset.searchPage) { searchPage += Number(b.dataset.searchPage); await searchTree(); return; }
    if (b.dataset.tab) { tab = b.dataset.tab; page = 1; ancestorPage = 1; filter = {}; await renderTab(); return; }
    if (b.dataset.ancestorPage) { ancestorPage = Math.max(1, ancestorPage + Number(b.dataset.ancestorPage)); await renderTab(); return; }
    if (b.dataset.listPage) { page += Number(b.dataset.listPage); await renderTab(); return; }
    const action = b.dataset.action;
    if (action === 'create' || action === 'edit') { editNode(action === 'edit'); return; }
    if (action === 'batch' || action === 'copy') { await batch(action === 'copy'); return; }
    if (action === 'upload') { documentForm(null); return; }
    if (action === 'reset-filter') { page = 1; ancestorPage = 1; filter = {}; await renderTab(); return; }
    if (action === 'status' || action === 'delete') {
      const n = node, g = generation;
      if (!await App.confirm(action === 'delete' ? '仅可删除没有下级、没有任何历史引用的空空间。确认删除？' : n.status === 'active' ? '停用后，本节点及下级均不能新增关联，历史资料和问题仍保留。确认停用？' : '确认启用此节点？下级原有停用状态不会改变。')) return;
      if (!valid(g) || node !== n) return;
      if (action === 'delete') { await api('/project-spaces/' + n.id + '?lockVersion=' + n.lockVersion, 'DELETE'); node = null; }
      else await api('/project-spaces/' + n.id + '/status', 'PUT', { status: n.status === 'active' ? 'disabled' : 'active', lockVersion: n.lockVersion });
      await refresh(); return;
    }
    const id = Number(b.dataset.file || b.dataset.download || b.dataset.docEdit || b.dataset.docDelete); if (!id) return;
    const d = $('bmTabContent')._documents?.get(id); if (!d) return;
    if (b.dataset.file || b.dataset.download) await openFile(d, !!b.dataset.download);
    if (b.dataset.docEdit) documentForm(d);
    if (b.dataset.docDelete) { const g = generation; if (await App.confirm('移除此资料在所有关联位置的展示？物理文件及历史记录会保留。') && valid(g)) { await api('/space-documents/' + id + '?lockVersion=' + d.lockVersion, 'DELETE'); await refresh(); } }
  });
  loadProjects().catch(fail);
})();
