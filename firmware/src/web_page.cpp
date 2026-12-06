#include "web_page.h"
#include "wifi_link.h"
#include "web_assets.h"
#include "web_font.h"
#include <DNSServer.h>
#include <ESPmDNS.h>
#include <WebServer.h>
#include <WiFi.h>
#include <esp_system.h>

void logLine(const char *message);
void logPrintf(const char *format, ...);

namespace {
WebServer server(80);
DNSServer dns;
bool started = false;
bool setupMode = false;
bool mdnsStarted = false;
bool stopRequested = false;
uint32_t stopRequestedAt = 0;
char apSsid[24] = {};
char apPass[13] = {};
uint32_t setupStartedAt = 0;
constexpr uint32_t SETUP_MS = 10 * 60 * 1000; // then back to the saved network, if any
String scanList = "[]";
String scanned[20];
int scannedCount = 0;

// The proposal waiting for a hold on the board.
enum class Proposal : uint8_t { None, New, Waiting, Saved, Declined } proposal = Proposal::None;
char proposedSsid[33] = {};
char proposedPass[64] = {};
char proposalCode[5] = {}; // shown on the page and on the OLED: hold only if they match
bool proposedScanned = false;
uint32_t savedAt = 0;
bool setupRequested = false; // from the status page while wired; opened after the reply is sent

const char SETUP_PAGE[] PROGMEM = R"HTML(<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Boop setup</title><meta name="theme-color" content="#f7f5f0"><link rel="stylesheet" href="/style.css"></head><body>
<header class="bar"><div class="wrap bar-in"><span class="brand">)HTML" BOOP_LOGO_SVG R"HTML(boop<small>setup</small></span></div></header>
<main class="wrap stack" style="max-width:560px"><div><h1 style="font-size:26px">Connect Boop to your Wi-Fi</h1><p class="sub">The device joins this network to watch the chain and serve its page. Nothing changes until you hold the button on the device.</p></div>
<div class="card"><form id="f"><div class="field"><label for="ssid">Network</label><input name="ssid" id="ssid" list="nets" maxlength="32" required autocomplete="off"><datalist id="nets"></datalist></div>
<div class="field"><label for="pass">Password</label><input name="pass" id="pass" type="password" maxlength="63" autocomplete="off"><div class="help">Leave empty for an open network.</div></div><button class="pri" style="width:100%">Send to the device</button></form>
<p id="msg" class="note" aria-live="polite"></p></div>
<div class="card" id="keep" hidden><h2>Keep the current network</h2><p class="sub" style="margin:6px 0 14px">Close this hotspot and send the device back to the Wi-Fi it already knows. A tap on the device's button does the same.</p><button class="ghost" id="stop" style="width:100%">Stop setup</button></div></main><script>
const $=id=>document.getElementById(id);
fetch('/setup-status',{cache:'no-store'}).then(r=>r.text()).then(t=>{if(t.includes('saved-network'))$('keep').hidden=false}).catch(()=>{});
$('stop').onclick=async()=>{$('stop').disabled=true;try{const r=await fetch('/wifi-setup/stop',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});const t=await r.text();
  $('msg').textContent=r.ok?'Stopped. The device is going back to your Wi-Fi and this hotspot closes. Reconnect this phone to your Wi-Fi and open http://boop.local':t;if(!r.ok)$('stop').disabled=false}catch(e){$('msg').textContent='The device did not answer.';$('stop').disabled=false}};
fetch('/scan').then(r=>r.json()).then(list=>{for(const n of list){const o=document.createElement('option');o.value=n;$('nets').append(o)}}).catch(()=>{});
$('f').onsubmit=async e=>{e.preventDefault();const p=$('pass').value;if(p&&p.length<8){$('msg').textContent='A Wi-Fi password has at least 8 characters.';return}
  const r=await fetch('/wifi',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({ssid:$('ssid').value,pass:p})});
  const t=await r.text();$('msg').textContent=r.ok?'Code '+t+'. Check the device shows code '+t+' and your network name, then hold the button for 1.5 seconds. If the code differs, tap: someone else sent it.':t;if(r.ok)poll()};
async function poll(){try{const s=await (await fetch('/setup-status',{cache:'no-store'})).text();
  if(s.startsWith('saved')){$('msg').textContent='Saved. The device is joining your Wi-Fi and this hotspot closes. Reconnect this phone to your Wi-Fi and open http://boop.local';return}
  if(s.startsWith('declined')){$('msg').textContent='Not saved: the device said no or timed out.';return}}catch(e){}setTimeout(poll,1000)}
