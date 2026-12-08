'use strict';

// Detail Modals (Billing Detail, Eco Driving Detail, Trip Map)

// ── Billing Detail Modal ─────────────────────────────────────────

async function showBillingDetail(arg1, arg2, arg3) {
    let companyId, period, rowKey;
    if (typeof arg1 === 'object' && arg1 !== null) {
        const row = arg1;
        companyId = row.company_id;
        period = row.period_key || _selectedPeriod || 'this_month';
        rowKey = `${row.company_id || ''}-${row.period_key || ''}`;
    } else if (typeof arg1 === 'number' && (arg2 === undefined || typeof arg2 !== 'string')) {
        const row = _reportData[arg1] || _tripRows[arg1] || _reportPayload?.rows?.[arg1];
        if (row) {
            companyId = row.company_id;
            period = row.period_key || _selectedPeriod || 'this_month';
            rowKey = `${row.company_id || ''}-${row.period_key || ''}`;
        } else {
            companyId = arg1;
            period = arg2 || _selectedPeriod || 'this_month';
            rowKey = arg3 || `${companyId}-${period}`;
        }
    } else {
        companyId = arg1;
        period = arg2 || _selectedPeriod || 'this_month';
        rowKey = arg3 || `${companyId}-${period}`;
    }

    if (!companyId) return;
    _selectedBillingKey = rowKey;

    const modal = document.getElementById('billingDetailModal');
    const title = document.getElementById('billingDetailTitle');
    const body = document.getElementById('billingDetailBody');
    const pdfBtn = document.getElementById('billingPdfBtn');
    if (!modal || !body) return;

    title.textContent = 'Billing Details';
    body.innerHTML = '<div class="billing-detail-muted" style="padding:2.5rem;text-align:center;"><i class="mdi mdi-loading mdi-spin" style="font-size:1.6rem;display:block;margin-bottom:0.5rem;color:var(--accent-primary);"></i>Loading billing details…</div>';
    _billingDetailPdfUrl = null;
    if (pdfBtn) pdfBtn.disabled = true;
    modal.classList.add('active');

    try {
        const periodParam = period || 'this_month';
        const params = new URLSearchParams({ company_id: String(companyId), period: periodParam });
        const res = await apiFetch(`${API_BASE}/reports/billing/details?${params}`);
        if (!res.ok) throw new Error(`Request failed (${res.status})`);
        _billingDetail = await res.json();
        _billingDetailPdfUrl = `${API_BASE}/reports/billing/details/pdf?${params}`;
        title.textContent = `${_billingDetail.company?.name || 'Company'} - ${_billingDetail.period?.label || 'Billing'}`;
        body.innerHTML = _billingDetailHtml(_billingDetail);
        if (pdfBtn) pdfBtn.disabled = false;
    } catch (e) {
        console.error('Failed to load billing detail:', e);
        _billingDetail = null;
        body.innerHTML = '<div style="color:var(--accent-danger);padding:2rem;text-align:center;"><i class="mdi mdi-alert-circle" style="font-size:1.6rem;display:block;margin-bottom:0.5rem;"></i>Failed to load billing details.</div>';
    }
}

function closeBillingDetail() {
    document.getElementById('billingDetailModal')?.classList.remove('active');
}

async function exportBillingDetailPdf() {
    if (!_billingDetailPdfUrl) return;
    const btn = document.getElementById('billingPdfBtn');
    const original = btn?.innerHTML;
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="mdi mdi-loading mdi-spin"></i> Exporting PDF...';
    }
    showAlert('Generating billing PDF...', 'info', 5000);
    try {
        await _downloadStyledReportPdf(_billingDetailPdfUrl);
    } catch (err) {
        // Error toast already displayed in _downloadStyledReportPdf
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = original;
        }
    }
}

function _billingDetailHtml(detail, pdf = false) {
    const currency = detail.currency || 'EUR';
    const company = detail.company || {};
    const plan = detail.plan;
    const usage = detail.usage || {};
    return `
        <div class="billing-detail-grid">
            ${_billingCard('Period', detail.period?.label || '-')}
            ${_billingCard('Billing Email', company.billing_email || '-')}
            ${_billingCard('Billing Status', company.billing_status || '-')}
            ${_billingCard('Draft Total', _fmtMoneyCents(detail.total_display_cents, currency))}
        </div>

        <div>
            <div class="billing-section-title">${pdf ? '<h2>Plan</h2>' : 'Plan'}</div>
            ${plan ? `<div class="billing-detail-grid">
                ${_billingCard('Plan Name', plan.name)}
                ${_billingCard('Base Price', _fmtMoneyCents(plan.base_price_display_cents, currency))}
                ${_billingCard('Included Devices', _fmtInt(plan.included_devices))}
                ${_billingCard('Included Positions', _fmtInt(plan.included_positions))}
                ${_billingCard('Included API Calls', _fmtInt(plan.included_api_calls))}
                ${_billingCard('Included VoIP Calls', _fmtInt(plan.included_voip_calls))}
                ${_billingCard('Extra Device', _fmtMoneyCents(plan.price_per_device_display_cents, currency))}
                ${_billingCard('Extra 1,000 Positions', _fmtMoneyCents(plan.price_per_1000_positions_display_cents, currency))}
                ${_billingCard('Extra 1,000 API Calls', _fmtMoneyCents(plan.price_per_1000_api_calls_display_cents, currency))}
                ${_billingCard('Extra VoIP Call', _fmtMoneyCents(plan.price_per_voip_call_display_cents, currency))}
            </div>` : '<div class="billing-detail-muted">No billing plan is assigned to this company.</div>'}
        </div>

        <div>
            <div class="billing-section-title">${pdf ? '<h2>Usage</h2>' : 'Usage'}</div>
            <div class="billing-detail-grid">
                ${_billingCard('Active Devices', _fmtInt(usage.active_devices))}
                ${_billingCard('Positions', _fmtInt(usage.positions))}
                ${_billingCard('API Calls', _fmtInt(usage.api_calls))}
                ${_billingCard('VoIP Calls', _fmtInt(usage.voip_calls || 0))}
                ${_billingCard('Usage Events', _fmtInt(Object.keys(usage.events || {}).length))}
            </div>
            ${_billingEventsTable(usage.events || {})}
        </div>

        <div>
            <div class="billing-section-title">${pdf ? '<h2>Draft Billing Lines</h2>' : 'Draft Billing Lines'}</div>
            ${_billingLinesTable(detail.line_items || [], currency)}
        </div>

        <div>
            <div class="billing-section-title">${pdf ? `<h2>${_esc(_billingBreakdownTitle(detail))}</h2>` : _billingBreakdownTitle(detail)}</div>
            ${_billingBreakdownHtml(detail.breakdown || detail.monthly || [], detail.breakdown_grain || 'monthly', currency)}
        </div>`;
}

