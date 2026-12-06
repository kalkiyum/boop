#include "web_page.h"
#include "wifi_link.h"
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

const char STYLE[] PROGMEM = R"CSS(
:root{color-scheme:dark;--bg:#0b0d10;--card:#14181d;--line:#232a31;--text:#e8edf2;--muted:#8b97a3;--ok:#3ecf8e;--warn:#f5a524;--bad:#ff5c5c;--accent:#7aa2ff}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.45 -apple-system,system-ui,Segoe UI,Roboto,sans-serif}
main{max-width:760px;margin:0 auto;padding:20px 16px 40px}h1{font-size:20px;margin:0}h2{font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);margin:0 0 10px}
.top{display:flex;justify-content:space-between;align-items:baseline;gap:12px;margin-bottom:14px}.sub{color:var(--muted);font-size:13px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px 16px;margin:12px 0}
.pills{display:flex;flex-wrap:wrap;gap:8px}.pill{border:1px solid var(--line);border-radius:999px;padding:3px 10px;font-size:13px;color:var(--muted)}
.pill b{color:var(--text);font-weight:600}.pill.ok b{color:var(--ok)}.pill.warn b{color:var(--warn)}.pill.bad b{color:var(--bad)}
.big{font-size:26px;font-weight:650}.row{display:flex;justify-content:space-between;gap:12px;padding:7px 0;border-top:1px solid var(--line)}.row:first-of-type{border-top:0}
.bar{height:8px;background:#0e1114;border-radius:6px;overflow:hidden;margin:8px 0 4px}.bar i{display:block;height:100%;background:var(--accent)}
.feed .item{padding:8px 0;border-top:1px solid var(--line)}.feed .item:first-child{border-top:0}.alert{color:var(--bad)}.muted{color:var(--muted)}
code{font:12px ui-monospace,Menlo,monospace;color:var(--muted);word-break:break-all}a{color:var(--accent)}
input,button{font:inherit;width:100%;padding:11px 12px;border-radius:10px;border:1px solid var(--line);background:#0e1114;color:var(--text);margin:6px 0}
button{background:var(--accent);color:#08101f;font-weight:650;border:0;cursor:pointer}.note{font-size:13px;color:var(--muted)}
button.ghost{background:transparent;color:var(--text);border:1px solid var(--line)}button:disabled{opacity:.5;cursor:default}
.lock{display:flex;gap:10px;align-items:flex-start}.lock b{color:var(--warn)}.unlocked b{color:var(--ok)}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:4px 12px}.grid label{font-size:12px;color:var(--muted)}
.agent{border-top:1px solid var(--line);padding-top:10px;margin-top:10px}.code{font:600 20px ui-monospace,Menlo,monospace;letter-spacing:.08em;color:var(--warn)}
)CSS";

const char STATUS_PAGE[] PROGMEM = R"HTML(<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Boop</title><link rel="stylesheet" href="/style.css"></head><body><main>
<div class="top"><div><h1>Boop</h1><div class="sub" id="mode">This page is served by the board itself.</div></div><div class="sub" id="seen"></div></div>
<div class="card"><div class="pills" id="pills"></div></div>
<div class="card" id="controls"><h2>Renew and settings</h2><div id="lock"></div><div id="renew"></div><div id="publish"></div><div id="wifibox"></div></div>
<div class="card"><h2>Today's permission</h2><div id="permit" class="muted">Loading…</div></div>
<div class="card"><h2>Agents</h2><div id="agents"></div></div>
<div class="card feed"><h2>Seen on chain by this board</h2><div id="feed"></div></div>
<div class="card feed"><h2>Decisions on this board</h2><div id="records"></div></div>
<div class="card"><h2>Accounts</h2><div id="accounts"></div></div>
<p class="note">Nothing here signs anything: every change waits for a hold on the board, which shows what it will sign. Renewals are published on chain by the board itself, from the owner account. What the board shows from the chain comes from Concordium's public wallet-proxy and is for information only.</p>
</main><script>
const $=id=>document.getElementById(id);
const el=(t,c,...k)=>{const e=document.createElement(t);if(c)e.className=c;for(const x of k)e.append(x instanceof Node?x:document.createTextNode(String(x)));return e};
const ccd=m=>{const n=Number(m)/1e6;return (Math.round(n*1e6)/1e6)+' CCD'};
const acct=a=>{const x=el('a','',el('code','',a));x.href='https://ccdexplorer.io/testnet/account/'+encodeURIComponent(a);x.target='_blank';x.rel='noreferrer';return x};
const ago=(t,now)=>{if(!t||!now)return'';const s=Math.max(0,now-t);return s<60?s+'s ago':s<3600?Math.floor(s/60)+'m ago':Math.floor(s/3600)+'h ago'};
const pill=(name,value,cls)=>el('span','pill '+cls,name+' ',el('b','',value));
function render(s){
  const p=$('pills');p.replaceChildren(
    pill('Key',s.key?'ready':'missing',s.key?'ok':'bad'),
    pill('Wi-Fi',({waiting:'connected',online:'connected',linked:'connected',joining:'joining…',off:'not set'}[s.wifi]||s.wifi)+(s.ssid?' · '+s.ssid:''),s.wifi==='off'||s.wifi==='joining'?'bad':'ok'),
    pill('Laptop',s.wifi==='linked'?'linked':'not linked',s.wifi==='linked'?'ok':'warn'),
    pill('Chain watch',s.chain,s.chain==='ok'?'ok':s.chain==='error'?'bad':'warn'),
    pill('Request',s.request,s.request==='idle'?'':'warn'));
  $('seen').textContent=s.seen+' seen · '+s.flagged+' flagged';
  const b=s.bundle,pm=$('permit');
  if(!b){pm.replaceChildren(el('div','alert','No permission loaded. Payments are blocked.'))}
  else{const left=s.clock?b.expiresAt-s.clock:null;
    const ends=left===null?'expiry time unknown':left<=0?'EXPIRED: renew from the laptop dashboard':'ends in '+Math.floor(left/3600)+'h '+Math.floor(left%3600/60)+'m';
    const bar=el('div','bar',el('i'));bar.firstChild.style.width=Math.min(100,b.budget?100*b.spent/b.budget:0)+'%';
    pm.replaceChildren(el('div','big','Epoch '+b.epoch),el('div',left!==null&&left<=0?'alert':'muted',ends),bar,el('div','muted',ccd(b.spent)+' of '+ccd(b.budget)+' spent by the owner account'))}
  $('agents').replaceChildren(...(s.agents.length?s.agents.map(a=>el('div','row',el('div','',el('b','',a.id),el('div','muted','own wallet up to '+ccd(a.auto)+' each · countdown up to '+ccd(a.countdown)+' · hold up to '+ccd(a.hold)),el('div','muted','pays: '+a.payees.join(', '))),el('div','',ccd(a.spent)+' / '+ccd(a.day)))):[el('div','muted','None')]));
  $('feed').replaceChildren(...(s.notices.length?s.notices.slice().reverse().map(n=>el('div','item'+(n.alert?' alert':''),el('b','',(n.alert?'⚠ ':'')+n.title),el('div','',n.line1+' · '+n.line2),el('div','muted',ago(n.time,s.clock)))):[el('div','muted',s.chain==='off'?'The board is not online yet.':'Nothing new since the board started watching.')]));
  $('records').replaceChildren(...(s.records.length?s.records.slice().reverse().map(r=>el('div','item',el('b','',r.state+' '+ccd(r.amount)),el('span','muted',' · '+(r.funding?'top-up of ':'for ')+r.agent+(r.nonce?' · nonce '+r.nonce:'')))):[el('div','muted','No decisions this epoch.')]));
  $('accounts').replaceChildren(el('div','row',el('span','muted','Owner'),acct(s.owner)),...s.agents.map(a=>el('div','row',el('span','muted',a.id+' wallet'),acct(a.wallet))));
  controls(s);
}
let formKey='',sent=null;
const micro=v=>{const t=String(v).trim();if(!/^\d+(\.\d{1,6})?$/.test(t))return null;const [w,f='']=t.split('.');return Number(w)*1e6+Number((f+'000000').slice(0,6))};
const tx=h=>{const a=el('a','',el('code','',h));a.href='https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash='+encodeURIComponent(h);a.target='_blank';a.rel='noreferrer';return a};
async function post(path,body){const r=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body||{})});let j={};try{j=await r.json()}catch(e){}return j}
function field(name,label,value){const i=el('input');i.name=name;i.inputMode='decimal';i.value=String(Number(value)/1e6);return el('div','',el('label','',label),i)}
function controls(s){
  $('mode').textContent=s.wired?'Served by the board. Wired to a computer: settings unlocked.':'Served by the board. Read-only: plug it into a computer to change settings.';
  $('lock').replaceChildren(s.wired?el('div','lock unlocked',el('b','','● Wired'),el('span','note','You can renew and change settings here. The board shows each change and waits for your hold.')):
    el('div','lock',el('b','','● Read-only'),el('span','note','Plug the board into a computer, on its USB port (not COM), to renew or change settings. Over Wi-Fi alone this page only shows.')));
  const r=$('renew');
  if(!s.wired||!s.bundle){if(formKey){formKey='';r.replaceChildren()}if(s.wired&&!s.bundle)r.replaceChildren(el('p','note',s.renewNote))}
  else{const key=s.bundle.epoch+':'+s.agents.map(a=>a.id).join(',');
    if(key!==formKey){formKey=key;
      const f=el('form');f.append(el('p','note','A new 24-hour permission, starting now, with these limits (CCD). Spend counters start again at zero. Agents, wallets and payees stay as they are.'),
        el('div','grid',field('budget','Total budget',s.bundle.budget)));
      for(const a of s.agents){const g=el('div','agent',el('b','',a.id),el('div','grid',field('day','Per day',a.day),field('hold','Hold up to (each)',a.hold),field('countdown','Countdown up to',a.countdown),field('auto','Own wallet up to',a.auto),field('topup','Top-up up to',a.topup)));g.dataset.agent=a.id;f.append(g)}
      const b=el('button','','Renew for 24 hours');f.append(b,el('div','note',''));f.onsubmit=e=>{e.preventDefault();renew(f)};r.replaceChildren(f)}
    const b=r.querySelector('button'),m=r.querySelector('form>.note:last-child');
    if(b)b.disabled=!s.canRenew;
    if(m){if(s.pendingCode&&s.pendingRenewal){m.replaceChildren('Now on the board: RENEW epoch '+(s.bundle.epoch+1)+'. Let every page show, then hold only if it ends with ',el('span','code','Hold: '+s.pendingCode),'. Tap the button to refuse.')}
      else if(!s.canRenew)m.textContent=s.renewNote;else if(!sent)m.textContent='The owner account pays the publishing fee (a few test CCD).'}}
  const p=s.publish,pb=$('publish');
  if(p.state==='none'||p.state==='laptop'||!p.epoch){pb.replaceChildren()}
  else{const rows=[el('b','','Renewal epoch '+p.epoch+': '+p.state)];
    if(p.tx)rows.push(el('div','',tx(p.tx)));if(p.state==='failed')rows.push(el('div','alert',p.error));
    if(p.state==='on chain')rows.push(el('div','note','Agents and the laptop get it from ',(()=>{const a=el('a','','/bundle.json');a.href='/bundle.json';return a})(),'.'));
    if(p.retry&&s.wired){const b=el('button','ghost','Publish again ('+p.tries+' of 3 tries used)');b.onclick=async()=>{b.disabled=true;const j=await post('/publish');if(j.error)pb.append(el('div','alert',j.error))};rows.push(b)}
    pb.replaceChildren(el('div','agent',...rows))}
  const w=$('wifibox');
  if(!s.wired){w.replaceChildren()}else if(!w.firstChild){const b=el('button','ghost','Change Wi-Fi network');const m=el('div','note','');
    b.onclick=async()=>{b.disabled=true;const j=await post('/wifi-setup');m.textContent=j.error||'The board is opening its setup hotspot: the name and password are on its screen. Join it from this device and the setup page opens.'};
    w.replaceChildren(el('div','agent',b,m))}
}
async function renew(f){
  const body={agents:{}},m=f.querySelector('form>.note:last-child');
  const v=micro(f.querySelector('[name=budget]').value);if(v===null){m.textContent='Use numbers like 0.8';return}body.budget=v;
  for(const g of f.querySelectorAll('.agent')){const e={};for(const i of g.querySelectorAll('input')){const x=micro(i.value);if(x===null){m.textContent='Use numbers like 0.05';return}e[i.name]=x}body.agents[g.dataset.agent]=e}
  f.querySelector('button').disabled=true;sent=body;const j=await post('/renew',body);
  m.textContent=j.error?j.error:'Sent. Check the board: it pages through the renewal for about '+j.seconds+' seconds, then shows Hold: '+j.code+'.';if(j.error)sent=null}
