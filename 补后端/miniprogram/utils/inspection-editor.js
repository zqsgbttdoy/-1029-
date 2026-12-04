/* 巡视专用页面行为；问题编辑副本与已确认检查明细分开保存。 */
const C = require('./inspection-checklist');
const api = require('./api');
const drafts = require('./drafts');
const confirm = content => new Promise(resolve => wx.showModal({ title: '请确认', content, success: r => resolve(r.confirm), fail: () => resolve(false) }));
module.exports = {
  refreshChecklist(draft) {
    if (this.kind !== 'daily-inspections') return;
    this.closeSpaces();
    this.problemEdit = draft && draft.problemEdit ? C.clone(draft.problemEdit) : null;
    this.selectedItems = new Set();
    try {
      const data = C.parse(this.data.body.checklist);
      this.setData({ checkItems: data.items.map(item => Object.assign({}, item, { photos: item.photos || [], localMedia: this.data.media.filter(m => m.itemId === item.id && !m.problemId),
        problemTypeIndex: Math.max(0, C.problemTypeOptions.findIndex(option => option.value === (item.problemType || ''))),
        problemTypeLabel: item.problemType || '请选择问题类型',
        locationText: C.locationText(item), problemCount: item.problems.length, resultLocked: item.problems.length > 0 })), checkSummary: C.summary(data), checkError: '', resultOptions: Object.keys(C.results).map(key => ({ key, label: C.results[key] })) });
      this.renderProblemPanel();
      if (this.problemEdit && this.data.editable && wx.enableAlertBeforeUnload) wx.enableAlertBeforeUnload({ message: '问题尚未确认，请先确认或取消修改' });
    } catch (e) { this.setData({ checkItems: [], checkError: e.message, checkSummary: e.message }); }
  },
  checklistGuard() {
    if (this.kind !== 'daily-inspections') return true;
    if (this.problemEdit) { this.fail(new Error('请先确认或取消问题编辑，再保存、提交或离开巡视')); return false; }
    if (this.spaceSession) { this.fail(new Error('请先确认或取消位置选择，再保存、提交或离开巡视')); return false; }
    if (this.data.checkError) { this.fail(new Error(this.data.checkError)); return false; }
    return true;
  },
  checklistWritable() { return this.kind === 'daily-inspections' && this.data.editable && !this.data.busy && !this.problemEdit && !this.spaceSession && !this.data.checkError; },
  applyChecklist(data, media) {
    const next = media || this.data.media;
    // 已上传的检查项照片写回清单，未上传的仍以本机 media 显示并等待同步
    const merged = C.parse(C.withMedia(data, next));
    const raw = C.stringify(merged);
    const checkItems = merged.items.map(item => Object.assign({}, item, { selected: !!this.selectedItems && this.selectedItems.has(item.id),
      photos: item.photos || [], localMedia: next.filter(m => m.itemId === item.id && !m.problemId),
      problemTypeIndex: Math.max(0, C.problemTypeOptions.findIndex(option => option.value === (item.problemType || ''))),
      problemTypeLabel: item.problemType || '请选择问题类型',
      locationText: C.locationText(item), problemCount: item.problems.length, resultLocked: item.problems.length > 0 }));
    this.setData({ body: Object.assign({}, this.data.body, { checklist: raw }), media: next, checkItems, checkSummary: C.summary(raw) });
    return this.persist();
  },
  addCheckItem() {
    if (!this.checklistWritable()) return;
    try { const data = C.parse(this.data.body.checklist); if (data.items.length >= 100) throw new Error('最多 100 个检查项'); data.items.push(C.newItem()); this.applyChecklist(data); } catch (e) { this.fail(e); }
  },
  checkInput(e) {
    if (!this.checklistWritable()) return;
    try {
      const data = C.parse(this.data.body.checklist), item = data.items.find(i => i.id === e.currentTarget.dataset.id), field = e.currentTarget.dataset.field;
      if (!item || !['content', 'result'].includes(field)) return;
      if (field === 'result' && item.problems.length && e.detail.value !== 'noncompliant') throw new Error('该检查项已确认问题，结果只能是不符合；请先移除问题后再改判');
      item[field] = e.detail.value;
      this.applyChecklist(data);
    } catch (e) { this.fail(e); }
  },
  selectCheckItems(e) { this.selectedItems = new Set(e.detail.value); this.setData({ checkItems: this.data.checkItems.map(i => Object.assign({}, i, { selected: this.selectedItems.has(i.id) })) }); },
  async deleteCheckItems(e) {
    if (!this.checklistWritable()) return;
    try {
      const raw = this.data.body.checklist, localId = this.localId;
      const data = C.parse(raw), ids = e.currentTarget.dataset.id ? new Set([e.currentTarget.dataset.id]) : new Set(this.selectedItems || []);
      const removed = data.items.filter(i => ids.has(i.id)); if (!removed.length) throw new Error('请先勾选检查项');
      const count = removed.reduce((n, i) => n + i.problems.length, 0);
      if (!await confirm('删除 ' + removed.length + ' 个检查项及关联的 ' + count + ' 个问题？仅移除附件引用，不删除文件。')) return;
      if (!this.checklistWritable() || this.unloaded || this.localId !== localId || api.userId() !== this.uid) return;
      if (raw !== this.data.body.checklist) throw new Error('检查内容已变化，请重新确认删除');
      data.items = data.items.filter(i => !ids.has(i.id)); this.selectedItems = new Set();
      this.applyChecklist(data, this.data.media.filter(m => !ids.has(m.itemId)));
    } catch (e) { this.fail(e); }
  },
  openProblems(e) {
    if (this.data.busy || this.problemEdit || this.spaceSession || this.data.checkError) return;
    try {
      const item = C.parse(this.data.body.checklist).items.find(i => i.id === e.currentTarget.dataset.id); if (!item) return;
      this.problemEdit = { itemId: item.id, content: item.content, problems: C.clone(item.problems), dirty: false };
      // 点开即直接展开首条问题说明输入；已有问题仅聚焦，避免重复新增
      const quick = this.data.editable;
      let problem = null;
      try { problem = quick && !this.problemEdit.problems.length ? this.appendProblem() : null; }
      catch (e) { this.problemEdit = null; throw e; }
      if (quick) this.problemEdit.focusId = (problem || this.problemEdit.problems[0]).id;
      this.cacheProblemPanel();
    } catch (e) { this.fail(e); }
  },
  renderProblemPanel() {
    const panel = this.problemEdit;
    const user = api.session() || {};
    const focusId = panel && panel.focusId || '';
    // 位置归属检查项：面板顶部只读展示所属项位置，问题不再单独选位置
    const owner = panel ? C.parse(this.data.body.checklist).items.find(i => i.id === panel.itemId) : null;
    this.setData({ problemPanel: panel ? { content: panel.content, focusId, locationText: C.locationText(owner || {}), problems: panel.problems.map(p => Object.assign({}, p, {
      discoverer: p.foundByName || (user.userName || '当前填写人') + '（未同步）',
      files: p.attachments
    })) } : null });
    // focus 仅生效一次，后续输入重渲染不能反复抢焦点或弹出键盘
    if (panel) delete panel.focusId;
  },
  cacheProblemPanel() {
    this.renderProblemPanel();
    if (!this.data.editable) return;
    if (wx.enableAlertBeforeUnload) wx.enableAlertBeforeUnload({ message: '问题尚未确认，请先确认或取消修改' });
    try { drafts.saveProblemEdit(this.localId, this.problemEdit); this.setData({ panelError: '' }); }
    catch (e) { this.setData({ panelError: e.message }); this.fail(e); }
  },
  problemInput(e) {
    if (!this.problemEdit || !this.data.editable || this.data.busy) return;
    const p = this.problemEdit.problems.find(p => p.id === e.currentTarget.dataset.id), field = e.currentTarget.dataset.field;
    if (!p || field !== 'description') return;
    p.description = e.detail.value;
    this.problemEdit.dirty = true; this.cacheProblemPanel();
  },
  problemTypeChange(e) {
    if (!this.checklistWritable()) return;
    try {
      const data = C.parse(this.data.body.checklist), item = data.items.find(i => i.id === e.currentTarget.dataset.id);
      const option = C.problemTypeOptions[Number(e.detail.value)];
      if (!item || !option) return;
      item.problemType = option.value;
      this.applyChecklist(data);
    } catch (e) { this.fail(e); }
  },
  openSpaces(e) {
    if (!this.checklistWritable()) return;
    try {
      const item = C.parse(this.data.body.checklist).items.find(i => i.id === e.currentTarget.dataset.id); if (!item) return;
      const projectId = this.data.body.projectId, token = (api.session() || {}).token;
      // 位置会话绑定检查项 ID；确认后写检查项草稿，取消不改原位置
      this.spaceSession = { itemId: item.id, projectId, token, legacy: C.locationIds(item).length > 50,
        selected: new Map(C.locationIds(item).map(id => [id, (item.spaceSnapshots || []).find(s => s.spaceId === id)?.path || ('位置 #' + id)])), ancestors: [], rows: [], page: 1, keyword: '', sequence: 0 };
      this.setData({ spacePanel: true, spaceQuery: '', spaceError: '' }); this.renderSpaces(); void this.loadSpaces();
    } catch (e) { this.fail(e); }
  },
  spaceValid(s) { return !!s && this.spaceSession === s && !this.unloaded && api.userId() === this.uid && (api.session() || {}).token === s.token && this.data.body.projectId === s.projectId && !this.problemEdit && this.data.editable; },
  closeSpaces() { this.spaceSession = null; this.setData({ spacePanel: false }); },
  renderSpaces() {
    const s = this.spaceSession; if (!s) return;
    this.setData({ spaceRows: s.rows.map(n => Object.assign({}, n, { checked: s.selected.has(n.id) })), spaceSelected: Array.from(s.selected, ([spaceId, path]) => ({ spaceId, path })), spaceBreadcrumb: s.ancestors.map(n => n.name).join(' / ') || '项目全部建筑', spacePage: s.page, spaceMore: s.page * 30 < (s.total || 0), spaceHasParent: !!s.ancestors.length });
  },
  async loadSpaces() {
    const s = this.spaceSession; if (!this.spaceValid(s)) return;
    const seq = ++s.sequence; s.rows = []; this.renderSpaces(); this.setData({ spaceLoading: true, spaceError: '' });
    try {
      const data = await api.request('/project-spaces' + (s.keyword ? '/search' : ''), 'GET', { projectId: s.projectId, parentId: s.keyword ? null : (s.ancestors[s.ancestors.length - 1] || {}).id, keyword: s.keyword || undefined, selectable: true, pageNum: s.page, pageSize: 30 });
      if (!this.spaceValid(s) || s.sequence !== seq) return;
      s.rows = data.list; s.total = data.total; this.renderSpaces();
    } catch (e) { if (this.spaceValid(s) && s.sequence === seq) this.setData({ spaceError: e.message + '。已有位置仍保留；联网后可重试，不能新增未读取的位置。' }); }
    finally { if (this.spaceValid(s) && s.sequence === seq) this.setData({ spaceLoading: false }); }
  },
  spaceQueryInput(e) { this.setData({ spaceQuery: e.detail.value }); },
  searchSpaces() { const s = this.spaceSession; if (!this.spaceValid(s)) return; s.keyword = String(this.data.spaceQuery || '').trim(); s.page = 1; void this.loadSpaces(); },
  async descendSpace(e) {
    const s = this.spaceSession; if (!this.spaceValid(s)) return;
    const node = s.rows.find(n => n.id === Number(e.currentTarget.dataset.id)); if (!node || node.nodeType === 'room') return;
    const seq = ++s.sequence;
    try {
      const path = await api.request('/project-spaces/' + node.id + '/path');
      if (!this.spaceValid(s) || s.sequence !== seq) return;
      s.ancestors = path; s.page = 1; s.keyword = ''; this.setData({ spaceQuery: '' }); void this.loadSpaces();
    } catch (e) { if (this.spaceValid(s) && s.sequence === seq) this.setData({ spaceError: e.message }); }
  },
  spaceUp() { const s = this.spaceSession; if (!this.spaceValid(s)) return; s.ancestors.pop(); s.keyword = ''; s.page = 1; this.setData({ spaceQuery: '' }); void this.loadSpaces(); },
  spacePageChange(e) { const s = this.spaceSession; if (!this.spaceValid(s)) return; s.page = Math.max(1, s.page + Number(e.currentTarget.dataset.delta)); void this.loadSpaces(); },
  toggleSpace(e) {
    const s = this.spaceSession; if (!this.spaceValid(s)) return;
    const id = Number(e.currentTarget.dataset.id), node = s.rows.find(n => n.id === id);
    if (s.selected.has(id)) s.selected.delete(id);
    else if (node) {
      // 历史合并超过 50 个的检查项只能保留或减少，不能新增
      if (s.legacy) { this.setData({ spaceError: '历史关联位置已超过 50 个，只能保留或减少，不能新增' }); return; }
      if (s.selected.size >= 50) { this.setData({ spaceError: '每个检查项最多关联 50 个位置' }); return; }
      s.selected.set(id, node.path);
    }
    this.renderSpaces();
  },
  confirmSpaces() {
    const s = this.spaceSession; if (!this.spaceValid(s)) return;
    try {
      const data = C.parse(this.data.body.checklist), item = data.items.find(i => i.id === s.itemId);
      // 检查项已删除时迟到确认不得回填
      if (!item) { this.closeSpaces(); return; }
      item.spaceIds = Array.from(s.selected.keys()).sort((a, b) => a - b);
      item.spaceSnapshots = item.spaceIds.map(spaceId => ({ spaceId, path: s.selected.get(spaceId) }));
      this.closeSpaces(); this.applyChecklist(data);
    } catch (e) { this.setData({ spaceError: e.message }); }
  },
  appendProblem() {
    const p = this.problemEdit, others = C.parse(this.data.body.checklist).items.filter(i => i.id !== p.itemId).reduce((n, i) => n + i.problems.length, 0);
    if (p.problems.length >= 20 || others + p.problems.length >= 200) throw new Error('每项最多 20 个问题，每份巡视最多 200 个问题');
    const problem = C.newProblem(p); p.problems.push(problem); p.dirty = true;
    return problem;
  },
  addProblem() {
    if (!this.problemEdit || !this.data.editable || this.data.busy) return;
    try {
      const problem = this.appendProblem(); this.problemEdit.focusId = problem.id; this.cacheProblemPanel();
    } catch (e) { this.fail(e); }
  },
  async deleteProblem(e) {
    const p = this.problemEdit;
    if (!p || !this.data.editable || !await confirm('移除此问题及其附件引用？')) return;
    if (p !== this.problemEdit) return;
    const id = e.currentTarget.dataset.id;
    p.problems = p.problems.filter(q => q.id !== id); p.dirty = true; this.cacheProblemPanel();
  },
  async cancelProblems() {
    const p = this.problemEdit; if (!p) return;
    if (p.dirty && !await confirm('放弃尚未确认的问题修改？已确认检查项与问题保持不变。')) return;
    if (p !== this.problemEdit) return;
    try {
      if (this.data.editable) drafts.saveProblemEdit(this.localId, null);
      this.closeSpaces(); this.problemEdit = null; this.renderProblemPanel();
      if (!this.data.storageFailed && wx.disableAlertBeforeUnload) wx.disableAlertBeforeUnload();
    } catch (e) { this.setData({ panelError: e.message }); }
  },
  confirmProblems() {
    const p = this.problemEdit; if (!p || !this.data.editable || this.data.busy) return;
    try {
      const data = C.parse(this.data.body.checklist), item = data.items.find(i => i.id === p.itemId);
      if (!item) throw new Error('检查项已变化，请取消后重新打开');
      const problems = C.clone(p.problems);
      // 旧本机问题副本可能仍带问题级位置：确认时去重合并到所属检查项，取消时不改正文
      const mergedIds = new Set(C.locationIds(item)), snapshots = new Map((item.spaceSnapshots || []).map(s => [s.spaceId, s]));
      problems.forEach(q => {
        C.locationIds(q).forEach(id => { mergedIds.add(id); if (!snapshots.has(id)) { const s = (q.spaceSnapshots || []).find(x => x.spaceId === id); if (s) snapshots.set(id, s); } });
        delete q.spaceIds; delete q.spaceSnapshots;
      });
      if (mergedIds.size) { item.spaceIds = Array.from(mergedIds).sort((a, b) => a - b); item.spaceSnapshots = item.spaceIds.map(id => snapshots.get(id)).filter(Boolean); }
      item.problems = problems;
      // 确认问题后自动不符合；删除最后一个问题保留原结果，不自动判为符合
      if (item.problems.length) item.result = 'noncompliant';
      // 问题附件新增入口已下线：仅保留本机已有媒体（含历史问题照片）随同步回写，不再从问题面板收集
      const media = this.data.media;
      const body = Object.assign({}, this.data.body, { checklist: C.withMedia(data, media) });
      const count = C.parse(body.checklist).items.reduce((n, i) => n + (i.photos || []).length + i.problems.reduce((s, q) => s + q.attachments.length, 0), 0) + media.filter(m => !m.url).length;
      if (count > 50) throw new Error('每份巡视最多 50 个附件（含检查项照片与问题附件）');
      const saved = drafts.edit(this.localId, { body, media, problemEdit: null });
      this.problemEdit = null; this.setData({ panelError: '', storageFailed: false }); this.showDraft(saved);
      if (wx.disableAlertBeforeUnload) wx.disableAlertBeforeUnload();
    } catch (e) { this.setData({ panelError: e.message }); }
  },
  async chooseCheckPhoto(e) {
    // 检查项现场照片：作为该项记录凭证，与问题附件分开存放，共用每份 50 个附件上限
    const localId = this.localId, itemId = e.currentTarget.dataset.id;
    if (!this.checklistWritable() || this.choosingCheckPhoto) return;
    const valid = () => !this.unloaded && localId === this.localId && api.userId() === this.uid && this.data.editable && !this.problemEdit;
    this.choosingCheckPhoto = true;
    try {
      const data = C.parse(this.data.body.checklist), item = data.items.find(i => i.id === itemId);
      if (!item) return;
      const pending = this.data.media.filter(m => m.itemId === itemId && !m.problemId).length;
      if ((item.photos || []).length + pending >= 10) throw new Error('每项最多 10 张检查项照片');
      const total = data.items.reduce((n, i) => n + (i.photos || []).length + i.problems.reduce((s, p) => s + p.attachments.length, 0), 0)
        + this.data.media.filter(m => !m.url && (m.itemId || m.problemId)).length;
      if (total >= 50) throw new Error('每份巡视最多 50 个附件（含检查项照片与问题附件）');
      const source = e.currentTarget.dataset.source;
      const result = await new Promise((resolve, reject) => wx.chooseMedia({ count: 1, mediaType: ['image'], sourceType: [source], sizeType: ['compressed'], success: resolve, fail: reject }));
      if (!valid()) return;
      const temp = result.tempFiles[0].tempFilePath;
      const compressed = await new Promise(resolve => wx.compressImage({ src: temp, quality: 85, success: r => resolve(r.tempFilePath), fail: () => resolve(temp) }));
      if (!valid()) return;
      const photo = await drafts.persistPhoto(compressed);
      if (!valid()) return;
      this.applyChecklist(data, this.data.media.concat(Object.assign(photo, { source, itemId })));
    } catch (e) { if (valid()) this.fail(new Error(e.message || '图片添加失败，请检查授权或存储空间后重试')); }
    finally { this.choosingCheckPhoto = false; }
  },
  removeCheckPhoto(e) {
    if (!this.checklistWritable()) return;
    try {
      const { id: itemId, url, media } = e.currentTarget.dataset;
      const data = C.parse(this.data.body.checklist), item = data.items.find(i => i.id === itemId);
      if (item && url) item.photos = (item.photos || []).filter(f => f.url !== url);
      this.applyChecklist(data, this.data.media.filter(m => m.id !== media && !(m.itemId === itemId && !m.problemId && url && m.url === url)));
    } catch (e) { this.fail(e); }
  },
  async viewProblemFile(e) {
    const { name, url, path } = e.currentTarget.dataset;
    if (path || /\.(png|jpe?g|gif|webp)(\?|$)/i.test(name || url || '')) return this.preview(e);
    return this.openAttachment(e);
  },
  inspectionTime(e) {
    // 巡视与旁站共用这对日期/时间选择器：只看表单可编辑，检查项面板的拦截仅对巡视生效
    if (!this.data.editable || this.data.busy) return;
    if (this.kind === 'daily-inspections' && (this.problemEdit || this.data.checkError)) return;
    const { field, part } = e.currentTarget.dataset, old = String(this.data.body[field] || '').replace(' ', 'T').split('T');
    const value = part === 'clear' ? '' : part === 'date' ? e.detail.value + 'T' + (old[1] || '00:00:00') : (old[0] || this.data.body.inspectionDate) + 'T' + e.detail.value + ':00';
    this.setData({ body: Object.assign({}, this.data.body, { [field]: value }) }); this.persist();
  }
};