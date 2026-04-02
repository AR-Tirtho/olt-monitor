const DOM = {
    deviceList: document.getElementById('deviceList'),
    addBtn: document.getElementById('addDeviceBtn'),
    modal: document.getElementById('addDeviceModal'),
    closeBtn: document.getElementById('closeModalBtn'),
    cancelBtn: document.getElementById('cancelBtn'),
    saveBtn: document.getElementById('saveDeviceBtn'),
    devName: document.getElementById('deviceName'),
    devIp: document.getElementById('deviceIp'),
    devCommunity: document.getElementById('deviceCommunity'),
    devBrand: document.getElementById('deviceBrand'),
    devTypeRadios: document.getElementsByName('devType'),
    mikrotikFields: document.getElementById('mikrotikFields'),
    oltFields: document.getElementById('oltFields'),
    devUplink: document.getElementById('deviceUplink'),
    devApiUser: document.getElementById('deviceApiUser'),
    devApiPass: document.getElementById('deviceApiPass'),
    devTelnetUser: document.getElementById('deviceTelnetUser'),
    devTelnetPass: document.getElementById('deviceTelnetPass'),
    testResult: document.getElementById('snmpTestResult'),
    stateMsg: document.getElementById('stateMessage'),
    dashboard: document.getElementById('dashboard'),
    dashTitle: document.getElementById('dashboardTitle'),
    totalIntf: document.getElementById('totalInterfaces'),
    offlineIntf: document.getElementById('offlineInterfaces'),
    intfTable: document.getElementById('interfaceTableBody'),
    refreshBtn: document.getElementById('refreshBtn'),
    searchInput: document.getElementById('searchInput')
};

let currentDeviceId = null;
let currentStats = []; // Store stats for local searching

// Initialize app
async function init() {
    await fetchDevices();
    setupEventListeners();
}

// Event Listeners
function setupEventListeners() {
    DOM.addBtn.addEventListener('click', async () => {
        resetModal();
        await loadMikrotiks();
        DOM.modal.classList.add('active');
    });

    DOM.devTypeRadios.forEach(r => r.addEventListener('change', (e) => {
        if(e.target.value === 'mikrotik') {
            DOM.oltFields.style.display = 'none';
            DOM.mikrotikFields.style.display = 'block';
        } else {
            DOM.oltFields.style.display = 'block';
            DOM.mikrotikFields.style.display = 'none';
        }
    }));

    const closeHandler = () => DOM.modal.classList.remove('active');
    DOM.closeBtn.addEventListener('click', closeHandler);
    DOM.cancelBtn.addEventListener('click', closeHandler);

    DOM.saveBtn.addEventListener('click', saveDevice);
    
    DOM.refreshBtn.addEventListener('click', () => {
        if(currentDeviceId) loadDashboard(currentDeviceId);
    });

    DOM.searchInput.addEventListener('input', (e) => {
        const term = e.target.value.toLowerCase().trim();
        filterAndRenderTable(term);
    });
}

// Modal Reset
function resetModal() {
    DOM.devName.value = '';
    DOM.devIp.value = '';
    DOM.devCommunity.value = 'public';
    DOM.devBrand.value = 'generic';
    DOM.devApiUser.value = '';
    DOM.devApiPass.value = '';
    if(DOM.devTelnetUser) DOM.devTelnetUser.value = '';
    if(DOM.devTelnetPass) DOM.devTelnetPass.value = '';
    DOM.devUplink.value = 'none';
    DOM.devTypeRadios[0].checked = true; // reset to OLT
    DOM.oltFields.style.display = 'block';
    DOM.mikrotikFields.style.display = 'none';
    DOM.testResult.className = 'test-result';
    DOM.testResult.style.display = 'none';
}

async function loadMikrotiks() {
    // Populate the deviceUplink select
    DOM.devUplink.innerHTML = '<option value="none">No Uplink (Standalone)</option>';
    try {
        const res = await fetch('/api/devices');
        const data = await res.json();
        data.devices.filter(d => d.type === 'mikrotik').forEach(m => {
            const opt = document.createElement('option');
            opt.value = m.id;
            opt.innerText = m.name;
            DOM.devUplink.appendChild(opt);
        });
    } catch(err) { console.error('Failed to load mikrotiks'); }
}

// Fetch existing devices
async function fetchDevices() {
    try {
        const res = await fetch('/api/devices');
        const data = await res.json();
        renderDevices(data.devices);
    } catch(err) {
        console.error('Failed to load devices', err);
    }
}

