/* ══════════════════════════════════════
   PPE Guard — analytics.js
   ══════════════════════════════════════ */

const $ = id => document.getElementById(id);

let lineChart = null, donutChart = null;
let hourChart = null, dowChart = null;
let cumulChart = null, rollingChart = null, topTypesChart = null;
let currentDays = 30;
let currentView = 'line';

const COLORS = ['#ff4d6a','#ffb347','#4d9fff','#00e5c3','#c084fc','#f87171','#34d399','#fb923c'];
const DOW_LABELS = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];

function chartDefaults(extraPlugins = {}) {
  return {
    responsive: true,
    maintainAspectRatio: false,
    plugins: { legend: { display: false }, ...extraPlugins },
    scales: {
      x: { grid: { color: 'rgba(255,255,255,.04)' }, ticks: { color: '#6a7490', font: { family: "'IBM Plex Mono'", size: 11 } } },
      y: { grid: { color: 'rgba(255,255,255,.04)' }, ticks: { color: '#6a7490', font: { family: "'IBM Plex Mono'", size: 11 }, stepSize: 1 }, beginAtZero: true }
    }
  };
}

/* ── toast ── */
function toast(title, desc = '') {
  $('toastTitle').textContent = title;
  $('toastDesc').textContent  = desc;
  const t = $('toast');
  t.classList.add('show');
  clearTimeout(t._tid);
  t._tid = setTimeout(() => t.classList.remove('show'), 2400);
}

function fmtDate(d) {
  // d بييجي كـ "YYYY-MM-DD" من الـ API — نضيف T12:00:00Z عشان يتعامل معاه كـ noon UTC وما يتغيرش اليوم بسبب timezone
  const dt = new Date(d.length === 10 ? d + 'T12:00:00Z' : d);
  return dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

/* ══════════════════════════════════════
   OVERVIEW DATA
   ══════════════════════════════════════ */
async function loadOverview(days) {
  const res  = await fetch(`/api/analytics/overview?days=${days}`);
  const data = await res.json();

  /* KPI cards */
  $('kpiTotal').textContent    = data.total.toLocaleString();
  $('kpiThisWeek').textContent = data.this_week;

  const wow   = data.this_week - data.last_week;
  const wowEl = $('kpiWoW');
  if (data.last_week === 0) {
    wowEl.textContent = 'no prior data';
    wowEl.className   = 'kpi-trend trend-eq';
  } else if (wow > 0) {
    wowEl.textContent = `▲ +${wow} vs last week`;
    wowEl.className   = 'kpi-trend trend-up';
  } else if (wow < 0) {
    wowEl.textContent = `▼ ${wow} vs last week`;
    wowEl.className   = 'kpi-trend trend-down';
  } else {
    wowEl.textContent = '= same as last week';
    wowEl.className   = 'kpi-trend trend-eq';
  }

  const dailyCounts = data.daily.map(d => d.count);
  const avg = dailyCounts.length
    ? (dailyCounts.reduce((a, b) => a + b, 0) / dailyCounts.length).toFixed(1)
    : 0;
  $('kpiAvg').textContent      = avg;
  $('kpiAvgLabel').textContent = `per day (${days}d window)`;

  let peakIdx = 0;
  dailyCounts.forEach((c, i) => { if (c > dailyCounts[peakIdx]) peakIdx = i; });
  const peakDay = data.daily[peakIdx];
  $('kpiPeakDate').textContent  = peakDay ? fmtDate(peakDay.date) : '—';
  $('kpiPeakCount').textContent = peakDay ? `${peakDay.count} violations` : '';

  buildLineChart(data.daily, currentView);
  buildDonut(data.by_type);
  buildHourChart(data.by_hour);
  buildDowChart(data.by_dow);
  buildCumulChart(data.daily);
  buildRollingChart(data.daily);
  buildTopTypesChart(data.by_type);
  buildTypeTable(data.by_type);

  $('lastRefresh').textContent = new Date().toLocaleTimeString('en-GB');
}

/* ── Line / Bar chart ── */
function buildLineChart(daily, view) {
  const labels = daily.map(d => fmtDate(d.date));
  const counts = daily.map(d => d.count);
  if (lineChart) lineChart.destroy();
  const ctx = $('lineChart').getContext('2d');
  const isLine = view === 'line';
  lineChart = new Chart(ctx, {
    type: isLine ? 'line' : 'bar',
    data: {
      labels,
      datasets: [{
        label: 'Violations',
        data: counts,
        borderColor: '#00e5c3',
        backgroundColor: isLine
          ? (() => { const g = ctx.createLinearGradient(0,0,0,240); g.addColorStop(0,'rgba(0,229,195,.25)'); g.addColorStop(1,'rgba(0,229,195,.01)'); return g; })()
          : 'rgba(0,229,195,.22)',
        borderWidth: isLine ? 2 : 1.5,
        borderRadius: isLine ? 0 : 5,
        fill: isLine,
        tension: 0.4,
        pointRadius: counts.length > 20 ? 0 : 3,
        pointHoverRadius: 5,
        pointBackgroundColor: '#00e5c3',
      }]
    },
    options: chartDefaults({ tooltip: { callbacks: { label: ctx => ` ${ctx.parsed.y} violations` } } })
  });
}

/* ── Donut ── */
function buildDonut(byType) {
  if (donutChart) donutChart.destroy();
  const ctx = $('donutChart').getContext('2d');
  donutChart = new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels: byType.map(d => d.type),
      datasets: [{
        data: byType.map(d => d.count),
        backgroundColor: COLORS.slice(0, byType.length),
        borderColor: '#0e1422',
        borderWidth: 3,
        hoverOffset: 8,
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '62%',
      plugins: {
        legend: { position: 'bottom', labels: { color: '#6a7490', font: { family: "'Syne'", size: 11 }, boxWidth: 10, padding: 10 } },
        tooltip: { callbacks: { label: ctx => ` ${ctx.label}: ${ctx.parsed}` } }
      }
    }
  });
}

