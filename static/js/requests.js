// PawMatch - adoption request modal (form, validation, submit, receipt)
// Opened by pets.js through the "pawmatch:request" event. Load this file BEFORE pets.js.
(() => {
  const $ = (sel) => document.querySelector(sel);
  const backdrop = $("#request-modal");
  if (!backdrop) return;

  const dialog = backdrop.querySelector(".rq-dialog");
  const form = $("#request-form");
  const formView = $("#rq-form-view");
  const receipt = $("#rq-receipt");
  const submitBtn = $("#rq-submit");
  const formError = $("#rq-form-error");
  const SENT_KEY = "pawmatch:requests";   // { "<petId>": "PM-0001" } so the panel can show "Request sent"

  let pet = null;
  let returnTo = null;
  let busy = false;

  /* ---------- Remember which pets this browser already requested ---------- */
  const readSent = () => {
    try { return JSON.parse(localStorage.getItem(SENT_KEY)) || {}; } catch (e) { return {}; }
  };
  window.PawMatchRequests = {
    get: (petId) => readSent()[String(petId)] || null,
    set: (petId, requestId) => {
      const all = readSent();
      all[String(petId)] = requestId;
      try { localStorage.setItem(SENT_KEY, JSON.stringify(all)); } catch (e) { /* storage unavailable */ }
    },
  };

  /* ---------- Validation (same rules as app.py) ---------- */
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const PHONE_RE = /^\+?[\d\s().-]{7,20}$/;
  const FIELDS = [
    { name: "full_name", el: () => $("#rq-name") },
    { name: "contact", el: () => $("#rq-contact") },
    { name: "home_type", el: () => $("#rq-home") },
    { name: "reason", el: () => $("#rq-reason") },
  ];

  function validate(v) {
    const e = {};
    if (v.full_name.length < 2) e.full_name = "Please enter your full name.";
    else if (v.full_name.length > 80) e.full_name = "Please keep your name under 80 characters.";

    const digits = v.contact.replace(/\D/g, "");
    if (!v.contact) e.contact = "Please enter an email address or phone number.";
    else if (!(EMAIL_RE.test(v.contact) || (PHONE_RE.test(v.contact) && digits.length >= 7 && digits.length <= 15)))
      e.contact = "Enter a valid email address or phone number.";

    if (!v.home_type) e.home_type = "Please choose your home type.";

    if (v.reason.length < 10) e.reason = "Tell us a little more (at least 10 characters).";
    else if (v.reason.length > 1000) e.reason = "Please keep this under 1000 characters.";
    return e;
  }

  function showError(name, message) {
    const field = FIELDS.find((f) => f.name === name);
    const msg = $("#rq-err-" + name);
    if (!field || !msg) return;
    const input = field.el();
    if (message) {
      msg.textContent = message;
      msg.hidden = false;
      input.setAttribute("aria-invalid", "true");
    } else {
      msg.textContent = "";
      msg.hidden = true;
      input.removeAttribute("aria-invalid");
    }
  }

  function clearErrors() {
    FIELDS.forEach((f) => showError(f.name, ""));
    formError.hidden = true;
    formError.textContent = "";
  }

  function values() {
    return {
      full_name: $("#rq-name").value.trim(),
      contact: $("#rq-contact").value.trim(),
      home_type: $("#rq-home").value,
      reason: $("#rq-reason").value.trim(),
    };
  }

  function applyErrors(errors) {
    let first = null;
    FIELDS.forEach((f) => {
      showError(f.name, errors[f.name] || "");
      if (errors[f.name] && !first) first = f.el();
    });
    if (first) first.focus();
  }

  /* ---------- Open / close ---------- */
  function fillPet(p) {
    $("#rq-pet-name").textContent = p.name;
    document.querySelectorAll(".rq-pet-inline").forEach((el) => { el.textContent = p.name; });
    $("#rq-pet-meta").textContent = [p.species, p.breed, p.age, p.gender].filter(Boolean).join(" · ");
    const photo = $("#rq-pet-photo");
    photo.style.background = p.color;
    photo.textContent = "";
    if (p.photo) {
      const img = document.createElement("img");
      img.src = p.photo.startsWith("http") ? p.photo : "/static/images/" + p.photo;
      img.alt = p.name;
      photo.appendChild(img);
    } else {
      photo.textContent = "PHOTO";
    }
  }

  function setBusy(on) {
    busy = on;
    submitBtn.disabled = on;
    submitBtn.textContent = on ? "Sending..." : "Send request";
    form.setAttribute("aria-busy", String(on));
  }

  function openModal(p) {
    pet = p;
    returnTo = document.activeElement;
    form.reset();
    clearErrors();
    setBusy(false);
    $("#rq-count").textContent = "0 / 1000";
    fillPet(p);
    formView.hidden = false;
    receipt.hidden = true;
    backdrop.hidden = false;
    document.body.classList.add("panel-open");   // also pauses the story deck's scroll lock
    dialog.scrollTop = 0;
    $("#rq-name").focus();
  }

  function closeModal() {
    if (backdrop.hidden) return;
    backdrop.hidden = true;
    document.body.classList.remove("panel-open");
    if (returnTo && document.contains(returnTo)) returnTo.focus();
    returnTo = null;
  }

  document.addEventListener("pawmatch:request", (e) => openModal(e.detail));
  $("#rq-close").addEventListener("click", closeModal);
  $("#rq-cancel").addEventListener("click", closeModal);
  $("#rq-done").addEventListener("click", closeModal);
  $("#rq-track").addEventListener("click", () => {
    const id = $("#rq-receipt-id").textContent;
    closeModal();
    document.dispatchEvent(new CustomEvent("pawmatch:track", { detail: { q: id } }));
  });
  backdrop.addEventListener("mousedown", (e) => { if (e.target === backdrop) closeModal(); });

  document.addEventListener("keydown", (e) => {
    if (backdrop.hidden) return;
    if (e.key === "Escape") { closeModal(); return; }
    if (e.key !== "Tab") return;
    // keep keyboard focus inside the dialog
    const focusable = [...dialog.querySelectorAll("button, input, select, textarea, a[href]")]
      .filter((el) => !el.disabled && !el.closest("[hidden]") && el.offsetParent !== null);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
      e.preventDefault(); last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault(); first.focus();
    }
  });

  /* ---------- Live feedback ---------- */
  $("#rq-reason").addEventListener("input", (e) => {
    $("#rq-count").textContent = e.target.value.length + " / 1000";
  });
  FIELDS.forEach((f) => {
    const el = f.el();
    // clear a field's error as soon as the person starts fixing it
    el.addEventListener("input", () => showError(f.name, ""));
    el.addEventListener("change", () => showError(f.name, ""));
  });

  /* ---------- Submit ---------- */
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (busy || !pet) return;
    clearErrors();

    const v = values();
    const errors = validate(v);
    if (Object.keys(errors).length) { applyErrors(errors); return; }

    setBusy(true);
    try {
      const res = await fetch("/api/requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pet_id: pet.id, ...v }),
      });
      const data = await res.json().catch(() => ({}));

      if (res.ok) {
        showReceipt(data);
        return;
      }
      if (data.errors && Object.keys(data.errors).length) applyErrors(data.errors);
      formError.textContent = data.error || "Something went wrong. Please try again.";
      formError.hidden = false;
      if (!(data.errors && Object.keys(data.errors).length)) formError.scrollIntoView({ block: "nearest" });
    } catch (err) {
      console.error(err);
      formError.textContent = "We could not reach the server. Check your connection and try again.";
      formError.hidden = false;
    } finally {
      setBusy(false);
    }
  });

  /* ---------- Receipt ---------- */
  function showReceipt(entry) {
    window.PawMatchRequests.set(entry.pet_id, entry.request_id);
    document.dispatchEvent(new CustomEvent("pawmatch:request-sent", { detail: entry }));
    $("#rq-receipt-title").textContent = "Request sent for " + entry.pet_name + "!";
    $("#rq-receipt-id").textContent = entry.request_id;
    $("#rq-copy").textContent = "Copy ID";

    const facts = $("#rq-receipt-facts");
    facts.textContent = "";
    [["Pet", entry.pet_name], ["Name", entry.full_name], ["Contact", entry.contact],
     ["Home", entry.home_type], ["Status", entry.status]].forEach(([label, value]) => {
      const dt = document.createElement("dt");
      const dd = document.createElement("dd");
      dt.textContent = label;
      dd.textContent = value;
      facts.append(dt, dd);
    });

    formView.hidden = true;
    receipt.hidden = false;
    dialog.scrollTop = 0;
    $("#rq-done").focus();
  }

  $("#rq-copy").addEventListener("click", async () => {
    const id = $("#rq-receipt-id").textContent;
    const btn = $("#rq-copy");
    try {
      await navigator.clipboard.writeText(id);
    } catch (err) {
      // fallback for browsers without the clipboard API
      const tmp = document.createElement("textarea");
      tmp.value = id;
      document.body.appendChild(tmp);
      tmp.select();
      try { document.execCommand("copy"); } catch (e2) { /* ignore */ }
      tmp.remove();
    }
    btn.textContent = "Copied \u2713";
  });
})();
