/* 安责险巡检：独立分类问卷、浏览器暂存、记录查询与详情导出。 */
(function () {
    'use strict';
    if (!App.requireAuth()) return;

    var state = {
        categories: [], projects: [], category: null, answers: {}, records: [], pageNum: 1,
        pageSize: 10, total: 0, detail: null, submitting: false, draftTimer: null, editingId: null,
        startEvidence: { photo: null, latitude: null, longitude: null, accuracy: null, capturedAt: '' },
        locating: false, uploading: 0, exporting: false
    };
    var icons = ['建筑', '市政', '装饰', '会展'];
    var $ = function (id) { return document.getElementById(id); };
    var esc = function (value) { return App.escape(value == null ? '' : String(value)); };
    var nowLocal = function () {
        var date = new Date();
        date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
        return date.toISOString().slice(0, 16);
    };
    var formatTime = function (value) { return String(value || '').replace('T', ' ').slice(0, 16); };
    var draftKey = function (code) {
        return 'safety-inspection:draft:' + (App.getUser().userId || 'anonymous') + ':' + code;
    };
    var isHazard = function (answer) { return answer === 'hazard' || answer === 'no'; };

    function renderCategories() {
        $('categoryList').innerHTML = state.categories.map(function (category, index) {
            return '<button type="button" class="category-card" data-category="' + esc(category.code) + '">'
                + '<div class="category-icon" aria-hidden="true">' + icons[index] + '</div><h2>' + esc(category.name) + '</h2>'
                + '<p>' + esc(category.description) + '</p><div class="category-meta"><span>' + category.questionCount + ' 个检查项</span><span>开始检查 →</span></div></button>';
        }).join('');
        $('categoryChoices').innerHTML = state.categories.map(function (category, index) {
            return '<button type="button" class="category-card" data-category-choice="' + esc(category.code) + '">'
                + '<div class="category-icon" aria-hidden="true">' + icons[index] + '</div><h2>' + esc(category.name) + '</h2>'
                + '<p>' + esc(category.description) + '</p><div class="category-meta"><span>' + category.questionCount + ' 个检查项</span><span>开始检查 →</span></div></button>';
        }).join('');
        $('filterCategory').innerHTML = '<option value="">全部分类</option>' + state.categories.map(function (category) {
            return '<option value="' + esc(category.code) + '">' + esc(category.name) + '</option>';
        }).join('');
    }

    async function loadProjects() {
        var list = [], pageNum = 1;
        while (true) {
            var page = await App.apiGetPage('/projects', { pageNum: pageNum++, pageSize: 100 });
            list = list.concat(page.list || []);
            if (!(page.list || []).length || list.length >= page.total) break;
        }
        state.projects = list.filter(function (project) { return project.category === '安责险'; });
        var options = state.projects.map(function (project) {
            return '<option value="' + esc(project.id) + '">' + esc(project.name) + '</option>';
        }).join('');
        $('filterProject').innerHTML = '<option value="">全部安责险项目</option>' + options;
        $('projectId').innerHTML = '<option value="">请选择安责险项目</option>' + options;
    }

    async function init() {
        try {
            await App.initTopbar();
            state.categories = await App.apiFetch('/safety-inspections/templates', { silent: true });
            renderCategories();
            await loadProjects();
            await loadRecords();
        } catch (error) {
            App.toast(error.message || '页面加载失败', 'error');
        }
    }

    async function loadRecords() {
        var params = new URLSearchParams({
            pageNum: String(state.pageNum), pageSize: String(state.pageSize),
            categoryCode: $('filterCategory').value, keyword: $('filterKeyword').value.trim(),
            projectId: $('filterProject').value, mine: String($('filterMine').checked)
        });
        var result = await App.apiFetch('/safety-inspections?' + params.toString(), { silent: true });
        state.records = result.list || [];
        state.total = result.total;
        renderRecords();
    }

    function renderRecords() {
        $('recordCount').textContent = '共 ' + state.total + ' 条巡检记录';
        $('recordRows').innerHTML = state.records.length ? state.records.map(function (record) {
            var hazard = record.hazardCount > 0;
            var badge = hazard ? '<span class="badge hazard">发现 ' + record.hazardCount + ' 项隐患</span>'
                : '<span class="badge safe">未发现隐患</span>';
            if (record.majorCount > 0) badge += ' <span class="badge major">重大 ' + record.majorCount + '</span>';
            if (record.naCount > 0) badge += ' <span class="badge na">不适用 ' + record.naCount + '</span>';
            var canDelete = String(record.creatorId) === String(App.getUser().userId);
            var canEdit = canEditRecord(record);
            return '<tr><td class="title-cell">' + esc(record.title) + '</td><td>' + esc(record.projectName || '历史未关联项目') + '</td><td>' + esc(record.categoryName) + '</td>'
                + '<td>' + esc(formatTime(record.inspectionTime)) + '</td><td>' + esc(record.location || '-') + '</td>'
                + '<td>' + esc(record.inspector) + '</td><td>' + badge + '</td><td>' + esc(record.creatorName) + '</td>'
                + '<td><div class="row-actions"><button class="btn" type="button" data-detail="' + record.id + '">查看</button>'
                + (canEdit ? '<button class="btn" type="button" data-edit-record="' + record.id + '">修改问卷</button>' : '')
                + (canDelete ? '<button class="btn btn-danger" type="button" data-delete="' + record.id + '">删除</button>' : '') + '</div></td></tr>';
        }).join('') : '<tr><td colspan="9" class="empty">暂无巡检记录，请选择分类开始检查。</td></tr>';
        var pages = Math.max(1, Math.ceil(state.total / state.pageSize));
        $('pageSummary').textContent = '第 ' + state.pageNum + ' / ' + pages + ' 页';
        $('prevPage').disabled = state.pageNum <= 1;
        $('nextPage').disabled = state.pageNum >= pages;
    }

    function persistDraft(showMessage) {
        if (!state.category || state.editingId) return;
        var draft = {
            title: $('title').value, projectId: $('projectId').value, inspectionTime: $('inspectionTime').value,
            location: $('location').value, inspector: $('inspector').value,
            remark: $('remark').value, answers: state.answers, startEvidence: state.startEvidence
        };
        try {
            sessionStorage.setItem(draftKey(state.category.code), JSON.stringify(draft));
            if (showMessage) App.toast('已暂存到当前浏览器', 'success');
        } catch (error) {
            if (showMessage) App.toast('浏览器存储不可用，暂存失败', 'error');
        }
    }

    function scheduleDraft() {
        clearTimeout(state.draftTimer);
        state.draftTimer = setTimeout(function () { persistDraft(false); }, 400);
    }

    async function startCategory(code) {
        var existing = sessionStorage.getItem(draftKey(code));
        if (state.category) persistDraft(false);
        if (existing) {
            var restore = await App.confirm('该分类有未提交的浏览器暂存，是否恢复？', { okText: '恢复暂存' });
            if (!restore) {
                try { sessionStorage.removeItem(draftKey(code)); } catch (error) { /* 忽略存储异常 */ }
            }
        }
        try {
            var category = await App.apiFetch('/safety-inspections/templates/' + encodeURIComponent(code), { silent: true });
            state.category = category;
            state.editingId = null;
            state.answers = {};
            state.startEvidence = { photo: null, latitude: null, longitude: null, accuracy: null, capturedAt: '' };
            $('homeView').hidden = true;
            $('formView').hidden = false;
            $('formTitle').textContent = '新建' + category.name + '安责险巡检';
            $('formDescription').textContent = category.description + ' 来源：安责险隐患排查检查清单。';
            $('categoryName').value = category.name;
            $('questionTotal').textContent = '共 ' + category.questions.length + ' 项';
            $('title').value = '';
            $('projectId').value = '';
            $('inspectionTime').value = nowLocal();
            $('location').value = '';
            $('inspector').value = App.getUser().userName || '';
            $('remark').value = '';
            $('questionSearch').value = '';
            $('questionFilter').value = 'all';
            var saved = sessionStorage.getItem(draftKey(code));
            if (saved) {
                try {
                    var draft = JSON.parse(saved);
                    $('title').value = draft.title || '';
                    $('projectId').value = state.projects.some(function (project) {
                        return String(project.id) === String(draft.projectId);
                    }) ? draft.projectId : '';
                    $('inspectionTime').value = draft.inspectionTime || nowLocal();
                    $('location').value = draft.location || '';
                    $('inspector').value = draft.inspector || App.getUser().userName || '';
                    $('remark').value = draft.remark || '';
                    state.answers = draft.answers || {};
                    state.startEvidence = Object.assign({ photo: null, latitude: null, longitude: null, accuracy: null, capturedAt: '' }, draft.startEvidence || {});
                    App.toast('已恢复上次暂存', 'success');
                } catch (error) { state.answers = {}; }
            }
            renderQuestions();
            renderStartEvidence();
            setFormMode(false);
            window.scrollTo(0, 0);
        } catch (error) {
            App.toast(error.message || '分类加载失败', 'error');
        }
    }

    function setFormMode(editing) {
        $('formTitle').textContent = (editing ? '修改' : '新建') + state.category.name + '安责险巡检';
        $('editNotice').hidden = !editing;
        $('startEvidencePanel').hidden = editing;
        $('backHome').textContent = editing ? '← 取消修改并返回' : '← 返回分类与记录';
        $('submitInspection').textContent = editing ? '保存修改' : '提交巡检';
        $('submitHint').textContent = editing ? '仅修改问卷答案、说明和隐患照片；保存后保留原签字，并记录修改时间与操作日志。' : '检查项可留空，答案会自动暂存于当前浏览器，提交后可由创建人继续修改问卷。';
        $('saveDraft').hidden = editing;
        $('inspectionForm').querySelectorAll('input, select, textarea').forEach(function (field) {
            if (field.id !== 'categoryName') field.disabled = editing;
        });
    }

    async function editRecord(id) {
        if (state.submitting) return;
        try {
            var record = await App.apiFetch('/safety-inspections/' + id, { silent: true });
            var category = await App.apiFetch('/safety-inspections/templates/' + encodeURIComponent(record.categoryCode), { silent: true });
            if ($('detailDialog').open) $('detailDialog').close();
            state.category = category;
            state.editingId = record.id;
            state.answers = {};
            JSON.parse(record.answersJson || '[]').forEach(function (answer) {
                state.answers[answer.questionId] = { answer: answer.answer || '', note: answer.note || '', photo: answer.photo || null };
            });
            state.startEvidence = {
                photo: record.startPhotoUrl ? { url: record.startPhotoUrl, name: record.startPhotoName || '开始现场照片', size: 0 } : null,
                latitude: record.latitude, longitude: record.longitude, accuracy: record.locationAccuracy, capturedAt: record.locationCapturedAt || ''
            };
            $('homeView').hidden = true;
            $('formView').hidden = false;
            $('formDescription').textContent = '修改已提交的' + category.name + '问卷；未作答项目也可在此补填。';
            $('categoryName').value = category.name;
            $('questionTotal').textContent = '共 ' + category.questions.length + ' 项';
            $('title').value = record.title;
            $('projectId').value = record.projectId == null ? '' : String(record.projectId);
            $('inspectionTime').value = formatTime(record.inspectionTime);
            $('location').value = record.location || '';
            $('inspector').value = record.inspector;
            $('remark').value = record.remark || '';
            $('questionSearch').value = '';
            $('questionFilter').value = 'all';
            renderQuestions();
            renderStartEvidence();
            setFormMode(true);
            window.scrollTo(0, 0);
        } catch (error) {
            App.toast(error.message || '问卷加载失败', 'error');
        }
    }

    function visibleQuestions() {
        var keyword = $('questionSearch').value.trim().toLowerCase();
        var filter = $('questionFilter').value;
        return state.category.questions.filter(function (question) {
            var answer = state.answers[question.id];
            var answerValue = answer ? answer.answer : '';
            if (filter === 'unanswered' && answerValue) return false;
            if (filter === 'hazard' && !isHazard(answerValue)) return false;
            if (filter === 'na' && answerValue !== 'na') return false;
            return !keyword || [question.content, question.minor, question.major, question.basis].join(' ').toLowerCase().indexOf(keyword) >= 0;
        });
    }

    function renderQuestions() {
        if (!state.category) return;
        var groups = [];
        visibleQuestions().forEach(function (question) {
            var group = groups[groups.length - 1];
            if (!group || group.major !== question.major) {
                group = { major: question.major, questions: [] };
                groups.push(group);
            }
            group.questions.push(question);
        });
        $('questionList').innerHTML = groups.map(function (group) {
            var items = group.questions.map(function (question) { return renderQuestion(question); }).join('');
            var allAnswered = group.questions.every(function (question) { return state.answers[question.id] && state.answers[question.id].answer; });
            return '<section class="major-group"><details open><summary class="major-heading">' + esc(group.major)
                + ' <span class="muted">（' + group.questions.length + ' 项' + (allAnswered ? '，已答完' : '') + '）</span></summary>' + items + '</details></section>';
        }).join('');
        $('noQuestion').hidden = groups.length > 0;
        updateProgress();
    }

    function renderQuestion(question) {
        var current = state.answers[question.id] || { answer: '', note: '' };
        var options = state.category.options.map(function (option) {
            return '<label class="option"><input type="radio" name="answer-' + esc(question.id) + '" value="' + esc(option.value) + '" data-question="' + esc(question.id) + '"'
                + (current.answer === option.value ? ' checked' : '') + '> ' + esc(option.label) + '</label>';
        }).join('');
        return '<article class="question ' + (isHazard(current.answer) ? 'hazard' : current.answer === 'na' ? 'na' : '') + '" id="question-' + esc(question.id) + '">'
            + '<div class="question-head"><span class="question-number">' + question.serial + '.</span><div class="question-content">' + esc(question.content)
            + '<div class="question-meta"><span class="muted">' + esc(question.minor) + '</span><span class="badge ' + (question.riskLevel === '重大' ? 'major' : '') + '">' + esc(question.riskLevel) + '风险</span></div>'
            + (question.basis ? '<div class="basis">依据：' + esc(question.basis) + '</div>' : '') + '</div></div>'
            + '<div class="options">' + options + '</div><div class="note-row"><textarea maxlength="500" rows="2" data-note="' + esc(question.id) + '" placeholder="现场说明 / 整改建议（选填，最多500字）">' + esc(current.note || '') + '</textarea></div>'
            + (isHazard(current.answer) ? renderQuestionPhoto(question, current.photo) : '') + '</article>';
    }

    function renderQuestionPhoto(question, photo) {
        return '<div class="question-photo"><b>隐患证明照片（选填，最多1张）</b><div class="photo-preview">'
            + (photo ? '<img src="' + esc(photo.url) + '" alt="隐患证明照片">' : '尚未上传') + '</div><div class="evidence-actions">'
            + '<button class="btn" type="button" data-question-photo="' + esc(question.id) + '">' + (photo ? '重新拍照 / 上传' : '拍照 / 上传证明') + '</button>'
            + (photo ? '<button class="btn" type="button" data-remove-question-photo="' + esc(question.id) + '">移除</button>' : '')
            + '<input type="file" data-question-photo-input="' + esc(question.id) + '" accept="image/*" capture="environment" hidden></div></div>';
    }

    function renderStartEvidence() {
        var evidence = state.startEvidence;
        $('startPhotoPreview').innerHTML = evidence.photo ? '<img src="' + esc(evidence.photo.url) + '" alt="开始现场照片">' : '尚未拍摄';
        $('removeStartPhoto').hidden = !evidence.photo;
        $('startPhotoStatus').textContent = evidence.photo ? '已上传：' + evidence.photo.name : '请拍摄或上传一张现场照片';
        var located = evidence.latitude != null && evidence.longitude != null;
        $('locationStatus').className = 'location-status' + (located ? ' success' : '');
        $('locationStatus').textContent = located ? '定位成功' : '尚未获取定位（选填，不影响提交）';
        $('locationDetail').textContent = located ? '纬度：' + evidence.latitude + '，经度：' + evidence.longitude
            + '，精度：±' + Math.round(evidence.accuracy) + ' 米，采集时间：' + String(evidence.capturedAt).replace('T', ' ') : '';
    }

    async function uploadPhoto(file, questionId) {
        if (!file) return;
        if (!/^image\/(jpeg|png|gif|bmp)$/i.test(file.type)) { App.toast('请上传 JPG、PNG、GIF 或 BMP 照片', 'warning'); return; }
        if (file.size <= 0 || file.size > 20 * 1024 * 1024) { App.toast('照片大小须在 20MB 以内', 'warning'); return; }
        state.uploading++;
        updateProgress();
        try {
            var uploaded = await App.uploadFile(file);
            var photo = { url: uploaded.url, name: uploaded.name || file.name, size: uploaded.size == null ? file.size : uploaded.size };
            if (questionId) {
                var current = state.answers[questionId];
                if (!current || !isHazard(current.answer)) {
                    App.toast('该检查项已不是隐患，证明照片未采用', 'warning');
                    return;
                }
                current.photo = photo;
            } else {
                state.startEvidence.photo = photo;
            }
            persistDraft(false);
            if (questionId && state.category) renderQuestions(); else renderStartEvidence();
            App.toast('照片上传成功', 'success');
        } catch (error) {
            App.toast(error.message || '照片上传失败', 'error');
        } finally {
            state.uploading--;
            updateProgress();
        }
    }

    function locate() {
        if (state.locating || !state.category) return;
        if (!navigator.geolocation) {
            $('locationStatus').className = 'location-status error';
            $('locationStatus').textContent = '当前浏览器不支持定位，可直接提交';
            return;
        }
        state.locating = true;
        $('locateStart').disabled = true;
        $('locationStatus').className = 'location-status';
        $('locationStatus').textContent = '正在获取定位，请稍候…';
        navigator.geolocation.getCurrentPosition(function (position) {
            state.startEvidence.latitude = position.coords.latitude;
            state.startEvidence.longitude = position.coords.longitude;
            state.startEvidence.accuracy = position.coords.accuracy;
            state.startEvidence.capturedAt = nowLocal() + ':00';
            state.locating = false;
            $('locateStart').disabled = false;
            renderStartEvidence();
            persistDraft(false);
        }, function (error) {
            state.locating = false;
            $('locateStart').disabled = false;
            $('locationStatus').className = 'location-status error';
            $('locationStatus').textContent = (error.code === 1 ? '定位权限被拒绝' : error.code === 3 ? '定位超时' : '定位失败') + '，可直接提交';
        }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
    }

    function updateProgress() {
        var total = state.category ? state.category.questions.length : 0;
        var answered = state.category ? state.category.questions.filter(function (question) {
            return state.answers[question.id] && state.answers[question.id].answer;
        }).length : 0;
        var hazard = state.category ? state.category.questions.filter(function (question) {
            return isHazard((state.answers[question.id] || {}).answer);
        }).length : 0;
        var unanswered = total - answered;
        var text = '已作答 ' + answered + ' / ' + total + ' 项 · 未答 ' + unanswered + ' 项 · 发现隐患 ' + hazard + ' 项';
        $('answerProgress').textContent = text;
        $('submitProgress').textContent = text;
        $('progressBar').style.width = (total ? Math.round(answered * 100 / total) : 0) + '%';
        $('submitInspection').disabled = state.submitting || state.locating || state.uploading > 0;
    }

    async function backHome(save) {
        if (state.submitting) return;
        if (save) persistDraft(false);
        clearTimeout(state.draftTimer);
        state.category = null;
        state.editingId = null;
        $('formView').hidden = true;
        $('homeView').hidden = false;
        window.scrollTo(0, 0);
        await loadRecords();
    }

    async function submit() {
        if (!state.category || state.submitting) return;
        if (state.uploading > 0 || state.locating) { App.toast('请等待照片上传或定位完成', 'warning'); return; }
        var editingId = state.editingId;
        var payload;
        if (!editingId) {
            if (!state.startEvidence.photo) {
                App.toast('请先拍摄并上传开始现场照片');
                $('takeStartPhoto').focus();
                return;
            }
            if (!$('inspectionForm').reportValidity()) return;
            var inspectorSignature = await App.SafetyInspectionSignature.openInspector();
            if (!inspectorSignature) return;
            payload = {
                title: $('title').value.trim(), projectId: $('projectId').value, categoryCode: state.category.code,
                inspectionTime: $('inspectionTime').value.length === 16 ? $('inspectionTime').value + ':00' : $('inspectionTime').value,
                location: $('location').value, inspector: $('inspector').value.trim(), remark: $('remark').value,
                startEvidence: state.startEvidence, inspectorSignature: inspectorSignature,
                answers: state.category.questions.map(function (question) {
                    var answer = state.answers[question.id] || {};
                    return { questionId: question.id, answer: answer.answer || '', note: answer.note || '', photo: answer.photo || null };
                })
            };
        } else {
            if (!$('inspectionForm').reportValidity()) return;
            payload = { answers: state.category.questions.map(function (question) {
                var answer = state.answers[question.id] || {};
                return { questionId: question.id, answer: answer.answer || '', note: answer.note || '', photo: answer.photo || null };
            }) };
        }
        state.submitting = true;
        updateProgress();
        try {
            var record = await App.apiFetch(editingId ? '/safety-inspections/' + editingId + '/answers' : '/safety-inspections', {
                method: editingId ? 'PUT' : 'POST', body: JSON.stringify(payload)
            });
            if (!editingId) { try { sessionStorage.removeItem(draftKey(state.category.code)); } catch (error) { /* 忽略存储异常 */ } }
            App.toast(editingId ? '问卷修改已保存' : '巡检提交成功', 'success');
            state.submitting = false;
            await backHome(false);
            await showDetail(record.id);
        } catch (error) {
            App.toast(error.message || (editingId ? '保存失败' : '提交失败'), 'error');
        } finally {
            state.submitting = false;
            updateProgress();
        }
    }

    async function showDetail(id) {
        try {
            state.detail = await App.apiFetch('/safety-inspections/' + id, { silent: true });
            renderDetail();
            if (!$('detailDialog').open) $('detailDialog').showModal();
        } catch (error) {
            App.toast(error.message || '详情加载失败', 'error');
        }
    }

    function renderDetail() {
        var record = state.detail;
        var answers = JSON.parse(record.answersJson || '[]');
        $('detailTitle').textContent = record.title;
        var meta = [['巡检分类', record.categoryName], ['安责险项目', record.projectName || '历史未关联项目'],
            ['巡检时间', formatTime(record.inspectionTime)], ['巡检人', record.inspector],
            ['巡检地点', record.location || '—'], ['创建人', record.creatorName], ['创建时间', formatTime(record.createTime)],
            ['最后修改', formatTime(record.updateTime)],
            ['GPS 定位', record.latitude != null ? record.latitude + ', ' + record.longitude + '（±' + Math.round(record.locationAccuracy) + '米）' : '未定位（选填）']];
        var rows = answers.map(function (answer) {
            var answerClass = !answer.answer ? 'na' : answer.answer === 'na' ? 'na' : answer.hazard ? 'hazard' : 'safe';
            return '<tr><td>' + answer.serial + '</td><td><div class="detail-question">' + esc(answer.content) + '</div><div class="muted">' + esc(answer.major) + ' / ' + esc(answer.minor) + '</div>'
                + (answer.basis ? '<div class="basis">依据：' + esc(answer.basis) + '</div>' : '') + '</td><td><span class="badge ' + (answer.riskLevel === '重大' ? 'major' : '') + '">' + esc(answer.riskLevel) + '</span></td>'
                + '<td><span class="badge ' + answerClass + ' answer-label">' + esc(answer.answerLabel || (answer.answer ? '' : '未作答')) + '</span>' + (answer.note ? '<div class="detail-note">' + esc(answer.note) + '</div>' : '')
                + (answer.photo ? '<div class="detail-photos"><a class="detail-photo" href="' + esc(answer.photo.url) + '" target="_blank" rel="noopener noreferrer"><img src="' + esc(answer.photo.url) + '" alt="隐患证明照片"><small>' + esc(answer.photo.name) + '</small></a></div>' : '') + '</td></tr>';
        }).join('');
        $('detailBody').innerHTML = '<div class="detail-meta">' + meta.map(function (item) {
            return '<div><small>' + esc(item[0]) + '</small><div>' + esc(item[1]) + '</div></div>';
        }).join('') + '</div><div class="stats"><div class="stat"><b>' + record.totalCount + '</b><span>检查项</span></div>'
            + '<div class="stat danger"><b>' + record.hazardCount + '</b><span>发现隐患</span></div><div class="stat danger"><b>' + record.majorCount + '</b><span>重大隐患</span></div>'
            + '<div class="stat"><b>' + record.naCount + '</b><span>不适用</span></div></div>'
            + (record.remark ? '<div class="notice"><b>总体说明：</b>' + esc(record.remark) + '</div>' : '')
            + (record.startPhotoUrl ? '<div class="notice"><b>开始现场照片：</b><div class="detail-photos"><a class="detail-photo" href="' + esc(record.startPhotoUrl) + '" target="_blank" rel="noopener noreferrer"><img src="' + esc(record.startPhotoUrl) + '" alt="开始现场照片"><small>' + esc(record.startPhotoName || '开始现场照片') + '</small></a></div></div>' : '')
            + '<div class="table-scroll"><table style="min-width:750px"><thead><tr><th>序号</th><th>检查项目</th><th>风险等级</th><th>判定结果 / 说明</th></tr></thead><tbody>' + rows + '</tbody></table></div>';
        $('detailBody').insertAdjacentHTML('beforeend', signaturePanel(record));
    }

    function canEditRecord(record) {
        var user = App.getUser();
        return String(record.creatorId) === String(user.userId) || (user.roles || []).indexOf('admin') >= 0;
    }

    function signaturePanel(record) {
        var editable = canEditRecord(record);
        return '<section class="signature-summary"><div class="signature-summary-head"><div><h3>签字确认</h3><p class="muted">检查人签字后方可导出；客户填写企业名称并签字后，告知单即可归档或发送。</p></div><div class="submit-actions">'
            + (editable ? '<button class="btn" type="button" data-edit-record="' + record.id + '">修改问卷</button>' : '')
            + (!record.inspectorSignedAt && editable ? '<button class="btn btn-primary" type="button" data-inspector-sign">检查人补签</button>' : '')
            + (record.inspectorSignedAt ? '<button class="btn" type="button" data-customer-sign>' + (record.customerSignedAt ? '重新客户签字' : '客户签字') + '</button>' : '')
            + '</div></div><div class="signature-cards"><div class="signature-card"><b>检查人：' + esc(record.inspector) + '</b>'
            + (record.inspectorSignatureUrl ? '<img src="' + esc(record.inspectorSignatureUrl) + '" alt="检查人签字">' : '<span class="muted">待检查人签字</span>')
            + '<small>' + esc(record.inspectorSignedAt ? formatTime(record.inspectorSignedAt) : '尚未签字') + '</small></div>'
            + '<div class="signature-card"><b>企业/项目：' + esc(record.customerName || record.projectName || '待填写') + '</b>'
            + (record.customerSignatureUrl ? '<img src="' + esc(record.customerSignatureUrl) + '" alt="客户签字">' : '<span class="muted">待客户签字</span>')
            + '<small>' + esc(record.customerSignedAt ? formatTime(record.customerSignedAt) : '尚未签字') + '</small></div></div></section>';
    }

    async function requireSignedRecord() {
        if (!state.detail) return null;
        if (state.detail.inspectorSignedAt) return state.detail;
        App.toast('请先完成检查人签字确认', 'warning');
        return null;
    }

    async function signInspector() {
        if (!state.detail || !canEditRecord(state.detail)) return;
        var signature = await App.SafetyInspectionSignature.openInspector();
        if (!signature) return;
        try {
            var record = await App.apiFetch('/safety-inspections/' + state.detail.id + '/inspector-signature', {
                method: 'POST', body: JSON.stringify(signature)
            });
            state.detail = record;
            renderDetail();
            App.toast('检查人签字成功', 'success');
        } catch (error) { App.toast(error.message || '检查人签字失败', 'error'); }
    }

    async function signCustomer() {
        if (!state.detail || !canEditRecord(state.detail)) return;
        var result = await App.SafetyInspectionSignature.openCustomer(state.detail);
        if (!result) return;
        try {
            var record = await App.apiFetch('/safety-inspections/' + state.detail.id + '/customer-signature', {
                method: 'POST', body: JSON.stringify(result)
            });
            state.detail = record;
            renderDetail();
            App.toast('客户签字成功，可下载或发送告知单', 'success');
        } catch (error) { App.toast(error.message || '客户签字失败', 'error'); }
    }

    async function generateNotice() {
        var record = await requireSignedRecord();
        if (!record) return;
        await App.SafetyInspectionSignature.downloadNotice(record);
    }

    async function shareNotice() {
        var record = await requireSignedRecord();
        if (!record) return;
        try { await App.SafetyInspectionSignature.shareNotice(record); }
        catch (error) { if (error.name !== 'AbortError') App.toast(error.message || '微信发送失败', 'error'); }
    }

    async function exportDetail() {
        if (!state.detail || state.exporting) return;
        state.exporting = true;
        $('exportDetail').disabled = true;
        try {
            await App.downloadFile('/safety-inspections/' + state.detail.id + '/export', state.detail.title + '-安责险隐患排查检查清单.xlsx');
            App.toast('Excel 导出成功', 'success');
        } catch (error) {
            if (error.code !== 401) App.toast(error.message || 'Excel 导出失败', 'error');
        } finally {
            state.exporting = false;
            $('exportDetail').disabled = false;
        }
    }

    async function deleteRecord(id) {
        var ok = await App.confirm('删除后无法恢复，确定删除这条巡检记录吗？', { danger: true, okText: '确认删除' });
        if (!ok) return;
        try {
            await App.apiFetch('/safety-inspections/' + id, { method: 'DELETE', silent: true });
            App.toast('删除成功', 'success');
            if (state.records.length === 1 && state.pageNum > 1) state.pageNum--;
            await loadRecords();
        } catch (error) {
            App.toast(error.message || '删除失败', 'error');
        }
    }

    document.addEventListener('click', function (event) {
        var detail = event.target.closest('[data-detail]');
        if (detail) showDetail(Number(detail.getAttribute('data-detail')));
        var edit = event.target.closest('[data-edit-record]');
        if (edit) editRecord(Number(edit.getAttribute('data-edit-record')));
        var remove = event.target.closest('[data-delete]');
        if (remove) deleteRecord(Number(remove.getAttribute('data-delete')));
        if (event.target.closest('[data-inspector-sign]')) signInspector();
        if (event.target.closest('[data-customer-sign]')) signCustomer();
        var photoButton = event.target.closest('[data-question-photo]');
        if (photoButton) {
            var input = $('questionList').querySelector('[data-question-photo-input="' + CSS.escape(photoButton.getAttribute('data-question-photo')) + '"]');
            if (input) input.click();
        }
        var removePhoto = event.target.closest('[data-remove-question-photo]');
        if (removePhoto) {
            var id = removePhoto.getAttribute('data-remove-question-photo');
            if (state.answers[id]) delete state.answers[id].photo;
            persistDraft(false);
            renderQuestions();
        }
    });
    $('categoryList').addEventListener('click', function (event) {
        var card = event.target.closest('[data-category]');
        if (card) startCategory(card.getAttribute('data-category'));
    });
    $('newInspection').addEventListener('click', function () {
        if (!state.categories.length) { App.toast('巡检分类正在加载，请稍候', 'warning'); return; }
        if (!$('categoryDialog').open) $('categoryDialog').showModal();
    });
    $('closeCategoryDialog').addEventListener('click', function () { $('categoryDialog').close(); });
    $('categoryDialog').addEventListener('click', function (event) { if (event.target === $('categoryDialog')) $('categoryDialog').close(); });
    $('categoryChoices').addEventListener('click', function (event) {
        var card = event.target.closest('[data-category-choice]');
        if (!card) return;
        $('categoryDialog').close();
        startCategory(card.getAttribute('data-category-choice'));
    });
    $('recordFilters').addEventListener('submit', function (event) { event.preventDefault(); state.pageNum = 1; loadRecords().catch(function (error) { App.toast(error.message, 'error'); }); });
    $('resetFilters').addEventListener('click', function () {
        $('filterCategory').value = ''; $('filterKeyword').value = ''; $('filterMine').checked = false;
        $('filterProject').value = '';
        state.pageNum = 1; loadRecords();
    });
    $('pageSize').addEventListener('change', function () { state.pageSize = Number(this.value); state.pageNum = 1; loadRecords(); });
    $('prevPage').addEventListener('click', function () { if (state.pageNum > 1) { state.pageNum--; loadRecords(); } });
    $('nextPage').addEventListener('click', function () { if (state.pageNum * state.pageSize < state.total) { state.pageNum++; loadRecords(); } });
    $('backHome').addEventListener('click', function () { backHome(true); });
    $('cancelForm').addEventListener('click', async function () {
        var editing = Boolean(state.editingId);
        var ok = await App.confirm(editing ? '确定取消本次问卷修改吗？未保存的修改将丢失。' : '确定取消本次巡检并清除浏览器暂存吗？', { okText: editing ? '取消修改' : '取消巡检' });
        if (!ok || !state.category) return;
        if (!editing) { try { sessionStorage.removeItem(draftKey(state.category.code)); } catch (error) { /* 忽略存储异常 */ } }
        await backHome(false);
    });
    $('saveDraft').addEventListener('click', function () { persistDraft(true); });
    $('submitInspection').addEventListener('click', submit);
    $('inspectionForm').addEventListener('submit', function (event) { event.preventDefault(); submit(); });
    $('inspectionForm').addEventListener('input', scheduleDraft);
    $('questionList').addEventListener('change', function (event) {
        var photoInput = event.target.closest('[data-question-photo-input]');
        if (photoInput) { uploadPhoto(photoInput.files[0], photoInput.getAttribute('data-question-photo-input')); photoInput.value = ''; return; }
        var target = event.target;
        if (!target.matches('input[type=radio][data-question]')) return;
        var id = target.getAttribute('data-question');
        var current = state.answers[id] || { note: '' };
        current.answer = target.value;
        if (!isHazard(target.value)) delete current.photo;
        state.answers[id] = current;
        var article = target.closest('.question');
        article.classList.toggle('hazard', isHazard(target.value));
        article.classList.toggle('na', target.value === 'na');
        var oldPhoto = article.querySelector('.question-photo');
        if (oldPhoto) oldPhoto.remove();
        if (isHazard(target.value)) article.insertAdjacentHTML('beforeend', renderQuestionPhoto(state.category.questions.find(function (question) { return question.id === id; }), current.photo));
        updateProgress();
        persistDraft(false);
        if ($('questionFilter').value !== 'all') renderQuestions();
    });
    $('questionList').addEventListener('input', function (event) {
        var target = event.target;
        if (!target.matches('textarea[data-note]')) return;
        var id = target.getAttribute('data-note');
        state.answers[id] = state.answers[id] || { answer: '' };
        state.answers[id].note = target.value;
        scheduleDraft();
    });
    $('questionSearch').addEventListener('input', renderQuestions);
    $('questionFilter').addEventListener('change', renderQuestions);
    $('expandAll').addEventListener('click', function () { $('questionList').querySelectorAll('details').forEach(function (item) { item.open = true; }); });
    $('collapseAll').addEventListener('click', function () { $('questionList').querySelectorAll('details').forEach(function (item) { item.open = false; }); });
    $('takeStartPhoto').addEventListener('click', function () { $('startPhotoInput').click(); });
    $('startPhotoInput').addEventListener('change', function () {
        uploadPhoto(this.files[0]);
        this.value = '';
    });
    $('removeStartPhoto').addEventListener('click', function () {
        state.startEvidence.photo = null;
        renderStartEvidence();
        persistDraft(false);
    });
    $('locateStart').addEventListener('click', locate);
    $('closeDetail').addEventListener('click', function () { $('detailDialog').close(); });
    $('detailDialog').addEventListener('click', function (event) { if (event.target === $('detailDialog')) $('detailDialog').close(); });
    $('exportDetail').addEventListener('click', exportDetail);
    $('generateNotice').addEventListener('click', function () { generateNotice().catch(function (error) { App.toast(error.message || '告知单生成失败', 'error'); }); });
    $('shareNotice').addEventListener('click', shareNotice);
    $('printDetail').addEventListener('click', function () { window.print(); });
    window.addEventListener('beforeunload', function () { if (state.category && !state.editingId) persistDraft(false); });

    init();
})();
