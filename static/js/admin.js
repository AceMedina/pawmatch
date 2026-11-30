// PawMatch - admin dashboard: review adoption requests, manage pets
(() => {
  const $ = (sel) => document.querySelector(sel);
  const CSRF = $('meta[name="csrf-token"]').content;
  const REQUEST_STATUSES = ["Submitted", "In review", "Approved", "Rejected"];
  const PET_STATUSES = ["Available", "Pending", "Adopted"];
  const state = { requests: [], pets: [], rqFilter: "", rqQuery: "", petQuery: "", petStatus: "" };

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  const photoSrc = (p) => (p ? (p.startsWith("http") ? p : "/static/images/" + p) : "");

  /* ---------- Talking to the server ---------- */
  async function api(path, opts = {}) {
    const headers = { "X-CSRF-Token": CSRF };
    let body = opts.body;
    if (body && !(body instanceof FormData)) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(body);
    }
    const res = await fetch(path, { method: opts.method || "GET", headers, body });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) { location.reload(); throw new Error("Signed out"); }
    if (!res.ok) {
      const err = new Error(data.error || "Something went wrong. Please try again.");
      err.data = data;
      throw err;
    }
    return data;
  }

  let toastTimer = null;
  function toast(message, isError) {
    const t = $("#toast");
    t.textContent = message;
    t.classList.toggle("is-error", Boolean(isError));
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, isError ? 6000 : 4000);
  }

  async function loadAll() {
    try {
      const [requests, pets] = await Promise.all([api("/admin/api/requests"), api("/api/pets")]);
      state.requests = requests;
      state.pets = pets;
    } catch (err) {
      console.error(err);
      toast(err.message, true);
    }
    renderAll();
  }

  /* ---------- Tabs ---------- */
  function switchTab(name) {
    ["requests", "pets"].forEach((t) => {
      const on = t === name;
      $("#tab-" + t).hidden = !on;
      const btn = $("#tab-btn-" + t);
      btn.classList.toggle("is-on", on);
      btn.setAttribute("aria-selected", String(on));
    });
  }
  $("#tab-btn-requests").addEventListener("click", () => switchTab("requests"));
  $("#tab-btn-pets").addEventListener("click", () => switchTab("pets"));

  $("#logout").addEventListener("click", async () => {
    try { await api("/admin/logout", { method: "POST" }); } catch (e) { /* already signed out */ }
    location.href = "/admin";
  });

  /* ---------- Adoption requests ---------- */
  function renderFilters() {
    const box = $("#rq-filters");
    box.textContent = "";
    ["", ...REQUEST_STATUSES].forEach((status) => {
      const n = status ? state.requests.filter((r) => r.status === status).length : state.requests.length;
      const chip = el("button", "chip" + (state.rqFilter === status ? " is-on" : ""), (status || "All") + " (" + n + ")");
      chip.type = "button";
      chip.dataset.status = status;
      chip.setAttribute("aria-pressed", String(state.rqFilter === status));
      box.appendChild(chip);
    });
    const fresh = state.requests.filter((r) => r.status === "Submitted").length;
    const badge = $("#new-count");
    badge.hidden = fresh === 0;
    badge.textContent = fresh;
  }

  $("#rq-filters").addEventListener("click", (e) => {
    const chip = e.target.closest("[data-status]");
    if (!chip) return;
    state.rqFilter = chip.dataset.status;
    renderFilters();
    renderRequests();
  });
  $("#rq-search").addEventListener("input", (e) => {
    state.rqQuery = e.target.value.trim().toLowerCase();
    renderRequests();
  });

  function requestCard(r) {
    const pet = state.pets.find((p) => p.id === r.pet_id);
    const card = el("article", "ad-req");

    const head = el("div", "ad-req-head");
    const titleBox = el("div");
    titleBox.append(el("h3", "", r.pet_name || "Unknown pet"), el("p", "ad-req-id", r.request_id));
    const stamp = el("span", "stamp stamp--" + r.status.toLowerCase().replace(/\s+/g, "-"), r.status.toUpperCase());
    head.append(titleBox, stamp);
    card.appendChild(head);

    const facts = el("dl", "ad-facts");
    const date = r.submitted_at ? new Date(r.submitted_at) : null;
    [["Applicant", r.full_name], ["Contact", r.contact], ["Home", r.home_type],
     ["Sent", date && !isNaN(date) ? date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "-"]
    ].forEach(([k, v]) => facts.append(el("dt", "", k), el("dd", "", v)));
    card.appendChild(facts);

    const reason = el("details", "ad-reason");
    reason.append(el("summary", "", "Why they want to adopt"), el("p", "", r.reason));
    card.appendChild(reason);

    const act = el("div", "ad-act");
    const label = el("label", "", "Status");
    const select = el("select", "select");
    const id = "rq-status-" + r.id;
    select.id = id;
    label.htmlFor = id;
    REQUEST_STATUSES.forEach((s) => {
      const o = el("option", "", s);
      o.selected = s === r.status;
      select.appendChild(o);
    });
    select.addEventListener("change", () => updateRequestStatus(r, select));
    act.append(label, select);
    card.appendChild(act);

    if (pet) card.appendChild(el("p", "ad-pet-now", pet.name + " is currently " + pet.status + "."));
    return card;
  }

  function renderRequests() {
    const q = state.rqQuery;
    const list = state.requests.filter((r) => {
      if (state.rqFilter && r.status !== state.rqFilter) return false;
      if (!q) return true;
      return [r.request_id, r.full_name, r.contact, r.pet_name].some((v) => String(v || "").toLowerCase().includes(q));
    });
    const box = $("#rq-list");
    box.textContent = "";
    $("#rq-results").textContent = list.length + (list.length === 1 ? " request" : " requests");
    if (!list.length) {
      const empty = el("div", "empty");
      empty.append(el("h3", "", state.requests.length ? "No requests match" : "No requests yet"),
                   el("p", "", state.requests.length ? "Try another search or status filter." : "New adoption requests will show up here."));
      box.appendChild(empty);
      return;
    }
    list.forEach((r) => box.appendChild(requestCard(r)));
  }

  async function updateRequestStatus(r, select) {
    const status = select.value;
    if (status === r.status) return;
    select.disabled = true;
    try {
      const data = await api("/admin/api/requests/" + r.id, { method: "PATCH", body: { status } });
      Object.assign(r, data.request);
      if (data.pet) {
        const pet = state.pets.find((p) => p.id === data.pet.id);
        if (pet) pet.status = data.pet.status;
      }
      toast(r.request_id + " marked " + r.status + "." + (data.pet ? " " + data.pet.name + " is now " + data.pet.status + "." : ""));
    } catch (err) {
      console.error(err);
      toast(err.message, true);
    }
    renderFilters();
    renderRequests();
    renderPets();
  }

  /* ---------- Pets table ---------- */
  $("#pet-search").addEventListener("input", (e) => { state.petQuery = e.target.value.trim().toLowerCase(); renderPets(); });
  $("#pet-status-filter").addEventListener("change", (e) => { state.petStatus = e.target.value; renderPets(); });

  function renderPets() {
    const q = state.petQuery;
    const list = state.pets.filter((p) => {
      if (state.petStatus && p.status !== state.petStatus) return false;
      return !q || p.name.toLowerCase().includes(q) || (p.breed || "").toLowerCase().includes(q);
    });
    $("#pet-results").textContent = list.length + (list.length === 1 ? " pet" : " pets");
    const body = $("#pet-rows");
    body.textContent = "";
    if (!list.length) {
      const tr = el("tr");
      const td = el("td", "", "No pets match your search.");
      td.colSpan = 5;
      tr.appendChild(td);
      body.appendChild(tr);
      return;
    }
    list.forEach((p) => {
      const tr = el("tr");

      const thumb = el("div", "ad-thumb");
      thumb.style.background = p.color;
      if (p.photo) {
        const img = el("img");
        img.src = photoSrc(p.photo);
        img.alt = "";
        img.loading = "lazy";
        thumb.appendChild(img);
      } else {
        thumb.textContent = "PHOTO";
      }
      const tdPhoto = el("td");
      tdPhoto.appendChild(thumb);

      const tdName = el("td");
      tdName.append(el("div", "ad-pet-name", p.name),
                    el("div", "ad-pet-sub", [p.species, p.breed, p.gender].filter(Boolean).join(" · ")));

      const tdAge = el("td", "", p.age);

      const tdStatus = el("td");
      const sel = el("select", "select");
      sel.setAttribute("aria-label", "Status for " + p.name);
      PET_STATUSES.forEach((s) => {
        const o = el("option", "", s);
        o.selected = s === p.status;
        sel.appendChild(o);
      });
      sel.addEventListener("change", () => updatePetStatus(p, sel));
      tdStatus.appendChild(sel);

      const tdAct = el("td");
      const row = el("div", "ad-row-actions");
      const edit = el("button", "ad-btn", "Edit");
      edit.type = "button";
      edit.setAttribute("aria-label", "Edit " + p.name);
      edit.addEventListener("click", () => openPetForm(p));
      const del = el("button", "ad-btn ad-btn--danger", "Delete");
      del.type = "button";
      del.setAttribute("aria-label", "Delete " + p.name);
      del.addEventListener("click", () => deletePet(p));
      row.append(edit, del);
      tdAct.appendChild(row);

      tr.append(tdPhoto, tdName, tdAge, tdStatus, tdAct);
      body.appendChild(tr);
    });
  }

  async function updatePetStatus(p, select) {
    select.disabled = true;
    try {
      const updated = await api("/admin/api/pets/" + p.id + "/status", { method: "PATCH", body: { status: select.value } });
      Object.assign(p, updated);
      toast(p.name + " is now " + p.status + ".");
    } catch (err) {
      console.error(err);
      toast(err.message, true);
    }
    renderPets();
    renderRequests();
  }

  async function deletePet(p) {
    if (!window.confirm("Delete " + p.name + "? This cannot be undone.")) return;
    try {
      await api("/admin/api/pets/" + p.id, { method: "DELETE" });
      toast(p.name + " was deleted.");
      await loadAll();
    } catch (err) {
      console.error(err);
      toast(err.message, true);
    }
  }

  /* ---------- Add / edit pet form ---------- */
  const modal = $("#pet-modal");
  const dialog = modal.querySelector(".rq-dialog");
  const form = $("#pet-form");
  const fileInput = $("#pm-file");
  const urlInput = $("#pm-url");
  const preview = $("#pm-preview");
  let editingId = null;
  let returnTo = null;
  let previewUrl = null;
  let saving = false;

  function setPreview(src, color) {
    if (previewUrl) { URL.revokeObjectURL(previewUrl); previewUrl = null; }
    preview.style.background = color || "";
    preview.textContent = "";
    if (!src) { preview.textContent = "PHOTO"; return; }
    const img = el("img");
    img.alt = "Photo preview";
    img.src = src;
    preview.appendChild(img);
  }

  fileInput.addEventListener("change", () => {
    const f = fileInput.files[0];
    if (!f) { setPreview(photoSrc(urlInput.value.trim()) || existingPhoto(), $("#pm-color").value); return; }
    const src = URL.createObjectURL(f);
    setPreview(src, $("#pm-color").value);
    previewUrl = src;
    urlInput.value = "";
  });
  urlInput.addEventListener("input", () => {
    const v = urlInput.value.trim();
    if (/^https?:\/\/\S+$/.test(v)) { fileInput.value = ""; setPreview(v, $("#pm-color").value); }
  });
  $("#pm-color").addEventListener("input", (e) => { preview.style.background = e.target.value; });

  const existingPhoto = () => {
    const p = state.pets.find((x) => x.id === editingId);
    return p ? photoSrc(p.photo) : "";
  };

  function fieldWrap(name) { return form.querySelector('[data-field="' + name + '"]'); }
  function setFieldError(name, message) {
    const wrap = fieldWrap(name);
    if (!wrap) return null;
    const msg = wrap.querySelector(".rq-error");
    const controls = wrap.querySelectorAll("input, select, textarea");
    if (message) {
      msg.textContent = message;
      msg.hidden = false;
      controls.forEach((c) => c.setAttribute("aria-invalid", "true"));
    } else {
      msg.textContent = "";
      msg.hidden = true;
      controls.forEach((c) => c.removeAttribute("aria-invalid"));
    }
    return controls[0] || null;
  }
  function clearErrors() {
    form.querySelectorAll("[data-field]").forEach((w) => setFieldError(w.dataset.field, ""));
    $("#pm-form-error").hidden = true;
    $("#pm-form-error").textContent = "";
  }
  form.addEventListener("input", (e) => { const w = e.target.closest("[data-field]"); if (w) setFieldError(w.dataset.field, ""); });
  form.addEventListener("change", (e) => { const w = e.target.closest("[data-field]"); if (w) setFieldError(w.dataset.field, ""); });

  function openPetForm(pet) {
    editingId = pet ? pet.id : null;
    returnTo = document.activeElement;
    form.reset();
    clearErrors();
    fileInput.value = "";
    $("#pm-eyebrow").textContent = pet ? "EDIT PET" : "NEW PET";
    $("#pm-title").textContent = pet ? "Edit " + pet.name : "Add a pet";
    if (pet) {
      $("#pm-name").value = pet.name;
      $("#pm-species").value = pet.species;
      $("#pm-breed").value = pet.breed || "";
      $("#pm-years").value = Math.floor(pet.age_months / 12);
      $("#pm-months").value = pet.age_months % 12;
      $("#pm-gender").value = pet.gender;
      $("#pm-size").value = pet.size;
      $("#pm-status").value = pet.status;
      $("#pm-color").value = pet.color || "#D9C7A8";
      $("#pm-temperament").value = pet.temperament || "";
      $("#pm-good-with").value = pet.good_with || "";
      $("#pm-vaccinated").checked = Boolean(pet.vaccinated);
      $("#pm-about").value = pet.about || "";
      urlInput.value = pet.photo && pet.photo.startsWith("http") ? pet.photo : "";
      setPreview(photoSrc(pet.photo), pet.color);
    } else {
      setPreview("", $("#pm-color").value);
    }
    modal.hidden = false;
    document.body.classList.add("panel-open");
    dialog.scrollTop = 0;
    $("#pm-name").focus();
  }

  function closePetForm() {
    if (modal.hidden || saving) return;
    modal.hidden = true;
    document.body.classList.remove("panel-open");
    setPreview("", "");
    if (returnTo && document.contains(returnTo)) returnTo.focus();
    returnTo = null;
  }

  $("#add-pet").addEventListener("click", () => openPetForm(null));
  $("#pm-close").addEventListener("click", closePetForm);
  $("#pm-cancel").addEventListener("click", closePetForm);

  document.addEventListener("keydown", (e) => {
    if (modal.hidden) return;
    if (e.key === "Escape") { closePetForm(); return; }
    if (e.key !== "Tab") return;
    const focusable = [...dialog.querySelectorAll("button, input, select, textarea, a[href]")]
      .filter((x) => !x.disabled && !x.closest("[hidden]") && x.offsetParent !== null);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === dialog)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (saving) return;
    clearErrors();

    const fd = new FormData();
    const years = $("#pm-years").value.trim();
    const months = $("#pm-months").value.trim();
    const ageMonths = (years || months) ? (parseInt(years || "0", 10) * 12 + parseInt(months || "0", 10)) : "";
    fd.append("name", $("#pm-name").value);
    fd.append("species", $("#pm-species").value);
    fd.append("breed", $("#pm-breed").value);
    fd.append("age_months", Number.isNaN(ageMonths) ? "" : ageMonths);
    fd.append("gender", $("#pm-gender").value);
    fd.append("size", $("#pm-size").value);
    fd.append("status", $("#pm-status").value);
    fd.append("color", $("#pm-color").value);
    fd.append("temperament", $("#pm-temperament").value);
    fd.append("good_with", $("#pm-good-with").value);
    if ($("#pm-vaccinated").checked) fd.append("vaccinated", "true");
    fd.append("about", $("#pm-about").value);
    if (fileInput.files[0]) fd.append("photo_file", fileInput.files[0]);
    else if (urlInput.value.trim()) fd.append("photo_url", urlInput.value.trim());

    saving = true;
    const saveBtn = $("#pm-save");
    saveBtn.disabled = true;
    saveBtn.textContent = "Saving...";
    try {
      const saved = await api(editingId ? "/admin/api/pets/" + editingId : "/admin/api/pets",
                              { method: editingId ? "PUT" : "POST", body: fd });
      saving = false;
      closePetForm();
      toast(saved.name + (editingId ? " was updated." : " was added."));
      await loadAll();
    } catch (err) {
      console.error(err);
      const errors = (err.data && err.data.errors) || {};
      let firstControl = null;
      Object.keys(errors).forEach((name) => {
        const c = setFieldError(name, errors[name]);
        if (c && !firstControl) firstControl = c;
      });
      if (!Object.keys(errors).length) {
        $("#pm-form-error").textContent = err.message;
        $("#pm-form-error").hidden = false;
      }
      if (firstControl) firstControl.focus();
    } finally {
      saving = false;
      saveBtn.disabled = false;
      saveBtn.textContent = "Save pet";
    }
  });

  /* ---------- Go ---------- */
  function renderAll() {
    renderFilters();
    renderRequests();
    renderPets();
  }
  loadAll();
})();