async function tick(){try{const r=await fetch('/status.json',{cache:'no-store'});render(await r.json())}catch(e){$('permit').textContent='Board not reachable'}setTimeout(tick,3000)}
tick();
</script></body></html>)HTML";

const char SETUP_PAGE[] PROGMEM = R"HTML(<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Boop setup</title><link rel="stylesheet" href="/style.css"></head><body><main>
<h1>Set up Boop's Wi-Fi</h1><p class="sub">The board will join this network to watch the chain and reach your laptop. Nothing changes until you hold the button on the board.</p>
<div class="card"><form id="f"><label class="note">Network</label><input name="ssid" id="ssid" list="nets" maxlength="32" required autocomplete="off"><datalist id="nets"></datalist>
<label class="note">Password (empty for an open network)</label><input name="pass" id="pass" type="password" maxlength="63" autocomplete="off"><button>Send to the board</button></form>
<div id="msg" class="note"></div></div></main><script>
const $=id=>document.getElementById(id);
fetch('/scan').then(r=>r.json()).then(list=>{for(const n of list){const o=document.createElement('option');o.value=n;$('nets').append(o)}}).catch(()=>{});
$('f').onsubmit=async e=>{e.preventDefault();const p=$('pass').value;if(p&&p.length<8){$('msg').textContent='A Wi-Fi password has at least 8 characters.';return}
  const r=await fetch('/wifi',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({ssid:$('ssid').value,pass:p})});
  const t=await r.text();$('msg').textContent=r.ok?'Code '+t+'. Check the board shows code '+t+' and your network name, then hold the button for 1.5 seconds. If the code differs, tap: someone else sent it.':t;if(r.ok)poll()};
