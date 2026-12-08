// ── Alert Rule History & Manual Test Modal ─────────────────────────────────
let currentHistoryAlertUid = null;

function openAlertHistoryForAlert(uid) {
    const row = alertRows.find(r => r.uid === uid);
    if (!row) return;
    currentHistoryAlertUid = uid;

    const isCustom = row.alertKey === '__custom__';
    const def = isCustom ? null : ALERT_TYPES[row.alertKey];
    const isDeviceEvent = row.alertKey === 'device_event';
    const alertTitle = isCustom
        ? (row.name || 'Custom Rule')
        : isDeviceEvent
        ? (row.params?.event_label || row.params?.sensor_key || 'Device Event')
        : (def?.label || row.alertKey);

    const device = devices.find(d => d.id === editingDeviceId);
    const devName = device ? device.name : (editingDeviceId ? `Device #${editingDeviceId}` : 'New Vehicle');

    let modal = document.getElementById('alertRuleHistoryModal');
    if (!modal) {
        modal = document.createElement('div');
        modal.className = 'modal';
        modal.id = 'alertRuleHistoryModal';
        modal.style.zIndex = '10050';
        modal.innerHTML = `
            <div class="modal-content" style="max-width:960px;width:95%;height:auto;max-height:86vh;display:flex;flex-direction:column;border-radius:16px;box-shadow:0 20px 40px rgba(0,0,0,0.45);">
                <div class="modal-header" style="padding:1.1rem 1.4rem;border-bottom:1px solid var(--border-color);">
                    <div>
                        <h2 class="modal-title" style="display:flex;align-items:center;gap:0.5rem;" id="alertRuleHistoryTitle">
                            <i class="mdi mdi-history" style="color:var(--accent-primary);"></i>
                            <span>Alert History</span>
                        </h2>
                        <div id="alertRuleHistorySubtitle" style="display:flex;align-items:center;gap:0.5rem;font-size:0.82rem;color:var(--text-muted);margin-top:0.35rem;"></div>
                    </div>
                    <button type="button" class="modal-close" onclick="closeAlertRuleHistoryModal()"><i class="mdi mdi-close"></i></button>
                </div>

                <div style="padding:0.85rem 1.4rem;background:var(--bg-tertiary);border-bottom:1px solid var(--border-color);display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:0.75rem;">
                    <div style="display:flex;align-items:center;gap:0.5rem;font-size:0.84rem;color:var(--text-secondary);">
                        <i class="mdi mdi-broadcast" style="color:var(--accent-primary);font-size:1.1rem;"></i>
                        <span>Trigger a real-time test alert across all configured channels & recipients.</span>
                    </div>
                    <div style="display:flex;align-items:center;gap:0.5rem;">
                        <button type="button" class="btn btn-primary" id="btnTriggerTestAlert" onclick="triggerTestAlertForCurrentRule()" style="font-size:0.84rem;padding:0.42rem 0.95rem;font-weight:600;">
                            <i class="mdi mdi-bell-ring-outline"></i> Trigger Test Alert
                        </button>
                        <button type="button" class="btn btn-secondary" onclick="loadAlertRuleHistoryData()" title="Refresh history" style="font-size:0.84rem;padding:0.42rem 0.75rem;">
                            <i class="mdi mdi-refresh"></i> Refresh
                        </button>
                    </div>
                </div>

                <div class="modal-scrollable" style="padding:1.2rem 1.4rem;flex:1;overflow-y:auto;min-height:0;">
                    <div id="alertRuleHistoryLoading" style="text-align:center;padding:3rem;color:var(--text-muted);">
                        <i class="mdi mdi-loading mdi-spin" style="font-size:2rem;color:var(--accent-primary);margin-bottom:0.5rem;display:inline-block;"></i>
                        <div style="font-size:0.9rem;">Loading alert history...</div>
                    </div>
                    <div id="alertRuleHistoryEmpty" style="display:none;text-align:center;padding:3.5rem 2rem;color:var(--text-muted);background:var(--bg-secondary);border:1px dashed var(--border-color);border-radius:12px;">
                        <i class="mdi mdi-bell-off-outline" style="font-size:2.8rem;opacity:0.45;margin-bottom:0.75rem;display:inline-block;color:var(--text-secondary);"></i>
                        <div style="font-weight:600;font-size:1rem;color:var(--text-primary);margin-bottom:0.35rem;">No alert history recorded yet</div>
                        <div style="font-size:0.85rem;color:var(--text-secondary);">Click <strong>"Trigger Test Alert"</strong> above to dispatch and verify notifications.</div>
                    </div>
                    <div class="alerts-table-wrap alert-history-wrap" id="alertRuleHistoryTableWrap" style="display:none;border:1px solid var(--border-color);border-radius:12px;overflow-x:auto;background:var(--bg-secondary);">
                        <table class="alert-history-table raw-data-table" id="alertRuleHistoryTable" style="width:100%;min-width:760px;">
                            <thead>
                                <tr>
                                    <th style="width:145px;">Date / Time</th>
                                    <th style="width:95px;">Severity</th>
                                    <th>Message</th>
                                    <th style="width:230px;">Channels Triggered</th>
                                    <th style="width:200px;">Recipients &amp; Status</th>
                                </tr>
                            </thead>
                            <tbody id="alertRuleHistoryTableBody"></tbody>
                        </table>
                    </div>
                </div>

                <div class="modal-footer" style="padding:0.85rem 1.4rem;border-top:1px solid var(--border-color);">
                    <button type="button" class="btn btn-secondary" onclick="closeAlertRuleHistoryModal()">Close</button>
                </div>
            </div>`;
        document.body.appendChild(modal);
    }

    const titleEl = document.getElementById('alertRuleHistoryTitle');
    if (titleEl) {
        titleEl.innerHTML = `
            <i class="mdi mdi-history" style="color:var(--accent-primary);"></i>
            <span>${_esc(alertTitle)} History</span>
        `;
    }
    const subEl = document.getElementById('alertRuleHistorySubtitle');
    if (subEl) {
        subEl.innerHTML = `
            <span style="background:var(--bg-hover);border:1px solid var(--border-color);padding:0.15rem 0.5rem;border-radius:6px;font-size:0.78rem;font-weight:600;color:var(--text-primary);"><i class="mdi mdi-car"></i> ${_esc(devName)}</span>
            <span style="background:rgba(59,130,246,0.12);border:1px solid rgba(59,130,246,0.25);padding:0.15rem 0.5rem;border-radius:6px;font-size:0.78rem;font-weight:600;color:var(--accent-primary);"><i class="mdi mdi-bell-ring-outline"></i> ${_esc(alertTitle)}</span>
        `;
    }

    modal.classList.add('active');
    loadAlertRuleHistoryData();
}

function closeAlertRuleHistoryModal() {
    currentHistoryAlertUid = null;
    document.getElementById('alertRuleHistoryModal')?.classList.remove('active');
}
window.closeAlertRuleHistoryModal = closeAlertRuleHistoryModal;

