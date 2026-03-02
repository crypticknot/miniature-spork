/* ══════════════════════════════════════════════════════════════
   Deka Room — Rebuilt app.js
   Fixes: variable declarations, WS reconnect, save debouncing,
          fetch error handling, theme toggle, mobile touch
   ══════════════════════════════════════════════════════════════ */

"use strict";

// ── DOM refs ──
const calendar = document.getElementById("calendar");
const dateToggle = document.getElementById("dateToggle");
const scheduleBody = document.getElementById("scheduleBody");
const popup = document.getElementById("popup");
const displayClientName = document.getElementById("displayClientName");
const displayZonesText = document.getElementById("displayZonesText");
const manualDuration = document.getElementById("manualDuration");
const manualPrice = document.getElementById("manualPrice");
const appointmentComment = document.getElementById("appointmentComment");
const sendSmsCheck = document.getElementById("sendSmsCheck");
const themeBtn = document.getElementById("themeBtn");

// ── State ──
let db = {}, locks = {}, clients = [], activeKey = null, selectedDate = null, selectedYear = null, selectedClient = null;
let currentUserData = null, userCanEditPast = false, userCanSeePhone = false, userCanSeeHistory = false, userCanSeeTotals = false, isAdmin = false;
let originalPrice = 0;
let staffList = [];
let allStaffList = [];
let scheduleConfig = {};
let isSaving = false; // debounce flag

const daysGeo = ["კვირა","ორშაბათი","სამშაბათი","ოთხშაბათი","ხუთშაბათი","პარასკევი","შაბათი"];
const daysOrder = ["ორშაბათი","სამშაბათი","ოთხშაბათი","ხუთშაბათი","პარასკევი","შაბათი","კვირა"];
const months = ["January","February","March","April","May","June","July","August","September","October","November","December"];
const monthsGeo = ["იანვარი","თებერვალი","მარტი","აპრილი","მაისი","ივნისი","ივლისი","აგვისტო","სექტემბერი","ოქტომბერი","ნოემბერი","დეკემბერი"];

function geoDate(dateStr) {
    return dateStr.replace(/January|February|March|April|May|June|July|August|September|October|November|December/g, m => monthsGeo[months.indexOf(m)]);
}

// ── Theme ──
if (localStorage.getItem('theme') === 'dark') {
    document.body.classList.add('dark-mode');
    if (themeBtn) themeBtn.textContent = "☀️";
} else {
    if (themeBtn) themeBtn.textContent = "🌙";
}

if (themeBtn) {
    themeBtn.onclick = () => {
        document.body.classList.toggle('dark-mode');
        const isDark = document.body.classList.contains('dark-mode');
        themeBtn.textContent = isDark ? "☀️" : "🌙";
        localStorage.setItem('theme', isDark ? 'dark' : 'light');
    };
}

// ── Date init ──
const now = new Date();
selectedYear = now.getFullYear();
selectedDate = now.getDate() + " " + months[now.getMonth()];
dateToggle.textContent = geoDate(selectedDate) + " " + selectedYear + " ▼";

// ── Connection status indicator ──
const wsStatusEl = document.createElement('div');
wsStatusEl.className = 'ws-status connected';
wsStatusEl.textContent = '';
document.body.appendChild(wsStatusEl);

function showConnectionStatus(connected) {
    if (connected) {
        wsStatusEl.textContent = 'დაკავშირებულია';
        wsStatusEl.className = 'ws-status connected';
        setTimeout(() => { wsStatusEl.style.opacity = '0'; }, 1500);
    } else {
        wsStatusEl.textContent = 'კავშირი გაწყვეტილია...';
        wsStatusEl.className = 'ws-status disconnected';
        wsStatusEl.style.opacity = '1';
    }
}

// ── Popup management ──
function closePopup() {
    popup.style.display = "none";
    document.getElementById('mainAppointmentBox').style.display = 'flex';
    document.querySelectorAll('.sub-window').forEach(w => w.style.display = 'none');
    if (activeKey && ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "unlock", key: activeKey }));
    }
    activeKey = null;
}

window.closeSubWindow = (id) => {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
};

// ── Safe fetch wrapper ──
async function safeFetch(url, options) {
    try {
        const res = await fetch(url, options);
        if (res.status === 401) {
            window.location.href = '/login.html';
            return null;
        }
        return res;
    } catch (e) {
        console.error('Fetch error:', url, e);
        return null;
    }
}

// ── User & staff loading ──
async function fetchUser() {
    const res = await safeFetch('/me');
    if (res && res.ok) {
        const data = await res.json();
        currentUserData = data;
        userCanEditPast = data.canEditPast;
        userCanSeePhone = data.canSeePhone;
        userCanSeeHistory = data.canSeeHistory;
        userCanSeeTotals = data.canSeeTotals;
        isAdmin = data.isAdmin;

        const pfpUrl = data.avatar || `https://ui-avatars.com/api/?background=4f7cff&color=fff&name=${encodeURIComponent(data.fullName)}`;
        document.getElementById('topNavPfp').src = pfpUrl;
        document.getElementById('topNavName').textContent = data.fullName;

        if (isAdmin) {
            document.getElementById('adminParamsBtn').style.display = 'flex';
            document.getElementById('adminScheduleBtn').style.display = 'flex';
            renderAdminTable(data.allUsers);
        }
        render();
    }
}

async function fetchStaff() {
    const res = await safeFetch('/staff');
    if (res && res.ok) staffList = await res.json();
    const allRes = await safeFetch('/staff?all=1');
    if (allRes && allRes.ok) allStaffList = await allRes.json();
    const sRes = await safeFetch('/schedule-config');
    if (sRes && sRes.ok) scheduleConfig = await sRes.json();
    renderStaffHeaders();
    render();
    updateDailyTotal();
}

function getCurrentDayName() {
    const parts = selectedDate.split(' ');
    const dateObj = new Date(selectedYear, months.indexOf(parts[1]), parseInt(parts[0]));
    return daysGeo[dateObj.getDay()];
}

