const express = require('express');
const cors = require('cors');
const snmp = require('net-snmp');
const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const { RouterOSAPI } = require('node-routeros');
const { Telnet } = require('telnet-client');

const app = express();
const PORT = process.env.PORT || 3000;

// Multi-Vendor OID and Logic Mapping
const VENDOR_CONFIG = {
    bdcom: {
        oids: {
            rx: '1.3.6.1.4.1.3320.101.10.5.1.5',
            tx: '1.3.6.1.4.1.3320.101.10.5.1.6',
            onuMac: '1.3.6.1.4.1.3320.101.10.1.1.3'
        },
        multiplier: 10,
        useTelnet: true
    },
    'v-sol': {
        oids: {
            rx: '1.3.6.1.4.1.37950.1.1.5.12.1.25.1.4',
            tx: '1.3.6.1.4.1.37950.1.1.5.12.1.25.1.3'
        },
        multiplier: 100, // V-SOL often uses 0.01 dBm precision
        useTelnet: false // Standard Bridge-MIB usually works
    },
    generic: {
        oids: {
            rx: '1.3.6.1.4.1.3320.101.10.5.1.5', // Defaulting to wide-spread branches
            tx: '1.3.6.1.4.1.3320.101.10.5.1.6'
        },
        multiplier: 10,
        useTelnet: false
    }
};

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const db = new sqlite3.Database('./devices.db', (err) => {
    if (err) console.error('Could not connect to database', err);
    else console.log('Connected to SQLite database');
});

db.run(`CREATE TABLE IF NOT EXISTS devices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT DEFAULT 'olt',
    name TEXT,
    ip TEXT,
    community TEXT,
    brand TEXT,
    uplink_id INTEGER,
    apiUser TEXT,
    apiPass TEXT
)`);

app.get('/api/devices', (req, res) => {
    db.all('SELECT id, type, name, ip, brand, uplink_id FROM devices', [], (err, rows) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ devices: rows });
    });
});

app.post('/api/devices', (req, res) => {
    const { type, name, ip, community, brand, uplink_id, apiUser, apiPass } = req.body;
    
    if (type === 'mikrotik') {
        const ipParts = ip.split(':');
        const apiPort = ipParts[1] ? parseInt(ipParts[1]) : 8728;
        const api = new RouterOSAPI({ host: ipParts[0], port: apiPort, user: apiUser, password: apiPass, timeout: 3000 });
        api.connect().then(() => {
            api.write('/system/resource/print').then(results => {
                const osVersion = results.length > 0 ? `RouterOS v${results[0].version}` : 'MikroTik Router';
                api.close();
                db.run('INSERT INTO devices (type, name, ip, apiUser, apiPass) VALUES (?, ?, ?, ?, ?)', 
                [type, name, ip, apiUser, apiPass], function(err) {
                    if (err) return res.status(500).json({ success: false, error: err.message });
                    res.json({ success: true, id: this.lastID, osVersion });
                });
            }).catch(e => { api.close(); res.status(400).json({ success: false, message: 'RouterOS query failed: ' + (e.message || String(e)) }); });
        }).catch(err => {
            const errMsg = err ? (err.message || JSON.stringify(err) || String(err)) : 'Unknown Error';
            res.status(400).json({ success: false, message: 'Could not connect to MikroTik API: ' + errMsg });
        });
        return;
    }

    // OLT Validation
    const session = snmp.createSession(ip, community, { version: snmp.Version2c, timeouts: [2000] });
    session.get(['1.3.6.1.2.1.1.1.0'], (error, varbinds) => {
        if (error) {
            session.close();
            return res.status(400).json({ success: false, message: 'SNMP Verification failed: ' + error.message });
        }
        let sysDescr = !snmp.isVarbindError(varbinds[0]) ? varbinds[0].value.toString() : '';
        session.close();

        const devBrand = brand || 'generic';
        db.run('INSERT INTO devices (type, name, ip, community, brand, uplink_id, apiUser, apiPass) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', 
        ['olt', name, ip, community, devBrand, uplink_id, apiUser, apiPass], function(err) {
            if (err) return res.status(500).json({ success: false, error: err.message });
            res.json({ success: true, id: this.lastID, sysDescr });
        });
    });
});

app.delete('/api/devices/:id', (req, res) => {
    db.run('DELETE FROM devices WHERE id = ?', req.params.id, function() {
        res.json({ deleted: this.changes });
    });
});

