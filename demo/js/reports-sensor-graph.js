'use strict';

// Sensor Graphs (pills, LTTB downsampling, Chart.js rendering, pan/zoom)

function onSensorViewModeChange() {
    _sensorViewMode = document.getElementById('sensorViewMode')?.value || 'both';
    _applySensorViewVisibility();
}

function _applySensorViewVisibility() {
    const isSensorGraphs = document.getElementById('reportType')?.value === 'sensor_graphs';
    const graphCard = document.getElementById('sensorGraphCard');
    const tableWrap = document.getElementById('reportTableWrap');
    const table = document.getElementById('reportTable');
    const mode = document.getElementById('sensorViewMode')?.value || _sensorViewMode || 'both';

    if (!isSensorGraphs || !_reportPayload || _reportPayload.type !== 'sensor_graphs' || !_reportData.length) {
        if (graphCard) graphCard.style.display = 'none';
        if (tableWrap) tableWrap.style.display = '';
        return;
    }

    if (graphCard) {
        graphCard.style.display = (mode === 'both' || mode === 'graph') ? '' : 'none';
    }
    if (tableWrap) {
        tableWrap.style.display = (mode === 'both' || mode === 'table') ? '' : 'none';
    }
    if (table) {
        table.style.display = (mode === 'both' || mode === 'table') ? '' : 'none';
    }
}

async function _fetchAvailableSensors() {
    const type = document.getElementById('reportType')?.value;
    if (type !== 'sensor_graphs') return;

    const container = document.getElementById('sensorPillsList');
    if (_selectedIds.size === 0) {
        _availableSensors = [];
        _selectedSensors.clear();
        if (container) container.innerHTML = '<span style="font-size:0.8rem;color:var(--text-muted);">Please select at least 1 vehicle above to view available sensors.</span>';
        return;
    }

    const start = getReportInputIso('startDate');
    const end = getReportInputIso('endDate');
    const params = new URLSearchParams();
    params.set('device_ids', [..._selectedIds].join(','));
    if (start) params.set('start_date', _localDateToUtcIso(start, false));
    if (end) params.set('end_date', _localDateToUtcIso(end, true));

    try {
        const res = await apiFetch(`${API_BASE}/reports/sensor-keys?${params}`);
        if (res.ok) {
            const data = await res.json();
            _availableSensors = data.sensors || [];
            // Prune any selected keys that are no longer available in the new list
            const validKeys = new Set(_availableSensors.map(s => s.key));
            for (const key of _selectedSensors) {
                if (!validKeys.has(key)) _selectedSensors.delete(key);
            }
            _renderSensorPills();
        }
    } catch (e) {
        console.error('Error fetching sensor keys:', e);
    }
}

function _renderSensorPills() {
    const container = document.getElementById('sensorPillsList');
    if (!container) return;

    if (!_availableSensors.length) {
        container.innerHTML = '<span style="font-size:0.8rem;color:var(--text-muted);">No sensor readings found for selected vehicles/dates.</span>';
        return;
    }

    container.innerHTML = _availableSensors.map(s => {
        const isChecked = _selectedSensors.has(s.key);
        const label = s.label + (s.unit ? ` (${s.unit})` : '');
        return `
            <div class="sensor-pill ${isChecked ? 'active' : ''}" data-sensor-key="${_esc(s.key)}" onclick="toggleSensorPill('${_esc(s.key)}')">
                <i class="mdi ${isChecked ? 'mdi-check-circle' : 'mdi-circle-outline'}" style="font-size:0.9rem;"></i>
                <span>${_esc(label)}</span>
            </div>
        `;
    }).join('');
}

function toggleSensorPill(key) {
    if (_selectedSensors.has(key)) {
        _selectedSensors.delete(key);
    } else {
        _selectedSensors.add(key);
    }
    _renderSensorPills();
}

function selectAllSensors(selectAll) {
    if (selectAll) {
        _selectedSensors = new Set(_availableSensors.map(s => s.key));
    } else {
        _selectedSensors.clear();
    }
    _renderSensorPills();
}

