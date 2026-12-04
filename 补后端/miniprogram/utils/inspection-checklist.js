/* PC 与小程序共用的巡视检查明细模型；v2 将关联位置移到检查项，读取时兼容合并旧问题位置。 */
(function (root) {
  'use strict';
  const results = { unchecked: '未检查', compliant: '符合', noncompliant: '不符合' };
  // 参照 GB 50300-2013 分部工程与《房屋市政工程生产安全重大事故隐患判定标准（2024版）》整理；检查项使用 problemType，历史 problems[].type 仅兼容读取。
  const problemTypeGroups = [
    { label: '质量问题', options: ['质量问题', '材料与构配件', '地基与基础', '主体结构', '防水与屋面', '装饰装修', '给排水与供暖', '通风与空调', '建筑电气与智能建筑', '节能工程', '消防工程', '工序交接与验收', '成品保护与观感质量', '其他质量问题'] },
    { label: '安全问题', options: ['安全问题', '安全管理与人员持证', '危险性较大的分部分项工程', '基坑与边坡', '模板工程及支撑体系', '脚手架工程', '起重机械与吊装', '高处作业', '施工临时用电', '有限空间作业', '拆除工程', '隧道与地下工程', '施工临时堆载', '施工消防', '临边洞口防护', '施工机具与特种设备', '恶劣天气与冒险作业', '职业健康与应急管理', '其他安全问题'] }
  ];
  const legacyTypes = ['人员问题', '工艺问题', '环保问题', '程序问题', '其他问题'];
  const types = Array.from(new Set(problemTypeGroups.flatMap(group => group.options).concat(legacyTypes)));
  const problemTypeOptions = [{ value: '', label: '请选择问题类型', group: '' }].concat(
    problemTypeGroups.concat({ label: '其他问题', options: legacyTypes }).reduce((all, group) => all.concat(group.options.map(option => ({
      value: option, label: group.label && option !== group.label ? group.label + ' / ' + option : option, group: group.label
    }))), [])
  );
  const clone = value => JSON.parse(JSON.stringify(value));
  const id = () => 'ci-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2) + '-' + Math.random().toString(36).slice(2);
  const empty = () => ({ version: 2, items: [] });
  const newItem = () => ({ id: id(), problemType: '', content: '', result: 'unchecked', photos: [], spaceIds: [], spaceSnapshots: [], problems: [] });
  const newProblem = () => ({ id: id(), description: '', attachments: [] });
  const locationIds = p => Array.from(new Set(p.spaceIds || [])).sort((a, b) => a - b);
  const locationText = p => locationIds(p).map(id => ((p.spaceSnapshots || []).find(s => s.spaceId === id) || {}).path || ('位置 #' + id)).join('；') || '未关联位置';
  const hasLocations = raw => parse(raw).items.some(i => locationIds(i).length);
  function clearLocations(raw) { const data = parse(raw); data.items.forEach(i => { i.spaceIds = []; i.spaceSnapshots = []; }); return stringify(data); }
  function parse(raw) {
    if (raw == null || raw === '') return empty();
    if (typeof raw === 'string' && raw.length > 60000) throw new Error('检查明细不能超过 60000 字符，请保留原始草稿');
    let data;
    try { data = typeof raw === 'string' ? JSON.parse(raw) : clone(raw); } catch (e) { throw new Error('检查明细无法解析，请保留原始草稿'); }
    validate(data, false);
    return upgrade(data);
  }
  // v1 兼容：问题位置去重合并到所属检查项，同位置按原问题顺序保留首个有效路径；检查项显式值优先。
  function upgrade(data) {
    return { version: 2, items: data.items.map(i => {
      const item = clone(i);
      const explicit = Object.prototype.hasOwnProperty.call(i, 'spaceIds');
      const merged = new Map();
      item.problems = (i.problems || []).map(p => {
        if (!explicit) locationIds(p).forEach(sid => { if (!merged.has(sid)) merged.set(sid, (p.spaceSnapshots || []).find(s => s.spaceId === sid) || null); });
        const q = clone(p); delete q.spaceIds; delete q.spaceSnapshots; return q;
      });
      if (explicit) {
        item.spaceIds = locationIds(i);
        const seen = new Set();
        item.spaceSnapshots = (i.spaceSnapshots || []).filter(s => { if (!item.spaceIds.includes(s.spaceId) || seen.has(s.spaceId)) return false; seen.add(s.spaceId); return true; });
      } else {
        item.spaceIds = Array.from(merged.keys()).sort((a, b) => a - b);
        item.spaceSnapshots = item.spaceIds.map(sid => merged.get(sid)).filter(Boolean);
      }
      // 有问题即不符合；删除最后一个问题不自动改判，保留原结果由用户重选
      if (item.problems.length) item.result = 'noncompliant';
      return item;
    }) };
  }
  function validate(data, submit) {
    if (!data || (data.version !== 1 && data.version !== 2) || !Array.isArray(data.items) || data.items.length > 100) throw new Error('检查明细格式或版本无效，最多 100 项');
    const ids = new Set(), problemIds = new Set(); let problems = 0, files = 0;
    const unique = (value, set) => { if (!value || typeof value.id !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(value.id) || set.has(value.id)) throw new Error('检查项或问题 ID 无效或重复'); set.add(value.id); };
    const text = (obj, fields) => fields.forEach(k => { if (Object.prototype.hasOwnProperty.call(obj, k) && (typeof obj[k] !== 'string' || obj[k].length > 10000)) throw new Error('检查明细文本最多 10000 字符'); });
    const locations = (obj, max, label) => {
      if (Object.prototype.hasOwnProperty.call(obj, 'spaceIds') && (!Array.isArray(obj.spaceIds) || obj.spaceIds.length > max || obj.spaceIds.some(id => !Number.isSafeInteger(id) || id <= 0))) throw new Error(label + '位置 ID 无效或超过 ' + max + ' 个');
      if (obj.spaceSnapshots != null && (!Array.isArray(obj.spaceSnapshots) || obj.spaceSnapshots.length > max || obj.spaceSnapshots.some(s => !s || !Number.isSafeInteger(s.spaceId) || s.spaceId <= 0 || typeof s.path !== 'string' || s.path.length > 1000))) throw new Error(label + '位置快照无效');
    };
    data.items.forEach((item, n) => {
      unique(item, ids); text(item, ['problemType', 'category', 'content', 'method', 'standard']);
      // 草稿允许暂未选择，正式提交必须选择；历史问题级 type 继续兼容。
      if (item.problemType != null && item.problemType.trim() && !types.includes(item.problemType)) throw new Error('问题类型无效');
      if (!Object.prototype.hasOwnProperty.call(results, item.result) || !Array.isArray(item.problems) || item.problems.length > 20) throw new Error('检查结果或问题列表无效，每项最多 20 个问题');
      // 检查项位置选填；历史合并可能超过 50，读取上限放宽，新增仍由编辑器限制 50
      locations(item, 1000, '检查项');
      // 检查项现场照片：旧记录无此字段时视为空，不作强制要求
      const itemPhotos = item.photos == null ? [] : item.photos;
      if (!Array.isArray(itemPhotos) || itemPhotos.length > 10) throw new Error('检查项照片列表无效，每项最多 10 张');
      text(itemPhotos, ['name']); itemPhotos.forEach(f => { if (!f || typeof f.url !== 'string' || !f.url.trim() || Object.prototype.hasOwnProperty.call(f, 'size') && (!Number.isSafeInteger(f.size) || f.size < 0)) throw new Error('检查项照片尚未上传或格式无效'); });
      files += itemPhotos.length;
      if (submit && !(item.problemType || '').trim()) throw new Error('请选择第 ' + (n + 1) + ' 项问题类型');
      // 未检查允许保存和提交；有问题时 upgrade 已归一为不符合
      item.problems.forEach(p => {
        unique(p, problemIds); text(p, ['name', 'type', 'description']);
        // 类型选填；历史名称与七类旧类型继续兼容，缺失时不影响读取
        if (p.type != null && !types.includes(p.type)) throw new Error('问题类型无效');
        // v1 历史问题级位置仍兼容校验，读取后合并到检查项
        locations(p, 50, '问题');
        if (!Array.isArray(p.attachments)) throw new Error('问题附件列表无效');
        p.attachments.forEach(f => { if (!f || typeof f.url !== 'string' || !f.url.trim() || Object.prototype.hasOwnProperty.call(f, 'size') && (!Number.isSafeInteger(f.size) || f.size < 0)) throw new Error('问题附件尚未上传或格式无效'); text(f, ['name']); });
        problems++; files += p.attachments.length;
      });
    });
    if (problems > 200 || files > 50) throw new Error('每份巡视最多 200 个问题、50 个附件（含问题附件与检查项照片）');
    if (JSON.stringify(data).length > 60000) throw new Error('检查明细不能超过 60000 字符，请减少内容');
    return data;
  }
  function stringify(data) { validate(data, false); return JSON.stringify(data); }
  function stats(raw) {
    const data = parse(raw), s = { total: data.items.length, unchecked: 0, compliant: 0, noncompliant: 0, problems: 0 };
    data.items.forEach(i => { s[i.result]++; s.problems += i.problems.length; }); return s;
  }
  function summary(raw) {
    try { const s = stats(raw); return s.total ? '检查项 ' + s.total + ' · 未检查 ' + s.unchecked + ' · 符合 ' + s.compliant + ' · 不符合 ' + s.noncompliant + ' · 问题 ' + s.problems : '未录入检查项';
    } catch (e) { return e.message; }
  }
  function writable(raw) {
    return { version: 2, items: parse(raw).items.map(i => ({
      id: i.id, problemType: i.problemType || '', content: i.content || '', result: i.result,
      photos: (i.photos || []).map(f => {
        const value = { url: f.url, name: f.name || '' }; if (f.size != null) value.size = f.size; return value;
      }),
      spaceIds: locationIds(i),
      problems: i.problems.map(p => {
        const value = { id: p.id, description: p.description || '', attachments: p.attachments.map(f => {
          const file = { url: f.url, name: f.name || '' }; if (f.size != null) file.size = f.size; return file;
        }) };
        if (p.type != null) value.type = p.type;
        return value;
      })
    })) };
  }
  // 创建副本只清除发现人等服务器身份；位置路径保留用于离线回显，保存时由服务端复核。
  function copyForDraft(raw) {
    const original = parse(raw), data = writable(original);
    const snapshots = new Map(original.items.map(i => [i.id, i.spaceSnapshots || []]));
    data.items.forEach(i => { i.spaceSnapshots = (snapshots.get(i.id) || []).filter(s => i.spaceIds.includes(s.spaceId)); });
    return data;
  }
  // 请求正文中显式给出位置（检查项级或旧问题级）的检查项 ID；缺省项由服务器旧值回填。
  function specifiesLocations(raw) {
    const set = new Set();
    if (raw == null || raw === '') return set;
    const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
    (Array.isArray(data.items) ? data.items : []).forEach(i => {
      if (Object.prototype.hasOwnProperty.call(i, 'spaceIds') || (i.problems || []).some(p => Object.prototype.hasOwnProperty.call(p, 'spaceIds'))) set.add(i.id);
    });
    return set;
  }
  function mergeFoundBy(raw, remote) {
    const data = parse(raw), saved = parse(remote);
    const found = new Map(); saved.items.forEach(i => i.problems.forEach(p => found.set(p.id, p)));
    const savedItems = new Map(saved.items.map(i => [i.id, i])), explicit = specifiesLocations(raw);
    data.items.forEach(i => {
      const value = savedItems.get(i.id);
      // 本机显式位置（含清空）优先，服务器回包不得恢复已移除位置；缺省项才回填
      if (value && !explicit.has(i.id)) i.spaceIds = locationIds(value);
      i.spaceSnapshots = locationIds(i).map(sid => ((value || {}).spaceSnapshots || []).find(s => s.spaceId === sid) || (i.spaceSnapshots || []).find(s => s.spaceId === sid) || { spaceId: sid, path: '位置 #' + sid });
      i.problems.forEach(p => {
        const f = found.get(p.id);
        if (f && f.foundById != null) { p.foundById = f.foundById; p.foundByName = f.foundByName; }
      });
    });
    return stringify(data);
  }
  function normalizeTime(value) {
    if (!value) return null;
    const time = String(value).replace(' ', 'T');
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(time)) throw new Error('巡视时间格式应为 YYYY-MM-DD HH:mm 或 HH:mm:ss');
    const normalized = time.length === 16 ? time + ':00' : time;
    const date = new Date(normalized + 'Z');
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 19) !== normalized) throw new Error('巡视日期或时间无效');
    return normalized;
  }
  function pack(body, submit) {
    const next = Object.assign({}, body);
    // 巡视时间已合并为单一 startTime：历史草稿可能带 endTime，提交时不再发送
    if ('startTime' in body) next.startTime = normalizeTime(body.startTime);
    delete next.endTime;
    ['workerCount', 'manageCount'].forEach(k => {
      if (!(k in body)) return;
      const v = body[k];
      if (v === '' || v == null) { next[k] = null; return; }
      if (!/^\d+$/.test(String(v)) || Number(v) > 2147483647) throw new Error('施工人数、管理人数必须为非负整数');
      next[k] = Number(v);
    });
    if (body.checklist != null && body.checklist !== '') { const data = parse(body.checklist); validate(data, submit); next.checklist = JSON.stringify(data); }
    return next;
  }
  function sameBody(kind, remote, body) {
    return Object.keys(body).every(k => {
      if (kind === 'daily-inspections' && k === 'checklist') {
        const requested = parse(body[k]), saved = parse(remote[k]);
        const explicit = specifiesLocations(body[k]), byId = new Map(saved.items.map(i => [i.id, i]));
        requested.items.forEach(i => { if (!explicit.has(i.id)) i.spaceIds = locationIds(byId.get(i.id) || {}); });
        return JSON.stringify(writable(saved)) === JSON.stringify(writable(requested));
      }
      if (kind === 'daily-inspections' && ['startTime', 'endTime'].includes(k)) return normalizeTime(remote[k]) === normalizeTime(body[k]);
      return JSON.stringify(remote[k] == null ? null : remote[k]) === JSON.stringify(body[k] == null ? null : body[k]);
    });
  }
  function mediaProblem(data, media) {
    const item = data.items.find(i => i.id === media.itemId);
    return item && item.problems.find(p => p.id === media.problemId);
  }
  function withMedia(raw, media) {
    const data = parse(raw);
    media.filter(m => m.itemId && !m.problemId && m.url).forEach(m => {
      const item = data.items.find(i => i.id === m.itemId);
      if (item && !(item.photos || []).some(f => f.url === m.url)) {
        const file = { url: m.url, name: m.name || '检查项照片' }; if (m.size != null) file.size = m.size;
        item.photos = (item.photos || []).concat(file);
      }
    });
    media.filter(m => m.problemId && m.url).forEach(m => {
      const problem = mediaProblem(data, m);
      if (problem && !problem.attachments.some(f => f.url === m.url)) {
        const file = { url: m.url, name: m.name || '问题照片' }; if (m.size != null) file.size = m.size;
        problem.attachments.push(file);
      }
    });
    return stringify(data);
  }
  function format(raw) {
    return parse(raw).items.map((i, n) => [
      (n + 1) + '. 问题类型：' + (i.problemType || '未选择'),
      '检查内容：' + (i.content || '未填写（选填）'), '结果：' + results[i.result],
      '关联位置：' + locationText(i), '问题数量：' + i.problems.length,
      ...((i.photos || []).length ? ['照片：' + i.photos.map(f => f.name || '检查项照片').join('、')] : []),
      ...i.problems.map((p, m) => '问题 ' + (m + 1) + '：' + (p.description || p.name || '未填写问题说明')
        + (p.type ? '\n历史问题类型：' + p.type : '')
        + '\n发现人：' + (p.foundByName || '未同步') + '\n附件：' + (p.attachments.map(f => f.name || '文件').join('、') || '无'))
    ].join('\n')).join('\n\n') || '未录入检查项';
  }
  const value = { results, types, problemTypeGroups, problemTypeOptions, clone, id, empty, newItem, newProblem, locationIds, locationText, hasLocations, clearLocations, parse, validate, stringify, stats, summary, writable, copyForDraft, mergeFoundBy, pack, sameBody, mediaProblem, withMedia, format };
  if (typeof module !== 'undefined') module.exports = value; else root.InspectionChecklist = value;
})(typeof window !== 'undefined' ? window : this);