function _matchesAlertRuleRow(item, row) {
    if (!item || !row) return false;
    const meta = item.alert_metadata || {};
    const itemType = String(item.alert_type || '').toLowerCase();
    const itemMsg = String(item.message || '').toLowerCase();
    const alertKey = row.alertKey;

    if (alertKey === 'device_event') {
        const sensorKey = String(row.params?.sensor_key || '').trim().toLowerCase();
        const eventLabel = String(row.params?.event_label || '').trim().toLowerCase();

        const metaSensor = String(meta.sensor_key || meta.params?.sensor_key || '').trim().toLowerCase();
        const metaLabel = String(meta.event_label || meta.rule_name || meta.params?.event_label || '').trim().toLowerCase();

        // 1. Direct sensor key match
        if (sensorKey && metaSensor && sensorKey === metaSensor) return true;

        // 2. Direct event label match
        if (eventLabel && metaLabel && eventLabel === metaLabel) return true;

        // 3. Message prefix / match (e.g. "Alarm: reported by device.")
        if (eventLabel && itemMsg.startsWith(eventLabel)) return true;
        if (sensorKey && itemMsg.startsWith(sensorKey)) return true;
        if (eventLabel && itemMsg.includes(eventLabel)) return true;

        // 4. If sensor_key or label is present in metadata
        if (sensorKey && (metaSensor === sensorKey || itemMsg.includes(sensorKey))) return true;
        if (eventLabel && (metaLabel === eventLabel || itemMsg.includes(eventLabel))) return true;

        return false;
    }

    if (alertKey === '__custom__') {
        // Exclude native hardware device events
        if (meta.config_key === 'device_event' || meta.sensor_key) return false;
        if (itemType !== 'custom' && itemType !== '__custom__') return false;

        const ruleName = String(row.name || '').trim().toLowerCase();
        const ruleCond = String(row.rule || '').trim();

        const metaRuleName = String(meta.rule_name || '').trim().toLowerCase();
        const metaCond = String(meta.rule_condition || '').trim();

        if (ruleName && metaRuleName && ruleName === metaRuleName) return true;
        if (ruleCond && metaCond && ruleCond === metaCond) return true;
        if (ruleName && itemMsg.includes(ruleName)) return true;

        if (!ruleName && !ruleCond) return true;
        return false;
    }

    if (alertKey === 'geofence_alert') {
        const isGfType = ['geofence_alert', 'geofence_enter', 'geofence_exit', 'geofence'].includes(itemType) || meta.config_key === 'geofence_alert';
        if (!isGfType) return false;

        const rowGfId = row.params?.geofence_id != null ? String(row.params.geofence_id) : '';
        const rowGfName = String(row.params?.geofence_name || '').trim().toLowerCase();

        const metaGfId = meta.geofence_id != null ? String(meta.geofence_id) : (meta.params?.geofence_id != null ? String(meta.params.geofence_id) : '');
        const metaGfName = String(meta.geofence_name || meta.params?.geofence_name || '').trim().toLowerCase();

        if (rowGfId && metaGfId) {
            return rowGfId === metaGfId;
        }
        if (rowGfName && metaGfName) {
            return rowGfName === metaGfName;
        }
        if (rowGfName && itemMsg.includes(rowGfName)) {
            return true;
        }
        if (!rowGfId && !rowGfName) return true;
        return false;
    }

    if (alertKey === 'proximity_alert') {
        const isProxType = ['proximity_alert', 'proximity_enter', 'proximity_exit', 'proximity'].includes(itemType) || meta.config_key === 'proximity_alert';
        if (!isProxType) return false;

        const rowTargetId = row.params?.target_device_id != null ? String(row.params.target_device_id) : '';
        const metaTargetId = meta.target_device_id != null ? String(meta.target_device_id) : (meta.params?.target_device_id != null ? String(meta.params.target_device_id) : '');
        if (rowTargetId && metaTargetId) return rowTargetId === metaTargetId;
        if (!rowTargetId) return true;
        return false;
    }

    if (alertKey === 'maintenance_alert') {
        const isMaint = ['maintenance_alert', 'maintenance'].includes(itemType) || meta.config_key === 'maintenance_alert';
        if (!isMaint) return false;

        const rowType = String(row.params?.maintenance_type || '').toLowerCase();
        const rowLabel = String(row.params?.custom_label || '').trim().toLowerCase();

        const metaType = String(meta.params?.maintenance_type || meta.maintenance_type || '').toLowerCase();
        const metaLabel = String(meta.params?.custom_label || meta.custom_label || '').trim().toLowerCase();

        if (rowType === 'custom' && rowLabel) {
            if (metaLabel && metaLabel === rowLabel) return true;
            if (itemMsg.includes(rowLabel)) return true;
            return false;
        }
        if (rowType && metaType) {
            return rowType === metaType;
        }
        if (rowType && itemMsg.includes(rowType.replace(/_/g, ' '))) {
            return true;
        }
        if (!rowType && !rowLabel) return true;
        return false;
    }

    if (alertKey === 'speed_tolerance') {
        return ['speed_tolerance', 'speeding', 'speed'].includes(itemType) || meta.config_key === 'speed_tolerance' || itemMsg.includes('speed');
    }

    if (alertKey === 'idle_timeout_minutes') {
        return ['idle_timeout_minutes', 'idling', 'idle'].includes(itemType) || meta.config_key === 'idle_timeout_minutes' || itemMsg.includes('idle');
    }

    if (alertKey === 'towing_threshold_meters') {
        return ['towing_threshold_meters', 'towing'].includes(itemType) || meta.config_key === 'towing_threshold_meters' || itemMsg.includes('towing');
    }

    if (alertKey === 'low_battery') {
        return ['low_battery', 'battery'].includes(itemType) || meta.config_key === 'low_battery' || itemMsg.includes('battery');
    }

    if (alertKey === 'offline_detection') {
        return ['offline_detection', 'offline'].includes(itemType) || meta.config_key === 'offline_detection' || itemMsg.includes('offline');
    }

    if (alertKey === 'no_driver' || alertKey === 'beacon_driver_id') {
        return ['no_driver', 'beacon_driver_id', 'unauthorized_driver'].includes(itemType) || meta.config_key === alertKey || itemMsg.includes('driver');
    }

    if (alertKey === 'route_waypoint_skipped') {
        return ['route_waypoint_skipped', 'route_completed'].includes(itemType) || meta.config_key === alertKey;
    }

    if (alertKey === 'route_off_route') {
        return itemType === 'route_off_route' || meta.config_key === alertKey;
    }

    return itemType === alertKey || meta.config_key === alertKey;
}