let _rawSensorSeries = [];
let _rawActiveSensors = [];
let _sensorDataMinTime = null;
let _sensorDataMaxTime = null;
const _sensorPalette = [
    '#3b82f6', // Blue
    '#10b981', // Emerald
    '#f59e0b', // Amber
    '#8b5cf6', // Violet
    '#ec4899', // Pink
    '#06b6d4', // Cyan
    '#ef4444', // Red
    '#14b8a6', // Teal
    '#f97316', // Orange
    '#6366f1', // Indigo
    '#84cc16', // Lime
    '#a855f7', // Fuchsia
    '#0ea5e9', // Sky Blue
    '#e11d48', // Ruby
    '#d97706', // Ochre
];

function _lttbDownsample(data, target) {
    if (!data || data.length <= target || target < 3) return data;
    const bucketSize = (data.length - 2) / (target - 2);
    const sampled = [data[0]];
    let a = 0;
    for (let i = 0; i < target - 2; i++) {
        let avgX = 0, avgY = 0;
        const start = Math.floor((i + 1) * bucketSize) + 1;
        const end = Math.min(Math.floor((i + 2) * bucketSize) + 1, data.length);
        const len = Math.max(1, end - start);
        for (let j = start; j < end; j++) {
            avgX += data[j].x;
            avgY += data[j].y;
        }
        avgX /= len;
        avgY /= len;

        const rangeStart = Math.floor(i * bucketSize) + 1;
        const rangeEnd = Math.floor((i + 1) * bucketSize) + 1;
        const pAx = data[a].x;
        const pAy = data[a].y;
        let maxArea = -1;
        let maxIdx = rangeStart;
        for (let j = rangeStart; j < rangeEnd; j++) {
            const area = Math.abs(
                (pAx - avgX) * (data[j].y - pAy) - (pAx - data[j].x) * (avgY - pAy)
            ) * 0.5;
            if (area > maxArea) {
                maxArea = area;
                maxIdx = j;
            }
        }
        sampled.push(data[maxIdx]);
        a = maxIdx;
    }
    sampled.push(data[data.length - 1]);
    return sampled;
}

function _buildSensorDatasets(minX, maxX) {
    let colorIdx = 0;
    const datasets = [];
    const targetSamples = 1200; // Optimal points per dataset for smooth 60fps canvas rendering

    _rawSensorSeries.forEach((veh) => {
        _rawActiveSensors.forEach((sensor) => {
            const color = _sensorPalette[colorIdx % _sensorPalette.length];
            colorIdx++;

            if (!veh._parsedPoints) {
                veh._parsedPoints = (veh.points || [])
                    .map(pt => {
                        const d = _parseUtcDate(pt.gps_time || pt.time || pt.device_time);
                        return d ? { t: d.getTime(), raw: pt } : null;
                    })
                    .filter(Boolean);
            }

            let filtered = veh._parsedPoints;
            if (minX != null && maxX != null) {
                filtered = filtered.filter(p => p.t >= minX && p.t <= maxX);
            }

            const rawDataPoints = [];
            for (let i = 0; i < filtered.length; i++) {
                const val = filtered[i].raw[sensor.key];
                if (val !== undefined && val !== null) {
                    rawDataPoints.push({ x: filtered[i].t, y: Number(val) });
                }
            }

            const isDense = rawDataPoints.length > targetSamples;
            const displayPoints = isDense ? _lttbDownsample(rawDataPoints, targetSamples) : rawDataPoints;

            datasets.push({
                label: `${veh.name} - ${sensor.label}${sensor.unit ? ` (${sensor.unit})` : ''}`,
                data: displayPoints,
                borderColor: color,
                backgroundColor: color,
                pointBackgroundColor: color,
                borderWidth: 2,
                pointStyle: 'circle',
                pointRadius: rawDataPoints.length > 80 ? 0 : 2.5,
                pointHoverRadius: 5,
                hitRadius: 6,
                tension: 0,
                normalized: true,
                spanGaps: true,
                fill: false,
            });
        });
    });

    return datasets;
}

