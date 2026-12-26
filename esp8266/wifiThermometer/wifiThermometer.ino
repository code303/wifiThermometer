#include <ESP8266WiFi.h>
#include <ESP8266HTTPClient.h>
#include <WiFiClient.h>
#include "DHT.h"
#include "secrets.h"

// All values can be overridden with compiler flags, e.g. for testing
#ifndef DHT_PIN
#define DHT_PIN 5 // D1, data line of the DHT22
#endif
#ifndef DHT_POWER_PIN
#define DHT_POWER_PIN 4 // D2, supplies the DHT22 so that the firmware can power-cycle it
#endif
#ifndef MEASURE_INTERVAL
#define MEASURE_INTERVAL 60000UL
#endif
#ifndef DIAGNOSTICS_INTERVAL
#define DIAGNOSTICS_INTERVAL 3600000UL
#endif

const int FAILURES_BEFORE_WIFI_RESET = 3;
const int FAILURES_BEFORE_RESTART = 10;

// Survives ESP.restart(), but not a power loss
struct RestartInfo {
  uint32_t magic;
  uint32_t count;
  uint32_t cause;
};
const uint32_t RESTART_INFO_MAGIC = 0x54484D31;
const uint32_t RTC_OFFSET = 32; // the first 128 bytes are reserved for OTA updates
const uint32_t CAUSE_NONE = 0;
const uint32_t CAUSE_SENSOR = 1;
const uint32_t CAUSE_CONNECTION = 2;
const char* const CAUSE_NAMES[] = { "none", "sensor", "connection" };

DHT dht(DHT_PIN, DHT22);
WiFiClient client;
String samplesUrl = SERVER_URL;
String diagnosticsUrl;
RestartInfo restartInfo;

unsigned long lastMeasurement = 0;
unsigned long lastDiagnostics = 0;
bool firstMeasurement = true;
const char* pendingEvent = "boot";

// Consecutive failures, trigger the recovery
int sensorFailures = 0;
int connectionFailures = 0;
// Totals since boot, reported to the server
unsigned long totalSensorFailures = 0;
unsigned long totalConnectionFailures = 0;

void loadRestartInfo() {
  ESP.rtcUserMemoryRead(RTC_OFFSET, reinterpret_cast<uint32_t*>(&restartInfo), sizeof(restartInfo));
  if (restartInfo.magic != RESTART_INFO_MAGIC || restartInfo.cause > CAUSE_CONNECTION) {
    restartInfo = { RESTART_INFO_MAGIC, 0, CAUSE_NONE };
  }
}

void restart(uint32_t cause) {
  Serial.printf("Restarting, cause: %s\n", CAUSE_NAMES[cause]);
  restartInfo.count++;
  restartInfo.cause = cause;
  ESP.rtcUserMemoryWrite(RTC_OFFSET, reinterpret_cast<uint32_t*>(&restartInfo), sizeof(restartInfo));
  delay(100);
  ESP.restart();
}

void powerCycleSensor() {
  Serial.println("Power-cycling the DHT sensor");
  digitalWrite(DHT_POWER_PIN, LOW);
  // Keep the data line low as well, otherwise it would keep supplying the sensor
  pinMode(DHT_PIN, OUTPUT);
  digitalWrite(DHT_PIN, LOW);
  delay(2000);
  digitalWrite(DHT_POWER_PIN, HIGH);
  dht.begin(); // switches the data line back to input
  delay(2500);
}

bool readSensor(float& temperature, float& humidity) {
  humidity = dht.readHumidity();
  temperature = dht.readTemperature();
  return !isnan(humidity) && !isnan(temperature);
}

bool readSensorWithRecovery(float& temperature, float& humidity) {
  if (readSensor(temperature, humidity)) {
    return true;
  }
  delay(2500); // the DHT22 needs at least 2 seconds between two readings
  if (readSensor(temperature, humidity)) {
    return true;
  }
  powerCycleSensor();
  return readSensor(temperature, humidity);
}

bool connectToWiFi() {
  if (WiFi.status() == WL_CONNECTED) {
    return true;
  }

  Serial.println("Connecting");
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  unsigned long startAttempt = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - startAttempt < 20000) {
    delay(500);
    Serial.print(".");
  }
  Serial.println("");

  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("WiFi connection failed");
    return false;
  }
  Serial.print("Connected to WiFi network with IP Address: ");
  Serial.println(WiFi.localIP());
  return true;
}

