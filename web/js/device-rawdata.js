// ================================================================
//  RAW DATA TAB
// ================================================================

async function loadRawDataForModal(deviceId) {
    currentRawDeviceId = deviceId;
    currentPage        = 1;
    const tbody        = document.getElementById('rawDataBody');
    tbody.innerHTML    = '<tr><td colspan="11" style="text-align:center;padding:2rem;">Loading…</td></tr>';

    const end = new Date();
    try {
        const start24h = new Date(end - 86_400_000);
        const res24h   = await apiFetch(`${API_BASE}/positions/history`, {
            method:  'POST',
            headers: { 'Content-Type': 'application/json' },
            body:    JSON.stringify({ device_id: deviceId, start_time: start24h.toISOString(), end_time: end.toISOString(), max_points: 5000, order: 'desc' }),
        });
        if (!res24h.ok) throw new Error(`${res24h.status}`);
        rawData = (await res24h.json()).features || [];

        if (!rawData.length) {
            const start30d = new Date(end - 86_400_000 * 30);
            const res30d   = await apiFetch(`${API_BASE}/positions/history`, {
                method:  'POST',
                headers: { 'Content-Type': 'application/json' },
                body:    JSON.stringify({ device_id: deviceId, start_time: start30d.toISOString(), end_time: end.toISOString(), max_points: 150, order: 'desc' }),
            });
            if (!res30d.ok) throw new Error(`${res30d.status}`);
            rawData = (await res30d.json()).features || [];
        }
        renderRawDataPage();
    } catch (e) {
        tbody.innerHTML = `<tr><td colspan="11" style="text-align:center;color:var(--accent-danger);">Failed to load: ${e.message}</td></tr>`;
    }
}

function changeRawDataPage(delta) {
    const max   = Math.ceil(rawData.length / itemsPerPage) || 1;
    currentPage = Math.max(1, Math.min(max, currentPage + delta));
    renderRawDataPage();
}

