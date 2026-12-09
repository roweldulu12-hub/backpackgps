import os
import logging
import secrets
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, Header, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
import httpx
from postgrest.exceptions import APIError
from supabase import Client, create_client

BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env")

locations_table = os.getenv("SUPABASE_LOCATIONS_TABLE", "locations")
supabase: Optional[Client] = None
logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(_: FastAPI):
    global supabase
    supabase_url = os.getenv("SUPABASE_URL", "").strip()
    # Prefer Supabase's current server-only secret key, but keep the legacy
    # service-role variable working for existing deployments.
    supabase_key = os.getenv("SUPABASE_SECRET_KEY", "").strip()
    if not supabase_key:
        supabase_key = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    if supabase_key.lower().startswith(("replace-with", "your-private")):
        supabase_key = ""
    if not supabase_url or not supabase_key:
        raise RuntimeError(
            "Set SUPABASE_URL and SUPABASE_SECRET_KEY (or the legacy "
            "SUPABASE_SERVICE_ROLE_KEY) in backend/.env"
        )
    supabase = create_client(supabase_url, supabase_key)
    yield


app = FastAPI(title="Smart Backpack API", version="1.0.0", lifespan=lifespan)
origins = [
    origin.strip().rstrip("/")
    for origin in os.getenv(
        "FRONTEND_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173"
    ).split(",")
    if origin.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type", "X-Device-Token", "X-Dashboard-Token"],
)


class LocationIn(BaseModel):
    device_id: str = Field(default="smartbackpack-01", min_length=1, max_length=64)
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    observed_at: Optional[datetime] = None
    satellites: Optional[int] = Field(default=None, ge=0, le=99)


class LocationOut(BaseModel):
    id: int
    device_id: str
    latitude: float
    longitude: float
    observed_at: datetime
    received_at: datetime
    satellites: Optional[int]


def get_supabase() -> Client:
    if supabase is None:
        raise HTTPException(status_code=503, detail="Supabase is not configured")
    return supabase


def require_device_token(
    x_device_token: Optional[str] = Header(default=None, alias="X-Device-Token"),
) -> None:
    expected_token = os.getenv("DEVICE_API_TOKEN", "")
    if not expected_token:
        raise HTTPException(status_code=503, detail="Device ingestion is not configured")
    if x_device_token is None or not secrets.compare_digest(
        x_device_token, expected_token
    ):
        raise HTTPException(status_code=401, detail="Invalid device token")


def require_dashboard_token(
    x_dashboard_token: Optional[str] = Header(
        default=None, alias="X-Dashboard-Token"
    ),
) -> None:
    expected_token = os.getenv("DASHBOARD_API_TOKEN", "")
    if not expected_token:
        raise HTTPException(
            status_code=503, detail="Dashboard access is not configured"
        )
    if x_dashboard_token is None or not secrets.compare_digest(
        x_dashboard_token, expected_token
    ):
        raise HTTPException(status_code=401, detail="Invalid dashboard token")


def as_utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def normalize_row(row: dict) -> dict:
    # PostgREST returns timestamps as ISO strings; normalize to UTC-aware datetimes.
    for field in ("observed_at", "received_at"):
        value = row[field]
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00")) if isinstance(value, str) else value
        row[field] = as_utc(parsed)
    return row


def execute_supabase(query, action: str) -> list[dict]:
    try:
        return query.execute().data or []
    except APIError as exc:
        logger.exception("Supabase rejected the request while attempting to %s", action)
        error_data = exc.args[0] if exc.args and isinstance(exc.args[0], dict) else {}
        error_code = getattr(exc, "code", None) or error_data.get("code")
        if error_code == "PGRST204":
            detail = (
                "The Supabase locations table is missing an API column. Run the "
                "updated backend/supabase_schema.sql, then retry."
            )
        elif error_code == "42501":
            detail = (
                "Supabase denied access to the locations table. Run the grants in "
                "backend/supabase_schema.sql, then retry."
            )
        else:
            detail = "Supabase rejected the locations table request. Check the backend log for details."
        raise HTTPException(
            status_code=503,
            detail=detail,
        ) from exc
    except httpx.HTTPError as exc:
        logger.exception("Supabase connection failed while attempting to %s", action)
        raise HTTPException(
            status_code=503,
            detail="The backend could not connect to Supabase. Check the server network and Supabase URL.",
        ) from exc


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/api/locations", response_model=LocationOut, status_code=201)
def create_location(
    location: LocationIn,
    _: None = Depends(require_device_token),
    db: Client = Depends(get_supabase),
) -> LocationOut:
    now = datetime.now(timezone.utc)
    observed_at = as_utc(location.observed_at or now).isoformat()
    row = {
        "device_id": location.device_id,
        "latitude": location.latitude,
        "longitude": location.longitude,
        "observed_at": observed_at,
        # Keep older deployments that still require this legacy column working.
        "gps_observation_time": observed_at,
        "received_at": now.isoformat(),
        "satellites": location.satellites,
    }
    inserted = execute_supabase(
        db.table(locations_table).insert(row), "insert a location"
    )
    if not inserted:
        raise HTTPException(status_code=502, detail="Supabase did not return the inserted location")
    return LocationOut(**normalize_row(inserted[0]))


@app.get("/api/locations", response_model=list[LocationOut])
def list_locations(
    limit: int = Query(default=100, ge=1, le=500),
    device_id: Optional[str] = Query(default=None, min_length=1, max_length=64),
    _: None = Depends(require_dashboard_token),
    db: Client = Depends(get_supabase),
) -> list[LocationOut]:
    query = (
        db.table(locations_table)
        .select("*")
        .order("observed_at", desc=True)
        .order("id", desc=True)
        .limit(limit)
    )
    if device_id:
        query = query.eq("device_id", device_id)
    rows = execute_supabase(query, "read locations")
    return [LocationOut(**normalize_row(row)) for row in rows]


@app.get("/api/locations/latest", response_model=Optional[LocationOut])
def latest_location(
    device_id: Optional[str] = Query(default=None, min_length=1, max_length=64),
    _: None = Depends(require_dashboard_token),
    db: Client = Depends(get_supabase),
) -> Optional[LocationOut]:
    query = (
        db.table(locations_table)
        .select("*")
        .order("observed_at", desc=True)
        .order("id", desc=True)
        .limit(1)
    )
    if device_id:
        query = query.eq("device_id", device_id)
    rows = execute_supabase(query, "read the latest location")
    return LocationOut(**normalize_row(rows[0])) if rows else None
