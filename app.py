"""PawMatch - Flask back end.
Run:  pip install -r requirements.txt  then  python app.py
Open: http://127.0.0.1:5000
"""
import hmac
import json
import os
import re
import secrets
import shutil
import tempfile
import threading
import time
from functools import wraps
from datetime import datetime, timezone
from pathlib import Path
from dotenv import load_dotenv
from flask import Flask, abort, jsonify, redirect, render_template, request, send_from_directory, session, url_for

BASE_DIR = Path(__file__).parent
load_dotenv(BASE_DIR / ".env")
app = Flask(__name__)

# ---- Admin settings (configured via .env or environment variables) ----
#   PAWMATCH_ADMIN_PASSWORD  the admin login password
#   PAWMATCH_SECRET_KEY      signs the login cookie
DEFAULT_ADMIN_PASSWORD = "admin123"
DEFAULT_SECRET_KEY = "dev-only-secret-change-me"
USING_DEFAULT_CONFIG = not (
    os.environ.get("PAWMATCH_ADMIN_PASSWORD", "").strip()
    and os.environ.get("PAWMATCH_SECRET_KEY", "").strip()
)
ADMIN_PASSWORD = os.environ.get("PAWMATCH_ADMIN_PASSWORD", "").strip() or DEFAULT_ADMIN_PASSWORD
app.secret_key = os.environ.get("PAWMATCH_SECRET_KEY", "").strip() or DEFAULT_SECRET_KEY
app.config.update(
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Lax",
    MAX_CONTENT_LENGTH=6 * 1024 * 1024,   # biggest request body: a 5 MB photo plus form fields
)

IS_VERCEL = bool(os.environ.get("VERCEL"))
SEED_DATA_DIR = BASE_DIR / "data"
STATIC_IMAGES_DIR = BASE_DIR / "static" / "images"

if IS_VERCEL:
    DATA_DIR = Path("/tmp/pawmatch_data")
    IMAGES_DIR = Path("/tmp/pawmatch_uploads")
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    IMAGES_DIR.mkdir(parents=True, exist_ok=True)
    for _fname in ("pets.json", "requests.json"):
        _dst = DATA_DIR / _fname
        _src = SEED_DATA_DIR / _fname
        if not _dst.exists() and _src.exists():
            shutil.copy2(_src, _dst)
else:
    DATA_DIR = SEED_DATA_DIR
    IMAGES_DIR = STATIC_IMAGES_DIR

MAX_IMAGE_BYTES = 5 * 1024 * 1024
PETS_FILE = DATA_DIR / "pets.json"
REQUESTS_FILE = DATA_DIR / "requests.json"

# Every read-modify-write of the JSON files happens while holding this lock.
DATA_LOCK = threading.RLock()

PET_STATUSES = ["Available", "Pending", "Adopted"]

SMALL_PETS = {"rabbit", "hamster", "guinea pig"}

# Adoption request form rules (the browser checks the same rules before sending).
HOME_TYPES = ["House with yard", "House, no yard", "Apartment / condo", "Other"]
EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
PHONE_RE = re.compile(r"^\+?[\d\s().-]{7,20}$")


def _read_json(path, default):
    """Read a JSON file; a missing or empty file gives the default."""
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (FileNotFoundError, json.JSONDecodeError):
        return default


def _write_json(path, data):
    """Write atomically (temp file, then rename) so a crash never leaves half a file."""
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=str(path.parent), suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=2, ensure_ascii=False)
            f.write("\n")
        os.replace(tmp, path)
    except Exception:
        if os.path.exists(tmp):
            os.remove(tmp)
        raise


def load_pets():
    return _read_json(PETS_FILE, [])


def save_pets(pets):
    _write_json(PETS_FILE, pets)


def load_requests():
    return _read_json(REQUESTS_FILE, [])


def save_requests(requests_list):
    _write_json(REQUESTS_FILE, requests_list)


def set_pet_status(pet_id, status):
    """Change a pet's status (Available / Pending / Adopted) and save it to pets.json.
    Returns the updated pet, or None if the pet or status is not valid."""
    if status not in PET_STATUSES:
        return None
    with DATA_LOCK:
        pets = load_pets()
        pet = next((p for p in pets if p["id"] == pet_id), None)
        if pet is None:
            return None
        pet["status"] = status
        save_pets(pets)
        return pet


