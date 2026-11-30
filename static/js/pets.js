// PawMatch - pet details panel + live search and filters
// (needs main.js first: it provides getFavs() and syncHearts())
(() => {
  const $ = (sel) => document.querySelector(sel);

  /* ================= Pet details panel ================= */
  const panel = $("#pet-panel");
  const overlay = $("#overlay");
  let opener = null;
  let currentPet = null;   // the pet shown in the panel (used by the request form)

  const FACTS = [
    ["Gender", (p) => p.gender],
    ["Size", (p) => p.size],
    ["Age", (p) => p.age],
    ["Temperament", (p) => p.temperament],
    ["Vaccinated", (p) => (p.vaccinated ? "Yes" : "No")],
    ["Good with", (p) => p.good_with],
  ];

  function fillPanel(pet) {
    $("#panel-name").textContent = pet.name;
    $("#panel-meta").textContent =
      [pet.species, pet.breed, pet.age, pet.gender].filter(Boolean).join(" · ");
    $("#panel-about").textContent = pet.about;

    const stamp = $("#panel-status");
    stamp.textContent = pet.status.toUpperCase();
    stamp.className = "stamp stamp--" + pet.status.toLowerCase();

    const photo = $("#panel-photo");
    photo.style.background = pet.color;
    photo.textContent = "";
    if (pet.photo) {
      const img = document.createElement("img");
      img.src = pet.photo.startsWith("http") ? pet.photo : "/static/images/" + pet.photo;
      img.alt = pet.name;
      photo.appendChild(img);
    } else {
      photo.textContent = "PHOTO";
    }

    const facts = $("#panel-facts");
    facts.textContent = "";
    FACTS.forEach(([label, get]) => {
      const dt = document.createElement("dt");
      const dd = document.createElement("dd");
      dt.textContent = label;
      dd.textContent = get(pet);
      facts.append(dt, dd);
    });

    // Only available pets can receive an adoption request
    currentPet = pet;
    const request = $("#panel-request");
    const note = $("#panel-note");
    const available = pet.status === "Available";
    const sentId = window.PawMatchRequests ? window.PawMatchRequests.get(pet.id) : null;

    if (sentId && !available) {
      // Request was already sent and the pet is Pending or Adopted
      request.hidden = false;
      request.disabled = true;
      request.textContent = "Request sent \u2713";
      note.hidden = false;
      note.textContent = "Your request " + sentId + " for " + pet.name + " has been sent. We will contact you soon.";
    } else if (sentId && available) {
      // Pet returned to Available (e.g. earlier request was rejected by staff) — allow re-applying
      request.hidden = false;
      request.disabled = false;
      request.textContent = "Request to adopt";
      note.hidden = false;
      note.textContent = pet.name + " is available again (previous request: " + sentId + "). You may submit a new request.";
    } else if (!available) {
      request.hidden = true;
      request.disabled = false;
      note.hidden = false;
      note.textContent = pet.status === "Pending"
        ? pet.name + " already has a pending adoption request."
        : pet.name + " has found a home.";
    } else {
      request.hidden = false;
      request.disabled = false;
      request.textContent = "Request to adopt";
      note.hidden = true;
      note.textContent = "";
    }

    $("#panel-heart").dataset.id = pet.id;
    $("#panel-heart").setAttribute("aria-label", "Save " + pet.name + " to favorites");
  }

  async function openPet(id, from) {
    try {
      const res = await fetch("/api/pets/" + id);
      if (!res.ok) throw new Error("Pet not found");
      fillPanel(await res.json());
    } catch (err) {
      console.error(err);
      return;
    }
    opener = from || null;
    panel.classList.add("is-open");
    panel.setAttribute("aria-hidden", "false");
    overlay.hidden = false;
    document.body.classList.add("panel-open");
    syncHearts();
    $("#panel-close").focus();
  }

  function closePanel() {
    panel.classList.remove("is-open");
    panel.setAttribute("aria-hidden", "true");
    overlay.hidden = true;
    document.body.classList.remove("panel-open");
    if (opener) opener.focus();
  }

  document.addEventListener("click", (e) => {
    const card = e.target.closest("[data-open]");
    if (card) openPet(card.dataset.open, card);
  });
  $("#panel-close").addEventListener("click", closePanel);
  overlay.addEventListener("click", closePanel);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && panel.classList.contains("is-open")) closePanel();
  });
  // "Request to adopt": close the details panel, then open the adoption request form
  $("#panel-request").addEventListener("click", () => {
    if (!currentPet || $("#panel-request").disabled) return;
    const pet = currentPet;
    closePanel();
    document.dispatchEvent(new CustomEvent("pawmatch:request", { detail: pet }));
  });

  /* ================= Search + filters (board page only) ================= */
  const board = $("#browse");
  const grid = $("#pet-grid");
  const form = $("#filters");
  if (!grid || !form) return;

  const state = { q: "", species: "", age: "", size: "", available: false, favorites: false };
  const results = $("#results");
  const clearBtn = $("#clear-filters");
  let latest = 0;       // ignore out-of-order responses
  let timer = null;

  const hasActiveFilters = () =>
    Boolean(state.q || state.species || state.age || state.size || state.available || state.favorites);

  function updateCount() {
    const n = grid.querySelectorAll(".card").length;
    results.textContent = n + (n === 1 ? " pet found" : " pets found");
    if (clearBtn) clearBtn.hidden = !hasActiveFilters();
  }

  async function load() {
    syncUrl();
    if (clearBtn) clearBtn.hidden = !hasActiveFilters();
    const params = new URLSearchParams();
    if (state.q) params.set("q", state.q);
    if (state.species) params.set("species", state.species);
    if (state.age) params.set("age", state.age);
    if (state.size) params.set("size", state.size);
    if (state.available) params.set("status", "Available");
    if (state.favorites) params.set("ids", getFavs().join(",") || "0");

    const mine = ++latest;
    try {
      const res = await fetch("/partials/cards?" + params.toString());
      if (!res.ok) throw new Error("Could not load pets");
      const html = await res.text();
      if (mine !== latest) return;
      grid.innerHTML = html;
      updateCount();
      syncHearts();
    } catch (err) {
      console.error(err);
      results.textContent = "Could not load pets. Please try again.";
    }
  }

  // Search box (waits a moment after typing stops)
  $("#q").addEventListener("input", (e) => {
    state.q = e.target.value.trim();
    clearTimeout(timer);
    timer = setTimeout(load, 200);
  });

  // Species chips (pick one)
  document.querySelectorAll("[data-species]").forEach((chip) => {
    chip.addEventListener("click", () => {
      state.species = chip.dataset.species;
      document.querySelectorAll("[data-species]").forEach((c) => {
        const on = c === chip;
        c.classList.toggle("is-on", on);
        c.setAttribute("aria-pressed", String(on));
      });
      load();
    });
  });

  // Age and size
  $("#age").addEventListener("change", (e) => { state.age = e.target.value; load(); });
  $("#size").addEventListener("change", (e) => { state.size = e.target.value; load(); });

  // Toggle chips: Available only, Favorites
  function setToggle(name, on) {
    state[name] = on;
    const chip = document.querySelector('[data-toggle="' + name + '"]');
    chip.classList.toggle("is-on", on);
    chip.setAttribute("aria-pressed", String(on));
  }
  document.querySelectorAll("[data-toggle]").forEach((chip) => {
    chip.addEventListener("click", () => {
      setToggle(chip.dataset.toggle, !state[chip.dataset.toggle]);
      load();
    });
  });

  // "Reset filters" button (in the results bar and in the empty state)
  if (board) {
    board.addEventListener("click", (e) => {
      if (!e.target.closest("[data-clear]")) return;
      state.q = ""; state.species = ""; state.age = ""; state.size = "";
      $("#q").value = ""; $("#age").value = ""; $("#size").value = "";
      setToggle("available", false);
      setToggle("favorites", false);
      document.querySelectorAll("[data-species]").forEach((c) => {
        const on = c.dataset.species === "";
        c.classList.toggle("is-on", on);
        c.setAttribute("aria-pressed", String(on));
      });
      load();
    });
  }

  // Un-hearting a pet while viewing Favorites removes it from the list
  document.addEventListener("click", (e) => {
    if (e.target.closest(".heart") && state.favorites) setTimeout(load, 0);
  });

  // The "Favorites" link in the menu scrolls to the board and shows only saved pets
  document.querySelectorAll('[data-action="show-favorites"]').forEach((link) => {
    link.addEventListener("click", () => { setToggle("favorites", true); load(); });
  });

  // After an adoption request is sent the pet becomes Pending: refresh the board cards
  document.addEventListener("pawmatch:request-sent", load);

  /* ---------- Keep the URL in step with the filters (shareable links) ---------- */
  // e.g. /?species=Dog&age=young&available=1#browse   (history.replaceState: no extra back-button entries)
  const SPECIES_OK = { dog: "Dog", cat: "Cat", small: "small" };
  const SIZE_OK = { small: "Small", medium: "Medium", large: "Large" };
  const AGE_OK = ["baby", "young", "adult"];

  function readUrl() {
    const p = new URLSearchParams(location.search);
    state.q = (p.get("q") || "").trim().slice(0, 100);
    state.species = SPECIES_OK[(p.get("species") || "").toLowerCase()] || "";
    const age = (p.get("age") || "").toLowerCase();
    state.age = AGE_OK.includes(age) ? age : "";
    state.size = SIZE_OK[(p.get("size") || "").toLowerCase()] || "";
    state.available = p.get("available") === "1";
    state.favorites = p.get("favorites") === "1";
  }

  function applyStateToControls() {
    $("#q").value = state.q;
    $("#age").value = state.age;
    $("#size").value = state.size;
    document.querySelectorAll("[data-species]").forEach((c) => {
      const on = c.dataset.species === state.species;
      c.classList.toggle("is-on", on);
      c.setAttribute("aria-pressed", String(on));
    });
    setToggle("available", state.available);
    setToggle("favorites", state.favorites);
  }

  function syncUrl() {
    const p = new URLSearchParams();
    if (state.q) p.set("q", state.q);
    if (state.species) p.set("species", state.species);
    if (state.age) p.set("age", state.age);
    if (state.size) p.set("size", state.size);
    if (state.available) p.set("available", "1");
    if (state.favorites) p.set("favorites", "1");
    const qs = p.toString();
    try {
      history.replaceState(null, "", location.pathname + (qs ? "?" + qs : "") + location.hash);
    } catch (err) { /* some browsers block this on file:// pages */ }
  }

  // Open a shared link: restore the filters, then jump to the board
  readUrl();
  applyStateToControls();
  if (hasActiveFilters()) {
    load();
    if (!location.hash) {
      if (board) requestAnimationFrame(() => board.scrollIntoView({ behavior: "instant" }));
    }
  } else {
    updateCount();
    syncHearts();
  }
})();