async function loadAlertRuleHistoryData() {
    const row = alertRows.find(r => r.uid === currentHistoryAlertUid);
    if (!row) return;

    const loadingEl = document.getElementById('alertRuleHistoryLoading');
    const emptyEl   = document.getElementById('alertRuleHistoryEmpty');
    const wrapEl    = document.getElementById('alertRuleHistoryTableWrap');
    const tableEl   = document.getElementById('alertRuleHistoryTable');
    const tbody     = document.getElementById('alertRuleHistoryTableBody');

    if (loadingEl) loadingEl.style.display = 'block';
    if (emptyEl) emptyEl.style.display = 'none';
    if (wrapEl) wrapEl.style.display = 'none';
    if (tableEl) tableEl.style.display = 'none';

    try {
        const deviceId = editingDeviceId;
        const typeAliases = {
            'device_event': 'device_event,custom',
            '__custom__': 'custom',
            'speed_tolerance': 'speed_tolerance,speeding',
            'idle_timeout_minutes': 'idle_timeout_minutes,idling',
            'towing_threshold_meters': 'towing_threshold_meters,towing',
            'geofence_alert': 'geofence_alert,geofence_enter,geofence_exit',
            'proximity_alert': 'proximity_alert,proximity_enter,proximity_exit',
            'maintenance_alert': 'maintenance_alert,maintenance',
            'low_battery': 'low_battery',
            'offline_detection': 'offline_detection,offline',
            'no_driver': 'no_driver,unauthorized_driver',
            'beacon_driver_id': 'beacon_driver_id,unauthorized_driver',
            'route_waypoint_skipped': 'route_waypoint_skipped,route_completed',
            'route_off_route': 'route_off_route',
        };
        const queryType = typeAliases[row.alertKey] || (row.alertKey === '__custom__' ? 'custom' : row.alertKey);

        let url = `${API_BASE}/alerts/report?limit=300`;
        if (deviceId) url += `&device_ids=${deviceId}`;
        if (queryType) url += `&alert_type=${encodeURIComponent(queryType)}`;

        const res = await apiFetch(url);
        if (!res.ok) throw new Error('Failed to load alert history');
        let data = await res.json();

        // Strictly filter to only alerts that match the specific clicked rule / category
        if (Array.isArray(data)) {
            data = data.filter(item => _matchesAlertRuleRow(item, row));
        }

        if (loadingEl) loadingEl.style.display = 'none';

        if (!data || !data.length) {
            if (emptyEl) emptyEl.style.display = 'block';
            if (wrapEl) wrapEl.style.display = 'none';
            if (tableEl) tableEl.style.display = 'none';
            return;
        }

        if (emptyEl) emptyEl.style.display = 'none';
        if (wrapEl) wrapEl.style.display = 'block';
        if (tableEl) tableEl.style.display = 'table';
        if (tbody) {
            // Group records by alert event: same alert_type, same message, same device_id, timestamp within 5 seconds
            const groups = [];
            data.forEach(item => {
                const raw = String(item.created_at || '');
                const dtObj = new Date(raw.endsWith('Z') || raw.includes('+') ? raw : raw + 'Z');
                const timeMs = dtObj.getTime();

                const match = groups.find(g =>
                    g.alert_type === item.alert_type &&
                    g.message === item.message &&
                    (!item.device_id || !g.device_id || g.device_id === item.device_id) &&
                    !isNaN(timeMs) && !isNaN(g.timeMs) &&
                    Math.abs(g.timeMs - timeMs) <= 5000
                );

                const recipient = {
                    userId: item.user_id,
                    username: item.username || (item.user_id ? `User #${item.user_id}` : 'User'),
                    is_read: !!item.is_read
                };

                if (match) {
                    if (!match.recipients.some(r => r.userId === item.user_id && r.username === recipient.username)) {
                        match.recipients.push(recipient);
                    }
                    const newStatuses = item.channel_status || item.alert_metadata?.channel_status || [];
                    newStatuses.forEach(st => {
                        const exists = match.channel_status.some(existing =>
                            existing.name === st.name &&
                            existing.status === st.status &&
                            existing.recipient === st.recipient
                        );
                        if (!exists) {
                            match.channel_status.push(st);
                        }
                    });
                } else {
                    const initialStatuses = [ ...(item.channel_status || item.alert_metadata?.channel_status || []) ];
                    groups.push({
                        ...item,
                        timeMs,
                        dtObj,
                        recipients: [recipient],
                        channel_status: initialStatuses
                    });
                }
            });

            tbody.innerHTML = groups.map(group => {
                let ts = '—';
                if (group.dtObj && !isNaN(group.dtObj.getTime())) {
                    const datePart = typeof formatDateValue === 'function' ? formatDateValue(group.dtObj) : group.dtObj.toLocaleDateString();
                    const timePart = typeof formatTimeValue === 'function' ? formatTimeValue(group.dtObj, { withSeconds: true }) : group.dtObj.toLocaleTimeString();
                    ts = `<span style="display:block;font-weight:600;color:var(--text-primary);font-size:0.84rem;">${_esc(datePart)}</span><span style="display:block;color:var(--text-muted);font-size:0.75rem;">${_esc(timePart)}</span>`;
                }
                const sev = (group.severity || 'warning').toLowerCase();
                const sevClass = (sev === 'critical' || sev === 'high') ? 'sev-critical' : (sev === 'warning' ? 'sev-warning' : 'sev-info');

                // Format channel badges matching the enhanced design
                const channelStatuses = group.channel_status || [];
                let chHtml = '';
                if (channelStatuses && channelStatuses.length) {
                    chHtml = channelStatuses.map(ch => {
                        const name = ch.name || 'Channel';
                        const nameLower = name.toLowerCase();
                        let icon = 'mdi-bullhorn-outline';
                        if (nameLower.includes('push')) icon = 'mdi-bell-ring-outline';
                        else if (nameLower.includes('email') || nameLower.includes('mail')) icon = 'mdi-email-outline';
                        else if (nameLower.includes('voip') || nameLower.includes('call') || nameLower.includes('phone') || nameLower.includes('sip')) icon = 'mdi-phone-in-talk-outline';
                        else if (nameLower.includes('telegram')) icon = 'mdi-telegram';
                        else if (nameLower.includes('discord')) icon = 'mdi-discord';
                        else if (nameLower.includes('slack')) icon = 'mdi-slack';
                        else if (nameLower.includes('webhook')) icon = 'mdi-webhook';

                        const isOk = ch.status === 'sent' || ch.status === 'delivered' || ch.status === 'success';
                        const isSkipped = ch.status === 'skipped';
                        const stateClass = isOk ? 'sent' : (isSkipped ? 'skipped' : 'failed');
                        const stateIcon = isOk ? 'mdi-check' : (isSkipped ? 'mdi-minus' : 'mdi-close');

                        let titleText = `${name}: ${ch.status || 'unknown'}`;
                        if (ch.error) titleText += ` (${ch.error})`;

                        return `<span class="alert-hist-channel-badge ${stateClass}" title="${_esc(titleText)}"><i class="mdi ${icon}"></i> <span>${_esc(name)}</span> <i class="mdi ${stateIcon}" style="font-size:0.7rem;opacity:0.85;"></i></span>`;
                    }).join(' ');
                } else {
                    chHtml = '<span style="color:var(--text-muted);font-size:0.78rem;">—</span>';
                }

                // Recipients & read status badges
                const totalRecipients = group.recipients.length;
                const readCount = group.recipients.filter(r => r.is_read).length;

                let recipientsHtml = '';
                if (totalRecipients > 1) {
                    const allRead = readCount === totalRecipients;
                    const noneRead = readCount === 0;
                    const summaryColor = allRead ? '#10b981' : (noneRead ? 'var(--text-muted)' : '#f59e0b');
                    const summaryIcon = allRead ? 'mdi-check-all' : (noneRead ? 'mdi-clock-outline' : 'mdi-progress-check');

                    const badgesHtml = group.recipients.map(r => {
                        if (r.is_read) {
                            return `<span class="badge" title="${_esc(r.username)}: Read" style="display:inline-flex;align-items:center;gap:0.25rem;background:rgba(16,185,129,0.12);color:#10b981;border:1px solid rgba(16,185,129,0.3);font-size:0.72rem;padding:0.18rem 0.45rem;border-radius:6px;font-weight:600;">
                                <i class="mdi mdi-check-circle" style="font-size:0.72rem;"></i>
                                <span>${_esc(r.username)}</span>
                            </span>`;
                        } else {
                            return `<span class="badge" title="${_esc(r.username)}: Unread" style="display:inline-flex;align-items:center;gap:0.25rem;background:rgba(245,158,11,0.12);color:#f59e0b;border:1px solid rgba(245,158,11,0.28);font-size:0.72rem;padding:0.18rem 0.45rem;border-radius:6px;font-weight:600;">
                                <i class="mdi mdi-clock-outline" style="font-size:0.72rem;"></i>
                                <span>${_esc(r.username)}</span>
                            </span>`;
                        }
                    }).join('');

                    recipientsHtml = `
                        <div>
                            <div style="display:flex;align-items:center;gap:0.35rem;font-size:0.72rem;font-weight:700;color:${summaryColor};margin-bottom:0.35rem;">
                                <i class="mdi ${summaryIcon}"></i>
                                <span>${readCount} of ${totalRecipients} Read</span>
                            </div>
                            <div style="display:flex;flex-wrap:wrap;gap:0.3rem;">
                                ${badgesHtml}
                            </div>
                        </div>
                    `;
                } else if (totalRecipients === 1) {
                    const r = group.recipients[0];
                    if (r.is_read) {
                        recipientsHtml = `
                            <div style="display:flex;align-items:center;gap:0.3rem;">
                                <span class="badge" title="${_esc(r.username)}: Read" style="display:inline-flex;align-items:center;gap:0.35rem;background:rgba(16,185,129,0.12);color:#10b981;border:1px solid rgba(16,185,129,0.28);font-size:0.74rem;padding:0.2rem 0.55rem;border-radius:6px;font-weight:600;">
                                    <i class="mdi mdi-check-circle" style="font-size:0.8rem;"></i>
                                    <span>${_esc(r.username)}</span>
                                    <span style="font-size:0.68rem;opacity:0.85;font-weight:500;">(Read)</span>
                                </span>
                            </div>
                        `;
                    } else {
                        recipientsHtml = `
                            <div style="display:flex;align-items:center;gap:0.3rem;">
                                <span class="badge" title="${_esc(r.username)}: Unread" style="display:inline-flex;align-items:center;gap:0.35rem;background:rgba(59,130,246,0.12);color:var(--accent-primary);border:1px solid rgba(59,130,246,0.28);font-size:0.74rem;padding:0.2rem 0.55rem;border-radius:6px;font-weight:700;">
                                    <i class="mdi mdi-clock-outline" style="font-size:0.8rem;"></i>
                                    <span>${_esc(r.username)}</span>
                                    <span style="font-size:0.68rem;opacity:0.85;font-weight:500;">(Unread)</span>
                                </span>
                            </div>
                        `;
                    }
                } else {
                    recipientsHtml = '<span style="color:var(--text-muted);font-size:0.78rem;">—</span>';
                }

                return `
                    <tr style="vertical-align: top;">
                        <td style="white-space:nowrap;line-height:1.35;">${ts}</td>
                        <td><span class="severity-badge ${sevClass}" style="font-size:0.72rem;padding:0.2rem 0.55rem;text-transform:capitalize;font-weight:700;">${_esc(sev)}</span></td>
                        <td style="font-size:0.85rem;color:var(--text-primary);max-width:280px;line-height:1.45;word-break:break-word;font-weight:500;">${_esc(group.message || '')}</td>
                        <td><div style="display:flex;flex-wrap:wrap;gap:0.3rem;">${chHtml}</div></td>
                        <td>${recipientsHtml}</td>
                    </tr>
                `;
            }).join('');
        }
    } catch (err) {
        if (loadingEl) loadingEl.style.display = 'none';
        if (emptyEl) {
            emptyEl.style.display = 'block';
            emptyEl.innerHTML = `<span style="color:var(--accent-danger);">Failed to load history: ${_esc(err.message)}</span>`;
        }
    }
}

