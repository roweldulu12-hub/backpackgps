#include <TinyGPSPlus.h>
#include <WiFi.h>
#include <HTTPClient.h>
#include <time.h>
#include "secrets.h"  // Local-only credentials; see secrets.h.example.

const char *DEVICE_ID = "smartbackpack-01";

static const int GPS_RX_PIN = 16;  // ESP32 RX <- NEO-6M TX
static const int GPS_TX_PIN = 17;  // ESP32 TX -> NEO-6M RX (optional)
static const uint32_t GPS_BAUD = 9600;
static const unsigned long SEND_INTERVAL_MS = 15000;
static const unsigned long MAX_GPS_AGE_MS = 5000;
static const unsigned long WIFI_RETRY_INTERVAL_MS = 10000;
static const unsigned long GPS_STATUS_INTERVAL_MS = 5000;

TinyGPSPlus gps;
HardwareSerial gpsSerial(2);
unsigned long lastSendAt = 0;
unsigned long lastWiFiAttemptAt = 0;
unsigned long lastGpsStatusAt = 0;

String gpsTimestamp() {
  char timestamp[25];
  snprintf(
      timestamp, sizeof(timestamp), "%04d-%02d-%02dT%02d:%02d:%02dZ",
      gps.date.year(), gps.date.month(), gps.date.day(),
      gps.time.hour(), gps.time.minute(), gps.time.second());
  return String(timestamp);
}

void connectToWiFi() {
  lastWiFiAttemptAt = millis();
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  Serial.print("Connecting to Wi-Fi");

  unsigned long startedAt = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - startedAt < 20000) {
    delay(500);
    Serial.print(".");
  }

  Serial.println();
  if (WiFi.status() == WL_CONNECTED) {
    Serial.print("Wi-Fi connected. ESP32 IP: ");
    Serial.println(WiFi.localIP());
    configTime(0, 0, "pool.ntp.org", "time.google.com");
    struct tm timeInfo;
    if (getLocalTime(&timeInfo, 10000)) {
      Serial.println("Clock synchronized for HTTPS.");
    } else {
      Serial.println("Clock sync failed; HTTPS certificate checks may fail.");
    }
  } else {
    Serial.println("Wi-Fi connection failed; will retry.");
  }
}

void sendLocation() {
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("Skipping upload: Wi-Fi is disconnected.");
    return;
  }

  HTTPClient http;
  http.useBuiltinCACertBundle();
  if (!http.begin(API_URL)) {
    Serial.println("Could not start HTTP request. Check API_URL.");
    return;
  }
  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-Device-Token", DEVICE_API_TOKEN);

  String payload = "{\"device_id\":\"" + String(DEVICE_ID) +
                   "\",\"latitude\":" + String(gps.location.lat(), 6) +
                   ",\"longitude\":" + String(gps.location.lng(), 6);
  if (gps.date.isValid() && gps.time.isValid()) {
    payload += ",\"observed_at\":\"" + gpsTimestamp() + "\"";
  }
  if (gps.satellites.isValid()) {
    payload += ",\"satellites\":" + String(gps.satellites.value());
  }
  payload += "}";

  Serial.println("Uploading GPS location to backend...");
  http.setTimeout(10000);
  int statusCode = http.POST(payload);
  Serial.printf("Location POST status: %d\n", statusCode);
  if (statusCode > 0) {
    Serial.print("Backend response: ");
    Serial.println(http.getString());
  } else {
    Serial.printf("HTTP error: %s\n", http.errorToString(statusCode).c_str());
  }
  http.end();
}

void setup() {
  Serial.begin(115200);
  gpsSerial.begin(GPS_BAUD, SERIAL_8N1, GPS_RX_PIN, GPS_TX_PIN);
  Serial.println("Smart Backpack GPS starting.");
  connectToWiFi();
  Serial.println("Waiting for a valid GPS fix; test with a clear view of the sky.");
}

void loop() {
  while (gpsSerial.available() > 0) {
    gps.encode(gpsSerial.read());
  }

  unsigned long now = millis();
  if (WiFi.status() != WL_CONNECTED && now - lastWiFiAttemptAt >= WIFI_RETRY_INTERVAL_MS) {
    connectToWiFi();
  }

  if (now - lastGpsStatusAt >= GPS_STATUS_INTERVAL_MS) {
    lastGpsStatusAt = now;
    if (gps.location.isValid()) {
      Serial.printf("GPS fix: %.6f, %.6f | satellites: %u\n",
                    gps.location.lat(), gps.location.lng(),
                    gps.satellites.isValid() ? gps.satellites.value() : 0);
    } else {
      Serial.printf("Waiting for GPS fix. Characters received: %lu, checksum failures: %lu\n",
                    gps.charsProcessed(), gps.failedChecksum());
    }
  }

  if (now - lastSendAt >= SEND_INTERVAL_MS) {
    lastSendAt = now;
    if (gps.location.isValid() && gps.location.age() <= MAX_GPS_AGE_MS) {
      sendLocation();
    } else {
      Serial.println("Upload skipped: waiting for a fresh GPS fix.");
    }
  }
  delay(10);
}