/* ── Hourly bar ── */
function buildHourChart(byHour) {
  if (hourChart) hourChart.destroy();
  const ctx    = $('hourChart').getContext('2d');
  const labels = byHour.map(d => `${String(d.hour).padStart(2,'0')}h`);
  const counts = byHour.map(d => d.count);
  const max    = Math.max(...counts, 1);
  hourChart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels,
      datasets: [{
        data: counts,
        backgroundColor: counts.map(c => {
          const r = c / max;
          if (r > .7) return 'rgba(255,77,106,.80)';
          if (r > .4) return 'rgba(255,179,71,.65)';
          return 'rgba(0,229,195,.30)';
        }),
        borderRadius: 4,
        borderWidth: 0,
      }]
    },
    options: {
      ...chartDefaults({ tooltip: { callbacks: { label: ctx => ` ${ctx.parsed.y} violations` } } }),
      scales: {
        x: { grid: { color: 'rgba(255,255,255,.04)' }, ticks: { color: '#6a7490', font: { family: "'IBM Plex Mono'", size: 11 }, maxRotation: 0 } },
        y: { grid: { color: 'rgba(255,255,255,.04)' }, ticks: { color: '#6a7490', font: { family: "'IBM Plex Mono'", size: 11 }, stepSize: 1 }, beginAtZero: true }
      }
    }
  });
}

/* ── Day-of-week bar ── */
function buildDowChart(byDow) {
  if (dowChart) dowChart.destroy();
  const ctx    = $('dowChart').getContext('2d');
  const counts = byDow.map(d => d.count);
  const max    = Math.max(...counts, 1);
  dowChart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: DOW_LABELS,
      datasets: [{
        data: counts,
        backgroundColor: counts.map(c => {
          const r = c / max;
          if (r > .7) return 'rgba(255,77,106,.80)';
          if (r > .4) return 'rgba(255,179,71,.65)';
          return 'rgba(77,159,255,.45)';
        }),
        borderRadius: 6,
        borderWidth: 0,
      }]
    },
    options: chartDefaults({ tooltip: { callbacks: { label: ctx => ` ${ctx.parsed.y} violations` } } })
  });
}