</script></body></html>)HTML";

// Only names this board answers to: a page on another site that points its
// own domain at the board (DNS rebinding) is refused.
bool hostOk() {
  String host = server.hostHeader();
  const int colon = host.indexOf(':');
  if (colon >= 0) host = host.substring(0, colon);
  host.toLowerCase();
  if (host == "boop.local" || host == "192.168.4.1") return true;
  return WiFi.status() == WL_CONNECTED && host == WiFi.localIP().toString();
}

bool refuseForeign() {
  if (hostOk()) return false;
  if (setupMode) { server.sendHeader("Location", "http://192.168.4.1/"); server.send(302, "text/plain", ""); }
  else server.send(400, "text/plain", "Use http://boop.local");
  return true;
}

// Changes from the status page: a JSON body (a page on another site cannot
// send one without a CORS preflight, which this server never grants) and, when
// the browser names one, an Origin that is this board.
bool refusePost() {
  String type = server.header("Content-Type");
  type.toLowerCase();
  String origin = server.header("Origin");
  origin.toLowerCase();
  String host = server.hostHeader();
  host.toLowerCase();
  const bool json = type.startsWith("application/json");
  const bool sameOrigin = origin.length() == 0 || origin == "http://" + host;
  if (json && sameOrigin) return false;
  server.send(403, "application/json", "{\"error\":\"Refused: changes come only from this device's own page\"}");
  return true;
}

void send(const char *type, const char *body) {
  server.sendHeader("Cache-Control", "no-store");
  server.sendHeader("X-Content-Type-Options", "nosniff");
  server.send_P(200, type, body);
}

void scan() {
  WiFi.mode(WIFI_STA);
  const int found = WiFi.scanNetworks();
  String out = "[";
  int listed = 0;
  scannedCount = 0;
  for (int i = 0; i < found && listed < 20; ++i) {
    const String name = WiFi.SSID(i);
    if (!name.length() || name.length() > 32) continue;
    bool plain = true;
    for (char c : name) plain &= c >= 32 && c <= 126 && c != '"' && c != '\\';
    if (!plain || out.indexOf("\"" + name + "\"") >= 0) continue;
    out += listed++ ? ",\"" : "\"";
    out += name + "\"";
    scanned[scannedCount++] = name;
  }
  scanList = out + "]";
  WiFi.scanDelete();
}

