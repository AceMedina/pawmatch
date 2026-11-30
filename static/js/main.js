// PawMatch - front-end behavior shared by the whole page
document.documentElement.classList.add("js");

// ---- Apply card tilt and photo background colors from data attributes ----
function applyCardStyles(root = document) {
  root.querySelectorAll("[data-tilt]").forEach((el) => {
    el.style.setProperty("--tilt", el.dataset.tilt + "deg");
  });
  root.querySelectorAll("[data-bg]").forEach((el) => {
    el.style.background = el.dataset.bg;
  });
}
applyCardStyles();

const petGrid = document.getElementById("pet-grid");
if (petGrid && "MutationObserver" in window) {
  new MutationObserver(() => applyCardStyles(petGrid)).observe(petGrid, { childList: true });
}

// ---- Navbar: Headroom-style scroll-up reveal + top-edge hover ----
const nav = document.querySelector(".nav");
const menuBtn = document.querySelector(".menu-btn");
const navLinks = document.getElementById("nav-links");
let navHoverEdge = false;

function showNav() {
  if (nav) nav.classList.add("is-shown");
}

function hideNav() {
  if (!nav) return;
  if (navLinks && navLinks.classList.contains("is-open")) return;
  if (navHoverEdge || nav.matches(":hover")) return;
  nav.classList.remove("is-shown");
}

// Top-edge hover bonus on desktop pointers
window.addEventListener("mousemove", (e) => {
  if (!nav || document.body.classList.contains("panel-open")) return;
  const nearTop = e.clientY <= 48;
  if (nearTop && !navHoverEdge) {
    navHoverEdge = true;
    showNav();
  } else if (!nearTop && navHoverEdge) {
    navHoverEdge = false;
    // Tuck away again only if we're at the very top of Slide 1
    if (window.scrollY <= 10 && (!desktopMQ.matches || currentSlide === 0)) {
      hideNav();
    }
  }
}, { passive: true });

menuBtn.addEventListener("click", () => {
  const open = navLinks.classList.toggle("is-open");
  menuBtn.setAttribute("aria-expanded", String(open));
  if (open) showNav();
});
navLinks.addEventListener("click", (e) => {
  if (e.target.tagName === "A" || e.target.closest("button")) {
    navLinks.classList.remove("is-open");
    menuBtn.setAttribute("aria-expanded", "false");
  }
});

// ---- Favorites (saved in the browser with localStorage) ----
const KEY = "pawmatch:favorites";
const getFavs = () => {
  try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; }
};
const saveFavs = (list) => {
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* storage unavailable */ }
};

function syncHearts() {
  const favs = getFavs();
  document.querySelectorAll(".heart").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(favs.includes(Number(btn.dataset.id))));
  });
}

document.addEventListener("click", (e) => {
  const btn = e.target.closest(".heart");
  if (!btn) return;
  const id = Number(btn.dataset.id);
  const favs = getFavs();
  const next = favs.includes(id) ? favs.filter((x) => x !== id) : [...favs, id];
  saveFavs(next);
  syncHearts();
});
syncHearts();

// ---- If a photo link ever fails, fall back to the colored "PHOTO" block ----
document.addEventListener("error", (e) => {
  const img = e.target;
  if (img.tagName === "IMG" && img.closest(".ph")) {
    const box = img.closest(".ph");
    img.remove();
    box.textContent = "PHOTO";
  }
}, true);

// ---- Sync active nav link cleanly across both Story Deck slides and scrolled sections ----
const sectionLinks = document.querySelectorAll("[data-section]");
function setActiveNavSection(sectionId) {
  sectionLinks.forEach((a) => {
    a.setAttribute("aria-current", String(a.dataset.section === sectionId));
  });
}

// ---- Full-screen 3-slide Story Deck (scroll-locked intro) ----
const deck = document.getElementById("story-deck");
const slides = deck ? Array.from(deck.querySelectorAll(".story-slide")) : [];
const dots = deck ? Array.from(deck.querySelectorAll(".deck-dot")) : [];
const boardEl = document.getElementById("browse");
const desktopMQ = window.matchMedia("(min-width: 769px)");

let currentSlide = 0;
let slideAnimating = false;

function isDeckActive() {
  return Boolean(deck && desktopMQ.matches && window.scrollY < 40);
}

function setSlide(index) {
  const prevSlide = currentSlide;
  const clamped = Math.max(0, Math.min(slides.length - 1, index));
  currentSlide = clamped;

  slides.forEach((s, i) => {
    s.classList.toggle("is-active", i === clamped);
    s.classList.toggle("is-past", i < clamped);
    s.setAttribute("aria-hidden", String(i !== clamped));
  });

  dots.forEach((d, i) => {
    const active = i === clamped;
    d.classList.toggle("is-active", active);
    d.setAttribute("aria-selected", String(active));
  });

  if (isDeckActive()) {
    setActiveNavSection(clamped === 1 ? "how-it-works" : "");
    if (clamped === 0) {
      hideNav();
    } else if (clamped < prevSlide) {
      showNav();
    } else {
      hideNav();
    }
  }
}

