# PawMatch

1. pip install -r requirements.txt
2. python app.py
3. Open http://127.0.0.1:5000

Admin: http://127.0.0.1:5000/admin (default password: admin123)
Before sharing the app, set these environment variables:
  PAWMATCH_ADMIN_PASSWORD   the admin login password
  PAWMATCH_SECRET_KEY       a long random string that signs the login cookie

Data lives in data/pets.json and data/requests.json.
Uploaded pet photos are saved in static/images/.