void routes() {
  server.on("/style.css", HTTP_GET, [] { if (!refuseForeign()) send("text/css", STYLE); });
  server.on("/poppins.woff2", HTTP_GET, [] {
    if (refuseForeign()) return;
    server.sendHeader("Cache-Control", "public, max-age=31536000, immutable");
    server.send_P(200, "font/woff2", reinterpret_cast<const char *>(POPPINS_WOFF2), POPPINS_WOFF2_SIZE);
  });
  server.on("/", HTTP_GET, [] { if (!refuseForeign()) send("text/html", setupMode ? SETUP_PAGE : STATUS_PAGE); });
  server.on("/status.json", HTTP_GET, [] {
    if (refuseForeign()) return;
    String out;
    webStatusJson(out);
    server.sendHeader("Cache-Control", "no-store");
    server.send(200, "application/json", out);
  });
  server.on("/scan", HTTP_GET, [] {
    if (refuseForeign()) return;
    if (!setupMode) { server.send(404, "text/plain", "Not found"); return; }
    server.send(200, "application/json", scanList);
  });
  server.on("/setup-status", HTTP_GET, [] {
    if (refuseForeign()) return;
    const char *text = proposal == Proposal::Saved ? "saved" : proposal == Proposal::Declined ? "declined" :
                       proposal == Proposal::None ? "idle" : "waiting";
    server.sendHeader("Cache-Control", "no-store");
    // "idle saved": a network is saved, so setup can be stopped to go back to it.
    String reply = text;
    if (wifiHasNetwork()) reply += " saved-network";
    server.send(200, "text/plain", reply);
  });
  server.on("/wifi", HTTP_POST, [] {
    // Only on the setup hotspot, whose password is shown on the board's screen.
    if (refuseForeign()) return;
    if (!setupMode) { server.send(404, "text/plain", "Not found"); return; }
    if (proposal == Proposal::New || proposal == Proposal::Waiting) { server.send(409, "text/plain", "The device is already asking about a network."); return; }
    const String ssid = server.arg("ssid"), pass = server.arg("pass");
    bool plain = ssid.length() >= 1 && ssid.length() <= 32 && (pass.length() == 0 || (pass.length() >= 8 && pass.length() <= 63));
    for (char c : ssid) plain &= c >= 32 && c <= 126;
    for (char c : pass) plain &= c >= 32 && c <= 126;
    if (!plain) { server.send(400, "text/plain", "Network name up to 32 characters; password empty or 8 to 63 characters."); return; }
    snprintf(proposedSsid, sizeof(proposedSsid), "%s", ssid.c_str());
    snprintf(proposedPass, sizeof(proposedPass), "%s", pass.c_str());
    proposedScanned = false;
    for (int i = 0; i < scannedCount; ++i) proposedScanned |= scanned[i] == ssid; // exact names only
    snprintf(proposalCode, sizeof(proposalCode), "%04lu", static_cast<unsigned long>(esp_random() % 10000UL));
    proposal = Proposal::New;
    server.send(200, "text/plain", proposalCode);
  });
  server.on("/bundle.json", HTTP_GET, [] {
    if (refuseForeign()) return;
    String out;
    server.sendHeader("Cache-Control", "no-store");
    if (!webBundleJson(out, false)) { server.send(404, "application/json", "{\"error\":\"No bundle published by this device\"}"); return; }
    server.sendHeader("Access-Control-Allow-Origin", "*"); // public data
    server.send(200, "application/json", out);
  });
  server.on("/renew", HTTP_POST, [] {
    if (refuseForeign() || refusePost()) return;
    String reply;
    const bool ok = webRenew(server.arg("plain"), reply);
    server.send(ok ? 200 : 409, "application/json", reply);
  });
  server.on("/publish", HTTP_POST, [] {
    if (refuseForeign() || refusePost()) return;
    String reply;
    const bool ok = webRetryPublish(reply);
    server.send(ok ? 200 : 409, "application/json", reply);
  });
  server.on("/vault", HTTP_POST, [] {
    if (refuseForeign() || refusePost()) return;
    String reply;
    const bool ok = webVaultRequest(server.arg("plain"), reply);
    server.sendHeader("Cache-Control", "no-store");
    server.send(ok ? 200 : 409, "application/json", reply);
  });
  server.on("/keys/import", HTTP_POST, [] {
    if (refuseForeign() || refusePost()) return;
    String reply;
    const bool ok = webKeyImport(server.arg("plain"), reply);
    server.sendHeader("Cache-Control", "no-store");
    server.send(ok ? 200 : 409, "application/json", reply);
  });
  server.on("/keys/request", HTTP_POST, [] {
    if (refuseForeign() || refusePost()) return;
    String reply;
    const bool ok = webKeyRequest(server.arg("plain"), reply);
    server.sendHeader("Cache-Control", "no-store");
    server.send(ok ? 200 : 409, "application/json", reply);
  });
  server.on("/keys/take", HTTP_POST, [] {
    if (refuseForeign() || refusePost()) return;
    String reply;
    const bool ok = webKeyTake(server.arg("plain"), reply);
    server.sendHeader("Cache-Control", "no-store");
    server.send(ok ? 200 : 409, "application/json", reply);
  });
  server.on("/wifi-setup/stop", HTTP_POST, [] {
    // Closing the hotspot only takes the board back to its saved network; the
    // sender is on the hotspot (password on the board) or the board is wired.
    if (refuseForeign()) return;
    if (!webCanStopSetup()) { server.send(409, "text/plain", "Nothing to stop: the device is not in Wi-Fi setup, has no saved network, or is asking about a network."); return; }
    stopRequestedAt = millis();
    stopRequested = true;
    server.send(200, "text/plain", "ok");
  });
  server.on("/wifi-setup", HTTP_POST, [] {
    if (refuseForeign() || refusePost()) return;
    if (!usbWired()) { server.send(409, "application/json", "{\"error\":\"Read-only: the device is not wired to a computer\"}"); return; }
    setupRequested = true;
    server.send(200, "application/json", "{\"ok\":true}");
  });
  server.onNotFound([] {
    // On the hotspot every address leads to the setup page, so phones open it.
    if (setupMode) {
      server.sendHeader("Location", "http://192.168.4.1/");
      server.send(302, "text/plain", "");
      return;
    }
    server.send(404, "text/plain", "Not found");
  });
}

void stopSetup() {
  stopRequested = false;
  dns.stop();
  WiFi.softAPdisconnect(true);
  setupMode = false;
  memset(apPass, 0, sizeof(apPass));
}
}  // namespace