def filter_pets(args):
    """Shared search + filter logic.
    Query params: q, species (Dog | Cat | small), age (baby | young | adult),
                  size (Small | Medium | Large), status (Available ...),
                  ids (comma-separated pet ids, used by Favorites)
    """
    pets = load_pets()
    q = args.get("q", "").strip().lower()
    species = args.get("species", "").strip().lower()
    age = args.get("age", "").strip().lower()
    size = args.get("size", "").strip().lower()
    status = args.get("status", "").strip().lower()
    ids = args.get("ids", "").strip()

    if q:
        pets = [p for p in pets if q in p["name"].lower()
                or q in p["breed"].lower() or q in p["species"].lower()]
    if species == "small":
        pets = [p for p in pets if p["species"].lower() in SMALL_PETS]
    elif species:
        pets = [p for p in pets if p["species"].lower() == species]
    if age == "baby":      # under 1 year
        pets = [p for p in pets if p["age_months"] < 12]
    elif age == "young":   # 1 to 3 years
        pets = [p for p in pets if 12 <= p["age_months"] < 48]
    elif age == "adult":   # 4 years and up
        pets = [p for p in pets if p["age_months"] >= 48]
    if size:
        pets = [p for p in pets if p["size"].lower() == size]
    if status:
        pets = [p for p in pets if p["status"].lower() == status]
    if ids:
        wanted = {int(i) for i in ids.split(",") if i.strip().isdigit()}
        pets = [p for p in pets if p["id"] in wanted]
    return pets


# ---------- Pages ----------
@app.template_filter("photo_src")
def photo_src(photo):
    """A pet's photo as a web address: external links stay as they are,
    uploaded / local files are served from static/images/ (or /uploads on Vercel)."""
    photo = photo or ""
    if photo.startswith("http"):
        return photo
    if IS_VERCEL and (IMAGES_DIR / photo).exists():
        return url_for("uploaded_image", filename=photo)
    return url_for("static", filename="images/" + photo)


@app.route("/uploads/<path:filename>")
def uploaded_image(filename):
    return send_from_directory(IMAGES_DIR, filename)


def collage_pets(pets, positions=(6, 8, 2, 3), count=4):
    """Pets for the photo collage on the last intro slide and the About photo.
    Prefers the usual positions, then fills up with any other pets that have a photo,
    so the page still works if pets were deleted. May return fewer than `count` (or none)."""
    chosen = []
    for i in positions:
        if i < len(pets) and pets[i].get("photo") and pets[i] not in chosen:
            chosen.append(pets[i])
    for p in pets:
        if len(chosen) >= count:
            break
        if p.get("photo") and p not in chosen:
            chosen.append(p)
    return chosen[:count]


@app.route("/")
def index():
    """One scrollable page: hero, how it works, the board, about us, call to action."""
    pets = load_pets()
    return render_template(
        "index.html",
        hero_pets=pets[:2],            # the tilted cards in the hero (0, 1 or 2 pets)
        collage=collage_pets(pets),    # photos for the last intro slide + About photo
        pets=pets,                     # the full board (filters update it live)
    )


@app.route("/pets")
def pets_board():
    # old link: the board is now a section of the home page
    return redirect("/#browse")


@app.route("/partials/cards")
def partial_cards():
    """Returns only the pet cards (HTML) so the page can update without reloading."""
    return render_template("_cards.html", pets=filter_pets(request.args))


# ---------- API ----------
@app.route("/api/pets")
def api_pets():
    return jsonify(filter_pets(request.args))


@app.route("/api/pets/<int:pet_id>")
def api_pet(pet_id):
    pet = next((p for p in load_pets() if p["id"] == pet_id), None)
    if pet is None:
        abort(404)
    return jsonify(pet)


