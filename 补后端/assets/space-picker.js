/* 空间多选：节点自身代表关联范围，展开不改变选中项。 */
(function () {
  'use strict';
  const labels = { building: '建筑', floor: '楼层', room: '房间' };
  const esc = value => App.escape(value == null ? '' : value);
  window.SpacePicker = {
    labels,
    text(problem) { return (problem.spaceSnapshots || []).map(s => s.path).join('；') || '未关联位置'; },
    async open(options) {
      if (!options.projectId) throw new Error('请先选择所属项目');
      const token = App.getToken(), valid = () => App.getToken() === token && (!options.valid || options.valid());
      const selected = new Map((options.ids || []).map(id => [Number(id), (options.snapshots || []).find(s => Number(s.spaceId) === Number(id))?.path || '位置 #' + id]));
      const dialog = document.createElement('dialog'); dialog.className = 'space-picker';
      dialog.innerHTML = '<form method="dialog" class="sp-head"><h3>选择关联位置</h3><button value="cancel" aria-label="关闭位置选择">关闭</button></form>'
        + '<div class="sp-body"><p class="sp-hint">选择建筑或楼层表示关联整个范围，不自动勾选下级房间。最多选择 50 个位置。</p>'
        + '<form class="sp-search"><input aria-label="搜索建筑、楼层或房号" placeholder="搜索建筑、楼层或房号"><button>搜索</button></form>'
        + '<nav class="sp-crumb"></nav><p class="sp-error" role="alert"></p><div class="sp-results"></div><div class="sp-pages"></div>'
        + '<h4>已选位置 <span class="sp-count"></span></h4><div class="sp-tags"></div></div><div class="sp-foot"><button data-cancel>取消</button><button class="sp-primary" data-confirm>确认位置</button></div>';
      document.body.appendChild(dialog);
      let seq = 0, closed = false, current = null, page = 1, keyword = '', rows = [], total = 0, trail = [];
      const $ = s => dialog.querySelector(s);
      const error = e => { if (!closed) $('.sp-error').textContent = e.message || String(e); };
      const drawTags = () => {
        $('.sp-count').textContent = '(' + selected.size + ')';
        $('.sp-tags').innerHTML = Array.from(selected).map(([id, path]) => '<button type="button" data-remove="' + id + '" title="移除此位置">' + esc(path) + ' ×</button>').join('') || '<span class="sp-hint">尚未选择</span>';
      };
      async function load() {
        const request = ++seq; $('.sp-error').textContent = ''; $('.sp-results').textContent = '正在读取空间…';
        try {
          const result = await App.apiGetPage('/project-spaces' + (keyword ? '/search' : ''), { projectId: options.projectId, parentId: current?.id, keyword, selectable: true, pageNum: page, pageSize: 30 });
          if (closed || request !== seq || !valid()) return;
          rows = result.list; total = result.total;
          $('.sp-crumb').innerHTML = '<button type="button" data-level="-1">项目</button>' + trail.map((n, i) => '<span> / </span><button type="button" data-level="' + i + '">' + esc(n.name) + '</button>').join('');
          $('.sp-results').innerHTML = rows.map(n => '<div class="sp-row"><label><input type="checkbox" data-id="' + n.id + '"' + (selected.has(n.id) ? ' checked' : '') + (options.types && !options.types.includes(n.nodeType) ? ' disabled' : '') + '><span><small>' + labels[n.nodeType] + '</small> ' + esc(n.nodeType === 'room' ? n.code : n.name) + '<em>' + esc(n.path) + '</em></span></label>'
            + (n.nodeType !== 'room' ? '<button type="button" data-open="' + n.id + '">展开</button>' : '') + '</div>').join('') || '<p class="sp-hint">没有可选空间，请先在建筑详情管理中维护。</p>';
          $('.sp-pages').innerHTML = '<button type="button" data-page="-1"' + (page <= 1 ? ' disabled' : '') + '>上一页</button><span>' + page + ' / ' + Math.max(1, Math.ceil(total / 30)) + '</span><button type="button" data-page="1"' + (page * 30 >= total ? ' disabled' : '') + '>下一页</button>';
        } catch (e) { if (request === seq && !closed) { $('.sp-results').textContent = ''; error(e); } }
      }
      drawTags(); dialog.showModal(); load();
      return new Promise(resolve => {
        const finish = value => { if (closed) return; closed = true; seq++; dialog.close(); dialog.remove(); resolve(value); };
        dialog.oncancel = e => { e.preventDefault(); finish(null); };
        dialog.onclose = () => finish(null);
        $('.sp-search').onsubmit = e => { e.preventDefault(); keyword = $('.sp-search input').value.trim(); page = 1; load(); };
        dialog.onchange = e => {
          const input = e.target.closest('[data-id]'); if (!input || !valid()) return;
          const id = Number(input.dataset.id), n = rows.find(r => r.id === id);
          if (input.checked) {
            // 历史合并超过 50 个的检查项：只能查看、保留或减少，不能新增
            if ((options.ids || []).length > 50) { input.checked = false; error(new Error('历史关联位置已超过 50 个，只能保留或减少，不能新增')); return; }
            if (selected.size >= 50) { input.checked = false; error(new Error('最多关联 50 个位置，可选择上级范围')); return; }
            selected.set(id, n.path);
          } else selected.delete(id);
          drawTags();
        };
        dialog.onclick = async e => {
          try {
            const b = e.target.closest('button'); if (!b) return;
            if (b.hasAttribute('data-cancel')) { finish(null); return; }
            if (b.hasAttribute('data-confirm')) {
              if (!valid()) { finish(null); return; }
              const ids = Array.from(selected.keys()).sort((a, b) => a - b);
              finish({ ids, snapshots: ids.map(id => ({ spaceId: id, path: selected.get(id) })) }); return;
            }
            if (b.dataset.remove) { selected.delete(Number(b.dataset.remove)); const input = $('[data-id="' + b.dataset.remove + '"]'); if (input) input.checked = false; drawTags(); }
            if (b.dataset.open) {
              const n = rows.find(r => String(r.id) === b.dataset.open); const request = ++seq;
              const path = await App.apiFetch('/project-spaces/' + n.id + '/path');
              if (closed || request !== seq || !valid()) return;
              current = n; trail = path; keyword = ''; $('.sp-search input').value = ''; page = 1; load();
            }
            if (b.dataset.level != null) { const i = Number(b.dataset.level); trail = trail.slice(0, i + 1); current = trail[i] || null; keyword = ''; $('.sp-search input').value = ''; page = 1; load(); }
            if (b.dataset.page) { page += Number(b.dataset.page); load(); }
          } catch (e) { error(e); }
        };
      });
    }
  };
})();