// Render Devices Sidebar (Grouped)
function renderDevices(devices) {
    DOM.deviceList.innerHTML = '';
    
    const mikrotiks = devices.filter(d => d.type === 'mikrotik');
    const olts = devices.filter(d => d.type === 'olt');

    // Render MikroTik Groups
    mikrotiks.forEach(mk => {
        const group = document.createElement('div');
        group.className = 'mikrotik-group';
        
        const mkItem = createDeviceElement(mk);
        mkItem.classList.add('mikrotik-item');
        group.appendChild(mkItem);

        // Find OLTs linked to this MikroTik
        const linkedOlts = olts.filter(o => o.uplink_id === mk.id);
        if (linkedOlts.length > 0) {
            linkedOlts.forEach(olt => {
                const oltItem = createDeviceElement(olt);
                oltItem.classList.add('olt-sub-item');
                group.appendChild(oltItem);
            });
        }
        DOM.deviceList.appendChild(group);
    });

    // Render Standalone OLTs
    const standaloneOlts = olts.filter(o => !o.uplink_id);
    if (standaloneOlts.length > 0) {
        const header = document.createElement('div');
        header.className = 'group-header';
        header.style.marginTop = '20px';
        header.innerText = 'Standalone OLTs';
        DOM.deviceList.appendChild(header);

        standaloneOlts.forEach(olt => {
            DOM.deviceList.appendChild(createDeviceElement(olt));
        });
    }
}

function createDeviceElement(dev) {
    const el = document.createElement('div');
    el.className = 'device-item' + (currentDeviceId === dev.id ? ' active' : '');
    const typeIcon = dev.type === 'mikrotik' ? '<i class="fa-solid fa-router" style="margin-right:5px; color:#10b981;"></i>' : '<i class="fa-solid fa-server" style="margin-right:5px;"></i>';
    const brandBadge = dev.type === 'olt' ? `<span style="font-size:0.7rem; color:var(--accent-color); text-transform:uppercase;">[${dev.brand || 'generic'}]</span>` : '';
    
    el.innerHTML = `
        <div>
            <div class="name">${typeIcon} ${dev.name} ${brandBadge}</div>
            <div class="ip">${dev.ip}</div>
        </div>
        <button class="delete-btn" onclick="deleteDevice(event, ${dev.id})"><i class="fa-solid fa-trash"></i></button>
    `;
    el.addEventListener('click', () => {
        document.querySelectorAll('.device-item').forEach(i => i.classList.remove('active'));
        el.classList.add('active');
        currentDeviceId = dev.id;
        loadDashboard(dev.id);
    });
    return el;
}

// Save & Verify Device
async function saveDevice() {
    const type = document.querySelector('input[name="devType"]:checked').value;
    const name = DOM.devName.value.trim();
    const ip = DOM.devIp.value.trim();
    
    // OLT params
    const community = DOM.devCommunity.value.trim();
    const brand = DOM.devBrand.value;
    const uplink_id = DOM.devUplink.value === 'none' ? null : parseInt(DOM.devUplink.value);
    
    // Credentials Resolution
    let apiUser = '';
    let apiPass = '';
    
    if (type === 'mikrotik') {
        apiUser = DOM.devApiUser.value.trim();
        apiPass = DOM.devApiPass.value.trim();
        if(!apiUser || !apiPass) return showTestResult('Please enter API Credentials', false);
    } else {
        apiUser = DOM.devTelnetUser ? DOM.devTelnetUser.value.trim() : '';
        apiPass = DOM.devTelnetPass ? DOM.devTelnetPass.value.trim() : '';
        if(!community) return showTestResult('Please enter Community string', false);
    }

    if(!name || !ip) return showTestResult('Please enter Name and IP', false);

    DOM.saveBtn.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i> Verifying...';
    DOM.saveBtn.disabled = true;

    try {
        const res = await fetch('/api/devices', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ type, name, ip, community, brand, uplink_id, apiUser, apiPass })
        });
        
        const data = await res.json();
        if(data.success) {
            showTestResult(`Success! Detected: ${data.sysDescr || data.osVersion}`, true);
            setTimeout(() => {
                DOM.modal.classList.remove('active');
                fetchDevices(); // Reload sidebar
            }, 1500);
        } else {
            showTestResult(`SNMP Error: ${data.message || 'Timeout/Invalid'}`, false);
        }
    } catch(err) {
        showTestResult('Network error verifying device', false);
    }
    
    DOM.saveBtn.innerHTML = 'Save & Verify';
    DOM.saveBtn.disabled = false;
}

// Show test validation result inside modal
function showTestResult(msg, success) {
    DOM.testResult.style.display = 'block';
    DOM.testResult.className = `test-result ${success ? 'success' : 'error'}`;
    DOM.testResult.innerText = msg;
}

// Delete device
async function deleteDevice(e, id) {
    e.stopPropagation();
    if(!confirm('Remove this device?')) return;
    try {
        await fetch(`/api/devices/${id}`, { method: 'DELETE' });
        if(currentDeviceId === id) {
            currentDeviceId = null;
            DOM.dashboard.style.display = 'none';
            DOM.stateMsg.style.display = 'flex';
            DOM.refreshBtn.style.display = 'none';
        }
        fetchDevices();
    } catch(err) {
        console.error(err);
    }
}