function getTodayStaff() {
    const dayName = getCurrentDayName();
    const daySchedule = scheduleConfig[dayName];
    if (!daySchedule || daySchedule.length === 0) return staffList.map(s => ({ ...s, from: '09:00', to: '21:00' }));
    return daySchedule.map(slot => {
        const staff = allStaffList.find(s => s.email === slot.email) || staffList.find(s => s.email === slot.email);
        if (!staff) return null;
        return { ...staff, from: slot.from, to: slot.to };
    }).filter(Boolean);
}

function renderStaffHeaders() {
    const todayStaff = getTodayStaff();
    const thead = document.getElementById('scheduleHead');
    const tr = thead.querySelector('tr');
    while (tr.children.length > 1) tr.removeChild(tr.lastChild);
    const canSeeAll = isAdmin || userCanSeeTotals;
    todayStaff.forEach((s, idx) => {
        const th = document.createElement('th');
        const avatarUrl = s.avatar || `https://ui-avatars.com/api/?background=4f7cff&color=fff&size=72&name=${encodeURIComponent(s.fullName)}`;
        const hoursText = s.from && s.to ? `${s.from} - ${s.to}` : '';
        const isOwnColumn = currentUserData && s.email === currentUserData.email;
        const showTotal = canSeeAll || isOwnColumn;
        th.innerHTML = `<div class="staff-header">
            <img src="${avatarUrl}" alt="${s.fullName}">
            <span>${s.fullName}</span>
            ${hoursText ? `<span style="font-size:9px;color:#4f7cff;font-weight:600;letter-spacing:0;">${hoursText}</span>` : ''}
            ${showTotal ? `<span class="staff-total" id="staffTotal${idx}" style="font-size:11px;color:#27ae60;font-weight:800;letter-spacing:0;margin-top:2px;">0₾</span>` : ''}
        </div>`;
        tr.appendChild(th);
    });
}

function updateDailyTotal() {
    const totalEl = document.getElementById('dailyTotal');
    const todayStaff = getTodayStaff();
    const canSeeAll = isAdmin || userCanSeeTotals;
    let total = 0;
    const staffTotals = new Array(todayStaff.length).fill(0);
    for (const key in db) {
        if (!key.startsWith(selectedYear + '|' + selectedDate + '|')) continue;
        const appt = db[key];
        if (appt && appt.appointmentStatus === 'dasrulebuli' && appt.status !== 'cancelled') {
            const price = parseFloat(appt.price) || 0;
            total += price;
            const colIdx = parseInt(key.split('|')[3]);
            if (colIdx >= 0 && colIdx < staffTotals.length) staffTotals[colIdx] += price;
        }
    }
    if (canSeeAll) {
        totalEl.style.display = 'inline';
        totalEl.textContent = `ჯამი: ${total}₾`;
    } else {
        totalEl.style.display = 'none';
    }
    staffTotals.forEach((st, idx) => {
        const el = document.getElementById('staffTotal' + idx);
        if (el) el.textContent = st + '₾';
    });
}

// ── Init ──
fetchUser();
fetchStaff();

// ── Profile info popup ──
document.getElementById('profileTrigger').onclick = () => {
    const data = currentUserData;
    if (!data) return;
    document.getElementById('largePfp').src = data.avatar || `https://ui-avatars.com/api/?size=128&background=4f7cff&color=fff&name=${encodeURIComponent(data.fullName)}`;
    document.getElementById('infoFullName').textContent = data.fullName;
    document.getElementById('infoEmail').textContent = data.email;
    document.getElementById('infoRole').textContent = data.isAdmin ? "ადმინისტრატორი" : "თანამშრომელი";
    document.getElementById('infoAccess').textContent = [
        data.canEditPast ? "ადმინისტრატორი" : "",
        data.canSeePhone ? "" : ""
    ].filter(Boolean).join(", ") || "სტანდარტული";

    document.getElementById('mainAppointmentBox').style.display = 'none';
    document.getElementById('profileInfoWindow').style.display = 'block';
    popup.style.display = 'flex';
};

// ── Admin settings ──
function renderAdminTable(users) {
    const tbody = document.getElementById('usersSettingsTable');
    tbody.innerHTML = "";
    users.forEach(u => {
        if (u.fullName === currentUserData.fullName) return;
        const tr = document.createElement('tr');
        tr.style.borderBottom = "1px solid var(--border)";
        tr.innerHTML = `
            <td style="padding: 12px; white-space:nowrap;">${u.fullName}</td>
            <td style="text-align: center;"><input type="checkbox" ${u.canEditPast ? 'checked' : ''} onchange="updatePerm('${u.email}', 'canEditPast', this.checked)"></td>
            <td style="text-align: center;"><input type="checkbox" ${u.canSeePhone ? 'checked' : ''} onchange="updatePerm('${u.email}', 'canSeePhone', this.checked)"></td>
            <td style="text-align: center;"><input type="checkbox" ${u.canSeeHistory ? 'checked' : ''} onchange="updatePerm('${u.email}', 'canSeeHistory', this.checked)"></td>
            <td style="text-align: center;"><input type="checkbox" ${u.canSeeTotals ? 'checked' : ''} onchange="updatePerm('${u.email}', 'canSeeTotals', this.checked)"></td>
            <td style="text-align: center;"><button onclick="deleteUser('${u.email}')" style="background:#ff4d4d;color:white;border:none;border-radius:6px;padding:6px 12px;cursor:pointer;font-size:11px;font-weight:bold;min-height:32px;">X</button></td>
        `;
        tbody.appendChild(tr);
    });
}

window.deleteUser = async (email) => {
    if (!confirm("ნამდვილად გსურთ ამ მომხმარებლის წაშლა?")) return;
    await safeFetch('/delete-user', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ targetEmail: email }) });
    const res = await safeFetch('/me');
    if (res && res.ok) {
        const data = await res.json();
        currentUserData = data;
        renderAdminTable(data.allUsers);
        fetchStaff();
    }
};

window.updatePerm = async (email, field, value) => {
    await safeFetch('/update-permissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetEmail: email, field, value })
    });
};

document.getElementById('adminParamsBtn').onclick = () => {
    document.getElementById('mainAppointmentBox').style.display = 'none';
    document.getElementById('settingsWindow').style.display = 'block';
    popup.style.display = 'flex';
};

