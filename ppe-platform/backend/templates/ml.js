const $ = (id) => document.getElementById(id);

// ============================
// LS Keys
// ============================
const LS = {
  tracker:    "ppe_uploadedTrackerPath",
  video:      "ppe_uploadedVideoPath",
  sourceType: "ppe_sourceType",
  rtspUrl:    "ppe_rtspUrl",
  rw:         "ppe_rw",
  rh:         "ppe_rh",
  models:     "ppe_models_v2",        // array of model configs
  proximity:  "ppe_proximity_rules",  // array of proximity rules
  absence:    "ppe_absence_rules",    // array of absence rules
  zone:       "ppe_zone_rules",       // array of zone rules
};

// ============================
// Runtime state
// ============================
let uploadedTrackerPath = null;
let uploadedVideoPath   = null;

/**
 * models: array of {
 *   id, label, modelPath, violationSet, conf, threshold, clear
 * }
 */
let models = [];

/**
 * proximityRules: array of {id, name, class1, class2, max_distance, threshold, clear}
 */
let proximityRules = [];

/**
 * absenceRules: array of {id, name, person_class, absent_class, threshold, clear}
 */
let absenceRules = [];

/**
 * zoneRules: array of {id, name, person_class, target_class, zone, zone_pct, threshold, clear}
 */
let zoneRules = [];

// ============================
// Collect all known classes from all loaded models
// Returns array of {value: "modelId::className", label: "className (ModelLabel)"}
// ============================
function getAllKnownClasses() {
  const entries = [];
  const seen = new Set(); // track "modelId::cls" to avoid dupes

  models.forEach(m => {
    const modelLabel = m.label || "Model";
    const addEntry = (cls) => {
      const key = `${m.id}::${cls}`;
      if (seen.has(key)) return;
      seen.add(key);
      entries.push({ value: key, label: `${cls}  (${modelLabel})`, cls, modelId: m.id });
    };

    if (m.violationSet) m.violationSet.forEach(cls => addEntry(cls));
    const box = document.getElementById(`mclasses-${m.id}`);
    if (box) {
      box.querySelectorAll(".chip[data-cls]").forEach(chip => addEntry(chip.dataset.cls));
    }
  });

  // Sort by class name then model label
  entries.sort((a, b) => a.cls.localeCompare(b.cls) || a.label.localeCompare(b.label));
  return entries;
}

// Helper: extract raw class name from a stored value (may be "modelId::cls" or plain "cls")
function extractClassName(val) {
  if (!val) return "";
  return val.includes("::") ? val.split("::")[1] : val;
}

// ============================
// Proximity Rules — state factory
// ============================
function createProximityRuleState(id) {
  return {
    id:           id || `pr${Date.now()}`,
    name:         "Proximity Rule",
    class1:       "",
    class2:       "",
    max_distance: 150,
    threshold:    4.0,
    clear:        10.0,
  };
}

function addProximityRule(savedState) {
  const state = savedState || createProximityRuleState();
  proximityRules.push(state);
  renderProximityCard(state);
  persistUI();
}

function removeProximityRule(id) {
  proximityRules = proximityRules.filter(r => r.id !== id);
  const card = document.getElementById(`prcard-${id}`);
  if (card) card.remove();
  persistUI();
}

function updateProximityParam(id, key, val) {
  const rule = proximityRules.find(r => r.id === id);
  if (rule) {
    rule[key] = (key === "name" || key === "class1" || key === "class2")
      ? val
      : parseFloat(val);
    persistUI();
  }
}

// ============================
// Render ONE proximity rule card
// ============================
function renderProximityCard(state) {
  const container = document.getElementById("proximityRulesContainer");
  if (!container) return;

  const card = document.createElement("div");
  card.className = "proximity-card";
  card.id = `prcard-${state.id}`;

  const classes = getAllKnownClasses();
  const optionsHTML = (selected) =>
    `<option value="">— اختار كلاس —</option>` +
    classes.map(e =>
      `<option value="${e.value}" ${e.value === selected ? "selected" : ""}>${e.label}</option>`
    ).join("");

  card.innerHTML = `
    <div class="proximity-card-head">
      <div class="proximity-card-title">
        <span class="proximity-dot"></span>
        <input
          type="text"
          class="proximity-label-input"
          id="prlabel-${state.id}"
          value="${state.name}"
          maxlength="50"
          placeholder="اسم المخالفة..."
          oninput="updateProximityParam('${state.id}','name',this.value)"
        />
      </div>
      <button type="button" class="proximity-remove-btn" title="حذف القاعدة"
              onclick="removeProximityRule('${state.id}')">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor"
             stroke-width="2.5" stroke-linecap="round">
          <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
        </svg>
      </button>
    </div>

    <!-- Classes row -->
    <div class="ml-field-label" style="margin-bottom:8px;">
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor"
           stroke-width="2" stroke-linecap="round">
        <circle cx="9" cy="9" r="5"/><circle cx="15" cy="15" r="5"/>
      </svg>
      الكلاسين اللي لو اقتربوا بعض
    </div>
    <div class="proximity-classes-row">
      <select class="proximity-select" id="prc1-${state.id}"
              onchange="updateProximityParam('${state.id}','class1',this.value)">
        ${optionsHTML(state.class1)}
      </select>
      <span class="proximity-vs">↔</span>
      <select class="proximity-select" id="prc2-${state.id}"
              onchange="updateProximityParam('${state.id}','class2',this.value)">
        ${optionsHTML(state.class2)}
      </select>
    </div>

    <!-- Params -->
    <div class="proximity-params-grid">
      <div class="ml-field-group" style="margin-bottom:0;">
        <div class="ml-field-label">Max Distance (px)</div>
        <input type="number" step="1" value="${state.max_distance}" min="1" max="2000"
               class="ml-input"
               oninput="updateProximityParam('${state.id}','max_distance',this.value)"/>
      </div>
      <div class="ml-field-group" style="margin-bottom:0;">
        <div class="ml-field-label">Threshold (sec)</div>
        <input type="number" step="0.1" value="${state.threshold}" min="0.5" max="30"
               class="ml-input"
               oninput="updateProximityParam('${state.id}','threshold',this.value)"/>
      </div>
      <div class="ml-field-group" style="margin-bottom:0;">
        <div class="ml-field-label">Clear (sec)</div>
        <input type="number" step="0.1" value="${state.clear}" min="0.5" max="30"
               class="ml-input"
               oninput="updateProximityParam('${state.id}','clear',this.value)"/>
      </div>
    </div>
  `;

  container.appendChild(card);
}