async function poll(){try{const s=await (await fetch('/setup-status',{cache:'no-store'})).text();
  if(s==='saved'){$('msg').textContent='Saved. The board is joining your Wi-Fi and this hotspot closes. Reconnect this phone to your Wi-Fi and open http://boop.local';return}
  if(s==='declined'){$('msg').textContent='Not saved: the board said no or timed out.';return}}catch(e){}setTimeout(poll,1000)}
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
  server.send(403, "application/json", "{\"error\":\"Refused: changes come only from this board's own page\"}");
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
    server.send(200, "text/plain", text);
  });
  server.on("/wifi", HTTP_POST, [] {
    // Only on the setup hotspot, whose password is shown on the board's screen.
    if (refuseForeign()) return;
    if (!setupMode) { server.send(404, "text/plain", "Not found"); return; }
    if (proposal == Proposal::New || proposal == Proposal::Waiting) { server.send(409, "text/plain", "The board is already asking about a network."); return; }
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
    if (!webBundleJson(out, false)) { server.send(404, "application/json", "{\"error\":\"No bundle published by this board\"}"); return; }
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
  server.on("/wifi-setup", HTTP_POST, [] {
    if (refuseForeign() || refusePost()) return;
    if (!usbWired()) { server.send(409, "application/json", "{\"error\":\"Read-only: the board is not wired to a computer\"}"); return; }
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
  logPrintf("BOOP_WEB setup hotspot %s at http://192.168.4.1 (password on the board's screen)\n", apSsid);
}

void webLoop() {
  if (!started) return;
  if (setupMode) dns.processNextRequest();
  server.handleClient();
  if (setupRequested) { setupRequested = false; webStartSetup(); }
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