document.getElementById('adminScheduleBtn').onclick = () => {
    document.getElementById('mainAppointmentBox').style.display = 'none';
    renderScheduleConfig();
    document.getElementById('scheduleWindow').style.display = 'block';
    popup.style.display = 'flex';
};

// ── Schedule config ──
function renderScheduleConfig() {
    const body = document.getElementById('scheduleConfigBody');
    body.innerHTML = '';
    daysOrder.forEach(day => {
        const daySlots = scheduleConfig[day] || [];
        const dayDiv = document.createElement('div');
        dayDiv.style.cssText = 'background:var(--input);padding:14px;border-radius:12px;border:1px solid var(--border);';
        dayDiv.innerHTML = `<div style="font-weight:800;font-size:12px;color:#4f7cff;text-transform:uppercase;letter-spacing:1.5px;margin-bottom:10px;">${day}</div>`;
        const slotsContainer = document.createElement('div');
        slotsContainer.style.cssText = 'display:flex;flex-direction:column;gap:8px;';
        slotsContainer.dataset.day = day;

        const addSlotRow = (slot) => {
            const row = document.createElement('div');
            row.style.cssText = 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;';
            const sel = document.createElement('select');
            sel.style.cssText = 'flex:2;min-width:120px;';
            sel.innerHTML = '<option value="">-- აირჩიეთ --</option>' + allStaffList.map(s => `<option value="${s.email}" ${slot && slot.email === s.email ? 'selected' : ''}>${s.fullName}</option>`).join('');
            const fromInput = document.createElement('input');
            fromInput.type = 'time'; fromInput.value = slot ? slot.from : '09:00';
            fromInput.style.cssText = 'flex:1;min-width:80px;padding:10px;border-radius:10px;border:1.5px solid var(--border);background:var(--input);color:var(--text);font-size:14px;';
            const toInput = document.createElement('input');
            toInput.type = 'time'; toInput.value = slot ? slot.to : '21:00';
            toInput.style.cssText = 'flex:1;min-width:80px;padding:10px;border-radius:10px;border:1.5px solid var(--border);background:var(--input);color:var(--text);font-size:14px;';
            const removeBtn = document.createElement('button');
            removeBtn.textContent = '✕';
            removeBtn.style.cssText = 'background:#ff4d4d;color:white;border:none;border-radius:8px;width:36px;height:36px;cursor:pointer;font-size:14px;flex-shrink:0;padding:0;min-height:36px;';
            removeBtn.onclick = () => row.remove();
            row.appendChild(sel); row.appendChild(fromInput); row.appendChild(toInput); row.appendChild(removeBtn);
            row._getData = () => ({ email: sel.value, from: fromInput.value, to: toInput.value });
            slotsContainer.appendChild(row);
        };

        if (daySlots.length === 0) addSlotRow(null);
        else daySlots.forEach(s => addSlotRow(s));

        const addBtn = document.createElement('button');
        addBtn.textContent = '+ დამატება';
        addBtn.style.cssText = 'background:var(--card);color:#4f7cff;border:1.5px dashed var(--border);border-radius:8px;padding:8px;font-size:12px;font-weight:700;cursor:pointer;margin-top:4px;min-height:36px;';
        addBtn.onclick = () => addSlotRow(null);

        dayDiv.appendChild(slotsContainer);
        dayDiv.appendChild(addBtn);
        body.appendChild(dayDiv);
    });
}

document.getElementById('saveScheduleBtn').onclick = async () => {
    const body = document.getElementById('scheduleConfigBody');
    const newConfig = {};
    daysOrder.forEach(day => {
        const container = body.querySelector(`[data-day="${day}"]`);
        if (!container) return;
        const rows = Array.from(container.children).filter(r => r._getData);
        const slots = rows.map(r => r._getData()).filter(s => s.email);
        if (slots.length > 0) newConfig[day] = slots;
    });
    const res = await safeFetch('/schedule-config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(newConfig) });
    if (res && res.ok) {
        scheduleConfig = newConfig;
        closePopup();
        renderStaffHeaders();
        render();
        updateDailyTotal();
    } else {
        alert('შეცდომა');
    }
};

// ── Create user ──
document.getElementById('createUserBtn').onclick = () => {
    document.getElementById('createUserWindow').style.display = 'block';
};

let newUserAvatar = null;
document.getElementById('avatarInput').onchange = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (file.size > 500000) return alert("ფოტო ძალიან დიდია (მაქს 500KB)");
    const reader = new FileReader();
    reader.onload = (ev) => {
        newUserAvatar = ev.target.result;
        document.getElementById('avatarPreview').src = newUserAvatar;
    };
    reader.readAsDataURL(file);
};

document.getElementById('confirmCreateUser').onclick = async () => {
    const fn = document.getElementById('newDoctorFirstName').value.trim();
    const ln = document.getElementById('newDoctorLastName').value.trim();
    const em = document.getElementById('newDoctorEmail').value.trim();
    const pw = document.getElementById('newDoctorPassword').value;
    if (!fn || !ln || !em || !pw) return alert("შეავსეთ ყველა ველი");
    if (pw.length < 4) return alert("პაროლი მინიმუმ 4 სიმბოლო");
    const role = document.getElementById('newDoctorRole').value;
    const res = await safeFetch('/create-user', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ firstName: fn, lastName: ln, email: em, password: pw, avatar: newUserAvatar, role }) });
    if (res && res.ok) {
        document.getElementById('newDoctorFirstName').value = "";
        document.getElementById('newDoctorLastName').value = "";
        document.getElementById('newDoctorEmail').value = "";
        document.getElementById('newDoctorPassword').value = "";
        document.getElementById('newDoctorRole').value = "staff";
        document.getElementById('avatarPreview').src = "https://ui-avatars.com/api/?size=80&background=e2e8f0&color=888&name=?";
        newUserAvatar = null;
        closeSubWindow('createUserWindow');
        const meRes = await safeFetch('/me');
        if (meRes && meRes.ok) {
            const data = await meRes.json();
            currentUserData = data;
            renderAdminTable(data.allUsers);
            fetchStaff();
        }
    } else if (res) {
        alert(await res.text());
    }
};