function renderRawDataPage() {
    const tbody = document.getElementById('rawDataBody');
    const slice = rawData.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage);
    tbody.innerHTML = '';

    if (!slice.length) {
        tbody.innerHTML = RoutarioTables.stateRow('No data available.', 11);
        return;
    }

    slice.forEach(feat => {
        const p       = feat.properties || feat;
        const coords  = feat.geometry?.coordinates || [p.longitude, p.latitude];
        const sensors = { ...(p.sensors || {}) };
        delete sensors.raw;
        const attrStr = Object.entries(sensors)
            .map(([k, v]) => {
                if (k === 'beacon_ids' && Array.isArray(v)) {
                    const summary = v.map(b => `${b.id}${b.rssi !== undefined ? ` (${b.rssi}dBm)` : ''}`).join(', ');
                    return `${k}: [${summary}]`;
                }
                if (Array.isArray(v) || (v !== null && typeof v === 'object')) return `${k}:${JSON.stringify(v)}`;
                return `${k}:${v}`;
            })
            .join(' | ');

        const gpsTime    = formatDateToLocalSplit(p.time);
        const serverTime = p.server_time ? formatDateToLocalSplit(p.server_time) : '—';
        const gpsValid   = p.gps_valid !== false;
        const latCell    = coords[1] != null
            ? (gpsValid ? coords[1].toFixed(5) : `<span style="color:var(--text-muted);" title="No GPS fix">${coords[1].toFixed(5)} <small>(No fix)</small></span>`)
            : '—';
        const lonCell    = coords[0] != null
            ? (gpsValid ? coords[0].toFixed(5) : `<span style="color:var(--text-muted);" title="No GPS fix">${coords[0].toFixed(5)} <small>(No fix)</small></span>`)
            : '—';

        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td style="white-space:nowrap;">${gpsTime}</td>
            <td style="white-space:nowrap;">${serverTime}</td>
            <td>${latCell}</td>
            <td>${lonCell}</td>
            <td>${p.speed != null ? fmtSpeed(p.speed) : '—'}</td>
            <td>${p.course != null ? p.course.toFixed(0) + '°' : '—'}</td>
            <td>${p.satellites != null ? p.satellites : '—'}</td>
            <td>${fmtAlt(p.altitude || 0)}</td>
            <td>${p.ignition === true ? '<span style="color:var(--accent-success);font-weight:600;">ON</span>' : p.ignition === false ? '<span style="color:var(--accent-danger);font-weight:600;">OFF</span>' : '<span style="color:var(--text-muted);">—</span>'}</td>
            <td>${p.driver_name ? `<span style="display:inline-flex;align-items:center;gap:5px;"><img src="${p.driver_avatar_url || '/icons/default-driver.svg'}" alt="" style="width:16px;height:16px;border-radius:50%;object-fit:cover;vertical-align:middle;flex-shrink:0;" onerror="this.src='/icons/default-driver.svg'"><span>${_esc(p.driver_name)}</span></span>` : '—'}</td>
            <td style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--font-mono);font-size:0.72rem;"
                title="${_esc(attrStr)}">${_esc(attrStr)}</td>`;
        tbody.appendChild(tr);
    });

    const max = Math.ceil(rawData.length / itemsPerPage) || 1;
    document.getElementById('pageInfo').textContent = `Page ${currentPage} of ${max}`;
    document.getElementById('prevPageBtn').disabled = currentPage === 1;
    document.getElementById('nextPageBtn').disabled = currentPage === max;
}

// ── Dashcam Clips ─────────────────────────────────────────────────────────────

const EVENT_TYPE_LABELS = {
    manual: { label: 'Manual', color: '#6b7280' },
    harsh_brake: { label: 'Harsh Brake', color: '#f59e0b' },
    harsh_accel: { label: 'Harsh Accel', color: '#f59e0b' },
    harsh_corner: { label: 'Harsh Corner', color: '#f59e0b' },
    collision: { label: 'Collision', color: '#ef4444' },
    overspeeding: { label: 'Overspeeding', color: '#3b82f6' },
    jamming: { label: 'Jamming', color: '#8b5cf6' },
};

let _allClips = [];
let _clipsDeviceId = null;

function _updateClipsTabVisibility() {
    const hasCamera = devices.some(d => d.config?.has_camera);
    const btn = document.getElementById('mgmtTabClips');
    if (btn) btn.style.display = (hasCamera && hasPermission('view_history')) ? '' : 'none';
}

function initClipsSection() {
    const cameraDevices = devices.filter(d => d.config?.has_camera);
    const sel = document.getElementById('clipsDeviceSelect');
    if (!sel) return;
    sel.innerHTML = cameraDevices.map(d => `<option value="${d.id}">${_esc(d.name)}</option>`).join('');
    if (cameraDevices.length) {
        _clipsDeviceId = cameraDevices[0].id;
        loadClipsForDevice(_clipsDeviceId);
    } else {
        document.getElementById('clipsGrid').innerHTML =
            '<div style="text-align:center;padding:2rem;color:var(--text-muted);">No dashcam devices configured.</div>';
    }
}

function loadClipsForSection() {
    const sel = document.getElementById('clipsDeviceSelect');
    if (!sel) return;
    _clipsDeviceId = parseInt(sel.value, 10);
    loadClipsForDevice(_clipsDeviceId);
}

async function loadClipsForDevice(deviceId) {
    const grid = document.getElementById('clipsGrid');
    grid.innerHTML = '<div style="text-align:center;padding:2rem;color:var(--text-muted);">Loading clips…</div>';
    try {
        const res = await apiFetch(`${API_BASE}/dashcam/clips?device_id=${deviceId}`);
        if (!res.ok) throw new Error();
        _allClips = await res.json();
        renderClipsGrid(_allClips);
    } catch {
        grid.innerHTML = '<div style="text-align:center;padding:2rem;color:var(--accent-danger);">Failed to load clips.</div>';
    }
}

function applyClipsFilter() {
    const et = document.getElementById('clipsEventFilter').value;
    const cam = document.getElementById('clipsCameraFilter').value;
    const filtered = _allClips.filter(c =>
        (!et || c.event_type === et) && (!cam || c.camera === cam)
    );
    renderClipsGrid(filtered);
}

function renderClipsGrid(clips) {
    const grid = document.getElementById('clipsGrid');
    if (!clips.length) {
        grid.innerHTML = '<div style="text-align:center;padding:2rem;color:var(--text-muted);"><i class="mdi mdi-video-off" style="font-size:2rem;display:block;margin-bottom:0.5rem;"></i>No clips found</div>';
        return;
    }
    grid.innerHTML = clips.map(c => {
        const ev = EVENT_TYPE_LABELS[c.event_type] || { label: c.event_type, color: '#6b7280' };
        const thumb = c.thumbnail_path
            ? `<img src="/api/dashcam/clips/${c.id}/thumbnail" style="width:100%;height:100%;object-fit:cover;" onerror="this.parentElement.innerHTML='<i class=\\'mdi mdi-video\\' style=\\'font-size:2rem;color:var(--text-muted)\\'></i>'">`
            : '<i class="mdi mdi-video" style="font-size:2rem;color:var(--text-muted);"></i>';
        const speed = c.speed != null ? `${Number(c.speed).toFixed(0)} km/h` : '';
        const size = c.file_size ? `${(c.file_size / 1024 / 1024).toFixed(1)} MB` : '';
        return `
            <div class="clip-card" onclick="openClipPlayer(${c.id}, '${ev.label}', '${formatDateToLocal(c.timestamp)}', '${c.camera}', '${speed}')">
                <div class="clip-thumb">${thumb}</div>
                <div class="clip-info">
                    <span class="clip-event-badge" style="background:${ev.color}20;color:${ev.color};border-color:${ev.color}40;">${ev.label}</span>
                    <span class="clip-camera-badge">${c.camera}</span>
                    <div class="clip-time">${formatDateToLocal(c.timestamp)}</div>
                    ${speed ? `<div class="clip-meta">${speed}${size ? ' · ' + size : ''}</div>` : ''}
                </div>
                ${hasAdminAccess ? `<button class="clip-delete-btn" onclick="event.stopPropagation();deleteClip(${c.id})" title="Delete"><i class="mdi mdi-delete"></i></button>` : ''}
            </div>`;
    }).join('');
}

async function openClipPlayer(clipId, eventLabel, time, camera, speed) {
    const modal = document.getElementById('clipPlayerModal');
    const video = document.getElementById('clipPlayerVideo');
    const meta  = document.getElementById('clipPlayerMeta');
    document.getElementById('clipPlayerTitle').textContent = eventLabel;
    video.src = `/api/dashcam/clips/${clipId}/video`;
    meta.innerHTML = [
        `<span><i class="mdi mdi-clock-outline"></i> ${time}</span>`,
        `<span><i class="mdi mdi-video"></i> ${camera}</span>`,
        speed ? `<span><i class="mdi mdi-speedometer"></i> ${speed}</span>` : '',
    ].filter(Boolean).join('');
    modal.style.display = 'flex';
    video.play().catch(() => {});
}

function closeClipPlayer() {
    const modal = document.getElementById('clipPlayerModal');
    const video = document.getElementById('clipPlayerVideo');
    video.pause();
    video.src = '';
    modal.style.display = 'none';
}

async function deleteClip(clipId) {
    if (!confirm('Delete this clip?')) return;
    const res = await apiFetch(`${API_BASE}/dashcam/clips/${clipId}`, { method: 'DELETE' });
    if (res.ok || res.status === 204) {
        _allClips = _allClips.filter(c => c.id !== clipId);
        applyClipsFilter();
    } else {
        showAlert({ title: 'Error', message: 'Failed to delete clip.', type: 'error' });
    }
}