async function triggerTestAlertForCurrentRule() {
    const row = alertRows.find(r => r.uid === currentHistoryAlertUid);
    if (!row) return;

    if (!editingDeviceId) {
        showAlert({ title: 'Device not saved', message: 'Please save the vehicle before triggering test alerts.', type: 'warning' });
        return;
    }

    const btn = document.getElementById('btnTriggerTestAlert');
    const originalText = btn ? btn.innerHTML : '';
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="mdi mdi-loading mdi-spin"></i> Dispatching...';
    }

    try {
        const isCustom = row.alertKey === '__custom__';
        const isDeviceEvent = row.alertKey === 'device_event';
        const alertType = isCustom ? 'custom' : row.alertKey;
        const ruleName = isCustom
            ? row.name
            : isDeviceEvent
            ? (row.params?.event_label || row.params?.sensor_key || 'Device Event')
            : (ALERT_TYPES[row.alertKey]?.label || row.alertKey);

        let ruleParams = row.params ? { ...row.params } : (row.value != null ? { value: row.value } : {});
        if (row.alertKey === 'geofence_alert' || ruleParams.geofence_id) {
            const foundGf = cachedGeofenceOptions.find(o => String(o.value) === String(ruleParams.geofence_id));
            if (foundGf && foundGf.label) {
                ruleParams.geofence_name = foundGf.label;
            }
        }
        if (row.alertKey === 'proximity_alert' || ruleParams.target_device_id) {
            const foundDev = cachedDeviceOptions.find(o => String(o.value) === String(ruleParams.target_device_id));
            if (foundDev && (foundDev.name || foundDev.label)) {
                ruleParams.target_device_name = foundDev.name || foundDev.label;
            }
        }

        const payload = {
            device_id: editingDeviceId,
            alert_type: alertType,
            rule_name: ruleName,
            severity: row.severity || 'warning',
            params: ruleParams,
            channels: row.channels || [],
            notify_user_ids: row.notify_user_ids || null,
            send_push: row.send_push !== false,
            send_email: row.send_email === true,
            send_voip: row.send_voip === true,
        };

        const res = await apiFetch(`${API_BASE}/alerts/test-trigger`, {
            method: 'POST',
            body: JSON.stringify(payload),
        });

        if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            throw new Error(err.detail || 'Test alert dispatch failed');
        }

        const result = await res.json();
        showAlert('Test alert triggered and dispatched successfully!', 'success');

        // Refresh history table
        await loadAlertRuleHistoryData();
    } catch (err) {
        showAlert(err.message || 'Failed to trigger test alert', 'error');
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = originalText;
        }
    }
}

function renderAlertEditorCommandOptions(cmdKey, supportData, currentPayload = '') {
    const box = document.getElementById('editor-command-params-box');
    if (!box) return;

    if (!cmdKey || cmdKey === 'disabled') {
        box.style.display = 'none';
        box.innerHTML = '';
        return;
    }

    const info = (supportData?.command_info || {})[cmdKey] || {};
    const hasFields = info.fields && Array.isArray(info.fields) && info.fields.length > 0;
    const requiresParams = info.requires_params || cmdKey === 'custom' || cmdKey.startsWith('setting:');

    if (!requiresParams && !hasFields) {
        box.style.display = 'none';
        box.innerHTML = '';
        return;
    }

    box.style.display = 'block';
    if (hasFields) {
        let fieldsHtml = `<div style="font-size:0.82rem;font-weight:600;margin-bottom:0.5rem;color:var(--text-secondary);">Command Options & Parameters</div>`;
        info.fields.forEach(f => {
            let val = f.default ?? '';
            if (currentPayload) {
                try {
                    const parsed = JSON.parse(currentPayload);
                    if (parsed && typeof parsed === 'object' && parsed[f.key] !== undefined) {
                        val = parsed[f.key];
                    } else {
                        val = currentPayload;
                    }
                } catch(e) {
                    val = currentPayload;
                }
            }
            fieldsHtml += `
                <div style="margin-bottom:0.5rem;">
                    <label class="form-label" style="font-size:0.78rem;">${_esc(f.label || f.key)}${f.required ? ' *' : ''}</label>
                    <input type="text" class="form-input editor-cmd-param-field" data-key="${_esc(f.key)}" value="${_esc(String(val))}" placeholder="${_esc(f.placeholder || '')}">
                    ${f.help_text ? `<div class="form-help" style="font-size:0.75rem;">${_esc(f.help_text)}</div>` : ''}
                </div>
            `;
        });
        box.innerHTML = fieldsHtml;
    } else {
        box.innerHTML = `
            <div style="margin-top:0.5rem;">
                <label class="form-label" style="font-size:0.82rem;">Command Payload / Parameters</label>
                <input type="text" id="editor-action-command-payload" class="form-input" value="${_esc(currentPayload || '')}" placeholder="Enter command parameters or payload string">
                ${info.description ? `<div class="form-help" style="font-size:0.75rem;">${_esc(info.description)}</div>` : ''}
            </div>
        `;
    }
}

function getSeverityDescription(sev) {
    switch ((sev || '').toLowerCase()) {
        case 'info':
            return '<span style="color:#3b82f6;font-weight:600;">Routine / Informational:</span> Standard in-app notification for general operational awareness.';
        case 'critical':
            return '<span style="color:#ef4444;font-weight:600;">Urgent / High Priority:</span> Screen-pinned mobile push notification requiring interaction, urgent repeating vibration.';
        case 'warning':
        default:
            return '<span style="color:#f59e0b;font-weight:600;">Attention Required:</span> Important threshold violation or warning requiring operator review.';
    }
}
function updateAlertEditorSeverityDesc(sev) {
    const el = document.getElementById('editor-severity-desc');
    if (el) el.innerHTML = getSeverityDescription(sev);
}
window.updateAlertEditorSeverityDesc = updateAlertEditorSeverityDesc;

