/* ═══════════════════════════════════════
   PPE Guard Dashboard — dashboard.js
   ═══════════════════════════════════════ */

let allRows = [];
let barChart = null;
let donutChart = null;
let autoTimer = null;

/* ── helpers ── */
const $ = id => document.getElementById(id);
const LIMIT = 99999; // كل المخالفات دايماً

function toast(title, desc = '') {
  $('toastTitle').textContent = title;
  $('toastDesc').textContent  = desc;
  const t = $('toast');
  t.classList.add('show');
  clearTimeout(t._tid);
  t._tid = setTimeout(() => t.classList.remove('show'), 2400);
}

/* ── violation type → badge ── */
/* Auto-color palette for dynamic/unknown violation types */
const _dynamicBadgeColors = [
  { bg: 'rgba(0,229,195,.12)',   color: '#00e5c3', border: 'rgba(0,229,195,.3)'   },
  { bg: 'rgba(255,100,200,.12)', color: '#ff64c8', border: 'rgba(255,100,200,.3)' },
  { bg: 'rgba(100,220,100,.12)', color: '#64dc64', border: 'rgba(100,220,100,.3)' },
  { bg: 'rgba(255,200,50,.12)',  color: '#ffc832', border: 'rgba(255,200,50,.3)'  },
  { bg: 'rgba(50,200,255,.12)',  color: '#32c8ff', border: 'rgba(50,200,255,.3)'  },
  { bg: 'rgba(200,100,255,.12)', color: '#c864ff', border: 'rgba(200,100,255,.3)' },
  { bg: 'rgba(255,150,50,.12)',  color: '#ff9632', border: 'rgba(255,150,50,.3)'  },
  { bg: 'rgba(50,255,150,.12)',  color: '#32ff96', border: 'rgba(50,255,150,.3)'  },
];
const _dynamicBadgeCache = {};

function _getDynamicBadgeStyle(type) {
  const key = (type || '').toLowerCase();
  if (!_dynamicBadgeCache[key]) {
    /* Hash the string to pick a consistent color */
    let hash = 0;
    for (let i = 0; i < key.length; i++) {
      hash = (hash * 31 + key.charCodeAt(i)) & 0xffffffff;
    }
    const palette = _dynamicBadgeColors[Math.abs(hash) % _dynamicBadgeColors.length];
    _dynamicBadgeCache[key] = palette;
  }
  return _dynamicBadgeCache[key];
}

function badgeHtml(type) {
  const t = (type || '').toLowerCase();
  /* Known violation types → predefined CSS classes */
  if (t.includes('hardhat') || t.includes('helmet')) {
    return `<span class="badge badge-hardhat">${type}</span>`;
  }
  if (t.includes('vest')) {
    return `<span class="badge badge-vest">${type}</span>`;
  }
  if (t.includes('mask')) {
    return `<span class="badge badge-mask">${type}</span>`;
  }
  if (t.includes('fire')) {
    return `<span class="badge badge-fire">${type}</span>`;
  }
  if (t.includes('head')) {
    return `<span class="badge badge-head">${type}</span>`;
  }
  /* Unknown/new violation type → auto-generate a color from the palette */
  const c = _getDynamicBadgeStyle(type);
  return `<span class="badge" style="background:${c.bg};color:${c.color};border-color:${c.border}">${type}</span>`;
}

/* ── snapshot cell ── */
function snapCell(path) {
  if (!path) return '<span style="color:var(--muted);font-size:12px">—</span>';
  return `<img class="snap-thumb" src="${path}" alt="snapshot" onclick="openModal('${path}')">`;
}

/* ── render table ── */
function render(rows) {
  const tbody = $('rows');
  const empty = $('tableEmpty');

  if (!rows.length) {
    tbody.innerHTML = '';
    empty.style.display = 'block';
    $('rowCount').textContent = '0 rows';
    return;
  }
  empty.style.display = 'none';
  $('rowCount').textContent = `${rows.length} rows`;

  tbody.innerHTML = rows.map(v => {
    // created_at بييجي من SQLite بدون Z — نضيفها عشان المتصفح يعرف إنه UTC ويحوّله local
    const utcStr = v.created_at.includes('Z') || v.created_at.includes('+') ? v.created_at : v.created_at.replace(' ', 'T') + 'Z';
    const ts = new Date(utcStr).toLocaleString('en-GB', {
      day: '2-digit', month: 'short', year: 'numeric',
      hour: '2-digit', minute: '2-digit', second: '2-digit'
    });
    return `<tr>
      <td class="mono" style="color:var(--muted)">${v.id}</td>
      <td><span class="cam-tag">${v.camera_id}</span></td>
      <td class="mono" style="color:var(--muted)">${v.track_id}</td>
      <td>${badgeHtml(v.violation_type)}</td>
      <td>${snapCell(v.snapshot_path)}</td>
      <td class="mono" style="font-size:12px;color:var(--muted)">${ts}</td>
      <td class="right">
        <button class="btn small danger-outline" onclick="deleteOne(${v.id})">Delete</button>
      </td>
    </tr>`;
  }).join('');
}