function _billingCard(label, value) {
    return `<div class="billing-detail-card"><div class="k">${_esc(label)}</div><div class="v">${_esc(value)}</div></div>`;
}

function _billingEventsTable(events) {
    const rows = Object.entries(events);
    if (!rows.length) return '<div class="billing-detail-muted" style="margin-top:0.75rem;">No additional usage events recorded.</div>';
    return `<div style="overflow-x:auto;margin-top:0.75rem;"><table class="devices-table billing-detail-table">
        <thead><tr><th>Metric</th><th>Quantity</th></tr></thead>
        <tbody>${rows.map(([metric, qty]) => `<tr><td>${_esc(metric)}</td><td>${_fmtInt(qty)}</td></tr>`).join('')}</tbody>
    </table></div>`;
}

function _billingLinesTable(lines, currency) {
    if (!lines.length) return '<div class="billing-detail-muted">No draft billing lines for this period.</div>';
    return `<div style="overflow-x:auto;"><table class="devices-table billing-detail-table">
        <thead><tr><th>Description</th><th>Quantity</th><th>Unit</th><th>Billable Units</th><th>Amount</th></tr></thead>
        <tbody>${lines.map(line => `<tr>
            <td>${_esc(line.label || '-')}</td>
            <td>${_fmtInt(line.quantity || 0)}</td>
            <td>${_esc(line.unit || '-')}</td>
            <td>${line.billable_units ? _fmtInt(line.billable_units) : '-'}</td>
            <td>${_fmtMoneyCents(line.amount_display_cents, currency)}</td>
        </tr>`).join('')}</tbody>
    </table></div>`;
}

function _billingBreakdownTitle(detail) {
    return detail.breakdown_grain === 'daily' ? 'Daily Usage' : 'Monthly Breakdown';
}

function _billingBreakdownHtml(items, grain, currency) {
    if (!items.length) return `<div class="billing-detail-muted">No ${grain === 'daily' ? 'daily' : 'monthly'} usage found.</div>`;
    const billingCols = grain === 'daily' ? '' : '<th>Draft Total</th><th>Billing Lines</th>';
    return `<div style="overflow-x:auto;"><table class="devices-table billing-detail-table">
        <thead>
            <tr>
                <th>${grain === 'daily' ? 'Day' : 'Month'}</th>
                <th>Active Devices</th>
                <th>Positions</th>
                <th>API Calls</th>
                ${billingCols}
            </tr>
        </thead>
        <tbody>${items.map(item => `<tr>
            <td><strong>${_esc(item.label || '-')}</strong></td>
            <td>${_fmtInt(item.usage?.active_devices)}</td>
            <td>${_fmtInt(item.usage?.positions)}</td>
            <td>${_fmtInt(item.usage?.api_calls)}</td>
            ${grain === 'daily' ? '' : `<td>${_fmtMoneyCents(item.amount_display_cents, currency)}</td><td>${_billingLineSummary(item.line_items || [], currency)}</td>`}
        </tr>`).join('')}</tbody>
    </table></div>`;
}

function _billingLineSummary(lines, currency) {
    if (!lines.length) return '<span class="billing-detail-muted">No billing lines</span>';
    return lines.map(line => {
        const qty = line.quantity ? ` × ${_fmtInt(line.quantity)}` : '';
        return `<div>${_esc(line.label || '-')}${qty} <span class="billing-detail-muted">(${_fmtMoneyCents(line.amount_display_cents, currency)})</span></div>`;
    }).join('');
}

function _fmtInt(value) {
    return new Intl.NumberFormat().format(Number(value) || 0);
}

// ── Eco Driving Detail Modal ───────────────────────────────────────

let _currentEcoRow = null;
let _currentEcoRowIdx = null;
let _currentEcoTab = 'events';
let _currentEcoFilter = 'all';
let _currentEcoAllEvents = [];
let _currentEcoTrips = [];

function showEcoDriverDetail(idx) {
    const row = (typeof idx === 'object' && idx !== null) ? idx : (_tripRows[idx] || _reportData[idx] || _reportPayload?.rows?.[idx]);
    if (!row) return;

    _currentEcoRow = row;
    _currentEcoRowIdx = typeof idx === 'number' ? idx : null;
    _currentEcoTab = 'events';
    _currentEcoFilter = 'all';

    const modal = document.getElementById('ecoDetailModal');
    const title = document.getElementById('ecoDetailTitle');
    if (!modal) return;

    const driverName = row.driver_name || row.device_name || 'Driver';
    const plate = row.license_plate ? ` (${row.license_plate})` : '';
    const driverObj = Array.isArray(_allDrivers) ? _allDrivers.find(d => (row.driver_id && d.id === row.driver_id) || (row.driver_name && d.name === row.driver_name)) : null;
    const dAvatar = row.driver_avatar_url || driverObj?.avatar_url || '/icons/default-driver.svg';
    title.innerHTML = `<img src="${dAvatar}" style="width:20px;height:20px;border-radius:50%;object-fit:cover;vertical-align:middle;margin-right:6px;" onerror="this.src='/icons/default-driver.svg'"><i class="mdi mdi-shield-car"></i> Safety Scorecard — ${_esc(driverName)}${_esc(plate)}`;

    _renderEcoModalContent();
    modal.classList.add('active');
}

function closeEcoDetail() {
    document.getElementById('ecoDetailModal')?.classList.remove('active');
}

function _switchEcoTab(tab) {
    _currentEcoTab = tab;
    _renderEcoModalContent();
}

function _setEcoEventFilter(filter) {
    _currentEcoFilter = filter;
    _renderEcoModalContent();
}

