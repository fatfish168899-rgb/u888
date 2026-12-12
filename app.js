// 接口地址来自支付链接的 api 参数，必须是 https，且主机名为 payusdt8.com 或以 .payusdt8.com 结尾。
function resolveApiBaseUrl() {
    const params = new URLSearchParams(window.location.search);
    const customApi = params.get('api_base') || params.get('api') || '';
    if (!customApi.startsWith('https://')) {
        return '';
    }
    try {
        const u = new URL(customApi);
        const host = u.hostname.toLowerCase();
        if (u.protocol === 'https:' && (host === 'payusdt8.com' || host.endsWith('.payusdt8.com'))) {
            return u.origin;
        }
    } catch (e) {}
    return '';
}
const API_BASE_URL = resolveApiBaseUrl();

let orderData = null;
let expireAtMs = 0;
let countdownTimer = null;
let statusTimer = null;
let qrcode = null;
let autoCloseStarted = false;
let isFetching = false;

function copyToClipboard(text, tipId, isMainAmount = false) {
    const onCopied = () => {
        const tip = document.getElementById(tipId);
        if (!tip) return;

        tip.classList.add('show');
        if (isMainAmount) {
            const box = document.getElementById('amount_copy_box');
            const icon = document.getElementById('copy_icon_box');
            box.style.background = "#dcfce7";
            box.style.borderColor = "#86efac";
            icon.innerHTML = '<i class="fa-solid fa-circle-check text-success"></i>';
            setTimeout(() => {
                box.style.background = "#fffbeb";
                box.style.borderColor = "#fbbf24";
                icon.innerHTML = '<i class="fa-regular fa-copy"></i> <span data-i18n="click_to_copy">' + (languages[currentLang]['click_to_copy'] || languages[currentLang]['copied']) + '</span>';
            }, 1500);
        }
        setTimeout(() => tip.classList.remove('show'), 1500);
    };
    const fallbackCopy = () => {
        try {
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.setAttribute('readonly', '');
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            const ok = document.execCommand('copy');
            document.body.removeChild(ta);
            if (ok) onCopied();
        } catch (e) {}
    };
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(text).then(onCopied).catch(fallbackCopy);
    } else {
        fallbackCopy();
    }
}

function renderStatusBox() {
    const container = document.getElementById('status-container');
    if (!container || !orderData) return;
    const L = languages[currentLang];

    if (orderData.is_paid) {
        container.innerHTML = `
            <div class="status-badge bg-success-subtle text-success border border-success-subtle">
                <i class="fa-solid fa-circle-check me-1"></i> <span data-i18n="status_paid">${L['status_paid']}</span>
            </div>`;
    } else if (orderData.is_expired) {
        container.innerHTML = `
            <div class="status-badge bg-danger-subtle text-danger border border-danger-subtle">
                <i class="fa-solid fa-clock me-1"></i> <span data-i18n="status_expired">${L['status_expired']}</span>
            </div>`;
    } else {
        container.innerHTML = `
            <div class="status-badge bg-primary-subtle text-primary border border-primary-subtle">
                <i class="fa-solid fa-shield-halved me-1"></i> <span data-i18n="status_pending">${L['status_pending']}</span>
            </div>`;
    }
}

function handleAutoClose() {
    if (autoCloseStarted) return;
    autoCloseStarted = true;
    let seconds = 5;
    const overlayText = document.getElementById('close_countdown');
    overlayText.style.display = 'block';

    const closeTimer = setInterval(function () {
        const tpl = languages[currentLang]['close_timer'] || '%s seconds';
        overlayText.innerText = tpl.replace('%s', seconds);
        if (seconds <= 0) {
            clearInterval(closeTimer);
            if (orderData.return_url && /^https?:\/\//i.test(orderData.return_url)) {
                window.location.href = orderData.return_url;
            } else {
                window.close();
            }
        }
        seconds--;
    }, 1000);
}

function updateStateUI() {
    renderStatusBox();

    if (orderData.is_paid || orderData.is_expired) {
        document.getElementById('qr-overlay').style.display = 'flex';
        document.getElementById('warning-box').style.display = 'none';

        const icon = document.getElementById('overlay-icon');
        const text = document.getElementById('overlay-text');

        if (orderData.is_paid) {
            icon.className = 'fa-solid fa-circle-check text-success fs-2 mb-1';
            text.className = 'fw-bold text-success';
            text.setAttribute('data-i18n', 'confirmed');
            text.innerText = languages[currentLang]['confirmed'];
            handleAutoClose();
        } else {
            icon.className = 'fa-solid fa-circle-xmark text-danger fs-2 mb-1';
            text.className = 'fw-bold text-danger';
            text.setAttribute('data-i18n', 'reorder');
            text.innerText = languages[currentLang]['reorder'];
        }

        // Stop timers
        if (countdownTimer) {
            clearInterval(countdownTimer);
            countdownTimer = null;
        }
        if (statusTimer) {
            clearTimeout(statusTimer);
            statusTimer = null;
        }
    }
}

function scheduleNextPoll() {
    if (statusTimer) {
        clearTimeout(statusTimer);
        statusTimer = null;
    }
    if (orderData && !orderData.is_paid && !orderData.is_expired) {
        statusTimer = setTimeout(fetchOrderData, 3000);
    }
}