void webBegin(bool startInSetup) {
  // The network stack must be up before the server opens its socket.
  if (startInSetup) webStartSetup();
  else if (WiFi.getMode() == WIFI_OFF) WiFi.mode(WIFI_STA);
  if (!started) {
    routes();
    const char *headers[] = {"Origin", "Content-Type"};
    server.collectHeaders(headers, 2);
    server.begin();
    started = true;
  }
}

void webStartSetup() {
  if (setupMode) return;
  scan();
  uint8_t mac[6];
  WiFi.macAddress(mac);
  snprintf(apSsid, sizeof(apSsid), "Boop-Setup-%02X%02X", mac[4], mac[5]);
  // 12 characters from a 32-letter alphabet without look-alikes: 60 bits.
  static const char letters[] = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  for (size_t i = 0; i < 12; ++i) apPass[i] = letters[esp_random() & 31];
  apPass[12] = 0;
  if (mdnsStarted) { MDNS.end(); mdnsStarted = false; } // restarted once back on Wi-Fi
  WiFi.disconnect(true);
  WiFi.mode(WIFI_AP);
  WiFi.softAPConfig(IPAddress(192, 168, 4, 1), IPAddress(192, 168, 4, 1), IPAddress(255, 255, 255, 0));
  if (!WiFi.softAP(apSsid, apPass)) { logLine("BOOP_WEB setup_hotspot_failed"); return; }
  dns.setErrorReplyCode(DNSReplyCode::NoError);
  dns.start(53, "*", IPAddress(192, 168, 4, 1));
  setupMode = true;
  setupStartedAt = millis();
  proposal = Proposal::None;
  // The password is only on the screen.
  logPrintf("BOOP_WEB setup hotspot %s at http://192.168.4.1 (password on the device's screen)\n", apSsid);
}

void webLoop() {
  if (!started) return;
  if (setupMode) dns.processNextRequest();
  server.handleClient();
  if (setupRequested) { setupRequested = false; webStartSetup(); }
  if (stopRequested && millis() - stopRequestedAt > 1000) webStopSetup(); // let the page get its answer first
  if (setupMode && proposal == Proposal::Saved && millis() - savedAt > 5000) {
    // Leave the hotspot up long enough for the page to show the result.
    stopSetup();
    const bool ok = wifiSaveNetwork(proposedSsid, proposedPass);
    memset(proposedPass, 0, sizeof(proposedPass));
    if (!ok) logLine("BOOP_WEB wifi_store_failed");
  } else if (setupMode && proposal != Proposal::New && proposal != Proposal::Waiting && millis() - setupStartedAt > SETUP_MS) {
    // The hotspot does not stay open: restart, or hold the button at power-on, to reopen it.
    stopSetup();
    if (wifiHasNetwork()) wifiBegin();
    logLine(wifiHasNetwork() ? "BOOP_WEB setup timed out; back to the saved network" : "BOOP_WEB setup timed out; hotspot closed");
  }
  if (!setupMode && !mdnsStarted && WiFi.status() == WL_CONNECTED) {
    if (MDNS.begin("boop")) {
      MDNS.addService("http", "tcp", 80);
      mdnsStarted = true;
      logPrintf("BOOP_WEB status page at http://boop.local and http://%s\n", WiFi.localIP().toString().c_str());
    }
  }
}

bool webSetupMode() { return setupMode; }

bool webCanStopSetup() {
  return setupMode && wifiHasNetwork() && proposal != Proposal::New && proposal != Proposal::Waiting && proposal != Proposal::Saved;
}

bool webStopSetup() {
  if (!webCanStopSetup()) return false;
  stopSetup();
  wifiBegin();
  logLine("BOOP_WEB setup stopped; back to the saved network");
  return true;
}
const char *webSetupSsid() { return apSsid; }
const char *webSetupPassword() { return apPass; }

bool webTakeProposal(char ssid[33], char code[5], bool &scanned) {
  if (proposal != Proposal::New) return false;
  proposal = Proposal::Waiting;
  memcpy(ssid, proposedSsid, 33);
  memcpy(code, proposalCode, 5);
  scanned = proposedScanned;
  return true;
}

void webProposalResult(bool accepted) {
  if (proposal != Proposal::Waiting) return;
  if (accepted) { proposal = Proposal::Saved; savedAt = millis(); }
  else { proposal = Proposal::Declined; memset(proposedPass, 0, sizeof(proposedPass)); }
}