function _renderEcoModalContent() {
    const body = document.getElementById('ecoDetailBody');
    if (!body || !_currentEcoRow) return;

    const row = _currentEcoRow;
    const dist = Number(row.distance_km || 0);
    const score = Number(row.eco_score || 100);
    const grade = row.grade || (score >= 90 ? 'A' : (score >= 80 ? 'B' : (score >= 70 ? 'C' : (score >= 60 ? 'D' : 'E'))));
    const accels = Number(row.harsh_accel_count || 0);
    const brakes = Number(row.harsh_brake_count || 0);
    const corners = Number(row.harsh_corner_count || 0);
    const speeding = Number(row.speeding_duration_minutes || 0);
    const idling = Number(row.idling_duration_minutes || 0);

    // Sort trips latest-first (descending)
    const rawTrips = row.trips || [];
    const trips = [...rawTrips].sort((a, b) => {
        const tA = a.start_time ? new Date(a.start_time).getTime() : 0;
        const tB = b.start_time ? new Date(b.start_time).getTime() : 0;
        return tB - tA;
    });
    _currentEcoTrips = trips;

    const accelPer100 = dist > 0 ? ((accels / dist) * 100).toFixed(1) : '0.0';
    const brakePer100 = dist > 0 ? ((brakes / dist) * 100).toFixed(1) : '0.0';
    const cornerPer100 = dist > 0 ? ((corners / dist) * 100).toFixed(1) : '0.0';

    // Collect all events and sort latest-first (descending)
    const rawEvents = (row.events && row.events.length) ? row.events : trips.flatMap(t => t.events || []);
    const allEvents = [...rawEvents].sort((a, b) => {
        const tA = a.time ? new Date(a.time).getTime() : 0;
        const tB = b.time ? new Date(b.time).getTime() : 0;
        return tB - tA;
    });
    _currentEcoAllEvents = allEvents;

    const accelEvents = allEvents.filter(e => e.type === 'harsh_accel');
    const brakeEvents = allEvents.filter(e => e.type === 'harsh_brake');
    const cornerEvents = allEvents.filter(e => e.type === 'harsh_corner');
    const speedingEvents = allEvents.filter(e => e.type === 'speeding');
    const fatigueEvents = allEvents.filter(e => e.type === 'fatigue');

    let filteredEvents = allEvents;
    if (_currentEcoFilter === 'accel') filteredEvents = accelEvents;
    else if (_currentEcoFilter === 'brake') filteredEvents = brakeEvents;
    else if (_currentEcoFilter === 'corner') filteredEvents = cornerEvents;
    else if (_currentEcoFilter === 'speeding') filteredEvents = speedingEvents;
    else if (_currentEcoFilter === 'fatigue') filteredEvents = fatigueEvents;

    // Coaching advice
    let coachingAdvice = 'Driver demonstrates balanced, safe driving habits across all monitored criteria.';
    let coachIcon = 'mdi-check-decagram';
    let coachColor = '#22c55e';
    const severeSpeedingMins = Number(row.speeding_severe_minutes || 0);
    const hasFatigue = row.fatigue_risk === 'high' || fatigueEvents.length > 0;

    if (hasFatigue) {
        coachColor = '#ef4444';
        coachIcon = 'mdi-sleep';
        coachingAdvice = '<b>Fatigue Risk Alert:</b> Driver exceeded 4.5 hours of continuous driving without required rest pauses. Enforce mandatory 45-minute breaks to maintain safety and compliance.';
    } else if (severeSpeedingMins > 2) {
        coachColor = '#ef4444';
        coachIcon = 'mdi-speedometer-slow';
        coachingAdvice = `<b>Severe Speeding Detected:</b> Driver accumulated ${severeSpeedingMins.toFixed(0)} min of severe speeding (>20 km/h over limit). Immediate speed awareness coaching advised.`;
    } else if (score < 85) {
        coachColor = '#f97316';
        coachIcon = 'mdi-lightbulb-on';
        if (brakes >= accels && brakes >= corners && brakes > 0) {
            coachingAdvice = '<b>High Harsh Braking Rate:</b> Advise the driver to increase following distance and anticipate upcoming traffic stops earlier.';
        } else if (accels >= brakes && accels >= corners && accels > 0) {
            coachingAdvice = '<b>Frequent Rapid Acceleration:</b> Encourage smoother throttle application when starting from stops to reduce fuel consumption and wear.';
        } else if (corners > 0 && corners >= accels) {
            coachingAdvice = '<b>Sharp Cornering Detected:</b> Recommend reducing speed prior to turns and roundabouts to minimize rollover risk and tire strain.';
        } else if (speeding > 10) {
            coachingAdvice = '<b>Sustained Speeding:</b> Ensure the driver observes posted road speed limits to prevent safety violations and citations.';
        } else if (idling > 15) {
            coachingAdvice = '<b>Excessive Idling:</b> Remind driver to shut off engine during stationary waits exceeding 2-3 minutes to conserve fuel.';
        }
    }

    // Events Tab Content
    const eventsTabHtml = `
        <div class="eco-tab-pane" style="margin-top:0.5rem;width:100%;max-width:100%;min-width:0;box-sizing:border-box;">
            <div style="display:flex;align-items:center;gap:0.35rem;flex-wrap:wrap;margin-bottom:0.5rem;width:100%;max-width:100%;min-width:0;box-sizing:border-box;">
                <button type="button" class="eco-filter-chip ${_currentEcoFilter === 'all' ? 'active' : ''}" onclick="_setEcoEventFilter('all')">
                    <i class="mdi mdi-format-list-bulleted"></i> All (${allEvents.length})
                </button>
                <button type="button" class="eco-filter-chip ${_currentEcoFilter === 'accel' ? 'active' : ''}" onclick="_setEcoEventFilter('accel')">
                    <i class="mdi mdi-lightning-bolt" style="color:#f97316;"></i> Acceleration (${accelEvents.length})
                </button>
                <button type="button" class="eco-filter-chip ${_currentEcoFilter === 'brake' ? 'active' : ''}" onclick="_setEcoEventFilter('brake')">
                    <i class="mdi mdi-alert-octagon" style="color:#ef4444;"></i> Braking (${brakeEvents.length})
                </button>
                <button type="button" class="eco-filter-chip ${_currentEcoFilter === 'corner' ? 'active' : ''}" onclick="_setEcoEventFilter('corner')">
                    <i class="mdi mdi-arrow-u-down-right" style="color:#eab308;"></i> Cornering (${cornerEvents.length})
                </button>
                <button type="button" class="eco-filter-chip ${_currentEcoFilter === 'speeding' ? 'active' : ''}" onclick="_setEcoEventFilter('speeding')">
                    <i class="mdi mdi-speedometer"></i> Speeding (${speedingEvents.length})
                </button>
                ${fatigueEvents.length ? `
                    <button type="button" class="eco-filter-chip ${_currentEcoFilter === 'fatigue' ? 'active' : ''}" onclick="_setEcoEventFilter('fatigue')">
                        <i class="mdi mdi-sleep" style="color:#a855f7;"></i> Fatigue (${fatigueEvents.length})
                    </button>
                ` : ''}
            </div>

            ${filteredEvents.length ? `
                <div class="eco-table-wrap">
                    <table class="devices-table eco-scorecard-table">
                        <thead>
                            <tr>
                                <th>Timestamp</th>
                                <th>Event Type</th>
                                <th>Speed</th>
                                <th>Intensity / Metric</th>
                                <th>Vehicle</th>
                                <th>Action</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${filteredEvents.map((ev) => {
                                const globalIdx = allEvents.indexOf(ev);
                                let badgeHtml = '';
                                let metricHtml = '—';
                                if (ev.type === 'harsh_accel') {
                                    const aVal = Number(ev.acceleration_ms2 || 0);
                                    let sev = ev.severity || (aVal > 4.2 ? 'severe' : (aVal > 3.4 ? 'moderate' : 'minor'));
                                    const sevColor = sev === 'severe' ? '#ef4444' : (sev === 'moderate' ? '#f97316' : '#eab308');
                                    const sevTitle = sev === 'severe' ? 'Severe Accel' : (sev === 'moderate' ? 'Harsh Accel' : 'Moderate Accel');
                                    badgeHtml = `<span style="display:inline-flex;align-items:center;gap:0.25rem;color:${sevColor};font-weight:600;"><i class="mdi mdi-lightning-bolt"></i> ${sevTitle}</span>`;
                                    metricHtml = aVal ? `<span style="font-family:var(--font-mono);font-weight:600;color:${sevColor};">+${aVal.toFixed(2)} m/s²</span>` : '—';
                                } else if (ev.type === 'harsh_brake') {
                                    const bVal = Number(ev.acceleration_ms2 || 0);
                                    let sev = ev.severity || (bVal < -4.6 ? 'severe' : (bVal < -3.8 ? 'moderate' : 'minor'));
                                    const sevColor = sev === 'severe' ? '#ef4444' : (sev === 'moderate' ? '#f97316' : '#eab308');
                                    const sevTitle = sev === 'severe' ? 'Severe Brake' : (sev === 'moderate' ? 'Harsh Brake' : 'Hard Brake');
                                    badgeHtml = `<span style="display:inline-flex;align-items:center;gap:0.25rem;color:${sevColor};font-weight:600;"><i class="mdi mdi-alert-octagon"></i> ${sevTitle}</span>`;
                                    metricHtml = bVal ? `<span style="font-family:var(--font-mono);font-weight:600;color:${sevColor};">${bVal.toFixed(2)} m/s²</span>` : '—';
                                } else if (ev.type === 'harsh_corner') {
                                    const cVal = Number(ev.turn_rate_deg_s || 0);
                                    let sev = ev.severity || (cVal >= 50.0 ? 'severe' : (cVal >= 40.0 ? 'moderate' : 'minor'));
                                    const sevColor = sev === 'severe' ? '#ef4444' : (sev === 'moderate' ? '#f97316' : '#eab308');
                                    const sevTitle = sev === 'severe' ? 'Aggressive Turn' : (sev === 'moderate' ? 'Sharp Turn' : 'Moderate Turn');
                                    badgeHtml = `<span style="display:inline-flex;align-items:center;gap:0.25rem;color:${sevColor};font-weight:600;"><i class="mdi mdi-arrow-u-down-right"></i> ${sevTitle}</span>`;
                                    metricHtml = cVal ? `<span style="font-family:var(--font-mono);font-weight:600;color:${sevColor};">${cVal.toFixed(1)} °/s</span>` : '—';
                                } else if (ev.type === 'speeding') {
                                    const overspeed = (ev.overspeed_kmh != null) ? Number(ev.overspeed_kmh) : ((ev.speed != null && ev.speed_limit != null) ? (Number(ev.speed) - Number(ev.speed_limit)) : 0);
                                    let sev = ev.severity;
                                    if (!sev) {
                                        if (overspeed > 20 || (ev.speed_limit && ev.speed_limit <= 60 && overspeed > 15)) {
                                            sev = 'severe';
                                        } else if (overspeed > 10) {
                                            sev = 'moderate';
                                        } else {
                                            sev = 'minor';
                                        }
                                    }
                                    const isSevere = sev === 'severe';
                                    const isMod = sev === 'moderate';
                                    const sevColor = isSevere ? '#ef4444' : (isMod ? '#f97316' : '#eab308');
                                    const sevTitle = isSevere ? 'Severe Speeding' : (isMod ? 'Speeding' : 'Minor Speeding');
                                    badgeHtml = `<span style="display:inline-flex;align-items:center;gap:0.25rem;color:${sevColor};font-weight:600;"><i class="mdi mdi-speedometer"></i> ${sevTitle}</span>`;
                                    const limitTxt = ev.speed_limit ? ` <span style="font-size:0.75rem;color:var(--text-muted);font-weight:normal;">(limit ${Math.round(ev.speed_limit)})</span>` : '';
                                    const diffTxt = (overspeed > 0) ? `+${Math.round(overspeed)} km/h` : `${ev.speed ? Math.round(ev.speed) : '—'} km/h`;
                                    metricHtml = `<span style="font-family:var(--font-mono);color:${sevColor};font-weight:600;">${diffTxt}</span>${limitTxt}`;
                                } else if (ev.type === 'fatigue') {
                                    const isSevere = ev.severity === 'severe';
                                    const fatColor = isSevere ? '#ef4444' : '#a855f7';
                                    badgeHtml = `<span style="display:inline-flex;align-items:center;gap:0.25rem;color:${fatColor};font-weight:600;"><i class="mdi mdi-sleep"></i> ${isSevere ? 'Fatigue Risk' : 'Fatigue Warning'}</span>`;
                                    metricHtml = `<span style="font-family:var(--font-mono);color:${fatColor};font-weight:600;">${ev.duration_minutes ? _fmtDuration(ev.duration_minutes) : '>4.5h'} continuous</span>`;
                                } else {
                                    badgeHtml = `<span style="color:var(--text-muted);">${_esc(ev.label || ev.type || 'Event')}</span>`;
                                }

                                const spd = ev.speed != null ? `${Number(ev.speed).toFixed(0)} km/h` : '—';
                                const veh = ev.device_name || row.device_name || '—';
                                const plate = ev.license_plate || row.license_plate ? ` (${_esc(ev.license_plate || row.license_plate)})` : '';

                                return `
                                    <tr>
                                        <td style="white-space:nowrap;font-family:var(--font-mono);font-size:0.75rem;line-height:1.3;">${_fmtDatetimeSplit(ev.time)}</td>
                                        <td style="white-space:nowrap;">${badgeHtml}</td>
                                        <td style="font-family:var(--font-mono);">${spd}</td>
                                        <td>${metricHtml}</td>
                                        <td style="white-space:nowrap;">${_esc(veh)}${plate}</td>
                                        <td>
                                            <button class="btn btn-sm btn-secondary" style="padding:0.2rem 0.5rem;font-size:0.75rem;" onclick="_showEcoEventOnMap(${globalIdx})">
                                                <i class="mdi mdi-map-marker"></i> Map
                                            </button>
                                        </td>
                                    </tr>
                                `;
                            }).join('')}
                        </tbody>
                    </table>
                </div>
            ` : '<div style="color:var(--text-muted);font-size:0.85rem;text-align:center;padding:2rem;"><i class="mdi mdi-check-circle-outline" style="font-size:1.6rem;display:block;margin-bottom:0.3rem;color:#22c55e;"></i>No driving events recorded in this category.</div>'}
        </div>
    `;

    // Trips Tab Content
    const tripsTabHtml = `
        <div class="eco-tab-pane" style="margin-top:0.5rem;width:100%;max-width:100%;min-width:0;box-sizing:border-box;">
            ${trips.length ? `
                <div class="eco-table-wrap">
                    <table class="devices-table eco-scorecard-table">
                        <thead>
                            <tr>
                                <th>Start Date</th>
                                <th>From / To</th>
                                <th>Distance</th>
                                <th>Duration</th>
                                <th>Safety Score</th>
                                <th>Events</th>
                                <th>Action</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${trips.map((t, tIdx) => {
                                const tripEvents = t.events || [];
                                const tripSpeedingEvs = tripEvents.filter(e => e.type === 'speeding');
                                const tripSpeedingMins = Number(t.speeding_duration_minutes || (tripSpeedingEvs.length * 0.3));
                                const hasSevereSpeeding = t.speeding_severe_minutes > 0 || tripSpeedingEvs.some(e => e.severity === 'severe');
                                const hasModSpeeding = t.speeding_moderate_minutes > 0 || tripSpeedingEvs.some(e => e.severity === 'moderate');
                                const spdBadgeColor = hasSevereSpeeding ? '#ef4444' : (hasModSpeeding ? '#f97316' : '#eab308');
                                const tripFatigueEvs = tripEvents.filter(e => e.type === 'fatigue');
                                const isTripFatigue = t.fatigue_risk === 'high' || tripFatigueEvs.length > 0;

                                return `
                                <tr>
                                    <td style="white-space:nowrap;font-family:var(--font-mono);font-size:0.75rem;line-height:1.3;">${_fmtDatetimeSplit(t.start_time)}</td>
                                    <td style="max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${_esc((t.start_address || '—') + ' → ' + (t.end_address || '—'))}">
                                        ${_esc(t.start_address || '—')} → ${_esc(t.end_address || '—')}
                                    </td>
                                    <td style="font-family:var(--font-mono);">${Number(t.distance_km || 0).toFixed(1)} km</td>
                                    <td>${_fmtDuration(t.duration_minutes || 0)}</td>
                                    <td>${_formatValue(t.eco_score, { type: 'eco_score' })}</td>
                                    <td style="white-space:nowrap;">
                                        ${t.harsh_accel_count ? `<span title="${t.harsh_accel_count} Harsh Accel" style="color:#f97316;font-weight:600;margin-right:0.35rem;"><i class="mdi mdi-lightning-bolt"></i>${t.harsh_accel_count}</span>` : ''}
                                        ${t.harsh_brake_count ? `<span title="${t.harsh_brake_count} Harsh Brake" style="color:#ef4444;font-weight:600;margin-right:0.35rem;"><i class="mdi mdi-alert-octagon"></i>${t.harsh_brake_count}</span>` : ''}
                                        ${t.harsh_corner_count ? `<span title="${t.harsh_corner_count} Sharp Turn" style="color:#eab308;font-weight:600;margin-right:0.35rem;"><i class="mdi mdi-arrow-u-down-right"></i>${t.harsh_corner_count}</span>` : ''}
                                        ${(tripSpeedingMins > 0 || tripSpeedingEvs.length > 0) ? `<span title="Speeding: ${tripSpeedingMins > 0 ? tripSpeedingMins.toFixed(1) + ' min' : tripSpeedingEvs.length + ' events'}" style="color:${spdBadgeColor};font-weight:600;margin-right:0.35rem;"><i class="mdi mdi-speedometer"></i>${tripSpeedingEvs.length ? tripSpeedingEvs.length : Math.round(tripSpeedingMins) + 'm'}</span>` : ''}
                                        ${isTripFatigue ? `<span title="Fatigue Alert: >4.5h Drive" style="color:#a855f7;font-weight:600;margin-right:0.35rem;"><i class="mdi mdi-sleep"></i></span>` : ''}
                                        ${!t.harsh_accel_count && !t.harsh_brake_count && !t.harsh_corner_count && !tripSpeedingMins && !tripSpeedingEvs.length && !isTripFatigue ? '<span style="color:var(--text-muted);">Smooth</span>' : ''}
                                    </td>
                                    <td>
                                        <button class="btn btn-sm btn-secondary" style="padding:0.2rem 0.5rem;font-size:0.75rem;" onclick="showEcoTripMap(${tIdx})">
                                            <i class="mdi mdi-map"></i> Map
                                        </button>
                                    </td>
                                </tr>
                            `;}).join('')}
                        </tbody>
                    </table>
                </div>
            ` : '<div style="color:var(--text-muted);font-size:0.85rem;text-align:center;padding:2rem;">No individual trips recorded in this period.</div>'}
        </div>
    `;

    body.innerHTML = `
        <div class="eco-detail-grid">
            <div class="eco-detail-card" style="border-left:4px solid ${score >= 85 ? '#22c55e' : (score >= 70 ? '#eab308' : '#ef4444')};">
                <div class="k">Safety Score</div>
                <div class="v">${score.toFixed(0)}%</div>
                <div class="sub">Grade ${grade}</div>
            </div>
            <div class="eco-detail-card">
                <div class="k">Distance</div>
                <div class="v">${dist.toFixed(1)} km</div>
                <div class="sub">${row.trip_count || 0} trips</div>
            </div>
            <div class="eco-detail-card">
                <div class="k">Drive Time</div>
                <div class="v">${_fmtDuration(row.duration_minutes || 0)}</div>
                <div class="sub">${idling.toFixed(0)}m idle</div>
            </div>
            <div class="eco-detail-card">
                <div class="k">Harsh Accel</div>
                <div class="v" style="color:#f97316;"><i class="mdi mdi-lightning-bolt"></i> ${accels}</div>
                <div class="sub">${accelPer100} / 100km</div>
            </div>
            <div class="eco-detail-card">
                <div class="k">Harsh Brake</div>
                <div class="v" style="color:#ef4444;"><i class="mdi mdi-alert-octagon"></i> ${brakes}</div>
                <div class="sub">${brakePer100} / 100km</div>
            </div>
            <div class="eco-detail-card">
                <div class="k">Sharp Turn</div>
                <div class="v" style="color:#eab308;"><i class="mdi mdi-arrow-u-down-right"></i> ${corners}</div>
                <div class="sub">${cornerPer100} / 100km</div>
            </div>
        </div>

        <div class="eco-coach-box">
            <i class="mdi ${coachIcon}" style="font-size:1.3rem;color:${coachColor};flex-shrink:0;"></i>
            <div>${coachingAdvice}</div>
        </div>

        <div class="eco-sub-tabs">
            <button type="button" class="eco-sub-tab ${_currentEcoTab === 'events' ? 'active' : ''}" onclick="_switchEcoTab('events')">
                <i class="mdi mdi-lightning-bolt tab-icon" style="color:#f97316;"></i>
                <span class="tab-text">
                    <strong>Driving Events</strong>
                    <small>${allEvents.length} recorded</small>
                </span>
            </button>
            <button type="button" class="eco-sub-tab ${_currentEcoTab === 'trips' ? 'active' : ''}" onclick="_switchEcoTab('trips')">
                <i class="mdi mdi-routes tab-icon" style="color:#3b82f6;"></i>
                <span class="tab-text">
                    <strong>Trips Breakdown</strong>
                    <small>${trips.length} trips</small>
                </span>
            </button>
        </div>

        ${_currentEcoTab === 'events' ? eventsTabHtml : tripsTabHtml}
    `;
}

