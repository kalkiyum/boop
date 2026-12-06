#include "wifi_link.h"
#include <Arduino.h>
#include <Preferences.h>
#include <SHA256.h>
#include <WiFi.h>
#include <WiFiUdp.h>
#include <esp_system.h>

void handleCommand(const char *line);
void logLine(const char *message);
void logPrintf(const char *format, ...);

namespace {
constexpr uint16_t BEACON_PORT = 4023;
constexpr uint32_t HANDSHAKE_MS = 3000;
constexpr uint32_t RETRY_MS = 3000;
constexpr size_t LINE_CAP = 640;

bool configured = false; // a network is saved
bool haveKey = false;    // and a laptop pairing key
char ssid[33] = {};
char pass[65] = {};
uint8_t pairKey[32] = {};
// Optional fixed supervisor address (name or IPv4, and port) for a supervisor
// that is not on this network, e.g. an always-on machine or a server. The
// pairing key still has to match: the address alone gives no control.
char fixedHost[64] = {};
uint16_t fixedPort = 0;
uint32_t resolvedAt = 0;

WiFiUDP beacon;
bool beaconOpen = false;
IPAddress hostIp;
uint16_t hostPort = 0;
uint32_t hostSeenAt = 0;
uint32_t lastAttempt = 0;

WiFiClient client;
enum class Link { Idle, Hello, Ready } linkState = Link::Idle;
uint8_t deviceNonce[16], hostNonce[16], session[32];
uint64_t sendSeq = 0, recvSeq = 0;
uint32_t helloAt = 0, lastRx = 0;
constexpr uint32_t SILENT_MS = 10000; // the host pings every 2 s
char inLine[LINE_CAP];
size_t inLength = 0;
bool inOverflow = false;
char outLine[LINE_CAP];
size_t outLength = 0;
bool inWifiOutput = false;

int hexValue(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  return -1;
}
bool fromHex(const char *text, size_t chars, uint8_t *out) {
  if (chars % 2) return false;
  for (size_t i = 0; i < chars; i += 2) {
    const int hi = hexValue(text[i]), lo = hexValue(text[i + 1]);
    if (hi < 0 || lo < 0) return false;
    out[i / 2] = static_cast<uint8_t>(hi << 4 | lo);
  }
  return true;
}
void toHex(const uint8_t *data, size_t length, char *out) {
  static const char digits[] = "0123456789abcdef";
  for (size_t i = 0; i < length; ++i) { out[2 * i] = digits[data[i] >> 4]; out[2 * i + 1] = digits[data[i] & 15]; }
  out[2 * length] = 0;
}
// HMAC-SHA256(key, label | parts...)
void hmac(const uint8_t *key, const char *label, const uint8_t *a, size_t al, const uint8_t *b, size_t bl, uint8_t out[32]) {
  SHA256 sha;
  sha.resetHMAC(key, 32);
  sha.update(label, strlen(label));
  if (al) sha.update(a, al);
  if (bl) sha.update(b, bl);
  sha.finalizeHMAC(key, 32, out, 32);
}
bool sameBytes(const uint8_t *a, const uint8_t *b, size_t n) {
  uint8_t diff = 0;
  for (size_t i = 0; i < n; ++i) diff |= a[i] ^ b[i];
  return diff == 0;
}
// Tag over direction, sequence number and line: first 16 bytes, as hex.
void frameTag(char direction, uint64_t seq, const char *payload, size_t length, char out[33]) {
  uint8_t header[9];
  header[0] = static_cast<uint8_t>(direction);
  for (int i = 0; i < 8; ++i) header[1 + i] = static_cast<uint8_t>(seq >> (56 - 8 * i));
  uint8_t full[32];
  SHA256 sha;
  sha.resetHMAC(session, 32);
  sha.update(header, sizeof(header));
  sha.update(payload, length);
  sha.finalizeHMAC(session, 32, full, 32);
  toHex(full, 16, out);
}

void drop(const char *why) {
  const bool wasOpen = linkState != Link::Idle;
  linkState = Link::Idle; // first, so the log line below is not sent to this host
  client.stop();
  inLength = 0;
  inOverflow = false;
  outLength = 0;
  memset(session, 0, sizeof(session));
  if (wasOpen) logPrintf("BOOP_WIFI dropped %s\n", why);
}

void sendRaw(const char *text) {
  if (!client.connected()) return;
  client.print(text);
  client.print('\n');
}

void sendFrame(const char *payload, size_t length) {
  if (linkState != Link::Ready || !client.connected()) return;
  char tag[33];
  ++sendSeq;
  frameTag('D', sendSeq, payload, length, tag);
  char head[24];
  snprintf(head, sizeof(head), "F %llu ", static_cast<unsigned long long>(sendSeq));
  // One write per frame; a host that stops reading loses the link.
  char frame[LINE_CAP + 64];
  const int n = snprintf(frame, sizeof(frame), "%s%.*s %s\n", head, static_cast<int>(length), payload, tag);
  if (n <= 0 || n >= static_cast<int>(sizeof(frame)) || client.write(reinterpret_cast<const uint8_t *>(frame), n) != static_cast<size_t>(n)) drop("write_failed");
}

void handleLine(char *line) {
  if (linkState == Link::Hello) {
    // AUTH <host nonce 32 hex> <tag 64 hex>
    uint8_t tag[32], expected[32];
    if (strlen(line) != 5 + 32 + 1 + 64 || strncmp(line, "AUTH ", 5) != 0 || line[37] != ' ' ||
        !fromHex(line + 5, 32, hostNonce) || !fromHex(line + 38, 64, tag)) { drop("bad_auth"); return; }
    hmac(pairKey, "boop:wifi:host", deviceNonce, 16, hostNonce, 16, expected);
    if (!sameBytes(tag, expected, 32)) { drop("wrong_key"); return; }
    hmac(pairKey, "boop:wifi:session", deviceNonce, 16, hostNonce, 16, session);
    uint8_t proof[32];
    hmac(pairKey, "boop:wifi:device", deviceNonce, 16, hostNonce, 16, proof);
    char text[3 + 65];
    memcpy(text, "OK ", 3);
    toHex(proof, 32, text + 3);
    sendRaw(text);
    linkState = Link::Ready;
    sendSeq = recvSeq = 0;
    lastRx = millis();
    logPrintf("BOOP_WIFI linked %s\n", hostIp.toString().c_str());
    return;
  }
  // F <seq> <payload> <tag 32 hex>
  const size_t length = strlen(line);
  if (length < 2 + 1 + 1 + 33 || line[0] != 'F' || line[1] != ' ' || line[length - 33] != ' ') { drop("bad_frame"); return; }
  // Plain decimal, no sign or leading zero, ending before the tag's space.
  const char *tagSpace = line + length - 33;
  if (line[2] < '1' || line[2] > '9') { drop("bad_sequence"); return; }
  char *end = nullptr;
  const unsigned long long seq = strtoull(line + 2, &end, 10);
  if (!end || end >= tagSpace || end - (line + 2) > 20 || *end != ' ' || seq != recvSeq + 1) { drop("bad_sequence"); return; }
  char *payload = end + 1;
  const size_t payloadLength = static_cast<size_t>(tagSpace - payload); // end < tagSpace, so >= 0
  char expected[33];
  frameTag('H', seq, payload, payloadLength, expected);
  uint8_t a[16], b[16];
  if (!fromHex(line + length - 32, 32, a) || !fromHex(expected, 32, b) || !sameBytes(a, b, 16)) { drop("bad_tag"); return; }
  recvSeq = seq;
  lastRx = millis();
  payload[payloadLength] = 0;
  if (strcmp(payload, "ping") == 0) { sendFrame("BOOP_PONG", 9); return; }
  if (strncmp(payload, "wifi-", 5) == 0) { logLine("BOOP_ERROR usb_only"); return; }
  handleCommand(payload);
}

void readClient() {
  unsigned budget = 256;
  while (client.available() && budget--) {
    const int c = client.read();
    if (c < 0) break;
    if (c == '\n') {
      if (inOverflow) { drop("line_too_long"); return; }
      inLine[inLength] = 0;
      inLength = 0;
      handleLine(inLine);
      if (linkState == Link::Idle) return;
    } else if (inLength < LINE_CAP - 1 && c >= 32 && c <= 126) inLine[inLength++] = static_cast<char>(c);
    else inOverflow = true;
  }
}

void listenBeacon() {
  if (!beaconOpen) beaconOpen = beacon.begin(BEACON_PORT);
  if (!beaconOpen) return;
  int size;
  while ((size = beacon.parsePacket()) > 0) {
    // BOOP_HOST <port> <host IPv4> <HMAC(key, "boop:wifi:beacon" | "<port> <ip>")[0..16]>.
    // Signed and bound to the sender's address: a copy sent from elsewhere is ignored.
    char text[96] = {};
    beacon.read(text, sizeof(text) - 1);
    unsigned port = 0;
    char ip[16] = {}, tagHex[33] = {};
    if (sscanf(text, "BOOP_HOST %5u %15s %32s", &port, ip, tagHex) != 3 || port == 0 || port > 65535 || strlen(tagHex) != 32) continue;
    if (strcmp(ip, beacon.remoteIP().toString().c_str()) != 0) continue;
    char signedPart[24];
    const int n = snprintf(signedPart, sizeof(signedPart), "%u %s", port, ip);
    uint8_t full[32], tag[16];
    hmac(pairKey, "boop:wifi:beacon", reinterpret_cast<const uint8_t *>(signedPart), n, nullptr, 0, full);
    if (!fromHex(tagHex, 32, tag) || !sameBytes(tag, full, 16)) continue;
    hostIp = beacon.remoteIP();
    hostPort = static_cast<uint16_t>(port);
    hostSeenAt = millis();
  }
}

void loadSettings() {
  Preferences prefs;
  configured = haveKey = false;
  memset(pass, 0, sizeof(pass));
  if (!prefs.begin("boop-wifi", true)) return;
  configured = prefs.getString("ssid", ssid, sizeof(ssid)) > 0;
  haveKey = prefs.getBytesLength("key") == 32 && prefs.getBytes("key", pairKey, 32) == 32;
  if (prefs.isKey("pass")) prefs.getString("pass", pass, sizeof(pass));
  fixedHost[0] = 0;
  if (prefs.isKey("host")) prefs.getString("host", fixedHost, sizeof(fixedHost));
  fixedPort = prefs.getUShort("port", 0);
  if (!fixedPort) fixedHost[0] = 0;
  resolvedAt = 0;
  prefs.end();
}
}  // namespace