// ── Zones ──
const zonesBoy = {
    "ფეხები": { time: 35, price: 155 }, "დუნდულა": { time: 20, price: 65 }, "ანუსი": { time: 15, price: 50 },
    "მხრები": { time: 15, price: 45 }, "ხელები": { time: 30, price: 85 }, "ნახევარი ხელი": { time: 20, price: 55 },
    "იღლია": { time: 10, price: 35 }, "ყურები": { time: 10, price: 15 }, "წარბს შორის": { time: 10, price: 15 },
    "ცხვირი": { time: 10, price: 15 }, "კისერი": { time: 10, price: 35 }, "ღაწვი": { time: 10, price: 35 },
    "ყელი": { time: 10, price: 35 }, "მუცელი": { time: 15, price: 60 }, "გულმკერდი": { time: 20, price: 80 },
    "წელი": { time: 15, price: 70 }, "ზურგი": { time: 20, price: 90 }
};
const zonesGirl = {
    "ფეხები": { time: 30, price: 95 }, "ბიკინი + ანუსი": { time: 15, price: 65 }, "ხელები": { time: 20, price: 55 },
    "იღლია": { time: 10, price: 25 }, "წვივი": { time: 15, price: 45 }, "ბარძაყი": { time: 15, price: 55 },
    "მუცელი": { time: 10, price: 35 }, "მუცლის ხაზი": { time: 10, price: 15 }, "წელი": { time: 15, price: 35 },
    "დუნდულები": { time: 15, price: 55 }, "ანუსი": { time: 10, price: 25 }, "ზედაპირული ბიკინი": { time: 10, price: 25 },
    "დვრილები": { time: 10, price: 20 }, "ბაკები": { time: 10, price: 25 }, "შუბლი": { time: 10, price: 24 },
    "ყელი": { time: 10, price: 20 }, "ტუჩი": { time: 10, price: 15 }, "ნიკაპი": { time: 10, price: 15 },
    "წარბებს შორის": { time: 10, price: 15 }, "ცხვირი": { time: 10, price: 15 }, "სახე": { time: 20, price: 65 },
    "სახე + ყელი": { time: 20, price: 85 }
};
const packagesBoy = {
    "ბიკინი + ანუსი": { time: 20, price: 200 }, "გულმკერდი + მუცელი": { time: 30, price: 135 },
    "წელი + ზურგი": { time: 30, price: 155 }, "წელი + ზურგი + მხრები": { time: 35, price: 175 },
    "ბიკინი + ანუსი + დუნდულა": { time: 25, price: 250 }
};
const packagesGirl = {
    "სახე + ყელი": { time: 20, price: 85 }, "ბიკინი + ანუსი": { time: 15, price: 65 },
    "ფეხი + ბიკინი + ხელი + იღლია": { time: 60, price: 230 }
};

const allZones = {};
Object.entries(zonesBoy).forEach(([k, v]) => allZones["ბ_" + k] = v);
Object.entries(zonesGirl).forEach(([k, v]) => allZones["გ_" + k] = v);
Object.entries(packagesBoy).forEach(([k, v]) => allZones["ბპ_" + k] = v);
Object.entries(packagesGirl).forEach(([k, v]) => allZones["გპ_" + k] = v);

function recalcZones() {
    let t = 0, p = 0;
    document.querySelectorAll('.parts input:checked').forEach(c => {
        if (allZones[c.value]) { t += allZones[c.value].time; p += allZones[c.value].price; }
    });
    manualDuration.value = t;
    originalPrice = p;
    applyDiscount();
    displayZonesText.textContent = "არჩეულია (" + document.querySelectorAll('.parts input:checked').length + ")";
}

function applyDiscount() {
    const dc = document.getElementById('discountCheck');
    const dp = document.getElementById('discountPercent');
    if (dc.checked && dp.value) {
        const pct = Math.min(100, Math.max(0, parseInt(dp.value) || 0));
        manualPrice.value = Math.round(originalPrice * (1 - pct / 100));
    } else {
        if (!manualPrice.disabled) manualPrice.value = originalPrice;
    }
}

function initZonesUI() {
    const boyBox = document.getElementById('boyZones'), girlBox = document.getElementById('girlZones');
    const boyPkgBox = document.getElementById('boyPackages'), girlPkgBox = document.getElementById('girlPackages');

    function addZone(container, name, data, prefix) {
        const label = document.createElement('label');
        label.innerHTML = `<input type="checkbox" value="${prefix}${name}"> ${name} <span style="opacity:0.5;font-size:11px;">${data.price}₾ ${data.time}წთ</span>`;
        label.querySelector('input').onchange = recalcZones;
        container.appendChild(label);
    }

    Object.entries(zonesBoy).forEach(([k, v]) => addZone(boyBox, k, v, "ბ_"));
    Object.entries(zonesGirl).forEach(([k, v]) => addZone(girlBox, k, v, "გ_"));
    Object.entries(packagesBoy).forEach(([k, v]) => addZone(boyPkgBox, k, v, "ბპ_"));
    Object.entries(packagesGirl).forEach(([k, v]) => addZone(girlPkgBox, k, v, "გპ_"));
}
initZonesUI();

// ── Discount logic ──
document.getElementById('discountCheck').onchange = function () {
    document.getElementById('discountInputWrap').style.display = this.checked ? 'block' : 'none';
    if (!this.checked) { document.getElementById('discountPercent').value = ''; applyDiscount(); }
};
document.getElementById('discountPercent').oninput = applyDiscount;

// ── Status check logic ──
window.handleStatusCheck = (which) => {
    const ids = { modis: 'statusModis', dasazustebelia: 'statusDasazustebelia', dasrulebuli: 'statusDasrulebuli' };
    const checked = document.getElementById(ids[which]).checked;
    Object.entries(ids).forEach(([key, id]) => {
        if (key !== which) {
            document.getElementById(id).disabled = checked;
            document.getElementById(id).parentElement.style.opacity = checked ? '0.4' : '1';
        }
    });
};

// ══════════════════════════════════════════════════════════════
// WebSocket with auto-reconnect
// ══════════════════════════════════════════════════════════════
let ws = null;
let wsReconnectTimer = null;
let wsReconnectDelay = 1000;
const WS_MAX_DELAY = 30000;