function _showEcoEventOnMap(evIdx) {
    const row = _currentEcoRow;
    if (!row) return;
    const ev = _currentEcoAllEvents?.[evIdx] || (row.events || [])[evIdx];
    if (!ev) return;

    let trip = null;
    if (ev.trip_id && row.trips) {
        trip = row.trips.find(t => t.id === ev.trip_id);
    }
    if (!trip && row.trips && row.trips.length) {
        const evT = new Date(ev.time).getTime();
        trip = row.trips.find(t => {
            const st = new Date(t.start_time).getTime();
            const et = t.end_time ? new Date(t.end_time).getTime() : st + (t.duration_minutes || 0) * 60000;
            return evT >= st - 60000 && evT <= et + 60000;
        }) || row.trips[0];
    }

    if (trip) {
        showTripMap(trip, { targetLat: ev.latitude, targetLng: ev.longitude, eventLabel: ev.label || ev.type });
    } else {
        showTripMap({
            device_id: row.device_id || ev.device_id,
            device_name: row.device_name || ev.device_name || 'Vehicle',
            start_time: ev.time,
            end_time: ev.time,
            start_address: `${ev.latitude.toFixed(5)}, ${ev.longitude.toFixed(5)}`,
            end_address: `${ev.latitude.toFixed(5)}, ${ev.longitude.toFixed(5)}`,
        }, { targetLat: ev.latitude, targetLng: ev.longitude, eventLabel: ev.label || ev.type });
    }
}