function renderUI() {
    // Hide loading, show main
    document.getElementById('loading-overlay').style.display = 'none';
    document.getElementById('main-content').style.display = 'block';

    // Set basic info
    document.getElementById('bottom_order_id').innerText = orderData.order_no;
    document.getElementById('real_amount_text').innerText = orderData.real_amount;

    // Handle Fiat Display
    if (orderData.fiat_amount && parseFloat(orderData.fiat_amount) > 0 && orderData.fiat_currency && orderData.fiat_currency !== 'USD') {
        document.getElementById('fiat_amount_text').innerText = orderData.fiat_amount + ' ' + orderData.fiat_currency;
        document.getElementById('fiat_display_container').classList.remove('d-none');
    } else {
        document.getElementById('fiat_display_container').classList.add('d-none');
    }
    document.getElementById('address_text').innerText = orderData.pay_address;

    // Set network badge
    const badge = document.getElementById('network-badge');
    badge.innerText = `[${orderData.network}-USDT]`;
    badge.className = `network-badge ${orderData.network === 'ERC20' ? 'network-erc' : 'network-trc'}`;

    // Generate QR
    if (!qrcode && typeof QRCode !== 'undefined') {
        try {
            qrcode = new QRCode(document.getElementById("qrcode_box"), {
                text: orderData.pay_address,
                width: 120,
                height: 120,
                colorDark: "#1e293b",
                colorLight: "#ffffff",
                correctLevel: 0
            });
        } catch (e) {
            console.error('QRCode render failed:', e);
        }
    }

    // Attach click events
    document.getElementById('address_box').onclick = () => copyToClipboard(orderData.pay_address, 'copy_tip');
    document.getElementById('amount_copy_box').onclick = () => copyToClipboard(orderData.real_amount, 'amount_copy_tip', true);

    updateStateUI();

    // Setup countdown if pending
    if (!orderData.is_paid && !orderData.is_expired) {
        expireAtMs = Date.now() + Math.max(0, Number(orderData.remains) || 0) * 1000;
        const renderTick = () => {
            const remains = Math.max(0, Math.floor((expireAtMs - Date.now()) / 1000));
            if (remains <= 0) {
                if (countdownTimer) {
                    clearInterval(countdownTimer);
                    countdownTimer = null;
                }
                document.getElementById('countdown').innerText = `${languages[currentLang]['timer']} 00:00`;
                fetchOrderData();
                return;
            }
            const m = Math.floor(remains / 60);
            const s = remains % 60;
            const timeStr = (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
            document.getElementById('countdown').innerText = `${languages[currentLang]['timer']} ${timeStr}`;
        };
        renderTick();
        if (countdownTimer) clearInterval(countdownTimer);
        countdownTimer = setInterval(renderTick, 1000);

        // Setup serial polling (prevents overlapping in-flight fetches)
        scheduleNextPoll();
    }
}

async function fetchOrderData() {
    if (isFetching) return;
    const urlParams = new URLSearchParams(window.location.search);
    const orderNo = urlParams.get('order_no');
    const token = urlParams.get('token') || '';

    if (!orderNo) {
        document.getElementById('loading-text').innerText = 'Error: Invalid Order (Missing order_no)';
        return;
    }

    if (!API_BASE_URL) {
        document.getElementById('loading-text').innerText = 'Error: Invalid API address';
        return;
    }

    isFetching = true;
    try {
        const tokenParam = token ? `&token=${encodeURIComponent(token)}` : '';
        const res = await fetch(`${API_BASE_URL}/api_checkout.php?order_no=${encodeURIComponent(orderNo)}${tokenParam}`);
        if (!res.ok) {
            throw new Error(`HTTP ${res.status}`);
        }
        const result = await res.json();

        if (result.code === 200) {
            const wasPending = orderData && !orderData.is_paid && !orderData.is_expired;
            orderData = result.data;

            if (wasPending && (orderData.is_paid || orderData.is_expired)) {
                // Status changed, update UI immediately
                updateStateUI();
            } else if (wasPending) {
                expireAtMs = Date.now() + Math.max(0, Number(orderData.remains) || 0) * 1000;
            } else if (!wasPending) {
                // First load
                renderUI();
            }
        } else {
            if (!orderData) {
                const spinner = document.querySelector('#loading-overlay .spinner-border');
                if (spinner) spinner.style.display = 'none';
                document.getElementById('loading-text').innerText = `Error: ${result.msg}`;
            }
        }
    } catch (err) {
        console.error("API Fetch Error:", err);
        if (!orderData) {
            const spinner = document.querySelector('#loading-overlay .spinner-border');
            if (spinner) spinner.style.display = 'none';
            document.getElementById('loading-text').innerText = 'Network Error. Retrying...';
            setTimeout(() => {
                if (!orderData) {
                    if (spinner) spinner.style.display = '';
                    fetchOrderData();
                }
            }, 3000);
        }
    } finally {
        isFetching = false;
        scheduleNextPoll();
    }
}

// Initialize
document.addEventListener('DOMContentLoaded', () => {
    detectLanguage();
    updateUITexts();
    fetchOrderData();
});
