#include "chain_watch.h"
#include "chain_roots.h"
#include <Arduino.h>
#include <ArduinoJson.h>
#include <HTTPClient.h>
#include <Preferences.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>

namespace {
constexpr const char *HOST = "wallet-proxy.testnet.concordium.com";
constexpr uint32_t POLL_MS = 12000;
constexpr uint32_t PAGE = 8; // transactions per request while catching up

struct List {
  char owner[CHAIN_ADDRESS];
  char wallets[CHAIN_WALLETS][CHAIN_ADDRESS];
  size_t count;
  uint32_t version;
};

SemaphoreHandle_t lock;
QueueHandle_t events;
List wanted = {};
volatile bool haveList = false;
enum class State : uint8_t { Off, Reading, Ok, Error };
volatile State state = State::Off;
portMUX_TYPE clockMux = portMUX_INITIALIZER_UNLOCKED;
uint64_t clockBase = 0;
uint32_t clockAt = 0;

// Task-owned.
List seen = {};
uint64_t lastId[CHAIN_WALLETS] = {};
bool caughtUp[CHAIN_WALLETS] = {};
bool ownerRead = false;

bool validAddress(const char *text) {
  const size_t n = strlen(text);
  if (n < 40 || n >= CHAIN_ADDRESS) return false;
  for (size_t i = 0; i < n; ++i) if (!isalnum(static_cast<unsigned char>(text[i]))) return false;
  return true;
}

void copyText(char *out, size_t size, const char *text) {
  snprintf(out, size, "%s", text ? text : "");
}

// "Sat, 05 Dec 2026 10:00:00 GMT"
void readDate(const String &header) {
  static const char *months = "JanFebMarAprMayJunJulAugSepOctNovDec";
  char mon[4] = {};
  int d, y, h, m, s;
  if (sscanf(header.c_str(), "%*3s, %d %3s %d %d:%d:%d", &d, mon, &y, &h, &m, &s) != 6) return;
  const char *at = strstr(months, mon);
  if (!at || y < 2024 || y > 2100) return;
  int month = static_cast<int>(at - months) / 3 + 1;
  // days from civil (Howard Hinnant)
  y -= month <= 2;
  const int era = y / 400, yoe = y - era * 400;
  const int doy = (153 * (month + (month > 2 ? -3 : 9)) + 2) / 5 + d - 1;
  const int doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
  const int64_t days = static_cast<int64_t>(era) * 146097 + doe - 719468;
  portENTER_CRITICAL(&clockMux);
  clockBase = static_cast<uint64_t>(days) * 86400 + h * 3600 + m * 60 + s;
  clockAt = millis();
  portEXIT_CRITICAL(&clockMux);
}

bool fetch(const String &path, JsonDocument &doc, const JsonDocument &filter) {
  WiFiClientSecure tls;
  tls.setCACert(CHAIN_ROOT_CAS);
  HTTPClient http;
  http.useHTTP10(true); // no chunked encoding: the body streams straight into the parser
  http.setConnectTimeout(6000);
  http.setTimeout(8000);
  const char *keys[] = {"Date"};
  http.collectHeaders(keys, 1);
  if (!http.begin(tls, HOST, 443, path, true)) return false;
  const int code = http.GET();
  if (code != 200) { http.end(); return false; }
  readDate(http.header("Date"));
  const DeserializationError error = deserializeJson(doc, http.getStream(), DeserializationOption::Filter(filter),
                                                     DeserializationOption::NestingLimit(6));
  http.end();
  return !error;
}

void loadIds() {
  Preferences prefs;
  if (!prefs.begin("boop-watch", true)) return;
  for (size_t i = 0; i < seen.count; ++i) {
    char key[4] = {'a', static_cast<char>('0' + i), 0};
    char stored[CHAIN_ADDRESS] = {};
    prefs.getString(key, stored, sizeof(stored));
    key[0] = 'l';
    lastId[i] = strcmp(stored, seen.wallets[i]) == 0 ? prefs.getULong64(key, 0) : 0;
    caughtUp[i] = lastId[i] == 0; // a fresh baseline has nothing to catch up on
  }
  prefs.end();
}

void saveId(size_t i) {
  Preferences prefs;
  if (!prefs.begin("boop-watch", false)) return;
  char key[4] = {'a', static_cast<char>('0' + i), 0};
  prefs.putString(key, seen.wallets[i]);
  key[0] = 'l';
  prefs.putULong64(key, lastId[i]);
  prefs.end();
}

bool pollOwner() {
  if (!seen.owner[0]) return true;
  JsonDocument filter;
  filter["nonce"] = true;
  JsonDocument doc;
  if (!fetch(String("/v0/accNonce/") + seen.owner, doc, filter) || !doc["nonce"].is<uint64_t>()) return false;
  ChainEvent event = {};
  event.kind = ChainEvent::OwnerNonce;
  event.nonce = doc["nonce"].as<uint64_t>();
  event.catchUp = !ownerRead;
  copyText(event.account, sizeof(event.account), seen.owner);
  ownerRead = true;
  return xQueueSend(events, &event, pdMS_TO_TICKS(500)) == pdTRUE;
}

bool pollWallet(size_t i) {
  JsonDocument filter;
  JsonObject t = filter["transactions"].add<JsonObject>();
  t["id"] = true;
  t["blockTime"] = true;
  t["transactionHash"] = true;
  JsonObject d = t["details"].to<JsonObject>();
  for (const char *key : {"type", "outcome", "transferAmount", "transferSource", "transferDestination"}) d[key] = true;
  const bool baseline = lastId[i] == 0;
  String path = String("/v1/accTransactions/") + seen.wallets[i];
  path += baseline ? "?limit=1&order=descending" : String("?order=ascending&limit=") + PAGE + "&from=" + String(lastId[i]);
  JsonDocument doc;
  if (!fetch(path, doc, filter)) return false;
  JsonArray list = doc["transactions"].as<JsonArray>();
  if (list.isNull()) return false;
  const uint64_t before = lastId[i];
  if (baseline) {
    // Start from the newest transaction; 1 marks a wallet with none yet.
    lastId[i] = list.size() ? list[0]["id"].as<uint64_t>() : 1;
  } else {
    for (JsonObject tx : list) {
      const uint64_t id = tx["id"].as<uint64_t>();
      if (id <= lastId[i]) continue;
      ChainEvent event = {};
      event.kind = ChainEvent::Tx;
      event.catchUp = !caughtUp[i];
      event.id = id;
      event.time = static_cast<uint64_t>(tx["blockTime"].as<double>());
      JsonObject details = tx["details"];
      event.success = strcmp(details["outcome"] | "", "success") == 0;
      event.amount = strtoull(details["transferAmount"] | "0", nullptr, 10);
      copyText(event.account, sizeof(event.account), seen.wallets[i]);
      copyText(event.type, sizeof(event.type), details["type"] | "?");
      copyText(event.from, sizeof(event.from), details["transferSource"] | "");
      copyText(event.to, sizeof(event.to), details["transferDestination"] | "");
      copyText(event.hash, sizeof(event.hash), tx["transactionHash"] | "");
      if (xQueueSend(events, &event, pdMS_TO_TICKS(500)) != pdTRUE) break; // retried next round
      lastId[i] = id;
    }
    // A full page means more are waiting: still catching up.
    if (list.size() < PAGE) caughtUp[i] = true;
  }
  if (lastId[i] != before) saveId(i);
  return true;
}

void task(void *) {
  for (;;) {
    if (!haveList || WiFi.status() != WL_CONNECTED) {
      state = State::Off;
      vTaskDelay(pdMS_TO_TICKS(1000));
      continue;
    }
    xSemaphoreTake(lock, portMAX_DELAY);
    const bool changed = wanted.version != seen.version;
    List next = wanted;
    xSemaphoreGive(lock);
    if (changed) {
      seen = next;
      loadIds();
    }
    if (state == State::Off) state = State::Reading;
    bool ok = pollOwner();
    bool all = true;
    for (size_t i = 0; i < seen.count; ++i) {
      if (!pollWallet(i)) { ok = false; all = false; }
      else if (!caughtUp[i]) all = false;
    }
    if (ok) {
      static bool reported = false;
      if (all && !reported) {
        ChainEvent event = {};
        event.kind = ChainEvent::RoundDone;
        if (xQueueSend(events, &event, pdMS_TO_TICKS(500)) == pdTRUE) reported = true;
      }
    }
    state = ok ? State::Ok : State::Error;
    vTaskDelay(pdMS_TO_TICKS(POLL_MS));
  }
}
}  // namespace