function connectWS() {
    if (wsReconnectTimer) { clearTimeout(wsReconnectTimer); wsReconnectTimer = null; }
    
    const protocol = location.protocol === "https:" ? "wss://" : "ws://";
    ws = new WebSocket(protocol + location.host);

    ws.onopen = () => {
        wsReconnectDelay = 1000;
        showConnectionStatus(true);
    };

    ws.onmessage = (e) => {
        try {
            const d = JSON.parse(e.data);
            if (d.type === "init" || d.type === "update") {
                db = d.db || db;
                if (d.locks) locks = d.locks;
                render();
                renderCalendar();
                updateDailyTotal();
            }
            if (d.type === "lock") { locks[d.key] = true; render(); }
            if (d.type === "unlock") { delete locks[d.key]; render(); }
        } catch (err) {
            console.error('WS message parse error:', err);
        }
    };

    ws.onclose = () => {
        showConnectionStatus(false);
        scheduleReconnect();
    };

    ws.onerror = () => {
        if (ws.readyState !== WebSocket.CLOSED) ws.close();
    };
}

function scheduleReconnect() {
    if (wsReconnectTimer) return;
    wsReconnectTimer = setTimeout(() => {
        wsReconnectTimer = null;
        connectWS();
        wsReconnectDelay = Math.min(wsReconnectDelay * 1.5, WS_MAX_DELAY);
    }, wsReconnectDelay);
}

// Reconnect on visibility change (e.g. phone screen on after sleep)
document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
        if (!ws || ws.readyState !== WebSocket.OPEN) {
            wsReconnectDelay = 500;
            connectWS();
        }
    }
});

// Also reconnect when back online
window.addEventListener('online', () => {
    if (!ws || ws.readyState !== WebSocket.OPEN) {
        wsReconnectDelay = 500;
        connectWS();
    }
});

connectWS();

// ── Keep-alive ping every 25s ──
setInterval(() => {
    if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "ping" }));
    }
}, 25000);

// ══════════════════════════════════════════════════════════════
// Render schedule table
// ══════════════════════════════════════════════════════════════
function render() {
    scheduleBody.innerHTML = "";
    const todayStaff = getTodayStaff();
    const colCount = todayStaff.length || 1;
    const spanned = {};
    for (let c = 0; c < colCount; c++) spanned[c] = 0;

    for (let i = 0; i < 49; i++) {
        const hour = 9 + Math.floor(i / 4);
        const min = (i % 4) * 15;
        const time = hour.toString().padStart(2, '0') + ":" + min.toString().padStart(2, '0');
        const tr = document.createElement("tr");
        tr.innerHTML = `<td class="time-col">${time}</td>`;

        for (let d = 0; d < colCount; d++) {
            const k = `${selectedYear}|${selectedDate}|${time}|${d}`;
            if (spanned[d] > 0) { spanned[d]--; continue; }

            const td = document.createElement("td");
            td.className = "cell";
            if (locks[k]) td.classList.add("locked");

            if (db[k]) {
                const isCancelled = db[k].status === "cancelled";
                const apptStatus = db[k].appointmentStatus;
                td.classList.add(isCancelled ? "cancelled" : "taken");

                if (!isCancelled && apptStatus === "modis") td.classList.add("status-modis");
                if (!isCancelled && apptStatus === "dasazustebelia") td.classList.add("status-dasazustebelia");
                if (!isCancelled && apptStatus === "dasrulebuli") td.classList.add("status-dasrulebuli");

                const duration = parseInt(db[k].duration) || 15;
                const rowspan = Math.ceil(duration / 15);
                if (rowspan > 1) { td.setAttribute('rowspan', rowspan); spanned[d] = rowspan - 1; }

                const phoneDisplay = userCanSeePhone ? ` · <span style="opacity:0.7">${db[k].phone}</span>` : "";
                const partsDisplay = (db[k].parts || []).map(p => p.replace(/^[ბგ]პ?_/, '')).join(", ");
                const discountDisplay = db[k].discountPercent ? ` <span style="color:#e67e22;font-size:10px;">(-${db[k].discountPercent}%)</span>` : "";

                td.innerHTML = `
                    <div style="font-weight:800; font-size:13px; color:var(--text); margin-bottom:4px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">
                        ${db[k].client}
                    </div>
                    <div style="font-size:11px; font-weight:500; margin-bottom:3px;">
                        ${db[k].duration} წუთი${phoneDisplay} · ${db[k].price}₾${discountDisplay}
                    </div>
                    <div style="font-size:10px; opacity:0.6; overflow:hidden; white-space:nowrap; text-overflow:ellipsis;">${partsDisplay}</div>
                    <div style="margin-top:3px; font-size:10px; opacity:0.55;">
                        <strong>Author:</strong> ${db[k].createdBy || '?'}
                    </div>
                    ${isCancelled ? `<div style="color:#ef4444; font-weight:bold; font-size:10px; margin-top:4px; background:rgba(239,68,68,0.1); padding:2px 5px; border-radius:4px;">${db[k].cancelReason || 'გაუქმებულია'}</div>` : ""}
                `;
            }

            // Use a closure to capture k properly
            (function (cellKey) {
                td.onclick = () => {
                    if (locks[cellKey]) return;
                    activeKey = cellKey;
                    if (ws && ws.readyState === WebSocket.OPEN) {
                        ws.send(JSON.stringify({ type: "lock", key: cellKey }));
                    }
                    loadAppointment(db[cellKey]);
                    document.getElementById('settingsWindow').style.display = 'none';
                    document.getElementById('profileInfoWindow').style.display = 'none';
                    document.getElementById('mainAppointmentBox').style.display = 'flex';
                    popup.style.display = "flex";
                };
            })(k);

            tr.appendChild(td);
        }
        scheduleBody.appendChild(tr);
    }
}

