// 安责险必填现场照片、选填定位、隐患照片、暂存与 Excel 导出前端交互验收（隔离 DOM 桩，不写正式服务）。
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const assert = require('assert');

const ids = ['categoryList', 'filterCategory', 'filterProject', 'projectId', 'recordCount', 'recordRows', 'pageSummary',
    'prevPage', 'nextPage', 'title', 'inspectionTime', 'location', 'inspector', 'remark', 'questionSearch', 'questionFilter',
    'homeView', 'formView', 'formTitle', 'formDescription', 'categoryName', 'questionTotal', 'questionList', 'noQuestion',
    'answerProgress', 'submitProgress', 'progressBar', 'submitInspection', 'startPhotoPreview', 'removeStartPhoto',
    'startPhotoInput', 'startPhotoStatus', 'locationStatus', 'locateStart', 'locationDetail', 'takeStartPhoto', 'backHome',
    'cancelForm', 'saveDraft', 'inspectionForm', 'newInspection', 'recordFilters', 'resetFilters', 'filterKeyword',
    'filterMine', 'pageSize', 'expandAll', 'collapseAll', 'detailDialog', 'detailTitle', 'detailBody', 'closeDetail',
    'exportDetail', 'printDetail', 'generateNotice', 'shareNotice'];
class Element {
    constructor(id = '') {
        this.id = id; this.value = ''; this.hidden = false; this.disabled = false; this.open = false;
        this.innerHTML = ''; this.textContent = ''; this.style = {}; this.dataset = {}; this.handlers = {};
        this.classList = { toggle() {}, add() {}, remove() {} };
        this.files = []; this.checked = false; this.photoInserted = false;
    }
    addEventListener(name, handler) { (this.handlers[name] ||= []).push(handler); }
    async trigger(name, target = this) { for (const handler of this.handlers[name] || []) await handler.call(this, { target, preventDefault() {} }); }
    reportValidity() { return true; }
    focus() {}
    scrollIntoView() {}
    click() { return this.trigger('click'); }
    showModal() { this.open = true; }
    close() { this.open = false; }
    querySelector(selector) {
        if (selector === '.category-card') return { getAttribute: () => 'building' };
        if (selector.startsWith('[data-question-photo-input=')) return questionPhotoInput;
        if (selector === '.question-photo') return this.photoInserted ? {} : null;
        if (selector === 'input[type=radio]') return {};
        return null;
    }
    querySelectorAll() { return []; }
    insertAdjacentHTML(_position, html) { this.innerHTML += html; if (html.includes('question-photo')) this.photoInserted = true; }
    remove() {}
}
const elements = Object.fromEntries(ids.map(id => [id, new Element(id)]));
const questionPhotoInput = new Element('questionPhotoInput');
questionPhotoInput.files = [{ name: 'proof.jpg', type: 'image/jpeg', size: 100 }];
const article = new Element('article');
const toasts = [], posts = [], downloads = [], shares = [];
const storage = new Map();
const category = {
    code: 'building', name: '房屋建筑', description: '测试分类',
    options: [{ value: 'hazard', label: '存在隐患' }, { value: 'safe', label: '未发现隐患' }],
    questions: [
        { id: 'q1', serial: 1, major: '大类', minor: '小类', content: '检查一', basis: '依据', riskLevel: '重大' },
        { id: 'q2', serial: 2, major: '大类', minor: '小类', content: '检查二', basis: '', riskLevel: '一般' }
    ]
};
const radio = new Element('radio');
radio.value = 'hazard';
radio.matches = selector => selector.includes('type=radio');
radio.getAttribute = name => name === 'data-question' ? 'q1' : '';
radio.closest = selector => selector === '.question' ? article : null;
const App = {
    requireAuth: () => true, initTopbar: async () => {}, getUser: () => ({ userId: 1, userName: '测试人' }),
    escape: value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    apiGetPage: async () => ({ list: [{ id: 10, name: '安责险项目', category: '安责险' }], total: 1 }),
    apiFetch: async (url, options = {}) => {
        if (url === '/safety-inspections/templates') return [category];
        if (url.startsWith('/safety-inspections/templates/')) return category;
        if (url.startsWith('/safety-inspections?')) return { list: [], total: 0 };
        if (url === '/safety-inspections' && options.method === 'POST') {
            const payload = JSON.parse(options.body); posts.push(payload);
            return { id: 99, title: payload.title, projectName: '安责险项目', categoryName: '房屋建筑', inspectionTime: payload.inspectionTime,
                location: payload.location, inspector: payload.inspector, creatorName: '测试人', createTime: payload.inspectionTime,
                totalCount: 2, hazardCount: 1, majorCount: 1, naCount: 0, startPhotoUrl: payload.startEvidence.photo.url,
                startPhotoName: payload.startEvidence.photo.name, inspectorSignedAt: payload.inspectionTime,
                inspectorSignatureUrl: payload.inspectorSignature.url, customerName: '验收企业', customerSignedAt: payload.inspectionTime,
                customerSignatureUrl: '/api/uploads/20261202/customer.png', latitude: 39.9, longitude: 116.4, locationAccuracy: 10,
                answersJson: JSON.stringify(payload.answers.map((a, index) => ({ ...a, serial: index + 1, major: '大类', minor: '小类',
                    content: category.questions[index].content, basis: '', answerLabel: a.answer === 'hazard' ? '存在隐患' : '未发现隐患', hazard: a.answer === 'hazard', riskLevel: '一般' }))) };
        }
        if (url === '/safety-inspections/99') return { id: 99, title: '测试巡检', categoryName: '房屋建筑', projectName: '安责险项目',
            inspectorSignedAt: '2026-12-02T10:00:00', inspectorSignatureUrl: '/api/uploads/20261202/inspector.png',
            customerName: '验收企业', customerSignedAt: '2026-12-02T10:05:00', customerSignatureUrl: '/api/uploads/20261202/customer.png',
            inspector: '测试人', location: '现场', creatorName: '测试人', inspectionTime: '2026-12-02T10:00:00', createTime: '2026-12-02T10:00:00',
            totalCount: 2, hazardCount: 1, majorCount: 1, naCount: 0, answersJson: '[]' };
        if (url.endsWith('/customer-signature')) {
            const payload = JSON.parse(options.body); posts.push(payload);
            return { id: 99, title: '测试巡检', projectName: payload.customerName, inspector: '测试人',
                inspectorSignedAt: '2026-12-02T10:00:00', inspectorSignatureUrl: '/api/uploads/20261202/inspector.png',
                customerName: payload.customerName, customerSignedAt: payload.inspectionTime,
                customerSignatureUrl: payload.signature.url, totalCount: 2, hazardCount: 1, majorCount: 1, naCount: 0, answersJson: '[]' };
        }
        throw new Error('未模拟接口: ' + url);
    },
    uploadFile: async file => ({ url: '/api/uploads/20261202/' + file.name, name: file.name, size: file.size }),
    downloadFile: async url => { downloads.push(url); }, confirm: async () => true,
    SafetyInspectionSignature: {
        openInspector: async () => ({ url: '/api/uploads/20261202/inspector.png', name: '检查人签字.png', size: 100 }),
        openCustomer: async record => ({ customerName: '验收企业', signature: { url: '/api/uploads/20261202/customer.png', name: '客户签字.png', size: 100 } }),
        downloadNotice: async record => { downloads.push('/safety-inspections/' + record.id + '/service-notice'); },
        shareNotice: async record => { shares.push(record.id); }
    },
    toast: (message, type) => toasts.push({ message, type })
};
const context = {
    App, console, URLSearchParams, CSS: { escape: value => value }, navigator: { geolocation: {
        getCurrentPosition: success => success({ coords: { latitude: 39.9, longitude: 116.4, accuracy: 10 } })
    } },
    document: { getElementById: id => elements[id], addEventListener() {}, createElement: () => new Element(), body: new Element() },
    sessionStorage: { setItem: (key, value) => storage.set(key, value), getItem: key => storage.get(key) || null, removeItem: key => storage.delete(key) },
    window: { addEventListener() {}, scrollTo() {}, print() {} }, setTimeout, clearTimeout, Blob, URL
};
const source = fs.readFileSync(path.join(__dirname, '..', '..', '补后端', 'assets', 'safety-inspection.js'), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));
async function main() {
    vm.runInNewContext(source, context);
    await tick(); await tick();
    assert.strictEqual(elements.categoryList.innerHTML.includes('房屋建筑'), true);
    await elements.categoryList.trigger('click', { closest: () => ({ getAttribute: () => 'building' }) });
    await tick(); await tick();
    assert.strictEqual(elements.formView.hidden, false);
    await elements.submitInspection.click();
    assert(toasts.some(item => item.message.includes('开始现场照片')), '未拍摄现场照片必须阻止提交');
    assert.strictEqual(posts.length, 0);

    elements.title.value = '测试巡检'; elements.projectId.value = '10'; elements.inspectionTime.value = '2026-12-02T10:00';
    elements.location.value = '现场'; elements.inspector.value = '测试人';
    elements.startPhotoInput.files = [{ name: 'start.jpg', type: 'image/jpeg', size: 100 }];
    await elements.startPhotoInput.trigger('change'); await tick();
    assert(elements.startPhotoPreview.innerHTML.includes('start.jpg'));
    // 定位为选填：未获取定位时也必须允许提交。
    assert(elements.locationStatus.textContent.includes('选填'));
    article.photoInserted = false;
    await elements.questionList.trigger('change', radio);
    assert.strictEqual(article.photoInserted, true, '隐患题应显示照片入口');
    questionPhotoInput.files = [{ name: 'proof.jpg', type: 'image/jpeg', size: 100 }];
    questionPhotoInput.getAttribute = () => 'q1';
    questionPhotoInput.closest = () => questionPhotoInput;
    await elements.questionList.trigger('change', questionPhotoInput); await tick(); await tick();
    assert(storage.size > 0 && [...storage.values()].some(value => value.includes('proof.jpg')), '照片应进入浏览器暂存');

    // 第二题保持未作答，验证选填题目可随问卷一起提交。
    assert(elements.answerProgress.textContent.includes('未答 1 项'), '未作答应单独统计且不阻止提交');
    elements.submitInspection.click(); await tick(); await tick(); await tick();
    assert.strictEqual(posts.length, 1);
    assert.strictEqual(posts[0].startEvidence.photo.name, 'start.jpg');
    assert.strictEqual(posts[0].startEvidence.latitude, null);
    assert.strictEqual(posts[0].startEvidence.longitude, null);
    assert.strictEqual(posts[0].answers[0].photo.name, 'proof.jpg');
    assert.strictEqual(posts[0].inspectorSignature.name, '检查人签字.png');
    assert.strictEqual(posts[0].answers[1].answer, '');
    assert.strictEqual(posts[0].answers[1].photo, null);
    elements.exportDetail.click(); await tick();
    assert.deepStrictEqual(downloads, ['/safety-inspections/99/export']);
    assert(elements.detailBody.innerHTML.includes('验收企业'), '详情应显示客户签字信息');
    await elements.generateNotice.click(); await tick();
    await elements.shareNotice.click(); await tick();
    assert.deepStrictEqual(downloads, ['/safety-inspections/99/export', '/safety-inspections/99/service-notice']);
    assert.deepStrictEqual(shares, [99]);
    console.log('PASS 安责险前端闭环：现场照片、选填定位、隐患照片、暂存、检查人签字提交、Excel/告知单下载与微信分享请求');
}
main().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