def validate_request(data):
    """Returns (cleaned_values, errors). errors maps a field name to a message."""
    errors = {}

    full_name = str(data.get("full_name", "")).strip()
    contact = str(data.get("contact", "")).strip()
    home_type = str(data.get("home_type", "")).strip()
    reason = str(data.get("reason", "")).strip()

    try:
        pet_id = int(data.get("pet_id"))
    except (TypeError, ValueError):
        pet_id = None
    pet = next((p for p in load_pets() if p["id"] == pet_id), None) if pet_id else None
    if pet is None:
        errors["pet_id"] = "We could not find that pet."

    if len(full_name) < 2:
        errors["full_name"] = "Please enter your full name."
    elif len(full_name) > 80:
        errors["full_name"] = "Please keep your name under 80 characters."

    digits = re.sub(r"\D", "", contact)
    if not contact:
        errors["contact"] = "Please enter an email address or phone number."
    elif not (EMAIL_RE.match(contact) or (PHONE_RE.match(contact) and 7 <= len(digits) <= 15)):
        errors["contact"] = "Enter a valid email address or phone number."

    if home_type not in HOME_TYPES:
        errors["home_type"] = "Please choose your home type."

    if len(reason) < 10:
        errors["reason"] = "Tell us a little more (at least 10 characters)."
    elif len(reason) > 1000:
        errors["reason"] = "Please keep this under 1000 characters."

    cleaned = {"pet": pet, "full_name": full_name, "contact": contact,
               "home_type": home_type, "reason": reason}
    return cleaned, errors