void chainWatchBegin() {
  lock = xSemaphoreCreateMutex();
  events = xQueueCreate(16, sizeof(ChainEvent));
  // Core 0, away from the loop that reads the button and runs the host link.
  xTaskCreatePinnedToCore(task, "chain", 16384, nullptr, 1, nullptr, 0);
}

void chainWatchSet(const char *owner, const char wallets[][CHAIN_ADDRESS], size_t count) {
  if (!lock) return;
  List next = {};
  if (validAddress(owner)) copyText(next.owner, sizeof(next.owner), owner);
  for (size_t i = 0; i < count && next.count < CHAIN_WALLETS; ++i)
    if (validAddress(wallets[i])) copyText(next.wallets[next.count++], CHAIN_ADDRESS, wallets[i]);
  xSemaphoreTake(lock, portMAX_DELAY);
  const bool same = !strcmp(next.owner, wanted.owner) && next.count == wanted.count &&
                    !memcmp(next.wallets, wanted.wallets, sizeof(next.wallets));
  if (!same) {
    next.version = wanted.version + 1;
    wanted = next;
  }
  xSemaphoreGive(lock);
  haveList = true;
}

bool chainWatchNext(ChainEvent &out) {
  return events && xQueueReceive(events, &out, 0) == pdTRUE;
}

const char *chainWatchState() {
  switch (state) {
    case State::Reading: return "reading";
    case State::Ok: return "ok";
    case State::Error: return "error";
    default: return "off";
  }
}

uint64_t chainWatchClock() {
  portENTER_CRITICAL(&clockMux);
  const uint64_t base = clockBase;
  const uint32_t at = clockAt;
  portEXIT_CRITICAL(&clockMux);
  return base ? base + (millis() - at) / 1000 : 0;
}
