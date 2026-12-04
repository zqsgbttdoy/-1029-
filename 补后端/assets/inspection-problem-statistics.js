/* 日常巡检问题分析：浏览器只渲染专用统计 API，禁止下载全部正文聚合。 */
(function (global) {
    'use strict';
    var PAGE_CODE = 'page:inspection-problem-statistics';
    var BASE = '/statistics/inspection-problems/';
    function dateText(date) {
        return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
    }
    function dateRange(kind, now) {
        var to = new Date(now || Date.now()), from = new Date(to);
        if (kind === 'week') from.setDate(from.getDate() - (from.getDay() + 6) % 7);
        else if (kind === 'month') from.setDate(1);
        else from.setDate(from.getDate() - 29);
        return { from: dateText(from), to: dateText(to) };
    }
    function percent(value, total) { return total > 0 ? Math.max(0, Math.min(100, Number(value) / Number(total) * 100)) : 0; }
    function sourceUrl(row) {
        return 'daily-inspection.html?id=' + encodeURIComponent(row.inspectionId) + '&readonly=true&itemId=' + encodeURIComponent(row.checkItemId) + '&problemId=' + encodeURIComponent(row.problemId);
    }
    function queryParams(values) {
        var result = {};
        ['projectId', 'from', 'to', 'granularity', 'spaceId', 'spaceScope', 'spaceLevel', 'locationMode', 'keyword', 'keywordKey', 'pageNum', 'pageSize'].forEach(function (key) {
            if (values[key] !== undefined && values[key] !== '') result[key] = values[key];
        });
        if (values.includeOwnDrafts) result.includeOwnDrafts = true;
        if (values.finder === 'unknown') result.unknownFinder = true;
        else if (values.finder) result.foundById = values.finder;
        return result;
    }
    function requestGate() {
        var version = 0;
        return { invalidate: function () { version++; }, begin: function () { var own = ++version; return function () { return own === version; }; } };
    }
    function trendGeometry(rows) {
        var max = Math.max(1, ...rows.map(function (r) { return Number(r.problemCount) || 0; }));
        return { max: max, points: rows.map(function (r, i) { return { x: rows.length < 2 ? 310 : 45 + i * 535 / (rows.length - 1), y: 175 - (Number(r.problemCount) || 0) / max * 140 }; }) };
    }
    var core = { dateRange: dateRange, percent: percent, queryParams: queryParams, sourceUrl: sourceUrl, requestGate: requestGate, trendGeometry: trendGeometry };
    if (typeof module === 'object' && module.exports) module.exports = core;
    if (!global.document || !global.App) return;
    var document = global.document, App = global.App, esc = App.escape;
    var $ = function (id) { return document.getElementById(id); };
    if (!$('filters') || !App.requireAuth()) return;
    var allowed = false, applied = null, rows = [], page = 1, selectedSpace = null;
    var gate = requestGate(), spacesGate = requestGate(), fileEpoch = 0;
    var spaceState = { parent: null, label: '建筑列表', keyword: '', page: 1 }, spaceRows = [];
    var dynamicIds = ['filterTags', 'qualityWarnings', 'trendChart', 'trendSummary', 'trendData', 'projectChart', 'projectRankMeta', 'spaceChart', 'spaceRankMeta', 'spaceUnknown', 'finderChart', 'finderRankMeta', 'keywordChart', 'keywordUnknown', 'keywordRules', 'locationChart', 'problemRows', 'generatedAt', 'pageSummary', 'attachmentCount', 'unknownFinderCount', 'problemDetail'];
    function text(id, value) { $(id).textContent = value; }
    function status(message, error) { text('pageStatus', message); $('pageStatus').className = 'status' + (error ? ' error' : ''); }
    function exportsEnabled(enabled) { document.querySelectorAll('[data-export]').forEach(function (button) { button.disabled = !enabled; }); }
    function clearResults() {
        gate.invalidate(); fileEpoch++; applied = null; rows = [];
        $('results').hidden = true; exportsEnabled(false);
        dynamicIds.forEach(function (id) { $(id).replaceChildren(); });
        ['problemCount', 'inspectionsWithProblems', 'projectsWithProblems', 'knownFinderCount'].forEach(function (id) { text(id, '—'); });
        if ($('problemDialog').open) $('problemDialog').close();
    }
    function fillSelect(id, choices, emptyLabel, selected, withId) {
        var select = $(id); select.replaceChildren(new Option(emptyLabel, ''));
        choices.forEach(function (o) { select.add(new Option(o.name + (withId && o.id != null ? '（#' + o.id + '）' : ''), String(o.id == null ? o.key : o.id))); });
        if (selected && !Array.from(select.options).some(function (o) { return o.value === String(selected); })) select.add(new Option('当前范围无问题（#' + selected + '）', selected));
        select.value = selected || '';
    }
    function syncSpace() {
        $('chooseSpace').disabled = !$('projectId').value;
        text('chooseSpace', selectedSpace ? selectedSpace.name : $('projectId').value ? '选择空间（含停用）' : '请先选择项目');
        $('clearSpace').hidden = !selectedSpace;
    }
    function clearPrivateOptions() {
        fillSelect('projectId', [], '全部可读项目', ''); fillSelect('finder', [], '全部发现人', '');
        selectedSpace = null; syncSpace(); spaceRows = []; spacesGate.invalidate();
        ['spaceList', 'spaceBreadcrumb', 'spacePageInfo'].forEach(function (id) { $(id).replaceChildren(); });
        if ($('spaceDialog').open) $('spaceDialog').close();
    }
    function denied(message) {
        App.invalidatePermissions(); allowed = false; clearResults(); clearPrivateOptions();
        $('filters').hidden = true; $('filterFields').disabled = true; $('retryPermission').hidden = false;
        status(message || '无访问权限，请联系管理员授权。', true);
    }
    function values() {
        var v = { pageNum: page, pageSize: Number($('pageSize').value), spaceId: selectedSpace ? selectedSpace.id : '' };
        ['projectId', 'from', 'to', 'granularity', 'spaceScope', 'spaceLevel', 'locationMode', 'finder', 'keyword', 'keywordKey'].forEach(function (key) { v[key] = $(key).value; });
        v.includeOwnDrafts = $('includeOwnDrafts').checked; return v;
    }
    function validate(v) {
        if (!v.from || !v.to || v.from > v.to || (Date.parse(v.to) - Date.parse(v.from)) / 86400000 >= 366) throw { message: '请选择完整且不超过366天的日期范围' };
        if (v.spaceId && v.locationMode === 'unlinked') throw { message: '空间范围不能与未关联位置同时筛选，请先清除空间' };
    }
    function fetchData(endpoint, params) { return App.apiFetch(BASE + endpoint + '?' + App.buildQuery(params), { silent: true }); }
    function load() {
        if (!allowed) return Promise.resolve();
        var v = values(); clearResults();
        try { validate(v); } catch (e) { status(e.message, true); return Promise.resolve(); }
        var current = gate.begin(), params = queryParams(v);
        status('正在计算当前筛选范围，请稍候…'); $('filters').setAttribute('aria-busy', 'true');
        var opts = { projectId: v.projectId, from: v.from, to: v.to, includeOwnDrafts: v.includeOwnDrafts };
        return Promise.all([fetchData('options', opts), fetchData('overview', params), fetchData('problems', params)]).then(function (data) {
            if (!current() || !allowed) return;
            renderOptions(data[0], v); renderOverview(data[1], v); renderProblems(data[2]);
            applied = params; $('results').hidden = false; exportsEnabled(true);
            var mismatch = data[1].summary.problemCount !== data[2].total;
            status(mismatch ? '两次请求间数据已变化，概览与明细数量不同，请重新查询。' : data[2].total ? '统计完成 · 点击图表可继续筛选' : '当前筛选范围暂无问题数据。', mismatch);
        }).catch(function (e) {
            if (!current() || !allowed) return;
            if (e.code === 403) denied('无访问权限或项目权限已变化，请重新校验。');
            else { clearResults(); status(e.message || '加载失败，请检查网络后点击查询重试。', true); }
        }).finally(function () { if (current()) $('filters').removeAttribute('aria-busy'); });
    }
    function renderOptions(options, v) {
        fillSelect('projectId', options.projects, '全部可读项目', v.projectId);
        var finders = options.finders.concat([{ id: 'unknown', name: '未记录发现人（' + options.unknownFinderProblemCount + ' 条）' }]);
        fillSelect('finder', finders, '全部发现人', v.finder, true);
        fillSelect('keywordKey', options.keywordRules.map(function (r) { return { key: r.key, name: r.label }; }), '全部词条', v.keywordKey);
        text('keywordRules', options.keywordRules.map(function (r) { return r.label + '：' + r.terms.join('、'); }).join('；') + '。版本：' + options.ruleVersion);
        syncSpace();
    }
    function selectedLabel(id) { var el = $(id); return el.selectedOptions.length ? el.selectedOptions[0].textContent : ''; }
    function renderTags(v) {
        var tags = [selectedLabel('projectId'), v.from + ' 至 ' + v.to, '粒度：' + selectedLabel('granularity'), '空间层级：' + selectedLabel('spaceLevel')];
        if (selectedSpace) tags.push('空间：' + selectedSpace.name + ' / ' + selectedLabel('spaceScope'));
        if (v.finder) tags.push('发现人：' + selectedLabel('finder'));
        if (v.keywordKey) tags.push('词条：' + selectedLabel('keywordKey'));
        if (v.keyword) tags.push('说明包含：' + v.keyword);
        tags.push(selectedLabel('locationMode'), v.includeOwnDrafts ? '已保存＋我的服务器草稿' : '仅已保存巡检');
        $('filterTags').innerHTML = tags.map(function (t) { return '<span class="tag">' + esc(t) + '</span>'; }).join('');
    }
    function bars(id, items, action, vertical) {
        var el = $(id); el.replaceChildren();
        if (!items.length) { el.innerHTML = '<p class="empty">暂无数据</p>'; return; }
        var max = Math.max(...items.map(function (r) { return r.problemCount; }));
        var group = document.createElement('div'); if (vertical) group.className = 'project-bars';
        items.forEach(function (row) {
            var button = document.createElement('button'); button.type = 'button'; button.className = vertical ? 'project-bar' : 'rank-row';
            var name = row.name + (action === 'finder' && row.id != null ? '（#' + row.id + '）' : '');
            button.setAttribute('aria-label', '筛选' + name + '，' + row.problemCount + '条问题');
            var pct = percent(row.problemCount, max);
            button.innerHTML = vertical ? '<strong>' + row.problemCount + '</strong><span class="column-track"><span class="column-fill" style="height:' + pct + '%"></span></span><span class="column-name">' + esc(name) + '</span>' : '<span class="rank-heading"><span>' + esc(name) + '</span><strong>' + row.problemCount + '</strong></span><span class="rank-track"><span class="rank-fill" style="width:' + pct + '%"></span></span>';
            button.onclick = function () {
                if (action === 'project') { $('projectId').value = row.id; selectedSpace = null; }
                if (action === 'finder') $('finder').value = row.id == null ? 'unknown' : String(row.id);
                if (action === 'keyword') $('keywordKey').value = row.key;
                if (action === 'space') { $('projectId').value = row.projectId; selectedSpace = { id: row.id, name: row.name }; $('locationMode').value = 'all'; $('spaceScope').value = 'subtree'; }
                syncSpace(); page = 1; load();
            };
            group.appendChild(button);
        }); el.appendChild(group);
    }
    function renderTrend(trend) {
        var geometry = trendGeometry(trend), points = geometry.points;
        text('trendSummary', trend.length + ' 个时间桶；无问题日期补零，边界桶仅统计日期范围内数据。');
        var marks = points.map(function (p, i) { return '<circle cx="' + p.x + '" cy="' + p.y + '" r="3" fill="#2563EB"><title>' + esc(trend[i].from + ' 至 ' + trend[i].to + '：' + trend[i].problemCount) + '</title></circle>'; }).join('');
        $('trendChart').innerHTML = '<svg viewBox="0 0 620 220" role="img" aria-label="按巡检日期的问题数量趋势，完整数值见下方趋势数据"><title>问题趋势</title><path d="M45 25 V175 H580" fill="none" stroke="#CBD5E1"/><path d="M45 105 H580 M45 35 H580" stroke="#E5E7EB" stroke-dasharray="4 4"/><text x="8" y="40" font-size="12" fill="#64748B">' + geometry.max + '</text><text x="20" y="180" font-size="12" fill="#64748B">0</text><polyline points="' + points.map(function (p) { return p.x + ',' + p.y; }).join(' ') + '" fill="none" stroke="#2563EB" stroke-width="2"/>' + marks + '<text x="45" y="208" font-size="12" fill="#64748B">' + esc(trend[0] ? trend[0].from : '') + '</text><text x="580" y="208" text-anchor="end" font-size="12" fill="#64748B">' + esc(trend.length ? trend[trend.length - 1].to : '') + '</text></svg>';
        $('trendData').innerHTML = '<table><thead><tr><th>时间桶</th><th>统计范围</th><th>问题数</th></tr></thead><tbody>' + trend.map(function (r) { return '<tr><td>' + esc(r.bucket) + '</td><td>' + esc(r.from + ' 至 ' + r.to) + '</td><td>' + r.problemCount + '</td></tr>'; }).join('') + '</tbody></table>';
    }
    function renderDonut(summary) {
        var pct = percent(summary.linkedProblemCount, summary.problemCount), length = pct * 3.141592653589793;
        $('locationChart').innerHTML = '<div class="donut"><svg viewBox="0 0 160 160" role="img" aria-label="已关联' + summary.linkedProblemCount + '条，未关联' + summary.unlinkedProblemCount + '条"><circle cx="80" cy="80" r="50" fill="none" stroke="#E5E7EB" stroke-width="18"/>' + (summary.problemCount ? '<circle cx="80" cy="80" r="50" fill="none" stroke="#10B981" stroke-width="18" stroke-dasharray="' + length + ' ' + (Math.PI * 100 - length) + '" transform="rotate(-90 80 80)"/>' : '') + '<text x="80" y="78" text-anchor="middle" font-size="22" fill="#1E3A5F">' + (summary.problemCount ? pct.toFixed(1) + '%' : '暂无数据') + '</text><text x="80" y="100" text-anchor="middle" font-size="11" fill="#6B7280">位置关联率</text></svg><div class="legend"><span>🟢 已关联：' + summary.linkedProblemCount + '</span><span>⚪ 未关联：' + summary.unlinkedProblemCount + '</span></div></div>';
    }
    function renderOverview(data, v) {
        var s = data.summary;
        ['problemCount', 'inspectionsWithProblems', 'projectsWithProblems', 'knownFinderCount'].forEach(function (id) { text(id, s[id]); });
        text('attachmentCount', '问题附件 ' + s.attachmentCount + ' 个（不含检查项照片）'); text('unknownFinderCount', '未记录发现人的问题 ' + s.unknownFinderProblemCount + ' 条');
        renderTags(v); renderTrend(data.trend); renderDonut(s);
        [['project', data.byProject], ['space', data.bySpace], ['finder', data.byFinder]].forEach(function (pair) {
            text(pair[0] + 'RankMeta', 'Top ' + pair[1].topN + ' · 显示 ' + pair[1].displayedGroups + ' / 共 ' + pair[1].totalGroups + ' 组');
            bars(pair[0] + 'Chart', pair[1].rows, pair[0], pair[0] === 'project');
        });
        bars('keywordChart', data.keywords.rows, 'keyword');
        text('keywordUnknown', '未命中 ' + data.keywords.unmatchedCount + ' 条（含空说明 ' + data.keywords.emptyTextCount + ' 条）；各词条不可加总。');
        text('spaceUnknown', '未关联位置 ' + data.spaceUnknown.unlinked + ' 条；未细分到' + selectedLabel('spaceLevel') + ' ' + data.spaceUnknown.unspecified + ' 条；历史位置不可解析 ' + data.spaceUnknown.unresolved + ' 条。');
        var labels = { missingLocationIndex: '缺少位置索引关联', staleLocationIndex: '丢弃陈旧索引关联', invalidLocation: '含不可解析位置的问题', invalidAttachment: '历史附件不可解析引用次数（含检查项上下文）' };
        var warnings = Object.keys(data.meta.warnings).map(function (k) { return (labels[k] || k) + '：' + data.meta.warnings[k]; });
        if (data.meta.emptyChecklistRecordCount) warnings.push('空清单记录：' + data.meta.emptyChecklistRecordCount);
        text('qualityWarnings', warnings.length ? '数据质量提示（按筛选后的候选巡检检查）：' + warnings.join('；') + '。统计以规范化正文为准，本次未修改历史数据或重建索引。' : '');
        $('qualityWarnings').hidden = !warnings.length;
        text('generatedAt', '概览生成于 ' + data.meta.generatedAt + '；规则版本 ' + data.meta.ruleVersion);
    }
    function locations(row) { return (row.spaceSnapshots || []).map(function (s) { return s.path; }).join('\n') || '未关联位置'; }
    function renderProblems(data) {
        rows = data.list; var body = $('problemRows'); body.replaceChildren();
        if (!rows.length) App.tableEmpty(body, 9, '暂无问题明细');
        rows.forEach(function (r) {
            var tr = document.createElement('tr');
            [r.inspectionDate + '\n' + r.inspectionCode + (r.recordStatus === 'draft' ? '\n我的服务器草稿' : ''), r.projectName, r.checkContent, r.description || '（空说明）', locations(r), r.foundByName, String(r.attachmentCount), '暂无整改状态数据'].forEach(function (value) {
                var td = document.createElement('td'), div = document.createElement('div'); div.className = 'text'; div.textContent = value; td.appendChild(div); tr.appendChild(td);
            });
            var td = document.createElement('td'); td.className = 'row-actions';
            var view = document.createElement('button'); view.className = 'btn'; view.type = 'button'; view.textContent = '查看问题'; view.onclick = function () { showProblem(r); };
            var source = document.createElement('a'); source.className = 'btn'; source.textContent = '查看来源'; source.href = sourceUrl(r); source.target = '_blank'; source.rel = 'noopener noreferrer';
            td.append(view, source); tr.appendChild(td); body.appendChild(tr);
        });
        var totalPages = Math.max(1, Math.ceil(data.total / data.pageSize)); page = data.pageNum;
        text('pageSummary', '共 ' + data.total + ' 条 · 第 ' + page + ' / ' + totalPages + ' 页');
        $('prevPage').disabled = page <= 1; $('nextPage').disabled = page >= totalPages;
        $('generatedAt').append(document.createTextNode('；明细生成于 ' + data.meta.generatedAt));
    }
    function showProblem(row) {
        var detail = $('problemDetail'); detail.replaceChildren();
        [['项目 / 巡检', row.projectName + ' / ' + row.inspectionCode + ' / ' + row.inspectionDate], ['检查项', row.checkContent + '（' + (row.checkResult === 'noncompliant' ? '不符合' : row.checkResult) + '）'], ['问题说明', row.description || '（空说明）'], ['发现人', row.foundByName], ['记录巡检人', row.inspectorName], ['位置快照', locations(row)], ['历史类型（不参与关键词分类）', row.historicalType || '未记录'], ['整改状态', '暂无整改状态数据'], ['追溯编号', '检查项：' + row.checkItemId + '\n问题：' + row.problemId]].forEach(function (pair) {
            var box = document.createElement('div'); box.className = 'detail-field'; var title = document.createElement('strong'); title.textContent = pair[0]; box.append(title, document.createTextNode(pair[1])); detail.appendChild(box);
        });
        [['问题附件', row.attachments], ['检查项照片（独立上下文，不计入问题附件数）', row.itemPhotos]].forEach(function (pair) {
            var title = document.createElement('h4'); title.textContent = pair[0]; detail.appendChild(title);
            var list = document.createElement('div'); list.className = 'file-list';
            (pair[1] || []).forEach(function (file) {
                var button = document.createElement('button'); button.className = 'btn'; button.type = 'button'; button.textContent = file.name || '查看附件';
                if (file.unavailable || !file.url) { button.disabled = true; button.textContent += '（历史引用不可解析）'; }
                button.onclick = function () {
                    var epoch = fileEpoch, target = global.open('about:blank', '_blank'); if (target) target.opener = null;
                    App.fileUrl(file.url).then(function (url) {
                        if (epoch !== fileEpoch || !allowed) { if (target) target.close(); return; }
                        if (target) target.location = url; else App.toast('请允许弹出附件窗口后重试', 'warning');
                    }).catch(function (e) { if (target) target.close(); App.toast(e.message || '附件打开失败', 'error'); });
                }; list.appendChild(button);
            }); if (!list.childNodes.length) list.textContent = '无'; detail.appendChild(list);
        });
        $('problemDialog').showModal();
    }
    function loadSpaces() {
        if (!allowed || !$('projectId').value) return;
        var current = spacesGate.begin(), pid = $('projectId').value;
        text('spaceList', '正在加载空间…'); $('spacePrev').disabled = true; $('spaceNext').disabled = true;
        var params = { projectId: pid, parentId: spaceState.parent, keyword: spaceState.keyword, selectable: false, pageNum: spaceState.page, pageSize: 20 };
        App.apiFetch('/project-spaces' + (spaceState.keyword ? '/search' : '') + '?' + App.buildQuery(params), { silent: true }).then(function (data) {
            if (!current() || !allowed || pid !== $('projectId').value) return;
            spaceRows = data.list; var list = $('spaceList'); list.replaceChildren();
            text('spaceBreadcrumb', spaceState.keyword ? '搜索：' + spaceState.keyword : spaceState.label);
            spaceRows.forEach(function (node) {
                var row = document.createElement('div'); row.className = 'space-row'; var label = document.createElement('span');
                label.textContent = node.path + (node.effectiveActive ? '' : '（停用）');
                var actions = document.createElement('div'); actions.className = 'actions';
                var select = document.createElement('button'); select.className = 'btn'; select.type = 'button'; select.textContent = '选择';
                select.onclick = function () { selectedSpace = { id: node.id, name: label.textContent }; $('locationMode').value = 'all'; syncSpace(); $('spaceDialog').close(); page = 1; load(); };
                actions.appendChild(select);
                if (node.nodeType !== 'room') {
                    var down = document.createElement('button'); down.className = 'btn'; down.type = 'button'; down.textContent = '查看下级';
                    down.onclick = function () { spaceState = { parent: node.id, label: node.path, keyword: '', page: 1 }; $('spaceSearch').value = ''; loadSpaces(); }; actions.appendChild(down);
                }
                row.append(label, actions); list.appendChild(row);
            });
            if (!spaceRows.length) text('spaceList', '暂无空间');
            text('spacePageInfo', '第 ' + spaceState.page + ' 页 / 共 ' + data.total + ' 个节点');
            $('spacePrev').disabled = spaceState.page <= 1; $('spaceNext').disabled = spaceState.page * 20 >= data.total;
        }).catch(function (e) { if (current()) { spaceRows = []; text('spaceList', e.message || '空间加载失败，请重新搜索'); } });
    }
    $('filters').onsubmit = function (event) { event.preventDefault(); page = 1; load(); };
    $('filters').onchange = function (event) {
        if (event.target.id === 'projectId') { selectedSpace = null; spacesGate.invalidate(); }
        if (event.target.id === 'locationMode' && $('locationMode').value === 'unlinked') selectedSpace = null;
        syncSpace(); page = 1; load();
    };
    $('keyword').oninput = function () { clearResults(); status('筛选条件已修改，请点击查询。'); };
    $('reset').onclick = function () { $('filters').reset(); selectedSpace = null; page = 1; $('pageSize').value = '20'; setDates('recent'); syncSpace(); load(); };
    function setDates(kind) { var range = dateRange(kind); $('from').value = range.from; $('to').value = range.to; }
    document.querySelectorAll('[data-date]').forEach(function (button) { button.onclick = function () { setDates(button.dataset.date); page = 1; load(); }; });
    document.querySelectorAll('[data-close]').forEach(function (button) { button.onclick = function () { $(button.dataset.close).close(); }; });
    document.querySelectorAll('[data-export]').forEach(function (button) {
        button.onclick = function () {
            if (!allowed || !applied) return;
            var params = Object.assign({}, applied, { scope: button.dataset.export }), active = applied; delete params.pageNum; delete params.pageSize;
            exportsEnabled(false);
            App.downloadFile(BASE + 'export?' + App.buildQuery(params), '日常巡检问题分析.csv', { isCurrent: function () { return allowed && applied === active; } }).catch(function (e) {
                if (allowed && applied === active) { if (e.code === 403) denied('导出权限已失效，请重新校验。'); else status(e.message || '导出失败，请重试', true); }
            }).finally(function () { if (allowed && applied === active) exportsEnabled(true); });
        };
    });
    $('prevPage').onclick = function () { if (page > 1) { page--; load(); } }; $('nextPage').onclick = function () { page++; load(); };
    $('pageSize').onchange = function () { page = 1; load(); };
    $('chooseSpace').onclick = function () { spaceState = { parent: null, label: '建筑列表', keyword: '', page: 1 }; $('spaceSearch').value = ''; $('spaceDialog').showModal(); loadSpaces(); };
    $('clearSpace').onclick = function () { selectedSpace = null; syncSpace(); page = 1; load(); };
    $('searchSpaces').onclick = function () { spaceState = { parent: null, label: '', keyword: $('spaceSearch').value.trim(), page: 1 }; loadSpaces(); };
    $('spaceSearch').onkeydown = function (e) { if (e.key === 'Enter') { e.preventDefault(); $('searchSpaces').click(); } };
    $('spaceRoot').onclick = function () { spaceState = { parent: null, label: '建筑列表', keyword: '', page: 1 }; $('spaceSearch').value = ''; loadSpaces(); };
    $('spacePrev').onclick = function () { spaceState.page--; loadSpaces(); }; $('spaceNext').onclick = function () { spaceState.page++; loadSpaces(); };
    $('retryPermission').onclick = function () { App.invalidatePermissions(); App.loadPermissions().catch(function () {}); };
    setDates('recent');
    App.onPermissionsChanged(function (state) {
        clearResults(); clearPrivateOptions(); page = 1; allowed = state.status === 'ready' && state.codes.indexOf(PAGE_CODE) >= 0;
        $('filters').hidden = !allowed; $('filterFields').disabled = !allowed; $('retryPermission').hidden = state.status === 'pending' || allowed;
        if (allowed) load();
        else status(state.status === 'pending' ? '正在校验页面权限…' : state.status === 'error' ? '权限读取失败，未加载统计数据，请重试。' : '无访问权限，请联系管理员授予“日常巡检问题分析”页面权限。', state.status !== 'pending');
    });
    App.initTopbar(); App.loadPermissions().catch(function () {});
})(typeof window === 'object' ? window : globalThis);