/* ── Cumulative violations ── */
function buildCumulChart(daily) {
  if (cumulChart) cumulChart.destroy();
  const ctx = $('cumulChart').getContext('2d');
  let cum = 0;
  const labels = daily.map(d => fmtDate(d.date));
  const values = daily.map(d => { cum += d.count; return cum; });
  cumulChart = new Chart(ctx, {
    type: 'line',
    data: {
      labels,
      datasets: [{
        data: values,
        borderColor: '#00e5c3',
        backgroundColor: 'rgba(0,229,195,.08)',
        borderWidth: 2,
        fill: true,
        tension: 0.4,
        pointRadius: 0,
      }]
    },
    options: chartDefaults({ tooltip: { callbacks: { label: ctx => ` ${ctx.parsed.y} total` } } })
  });
}

/* ── 7-day rolling average ── */
function buildRollingChart(daily) {
  if (rollingChart) rollingChart.destroy();
  const ctx    = $('rollingChart').getContext('2d');
  const WINDOW = 7;
  const labels = daily.map(d => fmtDate(d.date));
  const values = daily.map((_, i) => {
    const slice = daily.slice(Math.max(0, i - WINDOW + 1), i + 1);
    return +(slice.reduce((s, d) => s + d.count, 0) / slice.length).toFixed(2);
  });
  rollingChart = new Chart(ctx, {
    type: 'line',
    data: {
      labels,
      datasets: [{
        data: values,
        borderColor: '#c084fc',
        backgroundColor: 'rgba(192,132,252,.08)',
        borderWidth: 2,
        fill: true,
        tension: 0.4,
        pointRadius: 0,
      }]
    },
    options: chartDefaults({ tooltip: { callbacks: { label: ctx => ` ${ctx.parsed.y} avg/day` } } })
  });
}

/* ── Top violation types ranked ── */
function buildTopTypesChart(byType) {
  if (topTypesChart) topTypesChart.destroy();
  const ctx    = $('topTypesChart').getContext('2d');
  const sorted = [...byType].sort((a, b) => b.count - a.count);
  topTypesChart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: sorted.map(d => d.type),
      datasets: [{
        data: sorted.map(d => d.count),
        backgroundColor: sorted.map((_, i) => COLORS[i % COLORS.length] + '55'),
        borderColor:     sorted.map((_, i) => COLORS[i % COLORS.length]),
        borderWidth: 1.5,
        borderRadius: 6,
      }]
    },
    options: {
      indexAxis: 'y',
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: { label: ctx => ` ${ctx.parsed.x} violations` } }
      },
      scales: {
        x: { grid: { color: 'rgba(255,255,255,.04)' }, ticks: { color: '#6a7490', font: { family: "'IBM Plex Mono'", size: 11 }, stepSize: 1 }, beginAtZero: true },
        y: { grid: { color: 'transparent' }, ticks: { color: '#e8edf8', font: { family: "'Syne'", size: 12 } } }
      }
    }
  });
}

/* ── Type breakdown mini-table ── */
function buildTypeTable(byType) {
  const total      = byType.reduce((s, d) => s + d.count, 0) || 1;
  const bar_colors = ['#ff4d6a','#ffb347','#4d9fff','#00e5c3','#c084fc','#f87171'];
  $('typeTable').innerHTML = byType.map((d, i) => {
    const pct = Math.round((d.count / total) * 100);
    return `
      <div class="type-row">
        <div class="type-label" title="${d.type}">${d.type}</div>
        <div class="type-bar-wrap">
          <div class="type-bar-fill" style="width:${pct}%;background:${bar_colors[i % bar_colors.length]}"></div>
        </div>
        <div class="type-count">${d.count}</div>
      </div>`;
  }).join('');
}

/* ══════════════════════════════════════
   INIT + EVENTS
   ══════════════════════════════════════ */
async function loadAll() {
  try {
    await loadOverview(currentDays);
  } catch (e) {
    toast('Error', e.message);
    console.error(e);
  }
}

document.querySelectorAll('.an-view-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.an-view-btn').forEach(b => b.classList.remove('active-view'));
    btn.classList.add('active-view');
    currentView = btn.dataset.view;
    loadOverview(currentDays);
  });
});

$('rangePicker').addEventListener('change', e => {
  currentDays = parseInt(e.target.value);
  loadAll();
});

$('refreshBtn').addEventListener('click', loadAll);

loadAll();

/* ── Telegram toggle ── */