function _renderSensorChart(payload) {
    const canvas = document.getElementById('sensorGraphCanvas');
    if (!canvas) return;

    if (_sensorChart) {
        _sensorChart.destroy();
        _sensorChart = null;
    }

    const seriesList = payload.series || [];
    const activeSensors = (payload.available_sensors || _availableSensors).filter(s => _selectedSensors.has(s.key));
    if (!activeSensors.length) return;

    const isLight = document.documentElement.getAttribute('data-theme') === 'light';
    const gridColor = isLight ? '#e2e8f0' : '#374151';
    const textMuted = isLight ? '#64748b' : '#9ca3af';
    const tickColor = isLight ? '#64748b' : '#6b7280';
    const tooltipBg = isLight ? '#ffffff' : '#131825';
    const tooltipBorder = isLight ? '#cbd5e1' : '#374151';
    const tooltipTitle = isLight ? '#0f172a' : '#e5e7eb';
    const tooltipBody = isLight ? '#475569' : '#9ca3af';

    _rawSensorSeries = seriesList;
    _rawActiveSensors = activeSensors;
    _rawSensorSeries.forEach(v => { delete v._parsedPoints; });

    const datasets = _buildSensorDatasets();
    const totalRawPoints = seriesList.reduce((acc, v) => acc + (v.points || []).length, 0);

    const titleEl = document.getElementById('sensorGraphTitleText');
    if (titleEl) {
        titleEl.textContent = `Sensor Graphs (${seriesList.length} vehicle${seriesList.length === 1 ? '' : 's'})`;
    }
    const metaEl = document.getElementById('sensorGraphMeta');
    if (metaEl) {
        metaEl.textContent = `${datasets.length} series • ${totalRawPoints.toLocaleString()} data points`;
    }

    const resetBtn = document.getElementById('sensorResetZoomBtn');
    if (resetBtn) resetBtn.style.display = 'none';

    let dataMin = null;
    let dataMax = null;

    if (payload.start_date) {
        const sd = _parseUtcDate(payload.start_date);
        if (sd) dataMin = sd.getTime();
    }
    if (payload.end_date) {
        const ed = _parseUtcDate(payload.end_date);
        if (ed) dataMax = ed.getTime();
    }

    seriesList.forEach(veh => {
        (veh.points || []).forEach(pt => {
            const d = _parseUtcDate(pt.gps_time || pt.time || pt.device_time);
            if (d) {
                const t = d.getTime();
                if (dataMin == null || t < dataMin) dataMin = t;
                if (dataMax == null || t > dataMax) dataMax = t;
            }
        });
    });

    _sensorDataMinTime = dataMin;
    _sensorDataMaxTime = dataMax;

    const hasDateAdapter = typeof Chart !== 'undefined' && Chart._adapters && Chart._adapters._date;
    const xScaleConfig = hasDateAdapter
        ? {
            type: 'time',
            min: _sensorDataMinTime != null ? _sensorDataMinTime : undefined,
            max: _sensorDataMaxTime != null ? _sensorDataMaxTime : undefined,
            title: {
                display: true,
                text: 'GPS Time',
                color: textMuted,
                font: { family: 'Outfit, sans-serif', size: 11, weight: '600' },
            },
            time: {
                tooltipFormat: 'yyyy-MM-dd HH:mm:ss',
                displayFormats: {
                    millisecond: 'HH:mm:ss.SSS',
                    second: 'HH:mm:ss',
                    minute: 'HH:mm',
                    hour: 'EEE, HH:mm',
                    day: 'EEE, MMM d',
                    week: 'MMM d',
                    month: 'MMM yyyy',
                }
            },
            ticks: {
                color: tickColor,
                font: { family: 'Outfit, sans-serif', size: 11 },
                maxRotation: 0,
                autoSkip: true,
                maxTicksLimit: 10,
            },
            grid: {
                color: (ctx) => {
                    if (ctx.tick && ctx.tick.value) {
                        const d = new Date(ctx.tick.value);
                        if (d.getHours() === 0 && d.getMinutes() === 0) {
                            return isLight ? 'rgba(99, 102, 241, 0.45)' : 'rgba(129, 140, 248, 0.4)';
                        }
                    }
                    return gridColor;
                },
                lineWidth: (ctx) => {
                    if (ctx.tick && ctx.tick.value) {
                        const d = new Date(ctx.tick.value);
                        if (d.getHours() === 0 && d.getMinutes() === 0) return 1.75;
                    }
                    return 1;
                }
            }
        }
        : {
            type: 'linear',
            min: _sensorDataMinTime != null ? _sensorDataMinTime : undefined,
            max: _sensorDataMaxTime != null ? _sensorDataMaxTime : undefined,
            title: {
                display: true,
                text: 'GPS Time',
                color: textMuted,
                font: { family: 'Outfit, sans-serif', size: 11, weight: '600' },
            },
            ticks: {
                color: tickColor,
                font: { family: 'Outfit, sans-serif', size: 11 },
                maxRotation: 0,
                maxTicksLimit: 10,
                callback: function(val) {
                    const d = new Date(val);
                    if (isNaN(d.getTime())) return '';
                    return typeof formatDateTimeValue === 'function'
                        ? formatDateTimeValue(d)
                        : (d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })
                            + ' ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
                }
            },
            grid: {
                color: (ctx) => {
                    if (ctx.tick && ctx.tick.value) {
                        const d = new Date(ctx.tick.value);
                        if (d.getHours() === 0) {
                            return isLight ? 'rgba(99, 102, 241, 0.45)' : 'rgba(129, 140, 248, 0.4)';
                        }
                    }
                    return gridColor;
                },
                lineWidth: (ctx) => {
                    if (ctx.tick && ctx.tick.value) {
                        const d = new Date(ctx.tick.value);
                        if (d.getHours() === 0) return 1.75;
                    }
                    return 1;
                }
            }
        };

    _sensorChart = new Chart(canvas, {
        type: 'line',
        data: { datasets },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: false,
            interaction: { mode: 'nearest', axis: 'x', intersect: false },
            plugins: {
                zoom: {
                    limits: {
                        x: {
                            min: _sensorDataMinTime != null ? _sensorDataMinTime : 'original',
                            max: _sensorDataMaxTime != null ? _sensorDataMaxTime : 'original',
                            minRange: 1000 * 30, // 30 seconds minimum zoom level
                        }
                    },
                    pan: {
                        enabled: true,
                        mode: 'x',
                        onPan: _checkSensorGraphZoomState,
                        onPanComplete: _checkSensorGraphZoomState,
                    },
                    zoom: {
                        wheel: {
                            enabled: true,
                            speed: 0.1,
                        },
                        pinch: {
                            enabled: true,
                        },
                        mode: 'x',
                        onZoom: _checkSensorGraphZoomState,
                        onZoomComplete: _checkSensorGraphZoomState,
                    },
                },
                legend: {
                    display: true,
                    labels: {
                        color: textMuted,
                        font: { family: 'Outfit, sans-serif', size: 11 },
                        boxWidth: 14,
                        padding: 10,
                        usePointStyle: true,
                    }
                },
                tooltip: {
                    backgroundColor: tooltipBg,
                    borderColor: tooltipBorder,
                    borderWidth: 1,
                    titleColor: tooltipTitle,
                    bodyColor: tooltipBody,
                    titleFont: { family: 'Outfit, sans-serif', size: 12, weight: 'bold' },
                    bodyFont: { family: 'JetBrains Mono, monospace', size: 11 },
                    padding: 10,
                    callbacks: {
                        title: function(items) {
                            if (!items.length) return '';
                            const xVal = items[0].parsed.x;
                            const d = new Date(xVal);
                            if (isNaN(d.getTime())) return items[0].label || '';
                            const dtStr = typeof formatDateTimeValue === 'function'
                                ? formatDateTimeValue(d, { withSeconds: true })
                                : (d.toLocaleDateString([], { weekday: 'long', year: 'numeric', month: 'short', day: 'numeric' })
                                    + '  •  ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
                            return `GPS Time: ${dtStr}`;
                        },
                        label: function(item) {
                            const label = item.dataset.label || '';
                            const val = item.parsed.y;
                            return `  ${label}: ${val}`;
                        }
                    }
                }
            },
            scales: {
                x: xScaleConfig,
                y: {
                    ticks: { color: tickColor, font: { family: 'JetBrains Mono, monospace', size: 10 } },
                    grid: { color: gridColor }
                }
            }
        }
    });

    _checkSensorGraphZoomState();
}

