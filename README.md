# Smart Backpack

A starter GPS tracker built with a Python/FastAPI API, Supabase Postgres, a React dashboard, and ESP32 + NEO-6M firmware.

## Data flow

`NEO-6M GPS -> ESP32 -> Wi-Fi -> FastAPI -> Supabase Postgres -> React dashboard`

The GPS receiver provides coordinates and GPS date/time. The ESP32 sends each GPS fix to the API over Wi-Fi. The dashboard refreshes the latest location and recent route every 10 seconds.

## Run the API

From `backend`:

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

Activation is optional; using the virtual environment's Python directly also avoids PowerShell execution-policy errors. If `backend/.venv` does not exist yet, install Python 3 and create it with `python -m venv .venv`, then run the install command above. If `python` is not recognized, install Python from python.org, enable **Add Python to PATH**, and restart VS Code. Copy `.env.example` to `.env` only on the first setup; if `.env` already exists, keep it so you do not overwrite your Supabase settings.

In Supabase SQL Editor, run `backend/supabase_schema.sql` and click **Run** to create the `public.locations` table with RLS enabled and no public policies. Copy the project URL and server-only secret key from Supabase into `backend/.env`. The backend also accepts the legacy service-role key variable. Set a long, random `DEVICE_API_TOKEN` there too. Never put the Supabase key in the frontend or ESP32 firmware. Your `.env` should contain:

```dotenv
DEVICE_API_TOKEN=your-long-random-device-token
DASHBOARD_API_TOKEN=your-separate-long-random-dashboard-token
SUPABASE_URL=https://your-project-id.supabase.co
SUPABASE_SECRET_KEY=your-private-server-side-key
SUPABASE_LOCATIONS_TABLE=locations
FRONTEND_ORIGINS=http://localhost:5173,http://127.0.0.1:5173
```

Install requirements again after this change (`pip install -r requirements.txt`) to install the Supabase Python client. Then start the API:

```powershell
uvicorn app:app --reload --host 0.0.0.0 --port 8001
```

The API connects to Supabase when it starts. It will fail to start if `SUPABASE_URL` or `SUPABASE_SERVICE_ROLE_KEY` is missing. API docs are available at `http://localhost:8001/docs`.

## Run the React dashboard

From `frontend`:

```powershell
npm install
Copy-Item .env.example .env
npm run dev -- --host 0.0.0.0
```

Open the Vite URL shown in the terminal. The map uses OpenStreetMap tiles and needs an internet connection. Set `VITE_API_BASE_URL` in `frontend/.env` if the API is hosted somewhere other than `http://localhost:8001`.

The dashboard asks for `DASHBOARD_API_TOKEN` before it loads location history. The token is sent only to the API and kept in the current browser session.

## Configure the ESP32

Open `esp32/smartbackpack/smartbackpack.ino` in Arduino IDE. Copy `esp32/smartbackpack/secrets.h.example` to `secrets.h` in the same folder, fill in your Wi-Fi details and API URL, then install the **TinyGPSPlus** library and select an ESP32 board. Keep `secrets.h` private; it is excluded by `.gitignore`.

- `WIFI_SSID` and `WIFI_PASSWORD`
- `API_URL` to the API host (for local Wi-Fi testing, use the computer's LAN IP; for Vercel, use its HTTPS API URL)
- `DEVICE_API_TOKEN` in `secrets.h` to the same token configured in `backend/.env`
- `GPS_RX_PIN` / `GPS_TX_PIN` to match the board wiring

The ESP32 sends GPS fixes to FastAPI; FastAPI writes them to Supabase using the private key in `backend/.env`. The website reads the locations from FastAPI and updates its map every 10 seconds. Do not put the Supabase service-role/secret key in the sketch or frontend.

For Vercel HTTPS, the firmware synchronizes its clock with NTP and validates the server using the ESP32 Arduino core's built-in CA bundle.

For the website to reach the API from another device on your Wi-Fi, set `VITE_API_BASE_URL` in `frontend/.env` to the same computer LAN address used in `API_URL`. Keep `FRONTEND_ORIGINS` in `backend/.env` set to the website's origin.

Wire NEO-6M TX to the ESP32 GPS RX pin, NEO-6M RX to ESP32 GPS TX (optional for receiving-only use), and connect ground. Check the GPS module's power and logic-level requirements for your exact board.

The sample firmware sends a fix about every 15 seconds. The API is configured for Wi-Fi. A cellular data connection requires a separate compatible modem/module and modem-specific firmware; the NEO-6M itself only provides GPS positioning.

## Live links

- Dashboard: https://backpackgps-dashboard.vercel.app
- API: https://backpackgps-api.vercel.app

## Deploy to Vercel

Use two Vercel projects: one for the API and one for the dashboard. The current deployments are direct uploads; connect the Vercel GitHub app to this repository to enable automatic deployments after future pushes.

1. Create the API project with the root directory set to `backend`. FastAPI is detected from `app.py` and `requirements.txt`.
2. Add the backend variables from `backend/.env` to the API project's Production environment. Keep both API tokens and the Supabase secret key private. Set `FRONTEND_ORIGINS` to the deployed dashboard URL.
3. Create the dashboard project with the root directory set to `frontend`. Set `VITE_API_BASE_URL` to the API project's `https://...vercel.app` URL.
4. Copy that API URL into `API_URL` in your local `secrets.h`, followed by `/api/locations`, and upload the firmware.

The dashboard asks for `DASHBOARD_API_TOKEN` before showing location history. The API requires the separate `DEVICE_API_TOKEN` for GPS uploads. Do not commit `backend/.env` or `secrets.h`.

## API

- `POST /api/locations` - submit a fix with the `X-Device-Token` header.
- `GET /api/locations?limit=100` - retrieve recent fixes with the `X-Dashboard-Token` header.
- `GET /api/locations/latest` - retrieve the newest fix with the `X-Dashboard-Token` header, or `null` if none exists.
- `GET /health` — API health check.

Example request body:

```json
{
  "device_id": "smartbackpack-01",
  "latitude": 37.4219983,
  "longitude": -122.084,
  "observed_at": "2026-12-07T07:22:00Z",
  "satellites": 8
}
```

Keep both API tokens and the Supabase server key private. Dashboard reads require `X-Dashboard-Token`; GPS uploads require `X-Device-Token`. Use HTTPS for remote connections.