/* ── populate type filter ── */
function buildTypeFilter(rows) {
  const types = [...new Set(rows.map(r => r.violation_type))].sort();
  const sel = $('typeFilter');
  const cur  = sel.value;
  sel.innerHTML = '<option value="">All types</option>'
    + types.map(t => `<option value="${t}">${t}</option>`).join('');
  sel.value = cur;
}

/* ── apply client-side filters ── */
function applyFilters() {
  const q       = ($('q').value || '').toLowerCase().trim();
  const type    = $('typeFilter').value;
  const from    = $('dateFrom').value;
  const to      = $('dateTo').value;

  let rows = allRows.slice();

  if (q) {
    rows = rows.filter(r =>
      (r.camera_id || '').toLowerCase().includes(q) ||
      (r.violation_type || '').toLowerCase().includes(q)
    );
  }
  if (type) rows = rows.filter(r => r.violation_type === type);
  if (from || to) {
    rows = rows.filter(r => {
      const utcStr = r.created_at.includes('Z') || r.created_at.includes('+') ? r.created_at : r.created_at.replace(' ', 'T') + 'Z';
      const localDate = new Date(utcStr).toLocaleDateString('en-CA');
      if (from && localDate < from) return false;
      if (to   && localDate > to)   return false;
      return true;
    });
  }

  render(rows);
}

function resetFilters() {
  $('q').value        = '';
  $('typeFilter').value = '';
  $('dateFrom').value = '';
  $('dateTo').value   = '';
  render(allRows);
}