// ── Alert Editor ──────────────────────────────────────────────────
async function openAlertEditor(uid, draftRow = null) {
    if (typeof syncPublicSystemSettings === 'function') {
        await syncPublicSystemSettings();
    } else {
        await loadPublicSettings();
    }
    const isAddMode = !!draftRow;
    const row = isAddMode ? draftRow : alertRows.find(r => r.uid === uid);
    if (!row) return;
    pendingNewAlertRow = isAddMode ? draftRow : null;
    editingAlertUid = isAddMode ? null : uid;

    const isCustom = row.alertKey === '__custom__';
    const isDeviceEvent = row.alertKey === 'device_event';
    let def        = isCustom ? null : ALERT_TYPES[row.alertKey];

    // Patch geofence options dynamically before rendering
    if (def?.fields?.some(f => f.key === 'geofence_id') && editingDeviceId) {
        const geofenceOptions = await loadGeofencesForDevice(editingDeviceId);
        def = {
            ...def,
            fields: def.fields.map(f =>
                f.key === 'geofence_id' ? { ...f, options: geofenceOptions } : f
            ),
        };
    }

    // Patch driver_select fields dynamically before rendering
    if (def?.fields?.some(f => f.field_type === 'driver_select')) {
        const driverOptions = await _loadDriverOptions();
        def = {
            ...def,
            fields: def.fields.map(f =>
                f.field_type === 'driver_select'
                    ? { ...f, field_type: 'select', options: driverOptions }
                    : f
            ),
        };
    }

    // Patch device_select fields dynamically before rendering
    if (def?.fields?.some(f => f.field_type === 'device_select')) {
        const deviceOptions = _loadDeviceOptions(editingDeviceId);
        cachedDeviceOptions = deviceOptions;
        def = {
            ...def,
            fields: def.fields.map(f =>
                f.field_type === 'device_select'
                    ? { ...f, field_type: 'select', options: deviceOptions }
                    : f
            ),
        };
    }

    const alertLabel = def?.label || (isDeviceEvent ? (row.params?.event_label || row.alertKey) : row.alertKey);
    document.getElementById('alertEditorTitle').textContent = isAddMode
        ? (isCustom ? (row.name ? `Add Custom Rule — ${row.name}` : 'Add Custom Rule') : `Add ${alertLabel}`)
        : (isCustom ? `Edit Custom Rule — ${row.name}` : `Edit ${alertLabel}`);

    const saveBtn = document.getElementById('alertEditorSaveBtn');
    if (saveBtn) {
        const _tr = (k, d) => (typeof window.t === 'function' ? window.t(k, d) : d);
        if (isAddMode) {
            saveBtn.setAttribute('data-i18n', 'management.alertEditor.addAlert');
            saveBtn.textContent = _tr('management.alertEditor.addAlert', 'Add Alert');
        } else {
            saveBtn.setAttribute('data-i18n', 'management.alertEditor.saveAlert');
            saveBtn.textContent = _tr('management.alertEditor.saveAlert', 'Save Alert');
        }
    }

    let fieldsHtml = '';

    if (!isCustom && def?.fields?.length) {
        for (const f of def.fields) {
            const v = row.params?.[f.key] ?? f.default;
            let inputHtml = '';

            if (f.field_type === 'number') {
                const isSpeedField = f.unit === 'km/h';
                const isDistField  = f.unit === 'km';
                const displayVal   = v == null ? '' :
                    isSpeedField ? toDisplaySpeed(v) :
                    isDistField  ? toDisplayDist(v)  : v;
                const displayUnit  = isSpeedField ? speedUnit() :
                    isDistField  ? distUnit()    : (f.unit || '');
                const unitAttr     = isSpeedField ? 'data-unit-type="speed"' :
                    isDistField  ? 'data-unit-type="dist"'  : '';
                inputHtml = `<div style="display:flex;align-items:center;gap:0.75rem;">
                    <input type="number" class="form-input alert-param-input" data-param-key="${f.key}" ${unitAttr}
                           value="${displayVal}"
                           ${f.min_value != null ? `min="${f.min_value}"` : ''}
                           ${f.max_value != null ? `max="${f.max_value}"` : ''}
                           style="max-width:140px;">
                    ${displayUnit ? `<span style="color:var(--text-muted);">${_esc(displayUnit)}</span>` : ''}
                </div>`;
            } else if (f.field_type === 'text') {
                inputHtml = `<input type="text" class="form-input alert-param-input"
                    data-param-key="${f.key}" value="${_esc(v ?? '')}">`;
            } else if (f.field_type === 'checkbox') {
                inputHtml = `<label style="display:flex;align-items:center;gap:0.5rem;cursor:pointer;">
                    <input type="checkbox" class="alert-param-input" data-param-key="${f.key}"
                           ${v ? 'checked' : ''} style="width:auto;">
                    <span style="font-size:0.875rem;">${_esc(f.label)}</span>
                </label>`;
            } else if (f.field_type === 'select') {
                const opts = (f.options || []).map(o => {
                    const preset = o.threshold != null ? ` data-threshold="${o.threshold}"` : '';
                    return `<option value="${_esc(o.value)}"${o.value == v ? ' selected' : ''}${preset}>${_esc(o.label)}</option>`;
                }).join('');
                const updatesAttr = f.updates_field ? ` data-updates-field="${_esc(f.updates_field)}"` : '';
                inputHtml = `<select class="form-input alert-param-input" data-param-key="${f.key}"${updatesAttr}>${opts}</select>`;
            } else if (f.field_type === 'date') {
                inputHtml = `<input type="date" class="form-input alert-param-input" data-param-key="${_esc(f.key)}" value="${_esc(v || '')}">`;
            }

            const showIfAttr = f.show_if
                ? ` data-show-if-key="${_esc(f.show_if.key)}" ` + (
                    f.show_if.values
                        ? `data-show-if-vals='${JSON.stringify(f.show_if.values)}'`
                        : `data-show-if-val="${_esc(String(f.show_if.value))}"`)
                : '';
            const _siCurrent = f.show_if
                ? String(row.params?.[f.show_if.key] ?? def.fields.find(x => x.key === f.show_if.key)?.default)
                : '';
            const showIfHidden = f.show_if
                ? (f.show_if.values
                    ? !f.show_if.values.map(String).includes(_siCurrent)
                    : _siCurrent !== String(f.show_if.value))
                : false;
            const groupStyle = `margin-bottom:1rem;${showIfHidden ? 'display:none;' : ''}`;

            if (f.field_type !== 'checkbox') {
                fieldsHtml += `<div class="form-group" style="${groupStyle}"${showIfAttr}>
                    <label class="form-label">${_esc(f.label)}</label>
                    ${inputHtml}
                    ${f.help_text ? `<div class="form-help">${_esc(f.help_text)}</div>` : ''}
                </div>`;
            } else {
                fieldsHtml += `<div class="form-group" style="${groupStyle}"${showIfAttr}>${inputHtml}</div>`;
            }
        }
    }

    if (isCustom) {
        const durEnabled = row.duration != null;
        const durVal     = row.duration ?? 60;
        fieldsHtml = `
        <div class="form-group" style="margin-bottom:1rem;">
            <label class="form-label">Rule Name</label>
            <input type="text" class="form-input" id="editor-custom-name" value="${_esc(row.name || '')}">
        </div>
        <div class="form-group" style="margin-bottom:1rem;">
            <label class="form-label">Condition</label>
            <input type="text" class="form-input" id="editor-custom-rule" value="${_esc(row.rule || '')}">
            <div class="form-help">e.g. <code>speed &gt; 90 and ignition</code></div>
            <details style="margin-top:0.5rem;">
                <summary style="cursor:pointer;color:var(--text-muted);font-size:0.78rem;"><i class="mdi mdi-information-outline"></i> Syntax reference</summary>
                <div style="margin-top:0.4rem;padding:0.65rem 0.85rem;background:var(--bg-secondary);border-radius:8px;font-size:0.76rem;line-height:1.8;color:var(--text-muted);">
                    <strong style="color:var(--text-secondary);">Attributes:</strong> speed, ignition, satellites, altitude, battery_voltage, fuel_level, temperature, door_open<br>
                    <strong style="color:var(--text-secondary);">Operators:</strong> &gt; &lt; == != &gt;= &lt;= and or not
                </div>
            </details>
        </div>
        <div class="form-group" style="margin-bottom:1rem;">
            <label style="display:flex;align-items:center;gap:0.5rem;cursor:pointer;margin-bottom:0.5rem;">
                <input type="checkbox" id="editor-duration-enabled" ${durEnabled ? 'checked' : ''} style="width:auto;">
                <span class="form-label" style="margin:0;">Require sustained condition</span>
            </label>
            <div style="display:flex;align-items:center;gap:0.5rem;">
                <input type="number" class="form-input" id="editor-duration-input"
                       value="${durVal}" min="1" style="max-width:100px;" ${durEnabled ? '' : 'disabled'}>
                <span style="color:var(--text-muted);">seconds</span>
            </div>
        </div>`;
    } else if (isDeviceEvent) {
        const durEnabled = row.duration != null;
        const durVal     = row.duration ?? 30;
        fieldsHtml = `
        <div class="form-group" style="margin-bottom:1rem;">
            <label class="form-label">Event</label>
            <input type="text" class="form-input" value="${_esc(row.params?.event_label || row.params?.sensor_key || '')}" disabled style="opacity:0.6;">
        </div>
        <div class="form-group" style="margin-bottom:1rem;">
            <label style="display:flex;align-items:center;gap:0.5rem;cursor:pointer;margin-bottom:0.5rem;">
                <input type="checkbox" id="editor-duration-enabled" ${durEnabled ? 'checked' : ''} style="width:auto;">
                <span class="form-label" style="margin:0;">Require sustained condition</span>
            </label>
            <div style="display:flex;align-items:center;gap:0.5rem;">
                <input type="number" class="form-input" id="editor-duration-input"
                       value="${durVal}" min="1" style="max-width:100px;" ${durEnabled ? '' : 'disabled'}>
                <span style="color:var(--text-muted);">seconds</span>
            </div>
        </div>`;
    }

    const activeDays = row.schedule?.days || [];
    const hourStart  = row.schedule?.hourStart ?? 0;
    const hourEnd    = row.schedule?.hourEnd   ?? 23;

    const dayPickerHtml = DAYS.map((day, i) => `
        <label class="day-pill${activeDays.includes(i) ? ' active' : ''}">
            <input type="checkbox" value="${i}"${activeDays.includes(i) ? ' checked' : ''}> ${day}
        </label>`).join('');

    const hourOpts    = sel => Array.from({ length: 24 }, (_, h) =>
        `<option value="${h}"${h === sel ? ' selected' : ''}>${pad(h)}:00</option>`).join('');
    const hourEndOpts = Array.from({ length: 24 }, (_, h) =>
        `<option value="${h}"${h === hourEnd ? ' selected' : ''}>${pad(h)}:59</option>`).join('');

    const pushPillHtml = `
        <label class="channel-pill${row.send_push !== false ? ' active' : ''}">
            <input type="checkbox" id="editor-send-push" ${row.send_push !== false ? 'checked' : ''}>
            <i class="mdi mdi-cellphone-arrow-down"></i> Push
        </label>
    `;

    const isEmailAvailable = isEmailNotificationAvailable();
    const emailPillHtml = isEmailAvailable ? `
        <label class="channel-pill${row.send_email === true ? ' active' : ''}">
            <input type="checkbox" id="editor-send-email" ${row.send_email === true ? 'checked' : ''}>
            <i class="mdi mdi-email-outline"></i> Email
        </label>
    ` : '';

    const isVoipAvailable = isVoipNotificationAvailable();
    const voipPillHtml = isVoipAvailable ? `
        <label class="channel-pill${row.send_voip === true ? ' active' : ''}">
            <input type="checkbox" id="editor-send-voip" ${row.send_voip === true ? 'checked' : ''}>
            <i class="mdi mdi-phone-in-talk"></i> Voice Call
        </label>
    ` : '';

    const selectedCh = row.channels || [];
    const currentUserId = parseInt(localStorage.getItem('user_id'), 10);
    const visibleChannels = _getVisibleNotificationChannels(currentUserId);

    // Channels on this alert that are NOT visible to current user (i.e. belongs to parent)
    // are preserved so saving the alert doesn't drop them.
    const hiddenChannels = selectedCh.filter(chKey =>
        !visibleChannels.some(c => (c.id || c.name) === chKey || (c.name && c.name === chKey))
    );

    const userChannelPills = visibleChannels.map(c => {
        const key = c.id || c.name;
        const isChecked = selectedCh.includes(key) || (c.name && selectedCh.includes(c.name));
        const baseName = c.name || key;
        const displayName = (c.isOtherUser && c.username) ? `${baseName} (${c.username})` : baseName;
        return `
        <label class="channel-pill${isChecked ? ' active' : ''}">
            <input type="checkbox" class="editor-channel-cb" value="${_esc(key)}"${isChecked ? ' checked' : ''}>
            ${_esc(displayName)}
        </label>`;
    }).join('');

    const totalChannelCount = 1 + (isEmailAvailable ? 1 : 0) + (isVoipAvailable ? 1 : 0) + visibleChannels.length;
    const channelSearchHtml = totalChannelCount >= 6 ? `
        <div style="position:relative;margin-bottom:0.5rem;">
            <input type="search" class="form-input" id="alertEditorChannelSearch" placeholder="Search channels..." oninput="filterAlertEditorChannels()" style="padding:0.35rem 0.65rem 0.35rem 2rem;font-size:0.8rem;width:100%;">
            <i class="mdi mdi-magnify" style="position:absolute;left:0.65rem;top:50%;transform:translateY(-50%);color:var(--text-muted);font-size:1rem;pointer-events:none;"></i>
        </div>` : '';

    const chHtml = pushPillHtml + emailPillHtml + voipPillHtml + userChannelPills +
        `<input type="hidden" id="alertEditorHiddenChannels" value="${_escAttrJson(hiddenChannels)}">`;

    let notifyUsersHtml = '';
    if (hasAdminAccess && editingDeviceId) {
        try {
            const currentUserId = parseInt(localStorage.getItem('user_id'), 10);
            const fetchedUsers = await loadAllUsers();

            const userMap = new Map();
            (fetchedUsers || []).forEach(u => {
                if (!isAdmin && u.is_admin) return;
                userMap.set(_toId(u.id), u);
            });

            const curUser = _findUserById(currentUserId);
            if (currentUserId && (isAdmin || !curUser?.is_admin) && !userMap.has(currentUserId)) {
                userMap.set(currentUserId, { id: currentUserId, username: localStorage.getItem('username') || 'me' });
            }

            const existingIds = (row.notify_user_ids ?? []).map(_toId).filter(id => id !== null);
            for (const uid of existingIds) {
                if (!userMap.has(uid)) {
                    const known = _findUserById(uid);
                    if (known && (isAdmin || !known.is_admin)) userMap.set(uid, known);
                }
            }

            const deviceUsers = Array.from(userMap.values());
            _mergeUsersIntoCache(deviceUsers);
            deviceUsers.forEach(u => {
                if (!allUsers.some(a => _sameId(a.id, u.id))) allUsers.push(u);
            });

            // Default selection: if notify_user_ids is null/undefined (All mode), select all; otherwise select specified IDs
            const isAllMode = row.notify_user_ids == null;
            const selectedIds = isAllMode ? new Set(deviceUsers.map(u => _toId(u.id))) : _idSet(existingIds);
            const hiddenIds = existingIds.filter(id => {
                const user = _findUserById(id);
                if (!isAdmin && user?.is_admin) return false;
                return !deviceUsers.some(u => _sameId(u.id, id));
            });

            const _tr = (k, d) => (typeof window.t === 'function' ? window.t(k, d) : d);
            const pills = deviceUsers.map(u =>
                `<label class="channel-pill${selectedIds.has(_toId(u.id)) ? ' active' : ''}">
                    <input type="checkbox" class="editor-notify-user-cb" value="${u.id}"${selectedIds.has(_toId(u.id)) ? ' checked' : ''}>
                    ${_esc(u.username)}${_sameId(u.id, currentUserId) ? ` (${_tr('common.you', 'you')})` : ''}
                </label>`
            ).join('');

            const userSearchHtml = deviceUsers.length >= 6 ? `
                <div style="position:relative;margin-bottom:0.5rem;">
                    <input type="search" class="form-input" id="alertEditorUserSearch" placeholder="${_tr('management.deviceModal.searchUsers', 'Search users...')}" oninput="filterAlertEditorUsers()" style="padding:0.35rem 0.65rem 0.35rem 2rem;font-size:0.8rem;width:100%;">
                    <i class="mdi mdi-magnify" style="position:absolute;left:0.65rem;top:50%;transform:translateY(-50%);color:var(--text-muted);font-size:1rem;pointer-events:none;"></i>
                </div>` : '';

            notifyUsersHtml = `<div class="form-group">
                <label class="form-label">${_tr('management.alertEditor.notifyUsers', 'Notify Users')}</label>
                <input type="hidden" id="alertEditorHiddenNotifyIds" value="${_escAttrJson(hiddenIds)}">
                ${userSearchHtml}
                <div id="alertEditorUsersList" style="display:flex;flex-wrap:wrap;gap:0.4rem;max-height:180px;overflow-y:auto;padding:2px 0;">${pills}</div>
            </div>`;
        } catch (e) { console.error('Failed to load device users:', e); }
    }

    const _tr = (k, d) => (typeof window.t === 'function' ? window.t(k, d) : d);
    const curSeverity = (row.severity || def?.severity || (isDeviceEvent ? row.params?.severity : null) || 'warning').toLowerCase();

    const severitySelectorHtml = `
        <div class="form-group" style="margin-bottom:1.15rem;background:var(--bg-tertiary);padding:0.85rem 1rem;border-radius:10px;border:1px solid var(--border-color);">
            <label class="form-label" style="display:flex;align-items:center;gap:0.4rem;font-weight:600;margin-bottom:0.45rem;">
                <i class="mdi mdi-shield-alert-outline" style="color:var(--accent-primary);font-size:1.1rem;"></i>
                <span>${_tr('management.alertEditor.severityLevel', 'Notification Severity Level')}</span>
            </label>
            <div style="display:flex;align-items:center;gap:0.75rem;flex-wrap:wrap;">
                <select class="form-input" id="editor-alert-severity" onchange="updateAlertEditorSeverityDesc(this.value)" style="max-width:170px;font-weight:600;">
                    <option value="info"${curSeverity === 'info' ? ' selected' : ''}>ℹ️ ${_tr('alerts.severity.info', 'Info')}</option>
                    <option value="warning"${curSeverity === 'warning' ? ' selected' : ''}>⚠️ ${_tr('alerts.severity.warning', 'Warning')}</option>
                    <option value="critical"${curSeverity === 'critical' ? ' selected' : ''}>🚨 ${_tr('alerts.severity.critical', 'Critical')}</option>
                </select>
                <div id="editor-severity-desc" style="font-size:0.78rem;color:var(--text-muted);line-height:1.35;flex:1;min-width:180px;">
                    ${getSeverityDescription(curSeverity)}
                </div>
            </div>
        </div>
    `;

    document.getElementById('alertEditorBody').innerHTML = `
        <div class="alert-editor-grid">
            <div class="alert-editor-left">
                <div style="display:flex;flex-direction:column;gap:0.25rem;">
                    ${def?.description ? `<p style="color:var(--text-muted);font-size:0.85rem;margin:0 0 1rem;">${_esc(def.description)}</p>` : ''}
                    ${severitySelectorHtml}
                    ${fieldsHtml}
                </div>
            </div>
            <div class="alert-editor-right">
                <div class="form-group">
                    <label class="form-label">${_tr('management.alertEditor.notifyViaChannels', 'Notify Via Channels')}</label>
                    ${channelSearchHtml}
                    <div id="alertEditorChannelsList" style="display:flex;flex-wrap:wrap;gap:0.4rem;max-height:180px;overflow-y:auto;padding:2px 0;">${chHtml}</div>
                </div>
                ${notifyUsersHtml}
                <div class="form-group" id="editor-command-group" style="margin-top:1.25rem; display:none;">
                    <label class="form-label"><i class="mdi mdi-console"></i> ${_tr('management.alertEditor.executeCommand', 'Execute Device Command')}</label>
                    <select class="form-input" id="editor-action-command">
                        <option value="disabled"${!row.action_command || row.action_command === 'disabled' ? ' selected' : ''}>${_tr('management.alertEditor.disabled', 'Disabled')}</option>
                        <option value="" disabled>${_tr('management.alertEditor.loadingCommands', 'Loading commands...')}</option>
                    </select>
                    <div id="editor-command-params-box" style="display:none; margin-top:0.75rem;"></div>
                    <div class="form-help" style="margin-top:0.25rem;">${_tr('management.alertEditor.executeCommandHelp', 'Automatically send this command to the device when this alert triggers.')}</div>
                </div>
                <div class="form-group" style="margin-top:1.25rem;">
                    <label class="form-label">${_tr('management.alertEditor.schedule', 'Schedule')}
                        <span style="font-weight:400;color:var(--text-muted);"> ${_tr('management.alertEditor.alwaysActiveHint', '(no days = always active)')}</span>
                    </label>
                    <div style="margin-bottom:0.75rem;">
                        <div style="font-size:0.82rem;color:var(--text-secondary);margin-bottom:0.5rem;font-weight:600;">${_tr('management.alertEditor.activeDays', 'Active Days')}</div>
                        <div class="day-picker" id="editor-day-picker">${dayPickerHtml}</div>
                    </div>
                    <div style="display:flex;gap:1rem;flex-wrap:wrap;">
                        <div>
                            <label class="form-label" style="font-size:0.78rem;">${_tr('reports.from', 'From')}</label>
                            <select class="form-input" id="editor-hour-start" style="width:100px;">${hourOpts(hourStart)}</select>
                        </div>
                        <div>
                            <label class="form-label" style="font-size:0.78rem;">${_tr('management.alertEditor.until', 'Until')}</label>
                            <select class="form-input" id="editor-hour-end"   style="width:100px;">${hourEndOpts}</select>
                        </div>
                    </div>
                </div>
            </div>
        </div>`;

    if (editingDeviceId) {
        fetchDeviceCommandSupport(editingDeviceId).then(supportData => {
            const group = document.getElementById('editor-command-group');
            const select = document.getElementById('editor-action-command');
            if (!group || !select) return;

            if (supportData && supportData.supports_commands) {
                group.style.display = '';
                populateAlertEditorCommandSelect(select, supportData, row.action_command);

                const updateParamsUI = () => {
                    renderAlertEditorCommandOptions(select.value, supportData, row.action_command_payload);
                };

                select.onchange = updateParamsUI;
                updateParamsUI();
            } else {
                group.style.display = 'none';
            }
        });
    }

    const durCb  = document.getElementById('editor-duration-enabled');
    const durInp = document.getElementById('editor-duration-input');
    if (durCb && durInp) durCb.addEventListener('change', () => { durInp.disabled = !durCb.checked; });

    document.querySelectorAll('#editor-day-picker .day-pill').forEach(pill => {
        const cb = pill.querySelector('input');
        if (!cb) return;
        pill.classList.toggle('active', cb.checked);
        cb.addEventListener('change', () => { pill.classList.toggle('active', cb.checked); });
    });
    document.querySelectorAll('#alertEditorBody .channel-pill').forEach(pill => {
        const cb = pill.querySelector('input');
        if (!cb) return;
        cb.addEventListener('change', () => { pill.classList.toggle('active', cb.checked); });
    });
    document.querySelectorAll('#alertEditorBody .alert-param-input[data-updates-field]').forEach(sel => {
        sel.addEventListener('change', () => {
            const preset = sel.options[sel.selectedIndex]?.dataset?.threshold;
            if (preset == null) return;
            const target = document.querySelector(
                `#alertEditorBody .alert-param-input[data-param-key="${sel.dataset.updatesField}"]`
            );
            if (target) target.value = preset;
        });
    });
    const applyShowIf = () => {
        document.querySelectorAll('#alertEditorBody .form-group[data-show-if-key]').forEach(group => {
            const ctrl = document.querySelector(
                `#alertEditorBody .alert-param-input[data-param-key="${group.dataset.showIfKey}"]`
            );
            let show;
            if (group.dataset.showIfVals) {
                show = ctrl && JSON.parse(group.dataset.showIfVals).includes(ctrl.value);
            } else {
                show = ctrl && ctrl.value === group.dataset.showIfVal;
            }
            group.style.display = show ? '' : 'none';
        });
    };
    document.querySelectorAll('#alertEditorBody .alert-param-input').forEach(inp => {
        inp.addEventListener('change', applyShowIf);
    });
    applyShowIf();

    document.getElementById('alertEditorModal').classList.add('active');
}