// ── Load appointment into popup ──
function loadAppointment(data) {
    sendSmsCheck.checked = false;
    const dateParts = selectedDate.split(' ');
    const isPast = (new Date(selectedYear, months.indexOf(dateParts[1]), parseInt(dateParts[0]))) < (new Date()).setHours(0, 0, 0, 0);
    manualPrice.disabled = isPast && !userCanEditPast;
    manualPrice.style.opacity = manualPrice.disabled ? "0.5" : "1";

    document.getElementById('hardDeleteBtn').style.display = (data && data.status === "cancelled" && isAdmin) ? "block" : "none";

    // Reset discount
    document.getElementById('discountCheck').checked = false;
    document.getElementById('discountInputWrap').style.display = 'none';
    document.getElementById('discountPercent').value = '';

    // Reset status checkmarks
    const sm = document.getElementById('statusModis'), sd = document.getElementById('statusDasazustebelia'), sf = document.getElementById('statusDasrulebuli');
    sm.checked = false; sd.checked = false; sf.checked = false;
    sm.disabled = false; sd.disabled = false; sf.disabled = false;
    sm.parentElement.style.opacity = '1'; sd.parentElement.style.opacity = '1'; sf.parentElement.style.opacity = '1';

    if (data) {
        selectedClient = { name: data.client, phone: data.phone };
        const phoneDisplay = userCanSeePhone ? " - " + data.phone : "";
        displayClientName.textContent = data.client + phoneDisplay;
        manualDuration.value = data.duration;
        manualPrice.value = data.price;
        appointmentComment.value = data.comment || "";
        originalPrice = data.originalPrice || parseInt(data.price) || 0;
        document.querySelectorAll('.parts input').forEach(i => i.checked = (data.parts || []).includes(i.value));
        // Update zone display text
        const checkedCount = document.querySelectorAll('.parts input:checked').length;
        displayZonesText.textContent = checkedCount > 0 ? "არჩეულია (" + checkedCount + ")" : "აირჩიეთ ზონები";
        document.getElementById('deleteBtn').style.display = data.status === "cancelled" ? "none" : "block";

        document.getElementById('statusCheckboxes').style.display = 'block';

        if (data.discountPercent) {
            document.getElementById('discountCheck').checked = true;
            document.getElementById('discountInputWrap').style.display = 'block';
            document.getElementById('discountPercent').value = data.discountPercent;
        }

        if (data.appointmentStatus) {
            if (data.appointmentStatus === 'modis') { sm.checked = true; handleStatusCheck('modis'); }
            if (data.appointmentStatus === 'dasazustebelia') { sd.checked = true; handleStatusCheck('dasazustebelia'); }
            if (data.appointmentStatus === 'dasrulebuli') { sf.checked = true; handleStatusCheck('dasrulebuli'); }
        }
    } else {
        selectedClient = null;
        displayClientName.textContent = "აირჩიეთ მომხმარებელი";
        manualDuration.value = 0;
        manualPrice.value = 0;
        appointmentComment.value = "";
        originalPrice = 0;
        // Clear ALL zone checkboxes and reset display text
        document.querySelectorAll('.parts input').forEach(i => i.checked = false);
        displayZonesText.textContent = "აირჩიეთ ზონები";
        document.getElementById('deleteBtn').style.display = "none";
        document.getElementById('statusCheckboxes').style.display = 'none';
    }
}

// ══════════════════════════════════════════════════════════════
// Save appointment — with debounce protection
// ══════════════════════════════════════════════════════════════
document.getElementById('saveBtn').onclick = async () => {
    if (isSaving) return; // prevent double-tap
    if (!selectedClient) return alert("აირჩიეთ კლიენტი");

    isSaving = true;
    const saveBtn = document.getElementById('saveBtn');
    saveBtn.disabled = true;
    saveBtn.textContent = 'იტვირთება...';

    try {
        let appointmentStatus = null;
        if (document.getElementById('statusModis').checked) appointmentStatus = 'modis';
        if (document.getElementById('statusDasazustebelia').checked) appointmentStatus = 'dasazustebelia';
        if (document.getElementById('statusDasrulebuli').checked) appointmentStatus = 'dasrulebuli';

        const discountPct = document.getElementById('discountCheck').checked ? (parseInt(document.getElementById('discountPercent').value) || 0) : 0;

        db[activeKey] = {
            ...db[activeKey],
            status: "active",
            client: selectedClient.name,
            phone: selectedClient.phone,
            duration: manualDuration.value,
            price: manualPrice.value,
            originalPrice: originalPrice,
            discountPercent: discountPct || undefined,
            parts: [...document.querySelectorAll('.parts input:checked')].map(x => x.value),
            comment: appointmentComment.value,
            createdBy: db[activeKey]?.createdBy || currentUserData.fullName,
            appointmentStatus: appointmentStatus
        };

        const res = await safeFetch("/db", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(db) });
        if (!res || !res.ok) {
            alert("შენახვის შეცდომა. სცადეთ ხელახლა.");
            saveBtn.disabled = false;
            saveBtn.textContent = 'შენახვა';
            isSaving = false;
            return;
        }

        // Save to history if completed
        if (appointmentStatus === 'dasrulebuli') {
            const kp = activeKey.split('|');
            const partsDisplay = (db[activeKey].parts || []).map(p => p.replace(/^[ბგ]პ?_/, ''));
            await safeFetch("/history", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    client: selectedClient.name,
                    phone: selectedClient.phone,
                    date: kp[1] + " " + kp[0],
                    time: kp[2],
                    zones: partsDisplay,
                    duration: manualDuration.value,
                    price: manualPrice.value,
                    originalPrice: originalPrice,
                    discountPercent: discountPct || 0,
                    completedBy: currentUserData.fullName,
                    completedAt: new Date().toISOString()
                })
            });
        }

        // Send SMS
        if (sendSmsCheck.checked) {
            const kp = activeKey.split('|');
            const monthIdx = months.indexOf(kp[1].split(' ')[1]) + 1;
            const formattedDate = kp[1].split(' ')[0].padStart(2, '0') + "/" + monthIdx.toString().padStart(2, '0') + "/" + kp[0];
            await safeFetch("/send-sms", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    phone: selectedClient.phone,
                    content: `თქვენ ჩაეწერეთ ლაზერო-თერაპევტ-თან, ${formattedDate} - ში, ${kp[2]} - ზე`
                })
            });
        }

        closePopup();
    } catch (err) {
        console.error('Save error:', err);
        alert("შეცდომა მოხდა");
    } finally {
        saveBtn.disabled = false;
        saveBtn.textContent = 'შენახვა';
        isSaving = false;
    }
};

