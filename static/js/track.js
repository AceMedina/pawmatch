// PawMatch - "Track request" modal: look up an adoption request by Request ID, email or phone
(() => {
  const $ = (sel) => document.querySelector(sel);
  const backdrop = $("#track-modal");
  if (!backdrop) return;

  const dialog = backdrop.querySelector(".rq-dialog");
  const form = $("#track-form");
  const input = $("#tr-q");
  const submitBtn = $("#tr-submit");
  const errorEl = $("#tr-error");
  const results = $("#tr-results");
  const saved = $("#tr-saved");
  const chips = $("#tr-chips");
  let returnTo = null;
  let busy = false;
  let latest = 0;   // ignore out-of-order responses

  /* ---------- Status wording ---------- */
  const MESSAGES = {
    "Submitted": () => "We received your request. It is waiting for an adoption counselor to pick it up.",
    "In review": () => "An adoption counselor is reviewing your request. We will contact you soon.",
    "Approved": (pet) => "Good news! Your request for " + pet + " was approved. Our team will contact you to arrange the next steps.",
    "Rejected": (pet) => "We are sorry, we could not approve your request for " + pet + " this time. Our team may contact you, and other pets could be a great match.",
  };

  /* ---------- Open / close ---------- */
  function showSaved() {
    chips.textContent = "";
    let ids = [];
    try {
      ids = Object.values(JSON.parse(localStorage.getItem("pawmatch:requests")) || {});
    } catch (e) { ids = []; }
    ids = [...new Set(ids)].reverse();
    saved.hidden = ids.length === 0;
    ids.forEach((id) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "tr-chip";
      b.textContent = id;
      b.addEventListener("click", () => { input.value = id; lookup(); });
      chips.appendChild(b);
    });
  }

  function openModal(q) {
    returnTo = document.activeElement;
    results.textContent = "";
    hideError();
    showSaved();
    input.value = q || "";
    backdrop.hidden = false;
    document.body.classList.add("panel-open");   // also pauses the story deck's scroll lock
    dialog.scrollTop = 0;
    input.focus();
    if (q) lookup();
  }

  function closeModal() {
    if (backdrop.hidden) return;
    backdrop.hidden = true;
    document.body.classList.remove("panel-open");
    if (returnTo && document.contains(returnTo)) returnTo.focus();
    returnTo = null;
  }

  document.addEventListener("click", (e) => {
    const link = e.target.closest('[data-action="track-request"]');
    if (!link) return;
    e.preventDefault();
    openModal("");
  });
  document.addEventListener("pawmatch:track", (e) => openModal((e.detail && e.detail.q) || ""));
  $("#tr-close").addEventListener("click", closeModal);
  backdrop.addEventListener("mousedown", (e) => { if (e.target === backdrop) closeModal(); });

  document.addEventListener("keydown", (e) => {
    if (backdrop.hidden) return;
    if (e.key === "Escape") { closeModal(); return; }
    if (e.key !== "Tab") return;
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

  /* ---------- Lookup ---------- */
  function showError(msg) {
    errorEl.textContent = msg;
    errorEl.hidden = false;
    input.setAttribute("aria-invalid", "true");
  }
  function hideError() {
    errorEl.textContent = "";
    errorEl.hidden = true;
    input.removeAttribute("aria-invalid");
  }
  input.addEventListener("input", hideError);

  function setBusy(on) {
    busy = on;
    submitBtn.disabled = on;
    submitBtn.textContent = on ? "Checking..." : "Check status";
    results.setAttribute("aria-busy", String(on));
  }

  form.addEventListener("submit", (e) => { e.preventDefault(); lookup(); });

  async function lookup() {
    if (busy) return;
    const q = input.value.trim();
    hideError();
    results.textContent = "";
    if (!q) { showError("Please enter your Request ID, email or phone number."); input.focus(); return; }

    const mine = ++latest;
    setBusy(true);
    const loading = document.createElement("p");
    loading.className = "tr-loading";
    loading.textContent = "Looking for your request...";
    results.appendChild(loading);
    try {
      const res = await fetch("/api/requests/lookup?q=" + encodeURIComponent(q));
      const data = await res.json().catch(() => ({}));
      if (mine !== latest) return;
      results.textContent = "";
      if (!res.ok) {
        showError(data.error || "Something went wrong. Please try again.");
        input.focus();
        return;
      }
      render(data.results || []);
    } catch (err) {
      console.error(err);
      if (mine !== latest) return;
      results.textContent = "";
      showError("We could not reach the server. Check your connection and try again.");
    } finally {
      if (mine === latest) setBusy(false);
    }
  }

  /* ---------- Rendering ---------- */
  function render(list) {
    if (!list.length) {
      const empty = document.createElement("p");
      empty.className = "tr-empty";
      empty.textContent = "We could not find a request with that information. Check the Request ID for typos, or try the email or phone number you used on the form.";
      results.appendChild(empty);
      return;
    }
    list.forEach((r) => results.appendChild(card(r)));
    const first = results.querySelector(".tr-card");
    if (first) first.scrollIntoView({ block: "nearest" });
  }

  function card(r) {
    const status = r.status || "Submitted";
    const el = document.createElement("article");
    el.className = "tr-card";

    const head = document.createElement("div");
    head.className = "tr-card-head";
    const titleBox = document.createElement("div");
    const h3 = document.createElement("h3");
    h3.textContent = r.pet_name || "Your pet";
    const id = document.createElement("p");
    id.className = "tr-id";
    id.textContent = r.request_id;
    titleBox.append(h3, id);
    const stamp = document.createElement("span");
    stamp.className = "stamp stamp--" + status.toLowerCase().replace(/\s+/g, "-");
    stamp.textContent = status.toUpperCase();
    head.append(titleBox, stamp);
    el.appendChild(head);

    if (r.submitted_at) {
      const d = new Date(r.submitted_at);
      if (!isNaN(d)) {
        const date = document.createElement("p");
        date.className = "tr-date";
        date.textContent = "Sent on " + d.toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
        el.appendChild(date);
      }
    }
    el.appendChild(steps(status));

    const msg = document.createElement("p");
    msg.className = "tr-message";
    msg.textContent = (MESSAGES[status] || (() => "Current status: " + status))(r.pet_name || "this pet");
    el.appendChild(msg);
    return el;
  }

  // Submitted -> In review -> Decision (Approved / Rejected)
  function steps(status) {
    const decided = status === "Approved" || status === "Rejected";
    const at = status === "Submitted" ? 0 : status === "In review" ? 1 : decided ? 2 : 0;
    const labels = ["Submitted", "In review", decided ? status : "Decision"];
    const ol = document.createElement("ol");
    ol.className = "tr-steps";
    ol.setAttribute("aria-label", "Request progress");
    labels.forEach((label, i) => {
      const li = document.createElement("li");
      li.className = "tr-step";
      if (i < at) li.classList.add("is-done");
      if (i === at) {
        li.classList.add(decided ? (status === "Approved" ? "is-approved" : "is-rejected") : "is-current");
        li.setAttribute("aria-current", "step");
      }
      li.textContent = label;
      ol.appendChild(li);
    });
    return ol;
  }
})();