function filterAlertEditorChannels() {
    const q = (document.getElementById('alertEditorChannelSearch')?.value || '').trim().toLowerCase();
    const container = document.getElementById('alertEditorChannelsList');
    if (!container) return;
    let visibleCount = 0;
    container.querySelectorAll('.channel-pill').forEach(pill => {
        const text = (pill.textContent || '').trim().toLowerCase();
        const match = !q || text.includes(q);
        pill.style.display = match ? '' : 'none';
        if (match) visibleCount++;
    });
    let noMatch = document.getElementById('alertEditorNoChannels');
    if (visibleCount === 0 && q) {
        if (!noMatch) {
            noMatch = document.createElement('div');
            noMatch.id = 'alertEditorNoChannels';
            noMatch.style.cssText = 'color:var(--text-muted);font-size:0.8rem;padding:0.3rem 0;';
            noMatch.textContent = 'No matching channels';
            container.appendChild(noMatch);
        }
        noMatch.style.display = '';
    } else if (noMatch) {
        noMatch.style.display = 'none';
    }
}

function filterAlertEditorUsers() {
    const q = (document.getElementById('alertEditorUserSearch')?.value || '').trim().toLowerCase();
    const container = document.getElementById('alertEditorUsersList');
    if (!container) return;
    let visibleCount = 0;
    container.querySelectorAll('.channel-pill').forEach(pill => {
        const text = (pill.textContent || '').trim().toLowerCase();
        const match = !q || text.includes(q);
        pill.style.display = match ? '' : 'none';
        if (match) visibleCount++;
    });
    let noMatch = document.getElementById('alertEditorNoUsers');
    if (visibleCount === 0 && q) {
        if (!noMatch) {
            noMatch = document.createElement('div');
            noMatch.id = 'alertEditorNoUsers';
            noMatch.style.cssText = 'color:var(--text-muted);font-size:0.8rem;padding:0.3rem 0;';
            noMatch.textContent = 'No matching users';
            container.appendChild(noMatch);
        }
        noMatch.style.display = '';
    } else if (noMatch) {
        noMatch.style.display = 'none';
    }
}