@app.route("/api/requests", methods=["GET", "POST"])
def api_requests():
    if request.method == "GET":
        # applicant contact details: admins only
        if not session.get("admin"):
            return jsonify({"error": "Please log in as admin."}), 401
        return jsonify(load_requests())

    data = request.get_json(silent=True) or {}
    cleaned, errors = validate_request(data)
    if errors:
        return jsonify({"error": "Please check the form.", "errors": errors,
                        "fields": list(errors)}), 400

    # Check + save together so two people cannot both grab the same pet.
    with DATA_LOCK:
        pets = load_pets()
        pet = next((p for p in pets if p["id"] == cleaned["pet"]["id"]), None)
        if pet is None or pet["status"] != "Available":
            name = pet["name"] if pet else "This pet"
            return jsonify({"error": name + " is no longer available for adoption.",
                            "errors": {}, "fields": []}), 409

        all_requests = load_requests()
        number = max([r.get("id", 0) for r in all_requests], default=0) + 1
        entry = {
            "id": number,
            "request_id": "PM-%04d" % number,   # shown on the receipt, used for tracking later
            "pet_id": pet["id"],
            "pet_name": pet["name"],
            "full_name": cleaned["full_name"],
            "contact": cleaned["contact"],
            "home_type": cleaned["home_type"],
            "reason": cleaned["reason"],
            "status": "Submitted",  # Submitted -> In review -> Approved / Rejected
            "submitted_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        }
        all_requests.append(entry)
        save_requests(all_requests)

        pet["status"] = "Pending"   # Available -> Pending while the team reviews
        save_pets(pets)

    entry["pet_status"] = "Pending"
    return jsonify(entry), 201


# ---------- Admin ----------
REQUEST_STATUSES = ["Submitted", "In review", "Approved", "Rejected"]
SPECIES = ["Dog", "Cat", "Rabbit", "Hamster", "Guinea pig"]
SIZES = ["Small", "Medium", "Large"]
GENDERS = ["Male", "Female"]

_FAILED_LOGINS = {}   # ip -> [count, first_attempt_time]


def admin_required(view):
    """Needs a logged-in admin. Changes (POST/PUT/PATCH/DELETE) also need the CSRF header."""
    @wraps(view)
    def wrapper(*args, **kwargs):
        if not session.get("admin"):
            return jsonify({"error": "Please log in as admin."}), 401
        if request.method in ("POST", "PUT", "PATCH", "DELETE"):
            sent = request.headers.get("X-CSRF-Token", "")
            if not sent or not hmac.compare_digest(sent, session.get("csrf", "")):
                return jsonify({"error": "Your session expired. Please reload the page."}), 403
        return view(*args, **kwargs)
    return wrapper


@app.errorhandler(413)
def too_large(_err):
    return jsonify({"error": "That upload is too large (5 MB photo limit).",
                    "errors": {"photo": "Image is too large (max 5 MB)."}}), 413


@app.route("/admin")
def admin():
    if not session.get("admin"):
        return render_template("admin_login.html", error=None)
    return render_template("admin.html", csrf=session["csrf"],
                           default_password=USING_DEFAULT_CONFIG)


@app.route("/admin/login", methods=["POST"])
def admin_login():
    ip = request.remote_addr or "?"
    count, first = _FAILED_LOGINS.get(ip, [0, time.time()])
    if time.time() - first > 300:
        count, first = 0, time.time()
    if count >= 5:
        return render_template("admin_login.html",
                               error="Too many attempts. Please wait a few minutes."), 429

    given = request.form.get("password", "")
    if hmac.compare_digest(given.encode("utf-8"), ADMIN_PASSWORD.encode("utf-8")):
        _FAILED_LOGINS.pop(ip, None)
        session.clear()
        session["admin"] = True
        session["csrf"] = secrets.token_urlsafe(32)
        return redirect(url_for("admin"))

    _FAILED_LOGINS[ip] = [count + 1, first]
    return render_template("admin_login.html", error="That password is not correct."), 401


@app.route("/admin/logout", methods=["POST"])
@admin_required
def admin_logout():
    session.clear()
    return jsonify({"ok": True})


# ----- Adoption requests -----
def sync_pet_from_requests(pet, all_requests):
    """Keeps a pet's status in step with its requests:
    any Approved -> Adopted; else any Submitted / In review -> Pending; else Available."""
    statuses = [r.get("status") for r in all_requests if r.get("pet_id") == pet["id"]]
    if "Approved" in statuses:
        pet["status"] = "Adopted"
    elif any(st in ("Submitted", "In review") for st in statuses):
        pet["status"] = "Pending"
    else:
        pet["status"] = "Available"


@app.route("/admin/api/requests")
@admin_required
def admin_requests():
    items = load_requests()
    items.sort(key=lambda r: r.get("submitted_at") or "", reverse=True)
    return jsonify(items)


@app.route("/admin/api/requests/<int:request_pk>", methods=["PATCH"])
@admin_required
def admin_update_request(request_pk):
    data = request.get_json(silent=True) or {}
    status = str(data.get("status", "")).strip()
    if status not in REQUEST_STATUSES:
        return jsonify({"error": "Status must be one of: " + ", ".join(REQUEST_STATUSES)}), 400

    with DATA_LOCK:
        all_requests = load_requests()
        entry = next((r for r in all_requests if r.get("id") == request_pk), None)
        if entry is None:
            return jsonify({"error": "Request not found."}), 404
        entry["status"] = status
        entry["updated_at"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
        save_requests(all_requests)

        pets = load_pets()
        pet = next((p for p in pets if p["id"] == entry.get("pet_id")), None)
        if pet is not None:
            sync_pet_from_requests(pet, all_requests)   # auto-sync on approve / reject / review
            save_pets(pets)

    return jsonify({"request": entry,
                    "pet": {"id": pet["id"], "name": pet["name"], "status": pet["status"]} if pet else None})


# ----- Pets -----
def age_text(months):
    if months < 12:
        return "1 mo" if months == 1 else "%d mos" % months
    years = months // 12
    return "1 yr" if years == 1 else "%d yrs" % years


def sniff_image(data):
    """Returns a file extension if the bytes really are a JPG / PNG / GIF / WEBP image."""
    if data[:3] == b"\xff\xd8\xff":
        return "jpg"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "png"
    if data[:6] in (b"GIF87a", b"GIF89a"):
        return "gif"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    return None


def read_upload(upload):
    data = upload.read(MAX_IMAGE_BYTES + 1)
    if len(data) > MAX_IMAGE_BYTES:
        return None, None, "Image is too large (max 5 MB)."
    ext = sniff_image(data)
    if not ext:
        return None, None, "Please upload a JPG, PNG, WEBP or GIF image."
    return data, ext, None


def remove_local_image(filename, pets):
    """Delete an uploaded photo (only files PawMatch created: pet-*.ext) once no pet uses it."""
    if not filename or filename.startswith("http") or not re.fullmatch(r"pet-[0-9a-f]{12}\.(jpg|png|gif|webp)", filename):
        return
    if any(p.get("photo") == filename for p in pets):
        return
    try:
        (IMAGES_DIR / filename).unlink()
    except FileNotFoundError:
        pass


def validate_pet(form):
    errors = {}
    v = {
        "name": form.get("name", "").strip(),
        "species": form.get("species", "").strip(),
        "breed": form.get("breed", "").strip(),
        "gender": form.get("gender", "").strip(),
        "size": form.get("size", "").strip(),
        "status": form.get("status", "Available").strip() or "Available",
        "color": form.get("color", "").strip() or "#D9C7A8",
        "about": form.get("about", "").strip(),
        "temperament": form.get("temperament", "").strip(),
        "good_with": form.get("good_with", "").strip(),
        "vaccinated": form.get("vaccinated", "").strip().lower() in ("1", "true", "on", "yes"),
    }
    if not v["name"]:
        errors["name"] = "Please enter a name."
    elif len(v["name"]) > 60:
        errors["name"] = "Keep the name under 60 characters."
    if v["species"] not in SPECIES:
        errors["species"] = "Choose a species."
    if len(v["breed"]) > 60:
        errors["breed"] = "Keep the breed under 60 characters."
    if v["gender"] not in GENDERS:
        errors["gender"] = "Choose a gender."
    if v["size"] not in SIZES:
        errors["size"] = "Choose a size."
    if v["status"] not in PET_STATUSES:
        errors["status"] = "Choose a status."
    if not re.fullmatch(r"#[0-9a-fA-F]{6}", v["color"]):
        errors["color"] = "Pick a valid color."
    try:
        v["age_months"] = int(form.get("age_months", ""))
        if not 1 <= v["age_months"] <= 360:
            raise ValueError
    except ValueError:
        v["age_months"] = None
        errors["age"] = "Enter an age between 1 month and 30 years."
    if len(v["about"]) < 10:
        errors["about"] = "Write a short description (at least 10 characters)."
    elif len(v["about"]) > 600:
        errors["about"] = "Keep the description under 600 characters."
    if len(v["temperament"]) > 100:
        errors["temperament"] = "Keep this under 100 characters."
    if len(v["good_with"]) > 100:
        errors["good_with"] = "Keep this under 100 characters."
    return v, errors


def pet_photo_input(form, files, required):
    """Returns (kind, value, error). kind is 'upload', 'url' or None (keep the current photo)."""
    upload = files.get("photo_file")
    url = form.get("photo_url", "").strip()
    if upload and upload.filename:
        data, ext, err = read_upload(upload)
        if err:
            return None, None, err
        return "upload", (data, ext), None
    if url:
        if len(url) > 500 or not re.fullmatch(r"https?://\S+", url):
            return None, None, "Enter a full link starting with http:// or https://"
        return "url", url, None
    if required:
        return None, None, "Add a photo: upload an image or paste a link."
    return None, None, None


def store_photo(kind, value):
    if kind == "upload":
        data, ext = value
        IMAGES_DIR.mkdir(parents=True, exist_ok=True)
        name = "pet-%s.%s" % (secrets.token_hex(6), ext)
        (IMAGES_DIR / name).write_bytes(data)
        return name
    return value


def apply_pet_values(pet, v):
    pet.update({
        "name": v["name"], "species": v["species"], "breed": v["breed"],
        "age": age_text(v["age_months"]), "age_months": v["age_months"],
        "gender": v["gender"], "size": v["size"], "status": v["status"],
        "color": v["color"], "about": v["about"], "temperament": v["temperament"],
        "vaccinated": v["vaccinated"], "good_with": v["good_with"],
    })


def pet_errors_response(errors):
    return jsonify({"error": "Please check the form.", "errors": errors}), 400


@app.route("/admin/api/pets", methods=["POST"])
@admin_required
def admin_create_pet():
    v, errors = validate_pet(request.form)
    kind, value, photo_err = pet_photo_input(request.form, request.files, required=True)
    if photo_err:
        errors["photo"] = photo_err
    if errors:
        return pet_errors_response(errors)

    with DATA_LOCK:
        pets = load_pets()
        pet = {"id": max([p["id"] for p in pets], default=0) + 1}
        apply_pet_values(pet, v)
        pet["photo"] = store_photo(kind, value)
        pets.append(pet)
        save_pets(pets)
    return jsonify(pet), 201


@app.route("/admin/api/pets/<int:pet_id>", methods=["PUT"])
@admin_required
def admin_update_pet(pet_id):
    v, errors = validate_pet(request.form)
    kind, value, photo_err = pet_photo_input(request.form, request.files, required=False)
    if photo_err:
        errors["photo"] = photo_err
    if errors:
        return pet_errors_response(errors)

    with DATA_LOCK:
        pets = load_pets()
        pet = next((p for p in pets if p["id"] == pet_id), None)
        if pet is None:
            return jsonify({"error": "Pet not found."}), 404
        old_photo = pet.get("photo", "")
        apply_pet_values(pet, v)
        if kind:
            pet["photo"] = store_photo(kind, value)
        save_pets(pets)
        if kind:
            remove_local_image(old_photo, pets)

        # keep the pet's name on its requests in step (the tracker shows it)
        all_requests = load_requests()
        changed = False
        for r in all_requests:
            if r.get("pet_id") == pet_id and r.get("pet_name") != pet["name"]:
                r["pet_name"] = pet["name"]
                changed = True
        if changed:
            save_requests(all_requests)
    return jsonify(pet)


@app.route("/admin/api/pets/<int:pet_id>/status", methods=["PATCH"])
@admin_required
def admin_pet_status(pet_id):
    data = request.get_json(silent=True) or {}
    status = str(data.get("status", "")).strip()
    if status not in PET_STATUSES:
        return jsonify({"error": "Status must be one of: " + ", ".join(PET_STATUSES)}), 400
    pet = set_pet_status(pet_id, status)
    if pet is None:
        return jsonify({"error": "Pet not found."}), 404
    return jsonify(pet)


@app.route("/admin/api/pets/<int:pet_id>", methods=["DELETE"])
@admin_required
def admin_delete_pet(pet_id):
    with DATA_LOCK:
        pets = load_pets()
        pet = next((p for p in pets if p["id"] == pet_id), None)
        if pet is None:
            return jsonify({"error": "Pet not found."}), 404
        active = [r for r in load_requests()
                  if r.get("pet_id") == pet_id and r.get("status") in ("Submitted", "In review")]
        if active:
            return jsonify({"error": "%s still has %d open request(s). Approve or reject them first."
                            % (pet["name"], len(active))}), 409
        pets = [p for p in pets if p["id"] != pet_id]
        save_pets(pets)
        remove_local_image(pet.get("photo", ""), pets)
    return jsonify({"deleted": pet_id})


# ---------- Track a request (applicant lookup) ----------
REQUEST_ID_RE = re.compile(r"^pm[-\s]?(\d{1,6})$", re.IGNORECASE)


def contact_matches(stored, query):
    """Email: same address ignoring case. Phone: same number ignoring spaces/dashes,
    and +63 917... matches 0917... (compares the last 10 digits)."""
    if "@" in stored or "@" in query:
        return stored.strip().lower() == query.strip().lower()
    a, b = re.sub(r"\D", "", stored), re.sub(r"\D", "", query)
    if len(a) < 7 or len(b) < 7:
        return False
    if len(a) >= 10 and len(b) >= 10:
        return a[-10:] == b[-10:]
    return a == b


@app.route("/api/requests/lookup")
def api_request_lookup():
    """?q=PM-0001  or  ?q=<email or phone used on the form>
    Returns only what an applicant needs (no contact details, no essay)."""
    q = request.args.get("q", "").strip()
    id_match = REQUEST_ID_RE.match(q)
    digits = re.sub(r"\D", "", q)
    is_contact = bool(EMAIL_RE.match(q) or (PHONE_RE.match(q) and 7 <= len(digits) <= 15))
    if not (id_match or is_contact):
        return jsonify({"error": "Enter your Request ID (like PM-0001) or the email or phone number you used."}), 400

    found = []
    for r in load_requests():
        if id_match:
            ok = r.get("request_id") == "PM-%04d" % int(id_match.group(1))
        else:
            ok = contact_matches(r.get("contact", ""), q)
        if ok:
            found.append({
                "request_id": r.get("request_id"),
                "pet_id": r.get("pet_id"),
                "pet_name": r.get("pet_name"),
                "status": r.get("status", "Submitted"),
                "submitted_at": r.get("submitted_at"),
            })
    found.sort(key=lambda r: r.get("submitted_at") or "", reverse=True)
    return jsonify({"results": found})


if __name__ == "__main__":
    if USING_DEFAULT_CONFIG:
        print("\n  [PawMatch] Using fallback admin config.")
        print("  Copy .env.example to .env and set PAWMATCH_ADMIN_PASSWORD and PAWMATCH_SECRET_KEY.\n")
    app.run(debug=True)