void wifiBegin() {
  loadSettings();
  if (!configured) { logLine("BOOP_WIFI off (set over USB, or from the device's setup hotspot)"); return; }
  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);
  WiFi.setAutoReconnect(true);
  WiFi.begin(ssid, pass);
  logPrintf("BOOP_WIFI joining %s\n", ssid);
}

void wifiLoop(bool mayConnect) {
  if (!configured) return;
  if (WiFi.status() != WL_CONNECTED) {
    if (linkState != Link::Idle) drop("wifi_lost");
    beaconOpen = false;
    return;
  }
  if (!haveKey) return; // online for the chain watch, but no laptop is paired
  if (!fixedHost[0]) listenBeacon();
  if (linkState == Link::Idle) {
    // Connecting can block briefly: never while the owner is deciding.
    if (!mayConnect || millis() - lastAttempt < RETRY_MS) return;
    if (fixedHost[0]) {
      // A fixed address: resolve it now and then, then connect without a beacon.
      if (!resolvedAt || millis() - resolvedAt > 60000) {
        lastAttempt = millis();
        IPAddress ip;
        if (!WiFi.hostByName(fixedHost, ip) || ip == IPAddress(0, 0, 0, 0)) return;
        hostIp = ip;
        hostPort = fixedPort;
        resolvedAt = millis();
      }
      hostSeenAt = millis();
    }
    if (!hostPort || millis() - hostSeenAt > 10000) return;
    lastAttempt = millis();
    if (!client.connect(hostIp, hostPort, 400)) return;
    client.setNoDelay(true);
    client.setTimeout(1);
    esp_fill_random(deviceNonce, sizeof(deviceNonce));
    char text[12 + 33];
    memcpy(text, "BOOP_HELLO ", 11);
    toHex(deviceNonce, 16, text + 11);
    sendRaw(text);
    linkState = Link::Hello;
    helloAt = millis();
    return;
  }
  if (!client.connected()) { drop("closed"); return; }
  if (linkState == Link::Hello && millis() - helloAt > HANDSHAKE_MS) { drop("handshake_timeout"); return; }
  if (linkState == Link::Ready && millis() - lastRx > SILENT_MS) { drop("host_silent"); return; }
  readClient();
}