// Returns true if the server answered at all. An error status is not a connection problem.
bool postJson(const String& url, const char* payload) {
  HTTPClient http;
  http.setReuse(false);
  http.setTimeout(5000);
  if (!http.begin(client, url)) {
    Serial.println("Invalid URL");
    return false;
  }
  http.addHeader("Content-Type", "application/json");
  int responseCode = http.POST(reinterpret_cast<const uint8_t*>(payload), strlen(payload));
  Serial.printf("POST %s -> %d\n", url.c_str(), responseCode);
  http.end();
  client.stop();
  return responseCode > 0;
}

bool sendSample(float temperature, float humidity) {
  char payload[96];
  snprintf(payload, sizeof(payload), "{\"temperature\":%.2f,\"humidity\":%.2f}", temperature, humidity);
  return postJson(samplesUrl, payload);
}

bool sendDiagnostics(const char* event) {
  char payload[384];
  snprintf(payload, sizeof(payload),
    "{\"event\":\"%s\",\"uptime\":%lu,\"resetReason\":\"%s\",\"restarts\":%u,\"restartCause\":\"%s\","
    "\"sensorFailures\":%lu,\"connectionFailures\":%lu,\"rssi\":%d,\"freeHeap\":%u}",
    event, millis() / 1000, ESP.getResetReason().c_str(), (unsigned) restartInfo.count, CAUSE_NAMES[restartInfo.cause],
    totalSensorFailures, totalConnectionFailures, (int) WiFi.RSSI(), (unsigned) ESP.getFreeHeap());
  return postJson(diagnosticsUrl, payload);
}

void handleSensorResult(bool ok) {
  if (ok) {
    if (sensorFailures > 0) {
      pendingEvent = "sensor_recovered";
    }
    sensorFailures = 0;
    return;
  }
  sensorFailures++;
  totalSensorFailures++;
  pendingEvent = "sensor_failure";
  Serial.printf("Failed to read from DHT sensor (%d in a row)\n", sensorFailures);
}

void handleConnectionResult(bool ok) {
  if (ok) {
    if (connectionFailures > 0) {
      pendingEvent = "connection_recovered";
    }
    connectionFailures = 0;
    return;
  }
  connectionFailures++;
  totalConnectionFailures++;
  Serial.printf("Server not reachable (%d in a row)\n", connectionFailures);
  if (connectionFailures >= FAILURES_BEFORE_RESTART) {
    restart(CAUSE_CONNECTION);
  }
  if (connectionFailures % FAILURES_BEFORE_WIFI_RESET == 0) {
    Serial.println("Resetting the WiFi connection");
    WiFi.disconnect();
    delay(500);
  }
}

void setup() {
  Serial.begin(115200);
  Serial.println();
  loadRestartInfo();

  pinMode(DHT_POWER_PIN, OUTPUT);
  digitalWrite(DHT_POWER_PIN, HIGH);
  dht.begin();
  unsigned long sensorPowered = millis();

  diagnosticsUrl = samplesUrl;
  diagnosticsUrl.replace("/samples", "/diagnostics");

  WiFi.persistent(false); // do not wear out the flash with every WiFi.begin()
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  connectToWiFi();

  while (millis() - sensorPowered < 2500) { // the DHT22 needs time after power-up
    delay(100);
  }
}

void loop() {
  if (!firstMeasurement && millis() - lastMeasurement < MEASURE_INTERVAL) {
    delay(50);
    return;
  }
  firstMeasurement = false;
  lastMeasurement = millis();

  float temperature;
  float humidity;
  bool sensorOk = readSensorWithRecovery(temperature, humidity);
  handleSensorResult(sensorOk);

  bool connected = connectToWiFi();
  if (sensorOk) {
    connected = connected && sendSample(temperature, humidity);
    handleConnectionResult(connected);
  }

  if (pendingEvent == nullptr && millis() - lastDiagnostics >= DIAGNOSTICS_INTERVAL) {
    pendingEvent = "periodic";
  }
  if (pendingEvent != nullptr && (connected || !sensorOk)) {
    // Without a sample the diagnostics are the only sign of a working connection
    connected = connected && sendDiagnostics(pendingEvent);
    if (connected) {
      pendingEvent = nullptr;
      lastDiagnostics = millis();
    }
    if (!sensorOk) {
      handleConnectionResult(connected);
    }
  }

  if (sensorFailures >= FAILURES_BEFORE_RESTART) {
    restart(CAUSE_SENSOR);
  }
}