// ── Cancel appointment ──
document.getElementById('deleteBtn').onclick = (e) => {
    e.stopPropagation();
    document.getElementById('cancelReasonWindow').style.display = 'block';
};

document.getElementById('confirmCancelBtn').onclick = async () => {
    const reason = document.getElementById('cancelReasonInput').value.trim();
    if (db[activeKey]) {
        db[activeKey].status = "cancelled";
        db[activeKey].cancelReason = reason;
        await safeFetch("/db", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(db) });
        if (document.getElementById('sendCancelSmsCheck').checked) {
            await safeFetch("/send-sms", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ phone: db[activeKey].phone, content: "თქვენ გაგიუქმდათ ვიზიტი" })
            });
        }
    }
    document.getElementById('cancelReasonInput').value = "";
    closePopup();
};

// ── Hard delete ──
document.getElementById('hardDeleteBtn').onclick = (e) => {
    e.stopPropagation();
    document.getElementById('hardDeleteConfirmWindow').style.display = 'block';
};

document.getElementById('confirmHardDeleteBtn').onclick = async () => {
    delete db[activeKey];
    await safeFetch("/db", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(db) });
    closePopup();
};

// ── Popup close handlers ──
document.getElementById('popupClose').onclick = closePopup;
popup.onclick = (e) => { if (e.target === popup) closePopup(); };

// Close sub-windows when clicking main appointment area
document.getElementById('mainAppointmentBox').addEventListener('click', (e) => {
    if (e.target.closest('.sub-window')) return;
    if (e.target.closest('#deleteBtn') || e.target.closest('#hardDeleteBtn') || e.target.closest('#openClientsBtn') || e.target.closest('#openZonesBtn')) return;
    const subs = ['clientListWindow', 'zoneWindow', 'addClientWindow', 'cancelReasonWindow', 'hardDeleteConfirmWindow', 'historyWindow', 'createUserWindow', 'scheduleWindow'];
    subs.forEach(id => {
        const el = document.getElementById(id);
        if (el && el.style.display !== 'none' && el.style.display !== '') el.style.display = 'none';
    });
});

// ── Client list ──
document.getElementById('openClientsBtn').onclick = (e) => {
    e.stopPropagation();
    document.getElementById('clientSearch').value = '';
    document.getElementById('clientListWindow').style.display = 'flex';
    refreshClientList('');
};
document.getElementById('openZonesBtn').onclick = (e) => {
    e.stopPropagation();
    document.getElementById('zoneWindow').style.display = 'flex';
};
document.getElementById('addNewClientBtn').onclick = () => document.getElementById('addClientWindow').style.display = 'flex';
document.getElementById('confirmZonesBtn').onclick = () => closeSubWindow('zoneWindow');

async function refreshClientList(filter = "") {
    const list = document.getElementById('clientList');
    
    // Don't show anything until user types at least 1 character
    if (filter.trim().length === 0) {
        list.innerHTML = '<div style="text-align:center;color:#888;padding:20px;font-size:13px;">ჩაწერეთ სახელი ან ტელეფონის ნომერი</div>';
        return;
    }
    
    const res = await safeFetch('/clients');
    if (!res || !res.ok) return;
    clients = await res.json();
    list.innerHTML = "";
    const filtered = clients.filter(c => {
        const fullName = (c.name + " " + (c.lastName || '')).toLowerCase();
        const phone = (c.phone || '');
        return fullName.includes(filter.toLowerCase()) || phone.includes(filter);
    });
    
    if (filtered.length === 0) {
        list.innerHTML = '<div style="text-align:center;color:#888;padding:20px;font-size:13px;">ვერ მოიძებნა</div>';
        return;
    }
    
    filtered.forEach(c => {
        const div = document.createElement('div');
        div.className = "client-item";
        div.style.justifyContent = "space-between";
        const fullName = `${c.name} ${c.lastName || ''}`.trim();
        const phonePart = userCanSeePhone ? ` - ${c.phone}` : "";

        const nameSpan = document.createElement('span');
        nameSpan.textContent = `${fullName}${phonePart}`;
        nameSpan.style.cursor = "pointer";
        nameSpan.style.flex = "1";
        nameSpan.style.overflow = "hidden";
        nameSpan.style.textOverflow = "ellipsis";
        nameSpan.style.whiteSpace = "nowrap";
        div.appendChild(nameSpan);

        div.onclick = () => {
            selectedClient = { name: fullName, phone: c.phone };
            displayClientName.textContent = selectedClient.name + (userCanSeePhone ? " - " + c.phone : "");
            closeSubWindow('clientListWindow');
        };

        if (userCanSeeHistory || isAdmin) {
            const histBtn = document.createElement('button');
            histBtn.textContent = "ისტორია";
            histBtn.style.cssText = "background:#9b59b6;color:white;border:none;border-radius:6px;padding:6px 12px;cursor:pointer;font-size:11px;font-weight:bold;flex-shrink:0;margin-left:8px;min-height:32px;";
            histBtn.onclick = async (e) => {
                e.stopPropagation();
                await showClientHistory(fullName);
            };
            div.appendChild(histBtn);
        }

        list.appendChild(div);
    });
}