/* ── load violations (ALL) ── */
async function loadData(showToast = true) {
  try {
    const res = await fetch(`/api/violations?limit=${LIMIT}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    allRows = data;
    buildTypeFilter(allRows);
    applyFilters();
    $('lastRefresh').textContent = new Date().toLocaleTimeString('en-GB');
    if (showToast) toast('Refreshed', `${allRows.length} violations loaded`);
  } catch (e) {
    toast('Error', e.message);
  }
}

/* ── load KPI summary ── */
async function loadSummary() {
  try {
    const res  = await fetch('/api/dashboard/summary');
    const data = await res.json();

    $('kpiToday').textContent     = data.today_count;
    $('kpiYesterday').textContent = data.yesterday_count;
    $('kpiTotal').textContent     = data.total_violations;
    $('kpiTopType').textContent   = data.top_violation_today || '—';
    $('kpiTopCount').textContent  = data.top_violation_today
      ? `${data.top_violation_today_count} times today`
      : '';

    const trendEl = $('kpiTrend');
    if (data.trend === 'up') {
      trendEl.textContent = `▲ +${data.trend_diff} vs yesterday`;
      trendEl.className   = 'kpi-trend trend-up';
    } else if (data.trend === 'down') {
      trendEl.textContent = `▼ −${data.trend_diff} vs yesterday`;
      trendEl.className   = 'kpi-trend trend-down';
    } else {
      trendEl.textContent = '= same as yesterday';
      trendEl.className   = 'kpi-trend trend-eq';
    }
  } catch (e) {
    console.error('summary error', e);
  }
}

/* ── Chart.js charts ── */
const CHART_COLORS = ['#ff4d6a','#ffb347','#4d9fff','#00e5c3','#c084fc','#f87171','#34d399'];

async function loadCharts(days = 7) {
  try {
    const res  = await fetch(`/api/dashboard/chart-data?days=${days}`);
    const data = await res.json();

    /* Bar chart — daily */
    const labels = data.daily.map(d => {
      const dt = new Date(d.date);
      return dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
    });
    const counts = data.daily.map(d => d.count);

    if (barChart) barChart.destroy();
    const barCtx = $('barChart').getContext('2d');
    barChart = new Chart(barCtx, {
      type: 'bar',
      data: {
        labels,
        datasets: [{
          label: 'Violations',
          data: counts,
          backgroundColor: 'rgba(0,229,195,.25)',
          borderColor:     '#00e5c3',
          borderWidth: 1.5,
          borderRadius: 5,
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false }, tooltip: { callbacks: {
          label: ctx => ` ${ctx.parsed.y} violations`
        }}},
        scales: {
          x: { grid: { color: 'rgba(255,255,255,.05)' }, ticks: { color: '#6a7490', font: { family: "'IBM Plex Mono'" } } },
          y: { grid: { color: 'rgba(255,255,255,.05)' }, ticks: { color: '#6a7490', font: { family: "'IBM Plex Mono'" }, stepSize: 1 }, beginAtZero: true }
        }
      }
    });

    /* Donut chart — by type */
    if (donutChart) donutChart.destroy();
    const donutCtx = $('donutChart').getContext('2d');
    const typeLabels = data.by_type.map(d => d.type);
    const typeCounts = data.by_type.map(d => d.count);

    donutChart = new Chart(donutCtx, {
      type: 'doughnut',
      data: {
        labels: typeLabels,
        datasets: [{
          data: typeCounts,
          backgroundColor: CHART_COLORS.slice(0, typeLabels.length),
          borderColor: '#0e1422',
          borderWidth: 3,
          hoverOffset: 6,
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '65%',
        plugins: {
          legend: {
            position: 'bottom',
            labels: {
              color: '#6a7490',
              font: { family: "'Syne'", size: 11 },
              boxWidth: 10,
              padding: 10,
            }
          },
          tooltip: { callbacks: {
            label: ctx => ` ${ctx.label}: ${ctx.parsed}`
          }}
        }
      }
    });

  } catch (e) {
    console.error('chart error', e);
  }
}

/* ── Snapshot modal ── */
function openModal(path) {
  $('modalImg').src = path;
  $('modalBackdrop').classList.add('open');
}
function closeModal() {
  $('modalBackdrop').classList.remove('open');
}

/* ── Delete ── */
async function deleteOne(id) {
  if (!confirm(`Delete violation #${id}?`)) return;
  const res = await fetch(`/api/violations/${id}`, { method: 'DELETE' });
  if (res.ok) {
    toast('Deleted', `Violation #${id} removed`);
    await loadAll(false);
  } else {
    toast('Error', await res.text());
  }
}

async function deleteAll() {
  if (!confirm('Delete ALL violations? This cannot be undone.')) return;
  const res = await fetch('/api/violations', { method: 'DELETE' });
  if (res.ok) {
    toast('Deleted', 'All violations removed');
    await loadAll(false);
  } else {
    toast('Error', await res.text());
  }
}

/* ── Load everything ── */
async function loadAll(showToast = true) {
  await Promise.all([
    loadData(showToast),
    loadSummary(),
    loadCharts(parseInt($('chartDays').value) || 7),
  ]);
}

/* ── Export CSV ── */
function exportCSV() {
  const rows = allRows;
  if (!rows.length) { toast('Empty', 'No data to export'); return; }
  const header = 'id,camera_id,track_id,violation_type,snapshot_path,created_at\n';
  const lines  = rows.map(r =>
    [r.id, r.camera_id, r.track_id, r.violation_type, r.snapshot_path || '', r.created_at].join(',')
  ).join('\n');
  const blob = new Blob([header + lines], { type: 'text/csv' });
  const a = Object.assign(document.createElement('a'), {
    href: URL.createObjectURL(blob),
    download: `violations_${new Date().toISOString().slice(0,10)}.csv`,
  });
  a.click();
  toast('Exported', `${rows.length} rows saved as CSV`);
}

/* ── Telegram ── */
let tgBusy = false;

/* ── Auto refresh ── */
function setupAuto() {
  // restore saved state
  const saved = localStorage.getItem('ppe_autoRefresh');
  if (saved === 'true') {
    $('auto').checked = true;
    autoTimer = setInterval(() => loadAll(false), 5000);
  }

  $('auto').addEventListener('change', e => {
    localStorage.setItem('ppe_autoRefresh', e.target.checked ? 'true' : 'false');
    if (e.target.checked) {
      autoTimer = setInterval(() => loadAll(false), 5000);
      toast('Auto refresh', 'Every 5 seconds');
    } else {
      clearInterval(autoTimer);
      autoTimer = null;
      toast('Auto refresh', 'Stopped');
    }
  });
}

/* ── Wire events ── */
$('refreshBtn').addEventListener('click',   () => loadAll(true));
$('applyBtn').addEventListener('click',     () => applyFilters());
$('resetBtn').addEventListener('click',     resetFilters);
$('deleteAllBtn').addEventListener('click', deleteAll);
$('exportBtn').addEventListener('click',    exportCSV);
$('chartDays').addEventListener('change',   e => loadCharts(parseInt(e.target.value)));
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });

/* ── Boot ── */
setupAuto();
loadAll(true);