app.get('/api/devices/:id/stats', (req, res) => {
    const { id } = req.params;
    db.get('SELECT * FROM devices WHERE id = ?', [id], async (err, device) => {
        if (err || !device) return res.status(404).json({ success: false, error: 'Device error' });
        
        try {
            const vendor = VENDOR_CONFIG[device.brand] || VENDOR_CONFIG.generic;
            let activePPPoE = [];

            // 1. Fetch PPPoE Sessions
            if (device.uplink_id) {
                try {
                    const uplink = await new Promise((rs, rj) => db.get('SELECT * FROM devices WHERE id = ?', [device.uplink_id], (e, r) => e ? rj(e) : rs(r)));
                    if (uplink && uplink.type === 'mikrotik') {
                        const ipParts = uplink.ip.split(':');
                        const host = ipParts[0];
                        const port = ipParts[1] ? parseInt(ipParts[1]) : 8728;
                        
                        const api = new RouterOSAPI({ host, port, user: uplink.apiUser, password: uplink.apiPass, timeout: 5000 });
                        await api.connect().catch(e => { throw new Error(`Connection failed: ${e.message}`); });
                        activePPPoE = await api.write('/ppp/active/print');
                        api.close();
                        console.log(`Successfully fetched ${activePPPoE.length} active sessions from MikroTik.`);
                    }
                } catch(e) { 
                    console.error(`MikroTik Fetch Error (${device.name}):`, e.message); 
                }
            }

            // 2. Telnet Scraper (BDCOM Only)
            let cliMacs = {};
            if (device.type === 'olt' && device.apiUser && device.apiPass && vendor.useTelnet) {
                try {
                    const connection = new Telnet();
                    await connection.connect({
                        host: device.ip, port: 23, shellPrompt: /.*[>#]$/, 
                        loginPrompt: /Username:|login:/i, passwordPrompt: /Password:/i,
                        username: device.apiUser, password: device.apiPass, timeout: 5000, execTimeout: 5000
                    });
                    await connection.exec('enable').catch(()=>{});
                    await connection.exec(device.apiPass).catch(()=>{});
                    await connection.exec('config').catch(()=>{});
                    await connection.exec('terminal length 0').catch(()=>{});
                    
                    let combined = '';
                    for (let i = 1; i <= 8; i++) {
                        const out = await connection.exec(`show mac address-table interface ePON 0/${i}`).catch(() => '');
                        combined += out + "\n";
                    }
                    await connection.end();

                    const regex = /([a-f0-9]{4}\.[a-f0-9]{4}\.[a-f0-9]{4})\s+DYNAMIC\s+([a-zA-Z0-9\/\:]+)/ig;
                    let m;
                    while ((m = regex.exec(combined)) !== null) {
                        const hex = m[1].replace(/\./g, '').match(/.{1,2}/g).join(':').toLowerCase();
                        let port = m[2].toUpperCase().trim();
                        if (port.startsWith('EPON ')) port = port.replace('EPON ', 'EPON');
                        cliMacs[hex] = port;
                    }
                } catch(e) { console.log("Telnet Scraper Error:", e.message); }
            }

            // 3. SNMP Stats
            const session = snmp.createSession(device.ip, device.community, { version: snmp.Version2c, timeout: 2500 });
            const walk = (baseOid) => new Promise(rs => {
                const results = {};
                session.subtree(baseOid, vbs => vbs.forEach(vb => {
                    const oidStr = vb.oid.toString();
                    const suffix = oidStr.replace(baseOid + '.', '').replace(baseOid, '');
                    results[suffix] = vb.value;
                }), () => rs(results));
            });

            const ifDescr = await walk('1.3.6.1.2.1.2.2.1.2');
            const opStatus = await walk('1.3.6.1.2.1.2.2.1.8');
            const rxPowers = await walk(vendor.oids.rx);
            const txPowers = await walk(vendor.oids.tx);
            const onuMacs = await walk('1.3.6.1.4.1.3320.101.10.1.1.3');

            let stats = [];
            for (const k in rxPowers) {
                const rxRaw = Number(rxPowers[k]);
                const name = ifDescr[k] ? ifDescr[k].toString() : `ONU-${k}`;
                const status = (rxRaw === 65535 || rxRaw <= -400 || rxRaw === 0 || opStatus[k] === 2) ? 'Offline' : 'Online';
                const rx = status === 'Offline' ? 'Offline' : (rxRaw / vendor.multiplier).toFixed(2);
                const txRaw = Number(txPowers[k]) || 0;
                const tx = (txRaw === 65535 || status === 'Offline' || !txRaw) ? '-' : (txRaw / vendor.multiplier).toFixed(2);
                stats.push({ name, rxPower: rx, txPower: tx, status, pppoeUser: '-' });
            }

            // 4. Cross-Reference
            if (activePPPoE.length > 0) {
                const macToIf = {};
                for (const k in onuMacs) {
                    try {
                        const hex = onuMacs[k].toString('hex').match(/.{1,2}/g).join(':').toLowerCase();
                        macToIf[hex] = k;
                    } catch(e) {}
                }

                activePPPoE.forEach(ppp => {
                    if (!ppp['caller-id']) return;
                    const mac = ppp['caller-id'].split('/')[0].toLowerCase();
                    if (cliMacs[mac]) {
                        const s = stats.find(x => x.name.toUpperCase() === cliMacs[mac].toUpperCase());
                        if (s) s.pppoeUser = ppp.name;
                    } else if (macToIf[mac]) {
                        const ifIndex = macToIf[mac];
                        if (ifDescr[ifIndex]) {
                            const s = stats.find(x => x.name === ifDescr[ifIndex].toString());
                            if (s) s.pppoeUser = ppp.name;
                        }
                    }
                });
            }

            session.close();
            res.json({ success: true, deviceName: device.name, stats });

        } catch(e) {
            console.error("Critical Route Error:", e.message);
            res.status(500).json({ success: false, error: e.message });
        }
    });
});

app.listen(PORT, () => console.log(`OLT Monitor running on http://localhost:${PORT}`));
