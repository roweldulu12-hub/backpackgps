import React, { useCallback, useEffect, useState } from "react";
import { CircleMarker, MapContainer, Polyline, TileLayer, useMap } from "react-leaflet";

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || "http://localhost:8001").replace(/\/$/, "");
const REFRESH_INTERVAL = 10000;

function DashboardLogin({ onUnlock, error }) {
  const [token, setToken] = useState("");

  function handleSubmit(event) {
    event.preventDefault();
    const value = token.trim();
    if (value) onUnlock(value);
  }

  return (
    <section className="access-card">
      <p className="eyebrow">PRIVATE DASHBOARD</p>
      <h2>Enter your dashboard token</h2>
      <p>Only someone with this token can view the backpack’s location history.</p>
      <form onSubmit={handleSubmit}>
        <label htmlFor="dashboard-token">Dashboard token</label>
        <input
          id="dashboard-token"
          type="password"
          value={token}
          onChange={(event) => setToken(event.target.value)}
          autoComplete="current-password"
          required
        />
        {error && <span className="access-error" role="alert">{error}</span>}
        <button type="submit">Open dashboard</button>
      </form>
    </section>
  );
}

function formatDate(value) {
  if (!value) return "Waiting for GPS";
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function MapFocus({ position }) {
  const map = useMap();

  useEffect(() => {
    if (position) map.flyTo(position, Math.max(map.getZoom(), 15), { duration: 1 });
  }, [map, position]);

  return null;
}

function MapView({ locations, latest }) {
  const latestPosition = latest ? [latest.latitude, latest.longitude] : null;
  const route = [...locations]
    .reverse()
    .map((location) => [location.latitude, location.longitude]);

  return (
    <MapContainer center={[20, 0]} zoom={2} scrollWheelZoom className="map">
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      {latestPosition && <MapFocus position={latestPosition} />}
      {route.length > 1 && <Polyline positions={route} pathOptions={{ color: "#b7f36b", weight: 4, opacity: 0.8 }} />}
      {locations.map((location, index) => (
        <CircleMarker
          key={location.id}
          center={[location.latitude, location.longitude]}
          radius={index === 0 ? 9 : 5}
          pathOptions={{
            color: index === 0 ? "#b7f36b" : "#f7f8f2",
            fillColor: index === 0 ? "#b7f36b" : "#f7f8f2",
            fillOpacity: index === 0 ? 1 : 0.7,
          }}
        />
      ))}
    </MapContainer>
  );
}

function App() {
  const [locations, setLocations] = useState([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [dashboardToken, setDashboardToken] = useState(
    () => window.sessionStorage.getItem("dashboardToken") || ""
  );

  function unlockDashboard(token) {
    window.sessionStorage.setItem("dashboardToken", token);
    setDashboardToken(token);
    setError("");
  }

  function lockDashboard() {
    window.sessionStorage.removeItem("dashboardToken");
    setDashboardToken("");
    setLocations([]);
    setError("");
  }

  const refreshLocations = useCallback(async () => {
    if (!dashboardToken) {
      setLoading(false);
      return;
    }
    try {
      const response = await fetch(`${API_BASE_URL}/api/locations?limit=100`, {
        headers: { "X-Dashboard-Token": dashboardToken },
      });
      if (response.status === 401) {
        window.sessionStorage.removeItem("dashboardToken");
        setDashboardToken("");
        setError("That token was not accepted. Try again.");
        return;
      }
      if (!response.ok) throw new Error(`API returned ${response.status}`);
      const data = await response.json();
      setLocations(data);
      setError("");
    } catch (requestError) {
      setError(requestError.message || "Could not connect to the location service");
    } finally {
      setLoading(false);
    }
  }, [dashboardToken]);

  useEffect(() => {
    if (!dashboardToken) return undefined;
    refreshLocations();
    const timer = window.setInterval(refreshLocations, REFRESH_INTERVAL);
    return () => window.clearInterval(timer);
  }, [dashboardToken, refreshLocations]);

  const latest = locations[0] || null;
  const isLive = latest && Date.now() - new Date(latest.received_at).getTime() < 60000;

  return (
    <main className="app-shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="Smart Backpack home">
          <span className="brand-mark" aria-hidden="true">
            <svg viewBox="0 0 32 32" fill="none">
              <path d="M9 12V9a7 7 0 0 1 14 0v3M7 12h18l2 15H5l2-15Z" />
              <path d="M12 16v2m8-2v2M12 22h8" />
            </svg>
          </span>
          <span>smart<span className="brand-light">backpack</span></span>
        </a>
        <div className="topbar-right">
          <span className="topbar-caption">PERSONAL TRACKER</span>
          <span className={`connection ${isLive ? "connected" : ""}`}>
            <span className="connection-dot" />
            {isLive ? "Device online" : "Waiting for device"}
          </span>
          {dashboardToken && <button className="logout-button" onClick={lockDashboard}>Lock</button>}
        </div>
      </header>

      {!dashboardToken ? (
        <DashboardLogin onUnlock={unlockDashboard} error={error} />
      ) : <>
      <section className="page-heading">
        <div>
          <p className="eyebrow">YOUR EVERYDAY CARRY, IN SIGHT</p>
          <h1>Backpack tracker<span>.</span></h1>
          <p className="subtitle">Know where it is. Pick up where you left off.</p>
        </div>
        <div className="refresh-indicator">
          <span className="refresh-icon" aria-hidden="true">↻</span>
          <span>Updates every 10 sec</span>
        </div>
      </section>

      {error && (
        <div className="error-banner" role="status">
          <span>Connection issue</span>
          <span>{error}. Check the API deployment and its configuration.</span>
          <button onClick={refreshLocations}>Retry</button>
        </div>
      )}

      <section className="dashboard-grid">
        <article className="map-card">
          <div className="map-heading">
            <div>
              <p className="eyebrow">LIVE LOCATION</p>
              <h2>{latest ? "Last known position" : "Your map will appear here"}</h2>
            </div>
            <span className={`live-badge ${isLive ? "live" : ""}`}>
              <span />{isLive ? "LIVE" : "NO SIGNAL"}
            </span>
          </div>
          <div className="map-frame">
            <MapView locations={locations} latest={latest} />
            {!latest && (
              <div className="map-empty">
                <span className="empty-pin">⌖</span>
                <strong>{loading ? "Connecting to your backpack…" : "Waiting for the first GPS fix"}</strong>
                <span>Once the ESP32 sends a location, it will show up here.</span>
              </div>
            )}
          </div>
          <div className="map-footer">
            <span><span className="legend-dot" /> Latest GPS fix</span>
            <span>Map data © OpenStreetMap</span>
          </div>
        </article>

        <aside className="info-column">
          <article className="location-card">
            <div className="card-title-row">
              <p className="eyebrow">CURRENT LOCATION</p>
              <span className="pin-icon" aria-hidden="true">⌖</span>
            </div>
            {latest ? (
              <>
                <div className="coordinates">
                  <div><span>LATITUDE</span><strong>{latest.latitude.toFixed(6)}°</strong></div>
                  <div><span>LONGITUDE</span><strong>{latest.longitude.toFixed(6)}°</strong></div>
                </div>
                <div className="location-divider" />
                <div className="updated-row">
                  <span className="clock-icon" aria-hidden="true">◷</span>
                  <div><span>Last updated</span><strong>{formatDate(latest.observed_at)}</strong></div>
                </div>
              </>
            ) : (
              <div className="waiting-copy">Location details appear after the first GPS fix.</div>
            )}
          </article>

          <article className="history-card">
            <div className="history-heading">
              <div><p className="eyebrow">RECENT ACTIVITY</p><h2>Location history</h2></div>
              <span className="history-count">{locations.length}</span>
            </div>
            {locations.length ? (
              <ol className="history-list">
                {locations.slice(0, 5).map((location, index) => (
                  <li key={location.id} className="history-item">
                    <span className={`history-marker ${index === 0 ? "latest-marker" : ""}`} />
                    <div className="history-details">
                      <strong>{location.latitude.toFixed(5)}, {location.longitude.toFixed(5)}</strong>
                      <span>{formatDate(location.observed_at)}</span>
                    </div>
                    {index === 0 && <span className="latest-label">LATEST</span>}
                  </li>
                ))}
              </ol>
            ) : (
              <div className="history-empty">Your recent GPS updates will show here.</div>
            )}
            {locations.length > 5 && <p className="history-footnote">Showing the 5 most recent of {locations.length} fixes</p>}
          </article>
        </aside>
      </section>

      <footer className="footer">
        <span>SMART BACKPACK <span className="footer-separator">/</span> ESP32 + NEO-6M GPS</span>
        <span>GPS location may be unavailable indoors.</span>
      </footer>
      </>}
    </main>
  );
}

export default App;