async function showClientHistory(clientName) {
    const res = await safeFetch('/history/' + encodeURIComponent(clientName));
    if (!res || !res.ok) return alert("არ გაქვთ ისტორიის ნახვის უფლება");
    const history = await res.json();
    const list = document.getElementById('historyList');
    document.getElementById('historyTitle').textContent = clientName + " - ისტორია";
    list.innerHTML = "";
    if (history.length === 0) {
        list.innerHTML = '<div style="text-align:center;color:#888;padding:20px;">ისტორია ცარიელია</div>';
    } else {
        history.sort((a, b) => new Date(b.completedAt) - new Date(a.completedAt));
        history.forEach(h => {
            const item = document.createElement('div');
            item.style.cssText = "background:var(--input);padding:12px;border-radius:10px;margin-bottom:8px;font-size:12px;border:1px solid var(--border);";
            const discountInfo = h.discountPercent ? `<div style="color:#e67e22;font-weight:bold;">ფასდაკლება: ${h.discountPercent}%</div>` : '';
            item.innerHTML = `
                <div style="font-weight:800;font-size:13px;margin-bottom:4px;">${geoDate(h.date)} | ${h.time}</div>
                <div>ზონები: ${(h.zones || []).join(", ")}</div>
                <div>ხანგრძლივობა: ${h.duration} წუთი</div>
                <div>გადახდა: ${h.price}₾</div>
                ${discountInfo}
                <div style="opacity:0.5;margin-top:4px;font-size:10px;">შესრულდა: ${h.completedBy || '?'}</div>
            `;
            list.appendChild(item);
        });
    }
    document.getElementById('historyWindow').style.display = 'block';
}

document.getElementById('clientSearch').oninput = (e) => refreshClientList(e.target.value);

document.getElementById('confirmAddClient').onclick = async () => {
    const fn = document.getElementById('newFirstName').value.trim();
    const ln = document.getElementById('newLastName').value.trim();
    const ph = document.getElementById('newPhone').value.trim();
    if (!fn || !ph) return alert("შეავსეთ სახელი და ტელეფონი");
    const nc = { name: fn, lastName: ln, phone: ph };
    await safeFetch('/clients', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(nc) });
    document.getElementById('newFirstName').value = "";
    document.getElementById('newLastName').value = "";
    document.getElementById('newPhone').value = "";
    closeSubWindow('addClientWindow');
    refreshClientList();
};

// ── Calendar ──
dateToggle.onclick = (e) => {
    e.stopPropagation();
    const wasOpen = calendar.style.display === "block";
    calendar.style.display = wasOpen ? "none" : "block";
    // Scroll to current month when opening
    if (!wasOpen) {
        const currentMonthIdx = selectedYear === now.getFullYear() ? now.getMonth() : months.indexOf(selectedDate.split(' ')[1]);
        const monthEls = calendar.querySelectorAll('.month');
        if (monthEls[currentMonthIdx]) {
            setTimeout(() => {
                monthEls[currentMonthIdx].scrollIntoView({ block: 'start', behavior: 'instant' });
            }, 20);
        }
    }
};

document.addEventListener('click', (e) => {
    if (!calendar.contains(e.target) && e.target !== dateToggle && !dateToggle.contains(e.target)) {
        calendar.style.display = 'none';
    }
});

function renderCalendar() {
    calendar.innerHTML = "";
    
    // Close button
    const closeBtn = document.createElement("button");
    closeBtn.textContent = "✕";
    closeBtn.style.cssText = "position:absolute;top:10px;right:10px;background:#ff4d4d;color:white;border:none;border-radius:8px;width:32px;height:32px;cursor:pointer;font-size:14px;display:flex;align-items:center;justify-content:center;z-index:5;min-height:32px;padding:0;";
    closeBtn.onclick = (e) => { e.stopPropagation(); calendar.style.display = 'none'; };
    calendar.appendChild(closeBtn);
    
    const yearNav = document.createElement("div");
    yearNav.style.cssText = "display:flex;align-items:center;justify-content:center;gap:18px;margin-bottom:18px;padding-bottom:14px;border-bottom:1px solid var(--border);padding-top:4px;";
    yearNav.innerHTML = `<button class="yr-btn" data-delta="-1" style="background:none;border:none;color:#4f7cff;font-size:22px;cursor:pointer;padding:4px 10px;line-height:1;min-height:36px;">‹</button><span style="font-weight:800;font-size:15px;">${selectedYear}</span><button class="yr-btn" data-delta="1" style="background:none;border:none;color:#4f7cff;font-size:22px;cursor:pointer;padding:4px 10px;line-height:1;min-height:36px;">›</button>`;
    calendar.appendChild(yearNav);
    yearNav.querySelectorAll('.yr-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            selectedYear += parseInt(btn.dataset.delta);
            renderCalendar();
        });
    });

    const weekdayLabels = ["ორშ", "სამ", "ოთხ", "ხუთ", "პარ", "შაბ", "კვი"];
    let currentMonthEl = null;
    months.forEach((m, mi) => {
        const mDiv = document.createElement("div");
        mDiv.className = "month";
        mDiv.innerHTML = `<h4>${monthsGeo[mi]}</h4>`;
        const dDiv = document.createElement("div");
        dDiv.className = "days";
        weekdayLabels.forEach(wd => {
            const wdEl = document.createElement("div");
            wdEl.style.cssText = "font-size:9px;font-weight:800;color:#888;text-transform:uppercase;letter-spacing:0.5px;padding:2px 0;";
            wdEl.textContent = wd;
            dDiv.appendChild(wdEl);
        });
        const firstDay = new Date(selectedYear, mi, 1).getDay();
        const offset = firstDay === 0 ? 6 : firstDay - 1;
        for (let e = 0; e < offset; e++) { const empty = document.createElement("div"); dDiv.appendChild(empty); }
        const daysInMonth = new Date(selectedYear, mi + 1, 0).getDate();
        for (let i = 1; i <= daysInMonth; i++) {
            const isToday = i === now.getDate() && mi === now.getMonth() && selectedYear === now.getFullYear();
            const d = document.createElement("div");
            d.className = "day" + (isToday ? " today" : "");
            d.textContent = i;
            d.onclick = () => {
                selectedDate = i + " " + m;
                dateToggle.textContent = geoDate(selectedDate) + " " + selectedYear + " ▼";
                calendar.style.display = "none";
                renderStaffHeaders();
                render();
                updateDailyTotal();
            };
            dDiv.appendChild(d);
        }
        mDiv.appendChild(dDiv);
        calendar.appendChild(mDiv);
        
        // Track current month element for auto-scroll
        if (mi === now.getMonth() && selectedYear === now.getFullYear()) {
            currentMonthEl = mDiv;
        }
    });
    
    // Auto-scroll to current month after render
    if (currentMonthEl) {
        setTimeout(() => {
            currentMonthEl.scrollIntoView({ block: 'start', behavior: 'instant' });
        }, 10);
    }
}

renderCalendar();
