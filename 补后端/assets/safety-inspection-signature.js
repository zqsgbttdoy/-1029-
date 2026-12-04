/* 安责险检查人/客户共用的全屏手写签字与告知单下载、系统分享。 */
(function (global) {
    'use strict';
    var dialog, canvas, context, strokes, activeStroke, drawing = false, busy = false, mode = 'inspector', resolveOpen;
    var $ = function (id) { return document.getElementById(id); };
    var esc = function (value) { return App.escape(value == null ? '' : String(value)); };

    function resize() {
        if (!dialog || !dialog.open) return;
        var rect = canvas.getBoundingClientRect();
        var ratio = Math.min(global.devicePixelRatio || 1, 2);
        canvas.width = Math.max(1, Math.round(rect.width * ratio));
        canvas.height = Math.max(1, Math.round(rect.height * ratio));
        redraw();
    }

    function redraw() {
        context.fillStyle = '#fff';
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.strokeStyle = '#111827';
        context.lineWidth = Math.max(2, canvas.width / 420);
        context.lineCap = 'round';
        context.lineJoin = 'round';
        strokes.forEach(function (stroke) {
            if (!stroke.length) return;
            context.beginPath();
            stroke.forEach(function (point, index) {
                var x = point.x * canvas.width, y = point.y * canvas.height;
                if (index) context.lineTo(x, y); else context.moveTo(x, y);
            });
            context.stroke();
        });
        $('signatureCanvas').parentNode.querySelector('.signature-placeholder').hidden = strokes.length > 0;
    }

    function position(event) {
        var rect = canvas.getBoundingClientRect();
        return {
            x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
            y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height))
        };
    }

    function start(event) {
        if (busy) return;
        event.preventDefault();
        activeStroke = [];
        strokes.push(activeStroke);
        activeStroke.push(position(event));
        drawing = true;
        try { canvas.setPointerCapture(event.pointerId); } catch (error) { /* 旧浏览器忽略 */ }
        redraw();
    }

    function move(event) {
        if (!drawing || busy) return;
        event.preventDefault();
        activeStroke.push(position(event));
        redraw();
    }

    function end(event) {
        if (!drawing) return;
        drawing = false;
        activeStroke = null;
        try { canvas.releasePointerCapture(event.pointerId); } catch (error) { /* 指针可能已释放 */ }
    }

    function open(type, customerName) {
        if (busy) return Promise.resolve(null);
        mode = type;
        strokes = [];
        activeStroke = null;
        drawing = false;
        $('signatureTitle').textContent = type === 'customer' ? '客户签字确认' : '检查人签字确认';
        $('signatureDescription').textContent = type === 'customer'
            ? '请客户核对告知单内容，填写企业/项目名称并手写签字。'
            : '请核对巡检内容后，在下方空白区域手写签字。';
        $('customerNameField').hidden = type !== 'customer';
        $('signatureCustomerName').value = type === 'customer' ? (customerName || '') : '';
        $('signatureCustomerName').required = type === 'customer';
        $('signatureStatus').textContent = '';
        $('confirmSignature').disabled = false;
        $('clearSignature').disabled = false;
        $('closeSignature').disabled = false;
        dialog.showModal();
        document.body.classList.add('signature-open');
        resize();
        return new Promise(function (resolve) { resolveOpen = resolve; });
    }

    function close(result) {
        if (!dialog.open) return;
        dialog.close();
        document.body.classList.remove('signature-open');
        busy = false;
        drawing = false;
        var resolve = resolveOpen;
        resolveOpen = null;
        if (resolve) resolve(result);
    }

    function capture() {
        return new Promise(function (resolve, reject) {
            canvas.toBlob(function (blob) {
                if (!blob) { reject(new Error('签字图片生成失败')); return; }
                resolve(blob);
            }, 'image/png');
        });
    }

    async function confirm() {
        if (busy) return;
        var hasInk = strokes.some(function (stroke) { return stroke.length > 1; });
        if (!hasInk) { $('signatureStatus').textContent = '请先手写签字'; return; }
        var customerName = $('signatureCustomerName').value.trim();
        if (mode === 'customer' && !customerName) {
            $('signatureStatus').textContent = '请填写企业/项目名称';
            $('signatureCustomerName').focus();
            return;
        }
        busy = true;
        $('confirmSignature').disabled = true;
        $('clearSignature').disabled = true;
        $('closeSignature').disabled = true;
        $('signatureStatus').textContent = '正在保存签字…';
        try {
            var blob = await capture();
            var file = new File([blob], (mode === 'customer' ? '客户签字-' : '检查人签字-') + Date.now() + '.png', { type: 'image/png' });
            var uploaded = await App.uploadFile(file);
            var signature = { url: uploaded.url, name: uploaded.name || file.name, size: uploaded.size == null ? file.size : uploaded.size };
            close(mode === 'customer' ? { customerName: customerName, signature: signature } : signature);
        } catch (error) {
            busy = false;
            $('signatureStatus').textContent = error.message || '签字保存失败，请重试';
            $('confirmSignature').disabled = false;
            $('clearSignature').disabled = false;
            $('closeSignature').disabled = false;
        }
    }

    async function downloadNotice(record) {
        await App.downloadFile('/safety-inspections/' + record.id + '/service-notice', record.title + '-安责险服务告知单.docx');
        App.toast('服务告知单已生成并下载', 'success');
    }

    async function shareNotice(record) {
        var headers = { Authorization: 'Bearer ' + App.getToken() };
        var response = await fetch(App.API_PREFIX + '/safety-inspections/' + record.id + '/service-notice',
            { headers: headers, cache: 'no-store' });
        if (!response.ok) {
            var error = await response.json().catch(function () { return null; });
            throw new Error((error && error.message) || '告知单生成失败');
        }
        var blob = await response.blob();
        var file = new File([blob], record.title + '-安责险服务告知单.docx', {
            type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        });
        if (navigator.canShare && navigator.canShare({ files: [file] }) && navigator.share) {
            await navigator.share({ title: '安责险服务告知单', files: [file] });
            App.toast('已打开系统分享，可选择微信发送', 'success');
            return;
        }
        var url = URL.createObjectURL(blob);
        var link = document.createElement('a');
        link.href = url;
        link.download = file.name;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 30000);
        App.toast('当前浏览器不支持直接分享，已下载告知单，请用微信文件发送', 'warning');
    }

    function init() {
        dialog = $('signatureDialog');
        canvas = $('signatureCanvas');
        context = canvas.getContext('2d');
        canvas.addEventListener('pointerdown', start);
        canvas.addEventListener('pointermove', move);
        canvas.addEventListener('pointerup', end);
        canvas.addEventListener('pointercancel', end);
        $('clearSignature').addEventListener('click', function () {
            if (busy) return;
            strokes = [];
            redraw();
            $('signatureStatus').textContent = '';
        });
        $('confirmSignature').addEventListener('click', confirm);
        $('closeSignature').addEventListener('click', function () { if (!busy) close(null); });
        dialog.addEventListener('cancel', function (event) {
            event.preventDefault();
            if (!busy) close(null);
        });
        global.addEventListener('resize', resize);
        if (global.ResizeObserver) new global.ResizeObserver(resize).observe(canvas.parentNode);
    }

    global.App.SafetyInspectionSignature = {
        openInspector: function () { return open('inspector'); },
        openCustomer: function (record) { return open('customer', record.customerName || record.projectName); },
        downloadNotice: downloadNotice,
        shareNotice: shareNotice,
        esc: esc
    };
    init();
})(window);