function stepSlide(dir) {
  if (slideAnimating) return;
  const next = currentSlide + dir;

  if (next >= 0 && next < slides.length) {
    slideAnimating = true;
    setSlide(next);
    setTimeout(() => { slideAnimating = false; }, 720);
  } else if (next >= slides.length && boardEl) {
    slideAnimating = true;
    hideNav();
    boardEl.scrollIntoView({ behavior: "smooth" });
    setTimeout(() => { slideAnimating = false; }, 800);
  }
}

if (slides.length) {
  setSlide(0);

  // Mouse wheel / trackpad lock while at the top story deck
  window.addEventListener("wheel", (e) => {
    if (!isDeckActive() || document.body.classList.contains("panel-open")) return;
    if (Math.abs(e.deltaY) < 12) return;
    if (e.deltaY < 0 && currentSlide === 0) return;
    e.preventDefault();
    stepSlide(e.deltaY > 0 ? 1 : -1);
  }, { passive: false });

  // Touch swipe lock on desktop/tablet viewports
  let touchStartY = 0;
  deck.addEventListener("touchstart", (e) => {
    touchStartY = e.touches[0].clientY;
  }, { passive: true });
  deck.addEventListener("touchend", (e) => {
    if (!isDeckActive()) return;
    const diff = touchStartY - e.changedTouches[0].clientY;
    if (Math.abs(diff) > 40) stepSlide(diff > 0 ? 1 : -1);
  }, { passive: true });

  // Keyboard navigation (ArrowDown/ArrowUp/PageDown/PageUp) inside the deck
  window.addEventListener("keydown", (e) => {
    if (!isDeckActive() || document.body.classList.contains("panel-open")) return;
    if (["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement?.tagName)) return;
    if (e.key === "ArrowDown" || e.key === "PageDown") {
      e.preventDefault();
      stepSlide(1);
    } else if (e.key === "ArrowUp" || e.key === "PageUp") {
      e.preventDefault();
      stepSlide(-1);
    }
  });

  // Slide dot buttons
  dots.forEach((dot) => {
    dot.addEventListener("click", () => {
      setSlide(Number(dot.dataset.goSlide));
    });
  });

  // Handle internal anchor clicks cleanly with the deck
  document.addEventListener("click", (e) => {
    const link = e.target.closest('a[href^="#"]');
    if (!link) return;
    const hash = link.getAttribute("href");
    if (hash === "#how-it-works" && desktopMQ.matches) {
      e.preventDefault();
      if (window.scrollY > 40) window.scrollTo({ top: 0, behavior: "smooth" });
      setSlide(1);
    } else if (hash === "#top" && desktopMQ.matches) {
      e.preventDefault();
      setSlide(0);
      hideNav();
      window.scrollTo({ top: 0, behavior: "smooth" });
    } else if (hash === "#browse" || hash === "#about") {
      if (desktopMQ.matches) setSlide(2);
    }
  });
}

// ---- Reveal about cards (and mobile steps/polaroids) as they scroll into view ----
const revealEls = document.querySelectorAll(".about .reveal, .step, .pol");
if ("IntersectionObserver" in window) {
  const io = new IntersectionObserver((entries) => {
    entries.forEach((en) => {
      if (en.isIntersecting) { en.target.classList.add("is-visible"); io.unobserve(en.target); }
    });
  }, { threshold: 0.2 });
  revealEls.forEach((el) => io.observe(el));
} else {
  revealEls.forEach((el) => el.classList.add("is-visible"));
}

// ---- Highlight the nav link of the section you are reading ----
if ("IntersectionObserver" in window && sectionLinks.length) {
  const spy = new IntersectionObserver((entries) => {
    if (isDeckActive()) return;
    entries.forEach((en) => {
      if (!en.isIntersecting) return;
      setActiveNavSection(en.target.id);
    });
  }, { rootMargin: "-45% 0px -50% 0px" });
  sectionLinks.forEach((a) => {
    const target = document.getElementById(a.dataset.section);
    if (target) spy.observe(target);
  });
}

// ---- Scroll effects: progress bar + Headroom scroll-up reveal / scroll-down hide ----
const bar = document.querySelector(".progress");
let lastY = window.scrollY;
let ticking = false;

function onScroll() {
  if (ticking) return;
  ticking = true;
  requestAnimationFrame(() => {
    const y = window.scrollY;
    const max = document.documentElement.scrollHeight - window.innerHeight;
    if (bar) bar.style.setProperty("--p", (max > 0 ? y / max : 0).toFixed(4));

    const delta = y - lastY;
    if (y <= 10 && (!desktopMQ.matches || currentSlide === 0)) {
      hideNav();
    } else if (delta < -6) {
      showNav();
    } else if (delta > 10 && y > 80) {
      hideNav();
    }

    if (isDeckActive()) {
      setActiveNavSection(currentSlide === 1 ? "how-it-works" : "");
    }

    lastY = y;
    ticking = false;
  });
}
window.addEventListener("scroll", onScroll, { passive: true });
onScroll();