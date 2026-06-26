(function () {
  if (document.getElementById("ppe-chatbot-root")) return;

  /* ══════════════════════════════════════
     State
  ══════════════════════════════════════ */
  const LS_KEY      = "ppe_chat_cfg";
  const LS_MSGS_KEY = "ppe_chat_msgs";
  const LS_SID_KEY  = "ppe_chat_session_id";

  // ── Session ID: persistent per browser tab ─────────────────────────────
  function genSessionId() {
    return "s_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 7);
  }
  let SESSION_ID = (() => {
    try {
      let sid = sessionStorage.getItem(LS_SID_KEY);
      if (!sid) { sid = genSessionId(); sessionStorage.setItem(LS_SID_KEY, sid); }
      return sid;
    } catch (_) { return genSessionId(); }
  })();
  let cfg = {
    provider:       "ollama",
    ollama_url:     "http://127.0.0.1:11434",
    ollama_model:   "",
    api_key:        "",       // ← يتحفظ في localStorage عشان ميتنساش
    api_model:      "",
    custom_models:  [],
    deleted_models: {},       // { "groq": ["model1",...], "openrouter": [...] }
  };
  try {
    const saved = JSON.parse(localStorage.getItem(LS_KEY) || "{}");
    Object.assign(cfg, saved);
    if (!Array.isArray(cfg.custom_models)) cfg.custom_models = [];
    if (!cfg.deleted_models || typeof cfg.deleted_models !== "object") cfg.deleted_models = {};
  } catch (_) {}

  const GROQ_MODELS = [
    "llama-3.3-70b-versatile",
    "llama-3.1-8b-instant",
    "gemma2-9b-it",
    "mixtral-8x7b-32768",
  ];
  const OPENROUTER_MODELS = [
    "meta-llama/llama-3.3-70b-instruct:free",
    "google/gemma-3-27b-it:free",
    "mistralai/mistral-7b-instruct:free",
    "deepseek/deepseek-r1:free",
    "qwen/qwen-2.5-72b-instruct:free",
    "microsoft/phi-4-reasoning:free",
  ];

  /* ══════════════════════════════════════
     HTML
  ══════════════════════════════════════ */
  const root = document.createElement("div");
  root.id = "ppe-chatbot-root";
  root.innerHTML = `
    <div class="ppe-chat-window" id="ppeChatWindow">

      <div class="ppe-chat-header">
        <div class="ppe-chat-header-top">
          <div>
            <h3>PPE Safety Assistant</h3>
            <p id="ppeChatSubtitle">Loading...</p>
          </div>
          <div style="display:flex;gap:6px;align-items:center;">
            <button class="ppe-chat-settings-btn" id="ppeClearChatBtn" title="مسح الشات كامل" style="background:none;border:none;cursor:pointer;color:rgba(255,255,255,0.7);display:flex;align-items:center;">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4h6v2"/></svg>
            </button>
            <button class="ppe-chat-settings-btn" id="ppeChatSettingsBtn" title="Settings">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
            </button>
          </div>
        </div>
      </div>

      <!-- Settings Panel -->
      <div class="ppe-chat-settings" id="ppeChatSettings" style="display:none;">
        <div class="ppe-settings-title">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
          AI Provider Settings
        </div>

        <div class="ppe-provider-tabs">
          <button class="ppe-ptab" data-p="ollama">🖥 Ollama</button>
          <button class="ppe-ptab" data-p="groq">⚡ Groq</button>
          <button class="ppe-ptab" data-p="openrouter">🌐 OpenRouter</button>
        </div>

        <!-- Ollama panel -->
        <div class="ppe-ppanel" id="panel-ollama">
          <label class="ppe-slabel">Ollama URL</label>
          <input class="ppe-sinput" id="sOllamaUrl" type="text" placeholder="http://127.0.0.1:11434"/>
          <label class="ppe-slabel">
            Installed Models
            <button class="ppe-refresh-btn" id="sBtnRefreshModels" title="Fetch models from Ollama">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
              Refresh
            </button>
          </label>
          <select class="ppe-sinput" id="sOllamaModel">
            <option value="">-- click Refresh to load --</option>
          </select>
          <div class="ppe-hint-row" id="sOllamaStatus"></div>
        </div>

        <!-- Groq panel -->
        <div class="ppe-ppanel" id="panel-groq" style="display:none;">
          <label class="ppe-slabel">API Key</label>
          <div class="ppe-key-row">
            <input class="ppe-sinput" id="sGroqKey" type="password" placeholder="gsk_..."/>
            <button class="ppe-eye-btn" data-target="sGroqKey">👁</button>
          </div>
          <div class="ppe-hint-row" id="sGroqKeySaved" style="color:#16a34a;font-size:11px;"></div>
          <label class="ppe-slabel" style="display:flex;justify-content:space-between;align-items:center;">
            <span>Model</span>
            <button id="sBtnRestoreGroq" style="font-size:10px;background:none;border:none;color:#94a3b8;cursor:pointer;text-decoration:underline;">استعادة المحذوفين</button>
          </label>
          <div class="ppe-cs-wrap" id="sGroqModelWrap">
            <div class="ppe-cs-selected" id="sGroqModelDisplay">-- select model --</div>
            <div class="ppe-cs-dropdown" id="sGroqModelList"></div>
            <input type="hidden" id="sGroqModel"/>
          </div>
          <div class="ppe-add-model-row">
            <input class="ppe-sinput ppe-add-model-input" id="sGroqCustomModel" type="text" placeholder="Add custom model ID..."/>
            <button class="ppe-add-model-btn" id="sBtnAddGroqModel">+ Add</button>
          </div>
        </div>

        <!-- OpenRouter panel -->
        <div class="ppe-ppanel" id="panel-openrouter" style="display:none;">
          <label class="ppe-slabel">API Key</label>
          <div class="ppe-key-row">
            <input class="ppe-sinput" id="sORKey" type="password" placeholder="sk-or-..."/>
            <button class="ppe-eye-btn" data-target="sORKey">👁</button>
          </div>
          <div class="ppe-hint-row" id="sORKeySaved" style="color:#16a34a;font-size:11px;"></div>
          <label class="ppe-slabel" style="display:flex;justify-content:space-between;align-items:center;">
            <span>Model</span>
            <button id="sBtnRestoreOR" style="font-size:10px;background:none;border:none;color:#94a3b8;cursor:pointer;text-decoration:underline;">استعادة المحذوفين</button>
          </label>
          <div class="ppe-cs-wrap" id="sORModelWrap">
            <div class="ppe-cs-selected" id="sORModelDisplay">-- select model --</div>
            <div class="ppe-cs-dropdown" id="sORModelList"></div>
            <input type="hidden" id="sORModel"/>
          </div>
          <div class="ppe-add-model-row">
            <input class="ppe-sinput ppe-add-model-input" id="sORCustomModel" type="text" placeholder="e.g. openai/gpt-4o-mini"/>
            <button class="ppe-add-model-btn" id="sBtnAddORModel">+ Add</button>
          </div>
          <div class="ppe-hint-row">
            <a href="https://openrouter.ai/models" target="_blank" class="ppe-browse-link">Browse all models ↗</a>
          </div>
        </div>

        <div class="ppe-settings-actions">
          <button class="ppe-sbtn-save" id="sBtnSave">Save & Apply</button>
          <button class="ppe-sbtn-cancel" id="sBtnCancel">Cancel</button>
        </div>
        <div class="ppe-save-status" id="sSaveStatus"></div>
      </div>

      <!-- Messages -->
      <div class="ppe-chat-messages" id="ppeChatMessages">
        <div class="ppe-chat-message assistant">
          أهلاً 👋 أقدر أساعدك في شرح مخالفات الـ PPE والتنبيهات والـ dashboard وطريقة استخدام المنصة.
        </div>
      </div>

      <form class="ppe-chat-form" id="ppeChatForm">
        <input class="ppe-chat-input" id="ppeChatInput" type="text"
          placeholder="Ask about alerts, violations, PPE rules..." maxlength="4000"/>
        <button class="ppe-chat-send" type="submit">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
        </button>
      </form>

      <div class="ppe-chat-status" id="ppeChatStatus">Loading...</div>
    </div>

    <button class="ppe-chat-toggle" id="ppeChatToggle" type="button">💬</button>
  `;
  document.body.appendChild(root);

  /* ══════════════════════════════════════
     Refs
  ══════════════════════════════════════ */
  const $ = id => document.getElementById(id);
  const toggle        = $("ppeChatToggle");
  const win           = $("ppeChatWindow");
  const form          = $("ppeChatForm");
  const input         = $("ppeChatInput");
  const messages      = $("ppeChatMessages");
  const statusEl      = $("ppeChatStatus");
  const subtitle      = $("ppeChatSubtitle");
  const settingsPanel = $("ppeChatSettings");
  const settingsBtn   = $("ppeChatSettingsBtn");
  const clearChatBtn  = $("ppeClearChatBtn");

  /* ══════════════════════════════════════
     Helpers
  ══════════════════════════════════════ */
  function providerLabel() {
    if (cfg.provider === "ollama") return `ollama / ${cfg.ollama_model || "—"}`;
    return `${cfg.provider} / ${cfg.api_model || "—"}`;
  }

  function updateSubtitle() { subtitle.textContent = `Powered by ${providerLabel()}`; }
  function updateStatus(txt) { statusEl.textContent = txt; }

  function scrollToBottom() {
    messages.scrollTop = messages.scrollHeight;
  }

  function saveMessages() {
    const msgs = [...messages.querySelectorAll(".ppe-chat-message")].map(el => ({
      role: el.classList.contains("user") ? "user" : "assistant",
      text: el.innerHTML,   // نحفظ innerHTML عشان نحافظ على زراير المسح
    }));
    try { localStorage.setItem(LS_MSGS_KEY, JSON.stringify(msgs)); } catch (_) {}
  }

  // ─── مسح رسالة واحدة ───
  function addDeleteButton(msgEl) {
    const btn = document.createElement("button");
    btn.className = "ppe-msg-delete-btn";
    btn.title = "مسح الرسالة";
    btn.innerHTML = `<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`;
    btn.addEventListener("click", () => {
      msgEl.remove();
      saveMessages();
    });
    msgEl.appendChild(btn);
  }

  function loadMessages() {
    try {
      const saved = JSON.parse(localStorage.getItem(LS_MSGS_KEY) || "[]");
      if (!Array.isArray(saved) || !saved.length) return;
      messages.innerHTML = ""; // clear default greeting
      saved.forEach(m => {
        const div = document.createElement("div");
        div.className = `ppe-chat-message ${m.role}`;
        // استرجاع النص بس بدون زراير القديمة
        const tmp = document.createElement("div");
        tmp.innerHTML = m.text || "";
        // شيل زراير المسح القديمة لو اتحفظت
        tmp.querySelectorAll(".ppe-msg-delete-btn").forEach(b => b.remove());
        div.textContent = tmp.textContent || "";
        messages.appendChild(div);
        addDeleteButton(div);
      });
      scrollToBottom();
    } catch (_) {}
  }

  function addMessage(role, text) {
    const msg = document.createElement("div");
    msg.className = `ppe-chat-message ${role}`;
    msg.textContent = text || "";
    addDeleteButton(msg);
    messages.appendChild(msg);
    scrollToBottom();
    return msg;
  }

  function addMessagePersisted(role, text) {
    const msg = addMessage(role, text);
    saveMessages();
    return msg;
  }

  // ─── مسح الشات كامل ───
  clearChatBtn.addEventListener("click", () => {
    if (!confirm("هتمسح الشات كامل؟ مش هيرجع تاني!")) return;
    messages.innerHTML = `
      <div class="ppe-chat-message assistant">
        أهلاً 👋 أقدر أساعدك في شرح مخالفات الـ PPE والتنبيهات والـ dashboard وطريقة استخدام المنصة.
      </div>`;
    addDeleteButton(messages.querySelector(".ppe-chat-message"));
    try { localStorage.removeItem(LS_MSGS_KEY); } catch (_) {}
    // ── مسح الـ memory من الـ backend ──
    SESSION_ID = genSessionId();
    try { sessionStorage.setItem(LS_SID_KEY, SESSION_ID); } catch (_) {}
    fetch("/chat/clear-history", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ session_id: SESSION_ID }),
    }).catch(() => {});
  });

  /* Model selects — custom dropdown مع زر حذف لكل موديل */
  function buildSelect(selectId, presets, extras, currentVal, providerKey) {
    // الـ hidden input للقيمة
    const hiddenInput = $(selectId);
    const isGroq = providerKey === "groq";
    const displayId = isGroq ? "sGroqModelDisplay" : "sORModelDisplay";
    const listId    = isGroq ? "sGroqModelList"    : "sORModelList";
    const wrapId    = isGroq ? "sGroqModelWrap"    : "sORModelWrap";

    const displayEl = $(displayId);
    const listEl    = $(listId);
    const wrapEl    = $(wrapId);
    if (!listEl || !displayEl) return;

    const deleted = (cfg.deleted_models[providerKey] || []);
    const filteredPresets = presets.filter(m => !deleted.includes(m));
    const all = [...filteredPresets, ...extras];

    // لو القيمة الحالية مش موجودة في القائمة، خد أول واحد
    let selected = currentVal && all.includes(currentVal) ? currentVal : (all[0] || "");
    hiddenInput.value = selected;
    displayEl.textContent = selected || "-- select model --";

    // ابني الـ dropdown items
    listEl.innerHTML = "";
    all.forEach(m => {
      const row = document.createElement("div");
      row.className = "ppe-cs-item" + (m === selected ? " selected" : "");
      row.dataset.value = m;

      const label = document.createElement("span");
      label.className = "ppe-cs-label";
      label.textContent = m;
      label.title = m;

      const rmBtn = document.createElement("button");
      rmBtn.className = "ppe-cs-rm";
      rmBtn.title = "حذف الموديل";
      rmBtn.innerHTML = "×";

      rmBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const prov = providerKey;
        if (!cfg.deleted_models[prov]) cfg.deleted_models[prov] = [];
        if (!cfg.deleted_models[prov].includes(m)) cfg.deleted_models[prov].push(m);
        cfg.custom_models = cfg.custom_models.filter(x => !(x.id === m && x.provider === prov));
        if (cfg.api_model === m) cfg.api_model = "";
        persistCfg();
        openSettings();
      });

      row.appendChild(label);
      row.appendChild(rmBtn);
      listEl.appendChild(row);

      // اختيار موديل بالكليك على الـ row (مش على ×)
      row.addEventListener("click", (e) => {
        if (e.target === rmBtn || rmBtn.contains(e.target)) return;
        hiddenInput.value = m;
        displayEl.textContent = m;
        listEl.querySelectorAll(".ppe-cs-item").forEach(r => r.classList.remove("selected"));
        row.classList.add("selected");
        listEl.style.display = "none";
        wrapEl.classList.remove("open");
      });
    });

    // toggle dropdown عند الضغط على الـ display
    if (!wrapEl._csInit) {
      wrapEl._csInit = true;
      displayEl.addEventListener("click", () => {
        const isOpen = listEl.style.display === "block";
        // أقفل كل الـ dropdowns الأخرى
        document.querySelectorAll(".ppe-cs-dropdown").forEach(d => { d.style.display = "none"; });
        document.querySelectorAll(".ppe-cs-wrap").forEach(w => w.classList.remove("open"));
        if (!isOpen) {
          listEl.style.display = "block";
          wrapEl.classList.add("open");
        }
      });
      // أقفل لو ضغط برّا
      document.addEventListener("click", (e) => {
        if (!wrapEl.contains(e.target)) {
          listEl.style.display = "none";
          wrapEl.classList.remove("open");
        }
      });
    }
  }

  function addCustomModel(inputId, providerKey, selectId) {
    const val = $(inputId).value.trim();
    if (!val) return;
    if (!cfg.custom_models.find(x => x.id === val && x.provider === providerKey)) {
      cfg.custom_models.push({ id: val, provider: providerKey });
      persistCfg();
    }
    $(inputId).value = "";
    const extras = cfg.custom_models.filter(m => m.provider === providerKey).map(m => m.id);
    const presets = providerKey === "groq" ? GROQ_MODELS : OPENROUTER_MODELS;
    buildSelect(selectId, presets, extras, val, providerKey);
  }

  function persistCfg() {
    // ← نحفظ الـ api_key في localStorage عشان ميتنساش لما السيرفر يترستارت
    localStorage.setItem(LS_KEY, JSON.stringify({
      provider:      cfg.provider,
      ollama_url:    cfg.ollama_url,
      ollama_model:  cfg.ollama_model,
      api_key:       cfg.api_key,
      api_model:     cfg.api_model,
      custom_models: cfg.custom_models,
      deleted_models: cfg.deleted_models,
    }));
  }

  /* ══════════════════════════════════════
     Settings panel
  ══════════════════════════════════════ */
  let activeProvider = cfg.provider;

  function showPanel(p) {
    activeProvider = p;
    ["ollama", "groq", "openrouter"].forEach(x => {
      $(`panel-${x}`).style.display = x === p ? "" : "none";
    });
    document.querySelectorAll(".ppe-ptab").forEach(btn => {
      btn.classList.toggle("active", btn.dataset.p === p);
    });
  }

  function openSettings() {
    $("sOllamaUrl").value = cfg.ollama_url;
    // بدل ما نمسح الـ key، نوريلو إنه محفوظ
    $("sGroqKey").value   = "";
    $("sORKey").value     = "";

    // نوري إن الـ key محفوظ لو موجود
    if (cfg.provider === "groq" && cfg.api_key) {
      $("sGroqKeySaved").textContent = "✅ API Key محفوظة";
    } else {
      $("sGroqKeySaved").textContent = "";
    }
    if (cfg.provider === "openrouter" && cfg.api_key) {
      $("sORKeySaved").textContent = "✅ API Key محفوظة";
    } else {
      $("sORKeySaved").textContent = "";
    }

    // Groq models
    const groqExtras = cfg.custom_models.filter(m => m.provider === "groq").map(m => m.id);
    buildSelect("sGroqModel", GROQ_MODELS, groqExtras,
      cfg.provider === "groq" ? cfg.api_model : "", "groq");

    // OpenRouter models
    const orExtras = cfg.custom_models.filter(m => m.provider === "openrouter").map(m => m.id);
    buildSelect("sORModel", OPENROUTER_MODELS, orExtras,
      cfg.provider === "openrouter" ? cfg.api_model : "", "openrouter");

    if (cfg.ollama_model) {
      const sel = $("sOllamaModel");
      let found = [...sel.options].some(o => o.value === cfg.ollama_model);
      if (!found) {
        const o = document.createElement("option");
        o.value = cfg.ollama_model; o.textContent = cfg.ollama_model; o.selected = true;
        sel.appendChild(o);
      } else {
        sel.value = cfg.ollama_model;
      }
    }

    $("sSaveStatus").innerHTML = "";
    $("sOllamaStatus").textContent = "";
    showPanel(cfg.provider);

    settingsPanel.style.display        = "";
    $("ppeChatMessages").style.display = "none";
    $("ppeChatForm").style.display     = "none";
    statusEl.style.display             = "none";

    // Auto-refresh Ollama models every time settings opens
    autoRefreshOllamaModels();
  }

  async function autoRefreshOllamaModels() {
    const st  = $("sOllamaStatus");
    const sel = $("sOllamaModel");
    st.textContent = "⏳ جاري تحميل الموديلات...";
    try {
      await fetch("/chat/config", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "ollama", ollama_url: cfg.ollama_url }),
      });
      const res  = await fetch("/chat/ollama-models");
      const data = await res.json();
      const list = data.models || [];
      sel.innerHTML = "";
      if (!list.length) {
        sel.innerHTML = "<option value=''>لا توجد موديلات — تأكد من تشغيل Ollama</option>";
        st.innerHTML  = "<span style='color:#f59e0b'>⚠️ لم يتم العثور على موديلات</span>";
      } else {
        list.forEach(m => {
          const o = document.createElement("option");
          o.value = m; o.textContent = m;
          if (m === cfg.ollama_model) o.selected = true;
          sel.appendChild(o);
        });
        if (!sel.value || !list.includes(cfg.ollama_model)) {
          sel.selectedIndex = 0;
          cfg.ollama_model  = sel.value;
        }
        st.innerHTML = `<span style="color:#16a34a">✅ ${list.length} موديل متاح</span>`;
      }
    } catch (e) {
      st.innerHTML = `<span style="color:#dc2626">❌ تعذر الوصول لـ Ollama: ${e.message}</span>`;
    }
  }

  function closeSettings() {
    settingsPanel.style.display        = "none";
    $("ppeChatMessages").style.display = "";
    $("ppeChatForm").style.display     = "";
    statusEl.style.display             = "";
    scrollToBottom(); // ← يرجع لآخر رسالة لما يقفل الـ settings
  }

  /* Provider tabs */
  document.querySelectorAll(".ppe-ptab").forEach(btn => {
    btn.addEventListener("click", () => showPanel(btn.dataset.p));
  });

  /* Refresh Ollama models */
  $("sBtnRefreshModels").addEventListener("click", async () => {
    const st = $("sOllamaStatus");
    st.textContent = "⏳ Loading...";
    $("sBtnRefreshModels").disabled = true;
    cfg.ollama_url = $("sOllamaUrl").value.trim() || cfg.ollama_url;
    try {
      await fetch("/chat/config", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "ollama", ollama_url: cfg.ollama_url }),
      });
      const res  = await fetch("/chat/ollama-models");
      const data = await res.json();
      const list = data.models || [];
      const sel  = $("sOllamaModel");
      sel.innerHTML = "";
      if (!list.length) {
        sel.innerHTML = "<option value=''>No models found</option>";
        st.textContent = "⚠️ No models installed on Ollama";
      } else {
        list.forEach(m => {
          const o = document.createElement("option");
          o.value = m; o.textContent = m;
          if (m === cfg.ollama_model) o.selected = true;
          sel.appendChild(o);
        });
        if (!sel.value) sel.selectedIndex = 0;
        st.innerHTML = `<span style="color:#16a34a">✅ ${list.length} model(s) found</span>`;
      }
    } catch (e) {
      st.innerHTML = `<span style="color:#dc2626">❌ Can't reach Ollama: ${e.message}</span>`;
    } finally {
      $("sBtnRefreshModels").disabled = false;
    }
  });

  /* Eye toggle */
  document.querySelectorAll(".ppe-eye-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      const inp = $(btn.dataset.target);
      inp.type = inp.type === "password" ? "text" : "password";
      btn.textContent = inp.type === "password" ? "👁" : "🙈";
    });
  });

  /* Add custom model buttons */
  $("sBtnAddGroqModel").addEventListener("click",
    () => addCustomModel("sGroqCustomModel", "groq", "sGroqModel"));
  $("sBtnAddORModel").addEventListener("click",
    () => addCustomModel("sORCustomModel", "openrouter", "sORModel"));
  ["sGroqCustomModel", "sORCustomModel"].forEach(id => {
    $(id).addEventListener("keydown", e => {
      if (e.key === "Enter") {
        e.preventDefault();
        $(id === "sGroqCustomModel" ? "sBtnAddGroqModel" : "sBtnAddORModel").click();
      }
    });
  });

  /* Save */
  $("sBtnSave").addEventListener("click", async () => {
    const st = $("sSaveStatus");
    st.innerHTML = "<span style='color:#64748b'>⏳ Saving...</span>";

    const p = activeProvider;
    const payload = { provider: p };

    if (p === "ollama") {
      payload.ollama_url   = $("sOllamaUrl").value.trim();
      payload.ollama_model = $("sOllamaModel").value;
    } else if (p === "groq") {
      const key = $("sGroqKey").value.trim();
      if (key) {
        payload.api_key = key;
        cfg.api_key = key;   // ← نحدث cfg فوراً
      } else if (cfg.api_key && cfg.provider === "groq") {
        // استخدم الـ key المحفوظة محلياً
        payload.api_key = cfg.api_key;
      }
      payload.api_model = $("sGroqModel").value;
    } else if (p === "openrouter") {
      const key = $("sORKey").value.trim();
      if (key) {
        payload.api_key = key;
        cfg.api_key = key;   // ← نحدث cfg فوراً
      } else if (cfg.api_key && cfg.provider === "openrouter") {
        payload.api_key = cfg.api_key;
      }
      payload.api_model = $("sORModel").value;
    }

    // Validate API key
    if ((p === "groq" || p === "openrouter") && !payload.api_key) {
      st.innerHTML = `<span style="color:#dc2626">❌ الـ API Key مطلوبة لـ ${p}</span>`;
      return;
    }

    try {
      const res = await fetch("/chat/config", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error(await res.text());

      // Update local state
      cfg.provider = p;
      if (p === "ollama") {
        cfg.ollama_url   = payload.ollama_url   || cfg.ollama_url;
        cfg.ollama_model = payload.ollama_model || cfg.ollama_model;
        cfg.api_model    = "";
        cfg.api_key      = "";
      } else {
        cfg.api_model    = payload.api_model;
        cfg.ollama_model = "";
        // api_key اتحفظت فوق
      }
      persistCfg();  // ← هنا بنحفظ الـ api_key في localStorage

      updateSubtitle();
      updateStatus(providerLabel());
      st.innerHTML = `<span style="color:#16a34a">✅ Saved! Using <b>${providerLabel()}</b></span>`;
      setTimeout(closeSettings, 1400);
    } catch (e) {
      st.innerHTML = `<span style="color:#dc2626">❌ ${e.message}</span>`;
    }
  });

  $("sBtnCancel").addEventListener("click", closeSettings);
  settingsBtn.addEventListener("click", openSettings);

  // ─── استعادة الموديلز المحذوفة ───
  $("sBtnRestoreGroq").addEventListener("click", () => {
    cfg.deleted_models["groq"] = [];
    persistCfg();
    openSettings();
  });
  $("sBtnRestoreOR").addEventListener("click", () => {
    cfg.deleted_models["openrouter"] = [];
    persistCfg();
    openSettings();
  });

  /* ══════════════════════════════════════
     Chat submit
  ══════════════════════════════════════ */
  toggle.addEventListener("click", () => {
    win.classList.toggle("open");
    if (win.classList.contains("open")) {
      scrollToBottom(); // ← لما يفتح الشات يروح لآخر رسالة
    }
  });

  /* ══════════════════════════════════════
     Chat submit — Background Task + Polling
     الـ backend يشتغل في الـ background حتى لو غيرت الصفحة
  ══════════════════════════════════════ */

  // نحفظ الـ task_id في localStorage عشان يفضل موجود حتى لو اتغيرت الصفحة
  const LS_TASK_KEY = "ppe_chat_task_id";
  let _pollInterval = null;

  function _saveTaskId(taskId) {
    try { localStorage.setItem(LS_TASK_KEY, taskId); } catch (_) {}
  }

  function _clearTaskId() {
    try { localStorage.removeItem(LS_TASK_KEY); } catch (_) {}
  }

  function _getTaskId() {
    try { return localStorage.getItem(LS_TASK_KEY); } catch (_) { return null; }
  }

  function _stopPolling() {
    if (_pollInterval) { clearInterval(_pollInterval); _pollInterval = null; }
  }

  // ── يبدأ يـ poll على task معين حتى يخلص ──
  function _startPolling(taskId, pendingMsgEl) {
    _stopPolling();
    _pollInterval = setInterval(async () => {
      try {
        const res  = await fetch(`/chat/result/${taskId}`);
        if (res.status === 404) {
          // الـ task انتهت صلاحيته
          _stopPolling();
          _clearTaskId();
          pendingMsgEl.innerHTML = `<span style="color:#dc2626">⚠️ انتهت مدة الطلب — اضغط إرسال مرة تانية.</span>`;
          addDeleteButton(pendingMsgEl);
          input.disabled = false;
          updateStatus("expired");
          return;
        }
        const data = await res.json();
        if (data.status === "pending") return;  // لسه بيشتغل، نستنى

        _stopPolling();
        _clearTaskId();
        input.disabled = false;

        if (data.status === "done") {
          pendingMsgEl.textContent = data.reply || "رد فارغ.";
          addDeleteButton(pendingMsgEl);
          saveMessages();
          updateStatus(`${data.provider || "?"} / ${data.model || "?"}`);
        } else {
          // error
          pendingMsgEl.innerHTML = `<span style="color:#dc2626">⚠️ ${data.reply || "خطأ غير معروف"}</span>`;
          addDeleteButton(pendingMsgEl);
          updateStatus("error — check ⚙️ settings");
        }
        scrollToBottom();
      } catch (err) {
        // network error مؤقت، نكمل الـ poll
        console.warn("poll error:", err.message);
      }
    }, 1000);  // poll كل ثانية
  }

  // ── لما ترجع للصفحة: لو في task شغالة نكمل الـ poll ──
  window.addEventListener("pageshow", () => {
    const savedTaskId = _getTaskId();
    if (!savedTaskId) return;
    // أضف رسالة "لسه بيشتغل" وابدأ الـ poll
    input.disabled = true;
    updateStatus("retrying...");
    const pendingMsg = addMessage("assistant", "⏳ جاري استرجاع الرد...");
    _startPolling(savedTaskId, pendingMsg);
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return;

    addMessagePersisted("user", text);
    input.value = "";
    input.disabled = true;

    const pending = addMessage("assistant", "⏳ جاري التفكير...");
    updateStatus("thinking...");

    try {
      // خطوة 1: ابعت السؤال واحصل على task_id
      const res  = await fetch("/chat/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: text, session_id: SESSION_ID }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Chat failed");

      const taskId = data.task_id;
      _saveTaskId(taskId);  // نحفظه عشان لو غيرنا الصفحة نكمل منه

      // خطوة 2: ابدأ الـ poll
      _startPolling(taskId, pending);

    } catch (err) {
      pending.innerHTML = `<span style="color:#dc2626">⚠️ ${err.message}</span>`;
      addDeleteButton(pending);
      updateStatus("error — check ⚙️ settings");
      input.disabled = false;
      scrollToBottom();
    }
  });

  /* ══════════════════════════════════════
     CSS للزراير الجديدة
  ══════════════════════════════════════ */
  const style = document.createElement("style");
  style.textContent = `
    .ppe-chat-message { position: relative; }
    .ppe-msg-delete-btn {
      position: absolute;
      top: 4px; right: 4px;
      background: rgba(0,0,0,0.15);
      border: none; border-radius: 50%;
      width: 18px; height: 18px;
      display: none;
      align-items: center; justify-content: center;
      cursor: pointer; color: #fff;
      padding: 0; line-height: 1;
    }
    .ppe-chat-message:hover .ppe-msg-delete-btn { display: flex; }
    .ppe-msg-delete-btn:hover { background: rgba(220,38,38,0.7); }

    /* ── Custom model dropdown ── */
    .ppe-cs-wrap {
      position: relative;
      margin-bottom: 6px;
    }
    .ppe-cs-selected {
      display: flex; align-items: center; justify-content: space-between;
      padding: 6px 10px;
      border: 1px solid #e2e8f0; border-radius: 6px;
      background: #fff; font-size: 12px; color: #334155;
      cursor: pointer; user-select: none;
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      transition: border-color .15s;
    }
    .ppe-cs-selected::after {
      content: "▾";
      font-size: 11px; color: #94a3b8; margin-left: 6px; flex-shrink: 0;
    }
    .ppe-cs-wrap.open .ppe-cs-selected { border-color: #6366f1; }
    .ppe-cs-dropdown {
      display: none;
      position: absolute; left: 0; right: 0; top: calc(100% + 2px);
      background: #fff; border: 1px solid #e2e8f0; border-radius: 6px;
      box-shadow: 0 4px 12px rgba(0,0,0,.1);
      max-height: 160px; overflow-y: auto;
      z-index: 9999;
    }
    .ppe-cs-item {
      display: flex; align-items: center; justify-content: space-between;
      padding: 5px 8px; cursor: pointer;
      font-size: 11px; color: #334155;
      transition: background .1s;
    }
    .ppe-cs-item:hover { background: #f1f5f9; }
    .ppe-cs-item.selected { background: #eff6ff; color: #3b82f6; font-weight: 500; }
    .ppe-cs-label {
      flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    }
    .ppe-cs-rm {
      flex-shrink: 0; margin-left: 6px;
      background: none; border: none; cursor: pointer;
      color: #cbd5e1; font-size: 14px; padding: 0 2px;
      line-height: 1; border-radius: 3px;
      transition: color .1s, background .1s;
    }
    .ppe-cs-rm:hover { color: #dc2626; background: #fee2e2; }
  `;
  document.head.appendChild(style);

  /* ══════════════════════════════════════
     Init
  ══════════════════════════════════════ */
  (async () => {
    // Load saved messages first
    loadMessages();

    try {
      const res  = await fetch("/chat/config");
      const data = await res.json();
      const savedCfg = JSON.parse(localStorage.getItem(LS_KEY) || "{}");
      if (!savedCfg.provider)     cfg.provider     = data.provider     || cfg.provider;
      if (!savedCfg.ollama_url)   cfg.ollama_url   = data.ollama_url   || cfg.ollama_url;
      if (!savedCfg.ollama_model) cfg.ollama_model = data.ollama_model || cfg.ollama_model;
      if (!savedCfg.api_model)    cfg.api_model    = data.api_model    || cfg.api_model;
      // ← لو عندنا api_key محفوظة محلياً، نبعتها للـ backend عشان يستخدمها
      if (savedCfg.api_key && (savedCfg.provider === "groq" || savedCfg.provider === "openrouter")) {
        fetch("/chat/config", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            provider: savedCfg.provider,
            api_key:  savedCfg.api_key,
            api_model: savedCfg.api_model || "",
          }),
        }).catch(() => {});
      }
    } catch (_) {}

    // If using Ollama, verify the saved model is actually installed
    if (cfg.provider === "ollama" && cfg.ollama_model) {
      try {
        const res   = await fetch("/chat/ollama-models");
        const data  = await res.json();
        const installed = data.models || [];
        if (installed.length && !installed.includes(cfg.ollama_model)) {
          const first = installed[0];
          cfg.ollama_model = first;
          fetch("/chat/config", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ provider: "ollama", ollama_model: first }),
          }).catch(() => {});
          persistCfg();
        }
      } catch (_) {
        cfg.ollama_model = "";
        persistCfg();
      }
    }

    updateSubtitle();
    updateStatus(providerLabel());
  })();

})();

/* ══════════════════════════════════════
   Telegram toggle — shared across all pages
   ══════════════════════════════════════ */
(function initTelegramToggle() {
  const cb    = document.getElementById('tgEnabled');
  const label = document.getElementById('tgState');
  if (!cb) return;

  async function loadState() {
    try {
      const r    = await fetch('/api/settings/notifications');
      const data = await r.json();
      cb.checked = !!data.telegram_enabled;
      if (label) label.textContent = cb.checked ? 'ON' : 'OFF';
    } catch { if (label) label.textContent = '—'; }
  }

  let busy = false;
  cb.addEventListener('change', async e => {
    if (busy) { e.preventDefault(); return; }
    busy = true;
    cb.disabled = true;
    const enabled = e.target.checked;
    try {
      const r    = await fetch('/api/settings/notifications', {
        method:  'PUT',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ telegram_enabled: enabled }),
      });
      const data = await r.json();
      cb.checked = !!data.telegram_enabled;
      if (label) label.textContent = cb.checked ? 'ON' : 'OFF';
    } catch {
      cb.checked = !enabled;   // rollback
      if (label) label.textContent = 'ERR';
    } finally {
      cb.disabled = false;
      busy = false;
    }
  });

  loadState();
})();