function sensorGraphPan(direction) {
    if (!_sensorChart) return;
    const xScale = _sensorChart.scales ? _sensorChart.scales.x : null;
    if (xScale && _sensorDataMinTime != null && _sensorDataMaxTime != null) {
        if (direction === 'left' && xScale.min <= _sensorDataMinTime) return;
        if (direction === 'right' && xScale.max >= _sensorDataMaxTime) return;
    }
    if (typeof _sensorChart.pan === 'function') {
        const delta = direction === 'left' ? 80 : -80;
        _sensorChart.pan({ x: delta }, undefined, 'default');
    }
    _checkSensorGraphZoomState();
}

function sensorGraphZoom(factor) {
    if (!_sensorChart) return;
    const xScale = _sensorChart.scales ? _sensorChart.scales.x : null;
    if (factor < 1 && xScale && _sensorDataMinTime != null && _sensorDataMaxTime != null) {
        if (xScale.min <= _sensorDataMinTime && xScale.max >= _sensorDataMaxTime) {
            return;
        }
    }
    if (typeof _sensorChart.zoom === 'function') {
        _sensorChart.zoom(factor);
    }
    _checkSensorGraphZoomState();
}

function _checkSensorGraphZoomState() {
    if (!_sensorChart) return;
    const xScale = _sensorChart.scales ? _sensorChart.scales.x : null;
    let clamped = false;
    if (xScale && _sensorDataMinTime != null && _sensorDataMaxTime != null) {
        if (xScale.min < _sensorDataMinTime) {
            xScale.min = _sensorDataMinTime;
            clamped = true;
        }
        if (xScale.max > _sensorDataMaxTime) {
            xScale.max = _sensorDataMaxTime;
            clamped = true;
        }
    }

    const isZoomed = xScale && _sensorDataMinTime != null && _sensorDataMaxTime != null
        ? (xScale.min > _sensorDataMinTime + 1000 || xScale.max < _sensorDataMaxTime - 1000)
        : (typeof _sensorChart.isZoomedOrPanned === 'function' ? _sensorChart.isZoomedOrPanned() : false);

    ['sensorPanLeftBtn', 'sensorPanRightBtn', 'sensorZoomOutBtn', 'sensorResetZoomBtn'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.style.display = isZoomed ? 'inline-flex' : 'none';
    });

    if (isZoomed && xScale) {
        const { min, max } = xScale;
        const newDatasets = _buildSensorDatasets(min, max);
        if (_sensorChart.data && _sensorChart.data.datasets) {
            _sensorChart.data.datasets.forEach((ds, i) => {
                if (newDatasets[i]) {
                    ds.data = newDatasets[i].data;
                    ds.pointRadius = newDatasets[i].pointRadius;
                }
            });
            _sensorChart.update('none');
        }
    } else if (clamped) {
        _sensorChart.update('none');
    }
}

function resetSensorGraphZoom() {
    if (_sensorChart && typeof _sensorChart.resetZoom === 'function') {
        _sensorChart.resetZoom();
    }
    if (_sensorChart && _sensorChart.scales && _sensorChart.scales.x && _sensorDataMinTime != null && _sensorDataMaxTime != null) {
        _sensorChart.scales.x.min = _sensorDataMinTime;
        _sensorChart.scales.x.max = _sensorDataMaxTime;
    }
    const newDatasets = _buildSensorDatasets();
    if (_sensorChart && _sensorChart.data && _sensorChart.data.datasets) {
        _sensorChart.data.datasets.forEach((ds, i) => {
            if (newDatasets[i]) {
                ds.data = newDatasets[i].data;
                ds.pointRadius = newDatasets[i].pointRadius;
            }
        });
        _sensorChart.update('none');
    }
    _checkSensorGraphZoomState();
}