function closeAlertEditor() {
    document.getElementById('alertEditorModal').classList.remove('active');
    editingAlertUid = null;
    pendingNewAlertRow = null;
}

function saveAlertFromEditor() {
    const isAdding = !!pendingNewAlertRow;
    const row = isAdding ? pendingNewAlertRow : alertRows.find(r => r.uid === editingAlertUid);
    if (!row) return;

    const isCustom = row.alertKey === '__custom__';
    const isDeviceEvent = row.alertKey === 'device_event';

    const sevSel = document.getElementById('editor-alert-severity');
    if (sevSel) {
        row.severity = sevSel.value;
        if (isDeviceEvent) {
            if (!row.params) row.params = {};
            row.params.severity = sevSel.value;
        }
    }

    if (isCustom) {
        const nameEl = document.getElementById('editor-custom-name');
        const ruleEl = document.getElementById('editor-custom-rule');
        const n = nameEl?.value.trim();
        const r = ruleEl?.value.trim();
        if (isAdding && (!n || !r)) {
            if (!n && nameEl) nameEl.style.borderColor = 'var(--accent-danger)';
            if (!r && ruleEl) ruleEl.style.borderColor = 'var(--accent-danger)';
            setTimeout(() => {
                if (nameEl) nameEl.style.borderColor = '';
                if (ruleEl) ruleEl.style.borderColor = '';
            }, 1500);
            return;
        }
        if (n) row.name = n;
        if (r) row.rule = r;
        const durEnabled = document.getElementById('editor-duration-enabled')?.checked;
        const durVal     = parseInt(document.getElementById('editor-duration-input')?.value);
        row.duration     = durEnabled && !isNaN(durVal) && durVal > 0 ? durVal : null;
    } else if (isDeviceEvent) {
        const durEnabled = document.getElementById('editor-duration-enabled')?.checked;
        const durVal     = parseInt(document.getElementById('editor-duration-input')?.value);
        row.duration     = durEnabled && !isNaN(durVal) && durVal > 0 ? durVal : null;
    } else {
        if (!row.params) row.params = {};
        document.querySelectorAll('#alertEditorBody .alert-param-input').forEach(input => {
            const key = input.dataset.paramKey;
            if (!key) return;
            if (input.type === 'checkbox') {
                row.params[key] = input.checked;
            } else if (input.type === 'number') {
                const v = parseFloat(input.value);
                if (!isNaN(v)) {
                    const unitType = input.dataset.unitType;
                    row.params[key] = unitType === 'speed' ? fromDisplaySpeed(v)
                                    : unitType === 'dist'  ? fromDisplayDist(v)
                                    : v;
                }
            } else {
                row.params[key] = input.value;
            }
        });
    }

    const sendPushCb = document.getElementById('editor-send-push');
    if (sendPushCb) {
        row.send_push = sendPushCb.checked;
    }

    const isEmailAvailable = isEmailNotificationAvailable();
    const sendEmailCb = document.getElementById('editor-send-email');
    if (sendEmailCb && isEmailAvailable) {
        row.send_email = sendEmailCb.checked;
    } else {
        row.send_email = false;
    }

    const isVoipAvailable = isVoipNotificationAvailable();
    const sendVoipCb = document.getElementById('editor-send-voip');
    if (sendVoipCb && isVoipAvailable) {
        row.send_voip = sendVoipCb.checked;
    } else {
        row.send_voip = false;
    }

    const actionCmdSel = document.getElementById('editor-action-command');
    if (actionCmdSel) {
        const val = actionCmdSel.value;
        row.action_command = (val && val !== 'disabled') ? val : null;

        const payloadInp = document.getElementById('editor-action-command-payload');
        const paramFields = document.querySelectorAll('.editor-cmd-param-field');
        if (paramFields.length > 0) {
            const paramsObj = {};
            paramFields.forEach(inp => {
                if (inp.dataset.key) paramsObj[inp.dataset.key] = inp.value;
            });
            row.action_command_payload = JSON.stringify(paramsObj);
        } else if (payloadInp) {
            row.action_command_payload = payloadInp.value.trim() || null;
        } else {
            row.action_command_payload = null;
        }
    }

    row.channels = [];
    document.querySelectorAll('.editor-channel-cb:checked').forEach(cb => row.channels.push(cb.value));
    const hiddenChEl = document.getElementById('alertEditorHiddenChannels');
    const preservedCh = hiddenChEl ? JSON.parse(hiddenChEl.value || '[]') : [];
    row.channels = [...new Set([...row.channels, ...preservedCh])];

    const notifyUserCbs = document.querySelectorAll('.editor-notify-user-cb');
    if (notifyUserCbs.length > 0) {
        const selected = [];
        notifyUserCbs.forEach(cb => { if (cb.checked) selected.push(parseInt(cb.value, 10)); });
        const hiddenEl = document.getElementById('alertEditorHiddenNotifyIds');
        const preserved = hiddenEl ? JSON.parse(hiddenEl.value || '[]') : [];
        if (selected.length === notifyUserCbs.length && preserved.length === 0) {
            row.notify_user_ids = null;
        } else {
            row.notify_user_ids = [...new Set([...selected, ...preserved])];
        }
    }

    const activeDays = [];
    document.querySelectorAll('#editor-day-picker input:checked').forEach(cb => activeDays.push(parseInt(cb.value)));
    const hs   = parseInt(document.getElementById('editor-hour-start').value);
    const he   = parseInt(document.getElementById('editor-hour-end').value);
    row.schedule = activeDays.length ? { days: activeDays.sort((a, b) => a - b), hourStart: hs, hourEnd: he } : null;

    if (isAdding) {
        alertRows.push(row);
        const sel = document.getElementById('addAlertSelect');
        if (sel) {
            sel.value = '';
            onAddAlertSelectChange();
        }
    }

    closeAlertEditor();
    renderAlertsTable();
}

function buildConfigFromAlertRows(existing = {}) {
    const config = { ...existing, alert_rows: [], alert_channels: {}, custom_rules: [] };
    ['speed_tolerance', 'idle_timeout_minutes', 'offline_timeout_hours',
     'towing_threshold_meters', 'speed_duration_seconds'].forEach(k => delete config[k]);
    const isEmailAvailable = isEmailNotificationAvailable();
    const isVoipAvailable = isVoipNotificationAvailable();
    alertRows.forEach(row => {
        const rowCopy = { ...row };
        rowCopy.severity = row.severity || ALERT_TYPES[row.alertKey]?.severity || 'warning';
        if (!isEmailAvailable) {
            rowCopy.send_email = false;
        }
        if (!isVoipAvailable) {
            rowCopy.send_voip = false;
        }
        config.alert_rows.push(rowCopy);
        if (row.alertKey === '__custom__')
            config.custom_rules.push({ name: row.name, rule: row.rule, severity: rowCopy.severity, channels: row.channels || [] });
        else
            config.alert_channels[row.alertKey] = row.channels || [];
    });
    return config;
}