// ============================
// Refresh class dropdowns in ALL proximity cards
// (called after a model loads its classes)
// ============================
function refreshProximityDropdowns() {
  const classes = getAllKnownClasses();
  proximityRules.forEach(rule => {
    ["prc1", "prc2"].forEach((prefix, idx) => {
      const sel = document.getElementById(`${prefix}-${rule.id}`);
      if (!sel) return;
      const current = idx === 0 ? rule.class1 : rule.class2;
      sel.innerHTML =
        `<option value="">— اختار كلاس —</option>` +
        classes.map(e =>
          `<option value="${e.value}" ${e.value === current ? "selected" : ""}>${e.label}</option>`
        ).join("");
    });
  });
}

// ============================
// API helper
// ============================
async function api(path, method = "GET", body = null) {
  const opts = { method, headers: {} };
  if (body) {
    opts.headers["Content-Type"] = "application/json";
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(path, opts);
  const txt = await res.text();
  let data = {};
  try { data = JSON.parse(txt); } catch {}
  if (!res.ok) throw new Error(data.detail || data.msg || txt || `HTTP ${res.status}`);
  return data;
}

// ============================
// Upload helper
// ============================
async function upload(kind, fileInputId, hintId) {
  const input = $(fileInputId);
  const hint  = $(hintId);
  if (!input?.files?.[0]) { alert("اختار ملف الأول"); return null; }

  const file = input.files[0];
  const fileName = file.name;

  // Show uploading state
  if (hint) {
    hint.innerHTML = `<span class="hint-uploading">⏳ Uploading <b>${fileName}</b>...</span>`;
  }

  const fd = new FormData();
  fd.append("file", file);

  try {
    const res = await fetch(`/api/ml/upload?kind=${encodeURIComponent(kind)}`, {
      method: "POST",
      body: fd,
    });
    const txt = await res.text();
    let data = {};
    try { data = JSON.parse(txt); } catch {}

    if (!res.ok) {
      if (hint) hint.innerHTML = `<span class="hint-error">❌ ${data.detail || "Upload failed"}</span>`;
      alert(data.detail || txt || "Upload failed");
      return null;
    }

    // Show success with filename prominently
    if (hint) {
      hint.innerHTML = `
        <span class="hint-success">
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><polyline points="20 6 9 17 4 12"/></svg>
          Uploaded: <b>${fileName}</b>
        </span>`;
    }
    return data.path;

  } catch (e) {
    if (hint) hint.innerHTML = `<span class="hint-error">❌ Network error: ${e.message}</span>`;
    alert("Upload error: " + e.message);
    return null;
  }
}

// ============================
// Model card factory
// ============================
// Returns the smallest positive integer not already used as a model number
function nextModelNumber() {
  const used = new Set(
    models.map(m => {
      const match = m.label && m.label.match(/^Model (\d+)$/);
      return match ? parseInt(match[1]) : null;
    }).filter(n => n !== null)
  );
  let n = 1;
  while (used.has(n)) n++;
  return n;
}

function createModelState(id) {
  const num = nextModelNumber();
  return {
    id:           id || `m${Date.now()}`,
    label:        `Model ${num}`,
    modelPath:    null,
    violationSet: new Set(),
    conf:         0.4,
    threshold:    4.0,
    clear:        10.0,
  };
}

function addModel(savedState) {
  const state = savedState || createModelState();
  models.push(state);
  renderModelCard(state);
  persistUI();
}

function removeModel(id) {
  models = models.filter(m => m.id !== id);
  const card = document.getElementById(`mcard-${id}`);
  if (card) card.remove();
  // Refresh all smart-rule dropdowns so removed model's classes disappear
  refreshAllSmartDropdowns();
  persistUI();
}

// ============================
// Render ONE model card
// ============================
function renderModelCard(state) {
  const container = $("modelsContainer");

  const card = document.createElement("div");
  card.className = "model-card";
  card.id = `mcard-${state.id}`;

  card.innerHTML = `
    <div class="model-card-head">
      <div class="model-card-title">
        <span class="model-dot"></span>
        <input
          type="text"
          class="model-label-input"
          id="mlabel-${state.id}"
          value="${state.label}"
          maxlength="30"
          placeholder="Model name..."
          oninput="updateModelLabel('${state.id}', this.value)"
        />
      </div>
      <button type="button" class="model-remove-btn" title="Remove model" onclick="removeModel('${state.id}')">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
      </button>
    </div>

    <!-- Model file -->
    <div class="ml-field-group">
      <div class="ml-field-label">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/></svg>
        Model File (.pt)
      </div>
      <div class="ml-file-row">
        <input id="mfile-${state.id}" type="file" accept=".pt" class="ml-file-input">
        <button class="btn ml-upload-btn" onclick="uploadModelFile('${state.id}')">Upload</button>
        <small class="ml-hint ml-hint-inline" id="mhint-${state.id}">${state.modelPath ? `<span class="hint-success"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><polyline points="20 6 9 17 4 12"/></svg> Uploaded: <b>${pathToName(state.modelPath)}</b></span>` : "No model uploaded"}</small>
      </div>
    </div>

    <!-- Classes / Violations -->
    <div class="ml-field-group">
      <div class="ml-field-label">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/></svg>
        Violations
      </div>
      <div id="mclasses-${state.id}" class="classes-box">
        <span class="muted">${state.modelPath ? "⏳ Loading..." : "Upload a model to see classes"}</span>
      </div>
    </div>

    <!-- Violation preview -->
    <div id="mpreview-row-${state.id}" class="ml-field-group" style="${state.violationSet.size > 0 ? '' : 'display:none'}">
      <div class="ml-field-label">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polyline points="20 6 9 17 4 12"/></svg>
        Selected Violations
      </div>
      <div id="mpreview-${state.id}" class="violation-preview-box"></div>
    </div>

    <!-- Params -->
    <div class="ml-params-grid">
      <div class="ml-field-group">
        <div class="ml-field-label">CONF</div>
        <input id="mconf-${state.id}" type="number" step="0.01" value="${state.conf}" min="0" max="1" class="ml-input"
          oninput="updateModelParam('${state.id}','conf',this.value)"/>
      </div>
      <div class="ml-field-group">
        <div class="ml-field-label">Threshold (sec)</div>
        <input id="mthresh-${state.id}" type="number" step="0.1" value="${state.threshold}" min="0.5" max="30" class="ml-input"
          oninput="updateModelParam('${state.id}','threshold',this.value)"/>
      </div>
      <div class="ml-field-group">
        <div class="ml-field-label">Clear (sec)</div>
        <input id="mclear-${state.id}" type="number" step="0.1" value="${state.clear}" min="0.5" max="30" class="ml-input"
          oninput="updateModelParam('${state.id}','clear',this.value)"/>
      </div>
    </div>
  `;

  container.appendChild(card);

  // لو في موديل محفوظ → حمّل الكلاسات
  if (state.modelPath) {
    loadModelClasses(state);
  }

  renderViolationPreview(state);
}

// ============================
// Upload model file for a card
// ============================
async function uploadModelFile(id) {
  const state = models.find(m => m.id === id);
  if (!state) return;

  const path = await upload("model", `mfile-${id}`, `mhint-${id}`);
  if (path) {
    state.modelPath    = path;
    state.violationSet = new Set();
    renderViolationPreview(state);
    clearClassesBox(id);
    persistUI();
    await loadModelClasses(state);
  }
}

// ============================
// Load classes for one model
// ============================
async function loadModelClasses(state) {
  const box = $(`mclasses-${state.id}`);
  if (!box || !state.modelPath) return;

  box.innerHTML = `<span class="muted">⏳ جاري تحميل الكلاسات...</span>`;

  try {
    const data    = await api(`/api/ml/model-classes?path=${encodeURIComponent(state.modelPath)}`);
    const classes = data.classes || [];

    if (!classes.length) {
      box.innerHTML = `<span class="muted">(No classes found)</span>`;
      return;
    }

    box.innerHTML = "";
    for (const c of classes) {
      const isViol = state.violationSet.has(c);
      const chip   = document.createElement("div");
      chip.className  = "chip" + (isViol ? " is-violation" : "");
      chip.dataset.cls = c;

      const nameSpan  = document.createElement("span");
      nameSpan.className   = "chip-name";
      nameSpan.textContent = c;

      const toggleBtn = document.createElement("button");
      toggleBtn.type        = "button";
      toggleBtn.className   = "chip-toggle";
      toggleBtn.textContent = isViol ? "✓ Violation" : "+ Violation";

      toggleBtn.addEventListener("click", () => {
        if (state.violationSet.has(c)) {
          state.violationSet.delete(c);
          chip.classList.remove("is-violation");
          toggleBtn.textContent = "+ Violation";
        } else {
          state.violationSet.add(c);
          chip.classList.add("is-violation");
          toggleBtn.textContent = "✓ Violation";
        }
        renderViolationPreview(state);
        persistUI();
      });

      chip.appendChild(nameSpan);
      chip.appendChild(toggleBtn);
      box.appendChild(chip);
    }

    renderViolationPreview(state);
    refreshAllSmartDropdowns();
  } catch (e) {
    box.innerHTML = `<span class="muted">Error: ${e.message}</span>`;
  }
}

// ============================
// Violation preview for one model
// ============================
function renderViolationPreview(state) {
  const box = $(`mpreview-${state.id}`);
  const row = $(`mpreview-row-${state.id}`);
  if (!box || !row) return;

  if (state.violationSet.size === 0) {
    row.style.display = "none";
    box.innerHTML = "";
    return;
  }

  row.style.display = "";
  box.innerHTML = Array.from(state.violationSet).map(cls =>
    `<span class="vbadge">
      ⚠️ ${cls}
      <button class="vbadge-remove" title="إزالة" onclick="removeModelViolation('${state.id}','${cls}')">✕</button>
    </span>`
  ).join("");
}

function removeModelViolation(id, cls) {
  const state = models.find(m => m.id === id);
  if (!state) return;
  state.violationSet.delete(cls);

  // update chip
  const box = $(`mclasses-${id}`);
  if (box) {
    box.querySelectorAll(".chip[data-cls]").forEach(chip => {
      if (chip.dataset.cls === cls) {
        chip.classList.remove("is-violation");
        const btn = chip.querySelector(".chip-toggle");
        if (btn) btn.textContent = "+ Violation";
      }
    });
  }
  renderViolationPreview(state);
  persistUI();
}

function clearModelViolations(id) {
  const state = models.find(m => m.id === id);
  if (!state) return;
  state.violationSet = new Set();

  const box = $(`mclasses-${id}`);
  if (box) {
    box.querySelectorAll(".chip").forEach(chip => {
      chip.classList.remove("is-violation");
      const btn = chip.querySelector(".chip-toggle");
      if (btn) btn.textContent = "+ Violation";
    });
  }
  renderViolationPreview(state);
  persistUI();
}

function clearClassesBox(id) {
  const box = $(`mclasses-${id}`);
  if (box) box.innerHTML = `<span class="muted">Upload a model to see classes</span>`;
}

function updateModelParam(id, key, val) {
  const state = models.find(m => m.id === id);
  if (state) {
    state[key] = parseFloat(val);
    persistUI();
  }
}

function updateModelLabel(id, val) {
  const state = models.find(m => m.id === id);
  if (state) {
    state.label = val.trim() || state.id;
    persistUI();
  }
}

// ============================
// Persistence
// ============================
function persistUI() {
  if ($("sourceType")) localStorage.setItem(LS.sourceType, $("sourceType").value);
  if ($("rtspUrl"))    localStorage.setItem(LS.rtspUrl,    $("rtspUrl").value);
  if ($("rw")) localStorage.setItem(LS.rw, $("rw").value);
  if ($("rh")) localStorage.setItem(LS.rh, $("rh").value);

  localStorage.setItem(LS.tracker, uploadedTrackerPath || "");
  localStorage.setItem(LS.video,   uploadedVideoPath   || "");

  // Serialize models (Set → Array)
  const toSave = models.map(m => ({
    id:           m.id,
    label:        m.label,
    modelPath:    m.modelPath,
    violations:   Array.from(m.violationSet),
    conf:         m.conf,
    threshold:    m.threshold,
    clear:        m.clear,
  }));
  localStorage.setItem(LS.models, JSON.stringify(toSave));

  // Serialize proximity rules
  localStorage.setItem(LS.proximity, JSON.stringify(proximityRules));
  localStorage.setItem(LS.absence,  JSON.stringify(absenceRules));
  localStorage.setItem(LS.zone,     JSON.stringify(zoneRules));
}

// Extract filename from full server path (Windows or Unix)
function pathToName(p) {
  if (!p) return "";
  // Handle both \ and /
  const parts = p.replace(/\\/g, "/").split("/");
  return parts[parts.length - 1] || p;
}

function setHintSuccess(hintId, serverPath) {
  const hint = $(hintId);
  if (!hint) return;
  const name = pathToName(serverPath);
  hint.innerHTML = `
    <span class="hint-success">
      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><polyline points="20 6 9 17 4 12"/></svg>
      Uploaded: <b>${name}</b>
    </span>`;
}

function loadPersisted() {
  uploadedTrackerPath = localStorage.getItem(LS.tracker) || null;
  uploadedVideoPath   = localStorage.getItem(LS.video)   || null;

  if (uploadedTrackerPath === "") uploadedTrackerPath = null;
  if (uploadedVideoPath   === "") uploadedVideoPath   = null;

  if (uploadedTrackerPath) setHintSuccess("trackerHint", uploadedTrackerPath);
  if (uploadedVideoPath)   setHintSuccess("videoHint",   uploadedVideoPath);

  if ($("sourceType")) $("sourceType").value = localStorage.getItem(LS.sourceType) || "webcam";
  if ($("rtspUrl"))    $("rtspUrl").value    = localStorage.getItem(LS.rtspUrl)    || "";
  if ($("rw")) $("rw").value = localStorage.getItem(LS.rw) || "1280";
  if ($("rh")) $("rh").value = localStorage.getItem(LS.rh) || "720";

  // ✅ نقرأ الـ 3 أنواع رولز (proximity/absence/zone) كلهم من localStorage
  // الأول، قبل ما نبدأ نضيف أي موديل أو أي رول. السبب: addModel /
  // addProximityRule / addAbsenceRule / addZoneRule كل واحدة فيهم بتنادي
  // persistUI() جواها، واللي بتكتب الـ 3 أنواع رولز كلهم تاني في
  // localStorage مرة واحدة كل مرة (حتى لو الـ array لسه فاضي لأنه لسه ما
  // اتحملش). فلو قرينا مثلاً absence/zone من localStorage بعد ما نخلص لفة
  // على الـ proximity أو الـ models، هنلاقي إن persistUI() بتاعتهم كانت
  // كتبت فوق absence/zone بـ array فاضي قبل ما الكود يوصل أصلاً لسطر
  // القراءة — فهنفقد البيانات المحفوظة. قراءتهم كلهم في الأول، قبل أي
  // نداء لـ add*، بتضمن إن القيم الأصلية اتاخدت قبل أي overwrite.
  let savedProx = [];
  try { savedProx = JSON.parse(localStorage.getItem(LS.proximity) || "[]"); } catch {}

  let savedAbsence = [];
  try { savedAbsence = JSON.parse(localStorage.getItem(LS.absence) || "[]"); } catch {}

  let savedZone = [];
  try { savedZone = JSON.parse(localStorage.getItem(LS.zone) || "[]"); } catch {}

  // Load saved models
  let saved = [];
  try { saved = JSON.parse(localStorage.getItem(LS.models) || "[]"); } catch {}

  if (saved.length) {
    saved.forEach(s => {
      const state = {
        id:           s.id,
        label:        s.label || `Model`,
        modelPath:    s.modelPath || null,
        violationSet: new Set(s.violations || []),
        conf:         s.conf      ?? 0.4,
        threshold:    s.threshold ?? 4.0,
        clear:        s.clear     ?? 10.0,
      };
      models.push(state);
      renderModelCard(state);
    });
  } else {
    // first time → add one empty model
    addModel();
  }

  savedProx.forEach(r => addProximityRule(r));
  savedAbsence.forEach(r => addAbsenceRule(r));
  savedZone.forEach(r => addZoneRule(r));

  // ✅ بعد ما كل الـ models والـ rules اتحملوا، نعمل refresh للـ dropdowns
  // وبعدين نسيت القيم المحفوظة تاني عشان نضمن إنها اتحطت صح
  refreshAllSmartDropdowns();

  // re-apply saved values لـ absence rules
  absenceRules.forEach(r => {
    const pcEl = document.getElementById(`arpc-${r.id}`);
    const acEl = document.getElementById(`arac-${r.id}`);
    if (pcEl) pcEl.value = r.person_class || "";
    if (acEl) acEl.value = r.absent_class  || "";
  });

  // re-apply saved values لـ zone rules
  zoneRules.forEach(r => {
    const pcEl = document.getElementById(`zrpc-${r.id}`);
    const tcEl = document.getElementById(`zrtc-${r.id}`);
    if (pcEl) pcEl.value = r.person_class  || "";
    if (tcEl) tcEl.value = r.target_class  || "";
  });
}

// ============================
// Refresh all smart-rule dropdowns when models load
// ============================
function refreshAllSmartDropdowns() {
  refreshProximityDropdowns();
  refreshAbsenceDropdowns();
  refreshZoneDropdowns();
}

// ============================
// ABSENCE RULES
// ============================
function createAbsenceRuleState(id) {
  return {
    id:           id || `ar${Date.now()}`,
    name:         "Absence Rule",
    person_class: "person",
    absent_class: "",
    threshold:    4.0,
    clear:        10.0,
  };
}

function addAbsenceRule(savedState) {
  const state = savedState || createAbsenceRuleState();
  absenceRules.push(state);
  renderAbsenceCard(state);
  persistUI();
}

function removeAbsenceRule(id) {
  absenceRules = absenceRules.filter(r => r.id !== id);
  const card = document.getElementById(`arcard-${id}`);
  if (card) card.remove();
  persistUI();
}

function updateAbsenceParam(id, key, val) {
  const rule = absenceRules.find(r => r.id === id);
  if (rule) {
    rule[key] = (key === "name" || key === "person_class" || key === "absent_class")
      ? val : parseFloat(val);
    persistUI();
  }
}

function refreshAbsenceDropdowns() {
  const classes = getAllKnownClasses();
  absenceRules.forEach(rule => {
    ["arpc", "arac"].forEach((prefix, idx) => {
      const sel = document.getElementById(`${prefix}-${rule.id}`);
      if (!sel) return;
      const current = idx === 0 ? rule.person_class : rule.absent_class;
      sel.innerHTML =
        `<option value="">— اختار كلاس —</option>` +
        classes.map(e =>
          `<option value="${e.value}" ${e.value === current ? "selected" : ""}>${e.label}</option>`
        ).join("");
    });
  });
}

function renderAbsenceCard(state) {
  const container = document.getElementById("absenceRulesContainer");
  if (!container) return;

  const classes = getAllKnownClasses();
  const optHTML = (selected) =>
    `<option value="">— اختار كلاس —</option>` +
    classes.map(e =>
      `<option value="${e.value}" ${e.value === selected ? "selected" : ""}>${e.label}</option>`
    ).join("");

  const card = document.createElement("div");
  card.className = "absence-card";
  card.id = `arcard-${state.id}`;

  card.innerHTML = `
    <div class="absence-card-head">
      <div style="display:flex;align-items:center;gap:8px;">
        <span class="absence-dot"></span>
        <input type="text" class="absence-label-input" id="arlabel-${state.id}"
          value="${state.name}" maxlength="50" placeholder="اسم المخالفة..."
          oninput="updateAbsenceParam('${state.id}','name',this.value)"/>
      </div>
      <button type="button" class="absence-remove-btn" onclick="removeAbsenceRule('${state.id}')">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor"
             stroke-width="2.5" stroke-linecap="round">
          <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
        </svg>
      </button>
    </div>

    <div class="ml-field-label" style="margin-bottom:8px;">
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor"
           stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="10"/>
        <line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/></svg>
      Person class → يفتقر إلى
    </div>
    <div class="absence-classes-row">
      <select class="absence-select" id="arpc-${state.id}"
              onchange="updateAbsenceParam('${state.id}','person_class',this.value)">
        ${optHTML(state.person_class)}
      </select>
      <span class="absence-arrow">✗</span>
      <select class="absence-select" id="arac-${state.id}"
              onchange="updateAbsenceParam('${state.id}','absent_class',this.value)">
        ${optHTML(state.absent_class)}
      </select>
    </div>

    <div class="proximity-params-grid">
      <div class="ml-field-group" style="margin-bottom:0;">
        <div class="ml-field-label">Threshold (sec)</div>
        <input type="number" step="0.1" value="${state.threshold}" min="0.5" max="30"
               class="ml-input"
               oninput="updateAbsenceParam('${state.id}','threshold',this.value)"/>
      </div>
      <div class="ml-field-group" style="margin-bottom:0;">
        <div class="ml-field-label">Clear (sec)</div>
        <input type="number" step="0.1" value="${state.clear}" min="0.5" max="30"
               class="ml-input"
               oninput="updateAbsenceParam('${state.id}','clear',this.value)"/>
      </div>
    </div>
  `;

  container.appendChild(card);
}

// ============================
// ZONE RULES
// ============================
function createZoneRuleState(id) {
  return {
    id:           id || `zr${Date.now()}`,
    name:         "Zone Rule",
    person_class: "person",
    target_class: "",
    zone:         "top",
    zone_pct:     0.35,
    threshold:    4.0,
    clear:        10.0,
  };
}

function addZoneRule(savedState) {
  const state = savedState || createZoneRuleState();
  zoneRules.push(state);
  renderZoneCard(state);
  persistUI();
}

function removeZoneRule(id) {
  zoneRules = zoneRules.filter(r => r.id !== id);
  const card = document.getElementById(`zrcard-${id}`);
  if (card) card.remove();
  persistUI();
}

function updateZoneParam(id, key, val) {
  const rule = zoneRules.find(r => r.id === id);
  if (rule) {
    const strKeys = ["name", "person_class", "target_class", "zone"];
    rule[key] = strKeys.includes(key) ? val : parseFloat(val);
    persistUI();
  }
}

function setZoneDir(ruleId, dir) {
  updateZoneParam(ruleId, "zone", dir);
  // Update button states visually
  ["top","bottom","left","right"].forEach(d => {
    const btn = document.getElementById(`zrdir-${ruleId}-${d}`);
    if (btn) btn.classList.toggle("active", d === dir);
  });
}

function refreshZoneDropdowns() {
  const classes = getAllKnownClasses();
  zoneRules.forEach(rule => {
    ["zrpc", "zrtc"].forEach((prefix, idx) => {
      const sel = document.getElementById(`${prefix}-${rule.id}`);
      if (!sel) return;
      const current = idx === 0 ? rule.person_class : rule.target_class;
      sel.innerHTML =
        `<option value="">— اختار كلاس —</option>` +
        classes.map(e =>
          `<option value="${e.value}" ${e.value === current ? "selected" : ""}>${e.label}</option>`
        ).join("");
    });
  });
}

function renderZoneCard(state) {
  const container = document.getElementById("zoneRulesContainer");
  if (!container) return;

  const classes = getAllKnownClasses();
  const optHTML = (selected) =>
    `<option value="">— اختار كلاس —</option>` +
    classes.map(e =>
      `<option value="${e.value}" ${e.value === selected ? "selected" : ""}>${e.label}</option>`
    ).join("");

  const dirs = ["top","bottom","left","right"];
  const dirLabels = { top: "⬆ Top", bottom: "⬇ Bottom", left: "⬅ Left", right: "Right ➡" };

  const card = document.createElement("div");
  card.className = "zone-card";
  card.id = `zrcard-${state.id}`;

  card.innerHTML = `
    <div class="zone-card-head">
      <div style="display:flex;align-items:center;gap:8px;">
        <span class="zone-dot"></span>
        <input type="text" class="zone-label-input" id="zrlabel-${state.id}"
          value="${state.name}" maxlength="50" placeholder="اسم المخالفة..."
          oninput="updateZoneParam('${state.id}','name',this.value)"/>
      </div>
      <button type="button" class="zone-remove-btn" onclick="removeZoneRule('${state.id}')">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor"
             stroke-width="2.5" stroke-linecap="round">
          <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
        </svg>
      </button>
    </div>

    <div class="ml-field-label" style="margin-bottom:8px;">
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor"
           stroke-width="2" stroke-linecap="round"><circle cx="12" cy="7" r="4"/>
        <path d="M5.5 20C5.5 17 8.5 15 12 15s6.5 2 6.5 5"/></svg>
      Person class → Target class
    </div>
    <div class="absence-classes-row" style="margin-bottom:12px;">
      <select class="zone-select" id="zrpc-${state.id}"
              onchange="updateZoneParam('${state.id}','person_class',this.value)">
        ${optHTML(state.person_class)}
      </select>
      <span class="absence-arrow" style="color:#3c8cff;">→</span>
      <select class="zone-select" id="zrtc-${state.id}"
              onchange="updateZoneParam('${state.id}','target_class',this.value)">
        ${optHTML(state.target_class)}
      </select>
    </div>

    <div class="ml-field-label" style="margin-bottom:8px;">المنطقة المطلوبة</div>
    <div class="zone-preview">
      ${dirs.map(d => `
        <button type="button" class="zone-dir-btn ${d === state.zone ? 'active' : ''}"
                id="zrdir-${state.id}-${d}"
                onclick="setZoneDir('${state.id}','${d}')">
          ${dirLabels[d]}
        </button>`).join("")}
    </div>

    <div class="zone-params-grid">
      <div class="ml-field-group" style="margin-bottom:0;">
        <div class="ml-field-label">Zone % (0–1)</div>
        <input type="number" step="0.05" value="${state.zone_pct}" min="0.1" max="1.0"
               class="ml-input"
               oninput="updateZoneParam('${state.id}','zone_pct',this.value)"/>
      </div>
      <div class="ml-field-group" style="margin-bottom:0;">
        <div class="ml-field-label">Threshold (sec)</div>
        <input type="number" step="0.1" value="${state.threshold}" min="0.5" max="30"
               class="ml-input"
               oninput="updateZoneParam('${state.id}','threshold',this.value)"/>
      </div>
      <div class="ml-field-group" style="margin-bottom:0;">
        <div class="ml-field-label">Clear (sec)</div>
        <input type="number" step="0.1" value="${state.clear}" min="0.5" max="30"
               class="ml-input"
               oninput="updateZoneParam('${state.id}','clear',this.value)"/>
      </div>
    </div>
  `;

  container.appendChild(card);
}
function buildPayload() {
  const sourceType = $("sourceType")?.value || "webcam";
  return {
    models: models.map(m => ({
      model_id:          m.id,
      label:             m.label,
      model_path:        m.modelPath,
      tracker_path:      uploadedTrackerPath,
      violation_classes: Array.from(m.violationSet),
      conf:              m.conf,
      threshold_seconds: m.threshold,
      clear_seconds:     m.clear,
    })),
    source_type: sourceType,
    video_path:  sourceType === "file" ? uploadedVideoPath : null,
    rtsp_url:    sourceType === "rtsp"  ? ($("rtspUrl")?.value?.trim() || null) : null,
    resize_w:    parseInt($("rw")?.value || "1280", 10),
    resize_h:    parseInt($("rh")?.value || "720",  10),
    proximity_rules: proximityRules
      .filter(r => r.class1 && r.class2 && r.max_distance > 0)
      .map(r => ({
        name:         r.name || `${extractClassName(r.class1)} ↔ ${extractClassName(r.class2)}`,
        class1:       extractClassName(r.class1),
        class2:       extractClassName(r.class2),
        max_distance: r.max_distance,
        threshold:    r.threshold,
        clear:        r.clear,
      })),
    absence_rules: absenceRules
      .filter(r => r.person_class && r.absent_class)
      .map(r => ({
        name:         r.name || `No ${extractClassName(r.absent_class)}`,
        person_class: extractClassName(r.person_class),
        absent_class: extractClassName(r.absent_class),
        threshold:    r.threshold,
        clear:        r.clear,
      })),
    zone_rules: zoneRules
      .filter(r => r.person_class && r.target_class)
      .map(r => ({
        name:         r.name || `${extractClassName(r.target_class)} wrong zone`,
        person_class: extractClassName(r.person_class),
        target_class: extractClassName(r.target_class),
        zone:         r.zone,
        zone_pct:     r.zone_pct,
        threshold:    r.threshold,
        clear:        r.clear,
      })),
  };
}

// ============================
// Status + Logs
// ============================
async function refreshStatus() {
  try {
    const st = await api("/api/ml/status");
    if ($("runningTxt"))     $("runningTxt").textContent = st.running ? "YES" : "NO";
    if ($("activeModelsTxt")) {
      const active = (st.models || [])
        .filter(m => m.running)
        .reduce((sum, m) => sum + (m.model_count || 1), 0);
      $("activeModelsTxt").textContent = active;
    }
    if ($("statusPill")) $("statusPill").textContent = `Status: ${st.running ? "Running" : "Stopped"}`;

    // update model-dot colors
    (st.models || []).forEach(m => {
      const card = document.getElementById(`mcard-${m.id}`);
      if (card) {
        const dot = card.querySelector(".model-dot");
        if (dot) dot.style.background = m.running ? "var(--accent)" : "var(--muted)";
      }
    });
  } catch (e) {
    if ($("statusPill")) $("statusPill").textContent = "Status: Error";
  }
}

async function refreshLogs() {
  try {
    const out = await api("/api/ml/logs?limit=200");
    if ($("logsBox")) $("logsBox").textContent = (out.lines || []).join("\n") || "(no logs yet)";
  } catch (e) {
    if ($("logsBox")) $("logsBox").textContent = `Error loading logs: ${e.message}`;
  }
}

// ============================
// Source UI
// ============================
function updateSourceUI() {
  const val     = $("sourceType")?.value;
  const fileRow = $("videoUploadRow");
  const rtspRow = $("rtspRow");
  if (fileRow) fileRow.style.display = val === "file" ? "flex" : "none";
  if (rtspRow) rtspRow.style.display = val === "rtsp" ? "block" : "none";
}

// ============================
// Telegram
// ============================
// ============================
// Wire events
// ============================
function wireEvents() {
  $("sourceType")?.addEventListener("change", () => { updateSourceUI(); persistUI(); });
  ["rw","rh"].forEach(id => {
    $(id)?.addEventListener("input",  persistUI);
    $(id)?.addEventListener("change", persistUI);
  });

  $("btnAddModel")?.addEventListener("click", () => addModel());
  $("btnAddProximityRule")?.addEventListener("click", () => addProximityRule());
  $("btnAddAbsenceRule")?.addEventListener("click",  () => addAbsenceRule());
  $("btnAddZoneRule")?.addEventListener("click",     () => addZoneRule());

  $("btnUploadTracker")?.addEventListener("click", async () => {
    const p = await upload("tracker", "trackerFile", "trackerHint");
    if (p) { uploadedTrackerPath = p; persistUI(); }
  });

  $("btnUploadVideo")?.addEventListener("click", async () => {
    const p = await upload("video", "videoFile", "videoHint");
    if (p) { uploadedVideoPath = p; persistUI(); }
  });

  $("btnStart")?.addEventListener("click", async () => {
    try {
      const body = buildPayload();
      if (!body.models.length) return alert("لازم تضيف موديل واحد على الأقل");
      const noModel = body.models.find(m => !m.model_path);
      if (noModel) return alert(`Model "${noModel.model_id}" لسه مرفوعش`);
      if (!uploadedTrackerPath) return alert("لازم ترفع Tracker الأول");
      if (body.source_type === "file" && !body.video_path) return alert("لازم ترفع Video");
      if (body.source_type === "rtsp" && !body.rtsp_url)   return alert("لازم تكتب RTSP URL");

      const res = await api("/api/ml/start", "POST", body);
      await refreshStatus();
      await refreshLogs();
      alert(res.message || "Started");
    } catch (e) {
      alert(e.message);
    }
  });

  $("btnStop")?.addEventListener("click", async () => {
    try {
      const res = await api("/api/ml/stop", "POST");
      await refreshStatus();
      await refreshLogs();
      alert(res.message || "Stopped");
    } catch (e) {
      alert(e.message);
    }
  });

  $("btnRefreshStatus")?.addEventListener("click", refreshStatus);
  $("btnRefreshLogs")?.addEventListener("click", refreshLogs);

}

// ============================
// Boot
// ============================
loadPersisted();
updateSourceUI();
wireEvents();

setInterval(async () => {
  await refreshStatus();
  await refreshLogs();
}, 2000);

refreshStatus();
refreshLogs();

// ============================
// Global scope (onclick in HTML)
// ============================
window.removeModel             = removeModel;
window.uploadModelFile         = uploadModelFile;
window.clearModelViolations    = clearModelViolations;
window.removeModelViolation    = removeModelViolation;
window.updateModelParam        = updateModelParam;
window.updateModelLabel        = updateModelLabel;

// Proximity
window.removeProximityRule     = removeProximityRule;
window.updateProximityParam    = updateProximityParam;

// Absence
window.removeAbsenceRule       = removeAbsenceRule;
window.updateAbsenceParam      = updateAbsenceParam;

// Zone
window.removeZoneRule          = removeZoneRule;
window.updateZoneParam         = updateZoneParam;
window.setZoneDir              = setZoneDir;