// Load Dashboard for a device
async function loadDashboard(id) {
    DOM.stateMsg.style.display = 'none';
    DOM.dashboard.style.display = 'block';
    DOM.refreshBtn.style.display = 'block';
    
    // Add loading states
    DOM.dashTitle.innerHTML = 'Fetching SNMP Data <i class="fa-solid fa-circle-notch fa-spin"></i>';
    DOM.intfTable.innerHTML = '<tr><td colspan="4" style="text-align:center;">Loading interface power metrics...</td></tr>';

    try {
        const res = await fetch(`/api/devices/${id}/stats`);
        const data = await res.json();
        
        if(!data.success) {
            throw new Error(data.error);
        }

        DOM.dashTitle.innerText = `${data.deviceName} - Interface Power`;

        // Store stats globally for searching
        currentStats = data.stats;
        DOM.searchInput.value = ''; // Reset search on load

        // Calculate stats
        const total = currentStats.length;
        const offline = currentStats.filter(s => s.status === 'Offline').length;

        DOM.totalIntf.innerText = total;
        DOM.offlineIntf.innerText = offline;

        // Natural sort stats sequentially
        currentStats.sort((a, b) => a.name.localeCompare(b.name, undefined, {numeric: true, sensitivity: 'base'}));

        // Calculate and Render PON Summaries
        const ponMap = {};
        currentStats.forEach(s => {
            let ponName = 'Generic Data';
            if (s.name.includes(':')) {
                ponName = s.name.split(':')[0];
            } else if (s.name.match(/PON/i)) {
                // Approximate grouping if no colon is present
                ponName = s.name.replace(/\.\d+$/, '').replace(/-\d+$/, '');
            }

            if (!ponMap[ponName]) ponMap[ponName] = { total: 0, online: 0, offline: 0 };
            
            ponMap[ponName].total++;
            if(s.status === 'Online') ponMap[ponName].online++;
            else ponMap[ponName].offline++;
        });

        const ponGrid = document.getElementById('ponGrid');
        const ponContainer = document.getElementById('ponSummaryCards');
        if (ponGrid && ponContainer) {
            ponGrid.innerHTML = '';
            const ponKeys = Object.keys(ponMap).sort((a, b) => a.localeCompare(b, undefined, {numeric: true}));
            
            if (ponKeys.length > 0 && ponKeys[0] !== 'Generic Data') {
                ponContainer.style.display = 'block';
                ponKeys.forEach(p => {
                    const pData = ponMap[p];
                    const div = document.createElement('div');
                    div.className = 'pon-card';
                    div.innerHTML = `
                        <div class="pon-card-header">${p}</div>
                        <div class="pon-card-stat"><span><i class="fa-solid fa-microchip"></i> Total ONUs:</span> <strong>${pData.total}</strong></div>
                        <div class="pon-card-stat"><span><i class="fa-solid fa-link" style="color:var(--success)"></i> Online:</span> <strong>${pData.online}</strong></div>
                        <div class="pon-card-stat"><span><i class="fa-solid fa-link-slash" style="color:var(--error)"></i> Offline:</span> <strong>${pData.offline}</strong></div>
                    `;
                    ponGrid.appendChild(div);
                });
            } else {
                ponContainer.style.display = 'none';
            }
        }

        renderTable(currentStats);

    } catch(error) {
        DOM.dashTitle.innerText = 'Error Fetching Data';
        DOM.intfTable.innerHTML = `<tr><td colspan="4" style="color:var(--error);text-align:center;">${error.message}</td></tr>`;
    }
}

function filterAndRenderTable(term) {
    if (!term) {
        renderTable(currentStats);
        return;
    }
    const filtered = currentStats.filter(s => 
        s.name.toLowerCase().includes(term) || 
        (s.pppoeUser && s.pppoeUser.toLowerCase().includes(term))
    );
    renderTable(filtered);
}

function renderTable(statsToRender) {
    DOM.intfTable.innerHTML = '';
    if(statsToRender.length === 0) {
        DOM.intfTable.innerHTML = '<tr><td colspan="5" style="text-align:center;">No matching interfaces found</td></tr>';
        return;
    }

    statsToRender.forEach(s => {
        const tr = document.createElement('tr');
        
        // Badge
        const badgeClass = s.status === 'Online' ? 'status-online' : 'status-offline';
        
        // Rx Power styling
        let rxClass = 'power-good';
        let rx = parseFloat(s.rxPower);
        if(isNaN(rx)) rxClass = 'power-bad';
        else if(rx < -28 || rx > -8) rxClass = 'power-bad';
        else if(rx < -25) rxClass = 'power-warning';

        // PPPoE Match UI mapping
        let pppoeStr = s.pppoeUser ? `<span style="color:var(--success); font-weight:bold;"><i class="fa-solid fa-user"></i> ${s.pppoeUser}</span>` : `<span style="color:var(--text-secondary)">-</span>`;

        tr.innerHTML = `
            <td><strong>${s.name}</strong></td>
            <td>${pppoeStr}</td>
            <td><span class="status-badge ${badgeClass}">${s.status}</span></td>
            <td class="${rxClass}"><strong>${s.rxPower}</strong></td>
            <td>${s.status === 'Online' ? s.txPower : '-'}</td>
        `;
        DOM.intfTable.appendChild(tr);
    });
}

// Start
init();