void wifiOutput(const char *text) {
  if (linkState != Link::Ready || inWifiOutput) return;
  inWifiOutput = true;
  for (const char *p = text; *p; ++p) {
    if (*p == '\n') { sendFrame(outLine, outLength); outLength = 0; }
    else if (outLength < LINE_CAP - 64) outLine[outLength++] = *p;
  }
  inWifiOutput = false;
}

bool wifiUsbCommand(const char *line) {
  if (strncmp(line, "wifi-", 5) != 0) return false;
  if (strcmp(line, "wifi-status") == 0) {
    logPrintf("BOOP_WIFI state=%s ssid=%s host=%s fixed=%s:%u\n", wifiState(), configured ? ssid : "-",
              hostPort ? hostIp.toString().c_str() : "-", fixedHost[0] ? fixedHost : "-", static_cast<unsigned>(fixedPort));
    return true;
  }
  if (strcmp(line, "wifi-clear") == 0) {
    drop("cleared");
    Preferences prefs;
    if (prefs.begin("boop-wifi", false)) { prefs.clear(); prefs.end(); }
    WiFi.disconnect(true);
    memset(pass, 0, sizeof(pass));
    memset(pairKey, 0, sizeof(pairKey));
    configured = haveKey = false;
    logLine("BOOP_WIFI cleared");
    return true;
  }
  // wifi-host <name or IPv4> <port> | wifi-host -: a fixed supervisor address
  // instead of the beacon on this network.
  if (strncmp(line, "wifi-host ", 10) == 0) {
    const char *name = line + 10;
    Preferences prefs;
    if (!prefs.begin("boop-wifi", false)) { logLine("BOOP_ERROR wifi_store"); return true; }
    if (strcmp(name, "-") == 0) {
      prefs.remove("host");
      prefs.remove("port");
    } else {
      const char *space = strchr(name, ' ');
      const size_t length = space ? static_cast<size_t>(space - name) : 0;
      char *end = nullptr;
      const unsigned long port = space ? strtoul(space + 1, &end, 10) : 0;
      bool valid = length >= 1 && length < sizeof(fixedHost) && port >= 1 && port <= 65535 && end && *end == 0;
      for (size_t i = 0; valid && i < length; ++i) valid = isalnum(static_cast<unsigned char>(name[i])) || name[i] == '.' || name[i] == '-';
      if (!valid) { prefs.end(); logLine("BOOP_ERROR invalid_wifi"); return true; }
      char host[64] = {};
      memcpy(host, name, length);
      prefs.putString("host", host);
      prefs.putUShort("port", static_cast<uint16_t>(port));
    }
    prefs.end();
    drop("reconfigured");
    hostPort = 0;
    loadSettings();
    logPrintf("BOOP_WIFI saved host %s:%u\n", fixedHost[0] ? fixedHost : "beacon", static_cast<unsigned>(fixedPort));
    return true;
  }
  // wifi-key <pairing key 64 hex>: pair a laptop, keeping the saved network.
  if (strncmp(line, "wifi-key ", 9) == 0) {
    uint8_t key[32];
    if (strlen(line + 9) != 64 || !fromHex(line + 9, 64, key)) { logLine("BOOP_ERROR invalid_wifi"); return true; }
    Preferences prefs;
    const bool stored = prefs.begin("boop-wifi", false) && prefs.putBytes("key", key, 32) == 32;
    prefs.end();
    memset(key, 0, sizeof(key));
    if (!stored) { logLine("BOOP_ERROR wifi_store"); return true; }
    drop("reconfigured");
    loadSettings();
    logLine("BOOP_WIFI saved key");
    return true;
  }
  // wifi-set <ssid hex> <password hex, or -> <pairing key 64 hex>
  if (strncmp(line, "wifi-set ", 9) == 0) {
    const char *a = line + 9, *b = strchr(a, ' ');
    const char *c = b ? strchr(b + 1, ' ') : nullptr;
    char newSsid[33] = {}, newPass[65] = {};
    uint8_t key[32];
    const size_t al = b ? b - a : 0, bl = c ? c - b - 1 : 0, cl = c ? strlen(c + 1) : 0;
    const bool open = bl == 1 && b[1] == '-';
    if (!b || !c || al < 2 || al > 64 || (!open && (bl < 16 || bl > 126)) || cl != 64 ||
        !fromHex(a, al, reinterpret_cast<uint8_t *>(newSsid)) || (!open && !fromHex(b + 1, bl, reinterpret_cast<uint8_t *>(newPass))) ||
        !fromHex(c + 1, 64, key)) { logLine("BOOP_ERROR invalid_wifi"); return true; }
    Preferences prefs;
    const bool stored = prefs.begin("boop-wifi", false) && prefs.putString("ssid", newSsid) > 0 &&
                        (open ? prefs.remove("pass") || true : prefs.putString("pass", newPass) > 0) && prefs.putBytes("key", key, 32) == 32;
    prefs.end();
    memset(newPass, 0, sizeof(newPass));
    memset(key, 0, sizeof(key));
    if (!stored) { logLine("BOOP_ERROR wifi_store"); return true; }
    drop("reconfigured");
    WiFi.disconnect(true);
    wifiBegin();
    logLine("BOOP_WIFI saved");
    return true;
  }
  logLine("BOOP_ERROR unknown_command");
  return true;
}

const char *wifiState() {
  if (!configured) return "off";
  if (WiFi.status() != WL_CONNECTED) return "joining";
  if (!haveKey) return "online";
  if (linkState == Link::Ready) return "linked";
  return "waiting";
}

bool wifiHasNetwork() { return configured; }
const char *wifiSsid() { return configured ? ssid : ""; }

bool wifiSaveNetwork(const char *newSsid, const char *newPass) {
  // From the board's setup hotspot, after a hold on the board. The laptop
  // pairing key, if any, is kept.
  const size_t sl = strlen(newSsid), pl = strlen(newPass);
  if (sl < 1 || sl > 32 || (pl && (pl < 8 || pl > 63))) return false;
  Preferences prefs;
  const bool stored = prefs.begin("boop-wifi", false) && prefs.putString("ssid", newSsid) > 0 &&
                      (pl ? prefs.putString("pass", newPass) > 0 : (prefs.remove("pass"), true));
  prefs.end();
  if (!stored) return false;
  drop("reconfigured");
  WiFi.disconnect(true);
  wifiBegin();
  logPrintf("BOOP_WIFI saved from setup page; joining %s\n", ssid);
  return true;
}