function showEcoTripMap(rowIdx, tripIdx) {
    let trip = null;
    if (tripIdx === undefined && typeof rowIdx === 'number') {
        trip = _currentEcoTrips?.[rowIdx] || _currentEcoRow?.trips?.[rowIdx];
    } else {
        const row = (typeof rowIdx === 'object' && rowIdx !== null) ? rowIdx : (_tripRows[rowIdx] || _reportData[rowIdx] || _reportPayload?.rows?.[rowIdx]);
        trip = row?.trips?.[tripIdx];
    }
    if (!trip) return;
    showTripMap(trip);
}

// ── Trip Map Modal ────────────────────────────────────────────────

const _TRIP_TILES = {
    openstreetmap_dark: { url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', maxZoom: 19, filter: 'invert(100%) hue-rotate(180deg)' },
    openstreetmap:      { url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', maxZoom: 19 },
    stadia_dark:        { url: 'https://tiles.stadiamaps.com/tiles/alidade_smooth_dark/{z}/{x}/{y}{r}.png', maxZoom: 20 },
    google_streets:     { url: 'https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}', maxZoom: 21 },
    google_satellite:   { url: 'https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}', maxZoom: 21 },
    google_hybrid:      { url: 'https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}', maxZoom: 21 },
};

let _tripMapInst   = null; // Leaflet map instance
let _tripMapLayers = [];   // layers added for the current trip
let _currentTripEvents = [];

function toggleTripAddress(type) {
    const el = document.getElementById(type === 'start' ? 'tripMetaStart' : 'tripMetaEnd');
    if (el) el.classList.toggle('expanded');
}

function _focusTripEvent(idxOrLat, lng, label) {
    let lat, lon, lbl;
    if (typeof idxOrLat === 'number' && lng === undefined) {
        const ev = _currentTripEvents[idxOrLat];
        if (!ev) return;
        lat = ev.lat;
        lon = ev.lng;
        lbl = ev.label;
    } else {
        lat = idxOrLat;
        lon = lng;
        lbl = label;
    }
    if (!_tripMapInst || isNaN(lat) || isNaN(lon)) return;
    _tripMapInst.flyTo([lat, lon], 17, { animate: true, duration: 0.8 });
    L.popup({ offset: [0, -10] })
        .setLatLng([lat, lon])
        .setContent(`<b>${_esc(lbl || 'Driving Event')}</b><br><span style="font-size:0.75rem;color:var(--text-muted);">${lat.toFixed(5)}, ${lon.toFixed(5)}</span>`)
        .openOn(_tripMapInst);
}

async function showTripMap(idx, focusOptions = null) {
    const r = (typeof idx === 'object' && idx !== null) ? idx : _tripRows[idx];
    if (!r) return;

    const modal   = document.getElementById('tripMapModal');
    const spinner = document.getElementById('tripMapSpinner');
    const title   = document.getElementById('tripMapTitle');
    const meta    = document.getElementById('tripMapMeta');
    const eventsBar = document.getElementById('tripMapEventsBar');

    const device   = _allDevices.find(d => d.id === r.device_id);
    const emoji    = (VEHICLE_ICONS[device?.vehicle_type] || VEHICLE_ICONS['other']).emoji;
    const duration = r.duration_minutes ? _fmtDuration(r.duration_minutes) : null;
    title.textContent = `${emoji} ${r.device_name || 'Trip'} — ${_fmtDatetime(r.start_time)}${duration ? `  ·  ${duration}` : ''}`;

    const startAddr = r.start_address || '—';
    const endAddr = r.end_address || '—';
    const isStartCoords = /^-?\d+\.\d+,\s*-?\d+\.\d+$/.test(startAddr.trim());
    const isEndCoords = /^-?\d+\.\d+,\s*-?\d+\.\d+$/.test(endAddr.trim());

    const ecoHtml = r.eco_score != null ? `
        <div style="margin-top:0.6rem;display:flex;align-items:center;gap:0.6rem;flex-wrap:wrap;font-size:0.8rem;">
            ${_formatValue(r.eco_score, { type: 'eco_score' })}
            ${r.harsh_accel_count ? `<span style="color:#f97316;font-size:0.75rem;font-weight:600;"><i class="mdi mdi-lightning-bolt"></i> ${r.harsh_accel_count} Accel</span>` : ''}
            ${r.harsh_brake_count ? `<span style="color:#ef4444;font-size:0.75rem;font-weight:600;"><i class="mdi mdi-alert-octagon"></i> ${r.harsh_brake_count} Brake</span>` : ''}
            ${r.harsh_corner_count ? `<span style="color:#eab308;font-size:0.75rem;font-weight:600;"><i class="mdi mdi-arrow-u-down-right"></i> ${r.harsh_corner_count} Turn</span>` : ''}
        </div>
    ` : '';

    meta.innerHTML = `
        <div class="trip-meta-route">
            <div class="trip-meta-loc trip-meta-start" id="tripMetaStart" onclick="toggleTripAddress('start')" title="Click to expand/collapse full address">
                <span class="trip-meta-tag from" title="Departure point"><i class="mdi ${isStartCoords ? 'mdi-crosshairs-gps' : 'mdi-map-marker-outline'}"></i></span>
                <span class="trip-meta-address${isStartCoords ? ' trip-meta-coords' : ''}">${_esc(startAddr)}</span>
            </div>
            <div class="trip-meta-divider">
                <i class="mdi mdi-arrow-right"></i>
            </div>
            <div class="trip-meta-loc trip-meta-end" id="tripMetaEnd" onclick="toggleTripAddress('end')" title="Click to expand/collapse full address">
                <span class="trip-meta-tag to" title="Destination"><i class="mdi ${isEndCoords ? 'mdi-crosshairs-gps' : 'mdi-flag-checkered'}"></i></span>
                <span class="trip-meta-address${isEndCoords ? ' trip-meta-coords' : ''}">${_esc(endAddr)}</span>
            </div>
        </div>
        ${ecoHtml}
    `;

    _currentTripEvents = [];
    if (eventsBar) {
        eventsBar.style.display = 'none';
        eventsBar.innerHTML = '';
    }

    // Show modal with spinner overlay; map container stays visible so Leaflet can measure it
    spinner.style.display = 'flex';
    modal.classList.add('active');

    // Wait one frame so the browser has painted the modal before Leaflet reads dimensions
    await new Promise(r => requestAnimationFrame(r));

    // Init map once (container is now visible and properly sized)
    if (!_tripMapInst) {
        const tileKey   = localStorage.getItem('mapTileLayer') || 'openstreetmap_dark';
        const tile      = _TRIP_TILES[tileKey] || _TRIP_TILES['openstreetmap_dark'];
        _tripMapInst    = L.map('tripMapContainer', { zoomControl: true, wheelPxPerZoomLevel: 120, preferCanvas: true });
        const tileLayer = L.tileLayer(tile.url, { maxZoom: tile.maxZoom, attribution: '© OpenStreetMap contributors', crossOrigin: true });
        tileLayer.addTo(_tripMapInst);
        if (tile.filter) {
            const pane = _tripMapInst.getPanes().tilePane;
            if (pane) pane.style.filter = tile.filter;
        }
    }

    // Clear previous trip layers
    _tripMapLayers.forEach(l => _tripMapInst.removeLayer(l));
    _tripMapLayers = [];

    try {
        const res = await apiFetch(`${API_BASE}/positions/history`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                device_id:  r.device_id,
                start_time: r.start_time,
                end_time:   r.end_time || r.start_time,
                max_points: 5000,
            }),
        });
        if (!res.ok) throw new Error('Failed to load positions');
        const data     = await res.json();
        const features = data.features || [];

        spinner.style.display = 'none';
        _tripMapInst.invalidateSize();

        if (!features.length) {
            spinner.style.display = 'flex';
            spinner.innerHTML = '<span style="color:var(--text-muted);">No position data for this trip.</span>';
            return;
        }

        const coords = features.map(f => [f.geometry.coordinates[1], f.geometry.coordinates[0]]);

        const line = L.polyline.antPath(coords, {
            color:      '#3b82f6',
            weight:     4,
            opacity:    0.85,
            delay:      2000,
            dashArray:  [5, 80],
            pulseColor: '#ffffff',
        });
        line.addTo(_tripMapInst);
        _tripMapLayers.push(line);

        // Plot harsh driving events along the route
        const detectedEvents = [];
        let lastEventEpoch = 0;
        for (let i = 1; i < features.length; i++) {
            const curr = features[i];
            const prev = features[i - 1];
            const pCoord = [curr.geometry.coordinates[1], curr.geometry.coordinates[0]];
            const tCurr = new Date(curr.properties?.device_time || curr.properties?.timestamp || 0).getTime();
            const tPrev = new Date(prev.properties?.device_time || prev.properties?.timestamp || 0).getTime();
            const dt = (tCurr - tPrev) / 1000.0;
            const spd1 = Number(prev.properties?.speed || 0);
            const spd2 = Number(curr.properties?.speed || 0);
            const sensors = curr.properties?.sensors || {};

            const gdType = sensors.green_driving_type || sensors.green_driving || sensors.io253;
            let isAccel = gdType === 1 || gdType === '1' || Boolean(sensors.harsh_accel || sensors.harsh_acceleration || sensors.rapid_accel);
            let isBrake = gdType === 2 || gdType === '2' || Boolean(sensors.harsh_brake || sensors.harsh_braking || sensors.sudden_brake);
            let isTurn = gdType === 3 || gdType === '3' || Boolean(sensors.harsh_corner || sensors.harsh_cornering || sensors.sharp_turn);

            if (dt >= 0.5 && dt <= 15.0) {
                const a = ((spd2 - spd1) / 3.6) / dt;
                if (!isAccel && a >= 2.8) isAccel = true;
                if (!isBrake && a <= -3.2) isBrake = true;
            }

            if (tCurr - lastEventEpoch > 4000) {
                if (isBrake) {
                    lastEventEpoch = tCurr;
                    const evObj = {
                        lat: pCoord[0],
                        lng: pCoord[1],
                        speed: spd2.toFixed(0),
                        time: curr.properties?.device_time || curr.properties?.timestamp,
                        type: 'brake',
                        label: `🛑 Harsh Brake (${spd2.toFixed(0)} km/h)`,
                        color: '#ef4444',
                        icon: '🛑',
                    };
                    detectedEvents.push(evObj);
                    const dot = L.circleMarker(pCoord, {
                        radius: 6,
                        color: '#ef4444',
                        fillColor: '#ef4444',
                        fillOpacity: 0.95,
                        weight: 2
                    }).bindTooltip(evObj.label, { direction: 'top' });
                    dot.addTo(_tripMapInst);
                    _tripMapLayers.push(dot);
                } else if (isAccel) {
                    lastEventEpoch = tCurr;
                    const evObj = {
                        lat: pCoord[0],
                        lng: pCoord[1],
                        speed: spd2.toFixed(0),
                        time: curr.properties?.device_time || curr.properties?.timestamp,
                        type: 'accel',
                        label: `⚡ Harsh Accel (${spd2.toFixed(0)} km/h)`,
                        color: '#f97316',
                        icon: '⚡',
                    };
                    detectedEvents.push(evObj);
                    const dot = L.circleMarker(pCoord, {
                        radius: 6,
                        color: '#f97316',
                        fillColor: '#f97316',
                        fillOpacity: 0.95,
                        weight: 2
                    }).bindTooltip(evObj.label, { direction: 'top' });
                    dot.addTo(_tripMapInst);
                    _tripMapLayers.push(dot);
                } else if (isTurn) {
                    lastEventEpoch = tCurr;
                    const evObj = {
                        lat: pCoord[0],
                        lng: pCoord[1],
                        speed: spd2.toFixed(0),
                        time: curr.properties?.device_time || curr.properties?.timestamp,
                        type: 'turn',
                        label: `↩ Sharp Turn (${spd2.toFixed(0)} km/h)`,
                        color: '#eab308',
                        icon: '↩',
                    };
                    detectedEvents.push(evObj);
                    const dot = L.circleMarker(pCoord, {
                        radius: 6,
                        color: '#eab308',
                        fillColor: '#eab308',
                        fillOpacity: 0.95,
                        weight: 2
                    }).bindTooltip(evObj.label, { direction: 'top' });
                    dot.addTo(_tripMapInst);
                    _tripMapLayers.push(dot);
                }
            }
        }

        _currentTripEvents = detectedEvents;

        // Render detected harsh events bar if any
        if (eventsBar && detectedEvents.length > 0) {
            eventsBar.style.display = 'flex';
            eventsBar.style.alignItems = 'center';
            eventsBar.style.gap = '0.5rem';
            eventsBar.innerHTML = `
                <div style="font-size:0.75rem;font-weight:600;color:var(--text-muted);display:flex;align-items:center;gap:0.35rem;white-space:nowrap;margin-right:0.25rem;">
                    <i class="mdi mdi-alert-circle-outline"></i> Events (${detectedEvents.length}):
                </div>
                ${detectedEvents.map((ev, i) => `
                    <button type="button" class="eco-filter-chip" style="display:inline-flex;align-items:center;gap:0.35rem;white-space:nowrap;" onclick="_focusTripEvent(${i})">
                        <span>${ev.icon}</span>
                        <span>${_esc(ev.label)}</span>
                    </button>
                `).join('')}
            `;
        }

        const startDot = L.circleMarker(coords[0], { radius: 7, color: '#22c55e', fillColor: '#22c55e', fillOpacity: 1, weight: 2 })
            .bindTooltip('Start', { permanent: false });
        startDot.addTo(_tripMapInst);
        _tripMapLayers.push(startDot);

        const endDot = L.circleMarker(coords[coords.length - 1], { radius: 7, color: '#ef4444', fillColor: '#ef4444', fillOpacity: 1, weight: 2 })
            .bindTooltip('End', { permanent: false });
        endDot.addTo(_tripMapInst);
        _tripMapLayers.push(endDot);

        if (focusOptions?.targetLat && focusOptions?.targetLng && !isNaN(focusOptions.targetLat) && !isNaN(focusOptions.targetLng)) {
            _tripMapInst.setView([focusOptions.targetLat, focusOptions.targetLng], 17);
            L.popup({ offset: [0, -10] })
                .setLatLng([focusOptions.targetLat, focusOptions.targetLng])
                .setContent(`<b>${_esc(focusOptions.eventLabel || 'Driving Event')}</b><br><span style="font-size:0.75rem;color:var(--text-muted);">${focusOptions.targetLat.toFixed(5)}, ${focusOptions.targetLng.toFixed(5)}</span>`)
                .openOn(_tripMapInst);
        } else {
            _tripMapInst.fitBounds(L.featureGroup(_tripMapLayers).getBounds(), { padding: [24, 24] });
        }
    } catch (e) {
        spinner.innerHTML = '<span style="color:var(--text-muted);">Failed to load trip data.</span>';
        spinner.style.display = 'flex';
        console.error(e);
    }
}

function closeTripMap() {
    document.getElementById('tripMapModal').classList.remove('active');
}

