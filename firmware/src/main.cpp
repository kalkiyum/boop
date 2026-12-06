#include <Arduino.h>
#include <Wire.h>
#include <U8g2lib.h>
#include <stdarg.h>
#include <Preferences.h>
#include <Ed25519.h>
#include <SHA256.h>
#include <esp_system.h>
#include <bootloader_random.h>
#include "wifi_link.h"
#include "chain_watch.h"
#include "web_page.h"
#include "wallets.h"
#include <ArduinoJson.h>
#include <WiFi.h>

// Keep diagnostics accessible through either board USB connector.
void logPrintf(const char *format, ...) {
  char message[256];
  va_list args;
  va_start(args, format);
  vsnprintf(message, sizeof(message), format, args);
  va_end(args);
  Serial0.print(message);
  if (Serial) Serial.print(message);
  wifiOutput(message);
}

void logLine(const char *message) { logPrintf("%s\n", message); }

// GPIO numbers, not physical header positions. This is bring-up only.
constexpr uint8_t SDA_PIN = 8;
constexpr uint8_t SCL_PIN = 9;
constexpr uint8_t BUTTON_PIN = 4;
constexpr uint32_t DEBOUNCE_MS = 35;
// A request must be on screen this long before a release can arm approval, so
// a host cannot swap the request just before a press lands. Cancel + new
// request restarts the timer.
constexpr uint32_t MIN_VIEW_MS = 2000;

#if BOOP_OLED_SH1106
U8G2_SH1106_128X64_NONAME_F_HW_I2C oled(U8G2_R0, U8X8_PIN_NONE, SCL_PIN, SDA_PIN);
constexpr const char *CONTROLLER = "SH1106";
#else
U8G2_SSD1306_128X64_NONAME_F_HW_I2C oled(U8G2_R0, U8X8_PIN_NONE, SCL_PIN, SDA_PIN);
constexpr const char *CONTROLLER = "SSD1306";
#endif

bool displayReady = false;
uint8_t displayAddress = 0;
bool rawPressed = false;
bool stablePressed = false;
bool armed = false;
uint32_t lastChange = 0;
uint32_t presses = 0;
uint32_t lastHeartbeat = 0;

// Test identity only: never use this key for funds. NVS is not encrypted.
uint8_t privateKey[32], publicKey[32];
bool keyReady = false;
// Testnet payment key, isolated from the signing-demo identity. Enrolled on
// November 27 at credential 0/key 1 of the account below (1-of-2 with the
// owner's wallet key). The seed is loaded from NVS only while signing.
uint8_t paymentPublicKey[32];
bool paymentKeyReady = false;

// Device-enforced payment policy. The host cannot change these values.
// Sender: testnet account 39mPWD5wMdgQNw6LCxSfHDhSSjRA9EMoQrLYHDPjCyU8ZrgVi8.
const uint8_t ENROLLED_SENDER[32] = {
  0x1b,0x4b,0x7e,0x8d,0x59,0x51,0xf0,0x4c,0x5a,0x68,0x27,0xd1,0x04,0x47,0xb7,0x02,
  0x6d,0x59,0x71,0x37,0x16,0xb6,0x70,0x47,0x67,0x0a,0x89,0x8e,0xa3,0x40,0x7f,0xb1};
constexpr uint64_t MAX_PAYMENT_MICROCCD = 1000000; // 1 test CCD per payment.
// Sponsored V1 simple transfer: 300 base + 2 signatures x 100 + 135 bytes.
// The payload is a transfer whose 32-byte memo is the request id.
constexpr uint64_t PAYMENT_ENERGY = 669;
constexpr uint32_t PAYMENT_PAYLOAD_SIZE = 75;
// Accept only nonces near the last signed one: a host cannot get a far future
// nonce approved (a held, later-valid signature). The owner's wallet key also
// uses this account, hence a small window, not +1. A nonce at or below the last
// signed one replaces a payment that was signed but never used. The chain lets
// only one transaction per nonce settle, both stay counted, and replacing
// always needs a hold, never a countdown.
constexpr uint64_t NONCE_WINDOW = 16;

// Physical approval. A tap never approves anything; a hold does.
constexpr uint32_t HOLD_MS = 1500;
// Supervised payments sign after this unless the button is touched.
constexpr uint32_t COUNTDOWN_MS = 15000;
// Countdowns allowed since the last idle press or hold approval. Zero at boot
// and after a veto or decline: a dead button, an absent owner or a refused one
// cannot leave payments running on silence.
constexpr uint8_t COUNTDOWN_RUN = 3;
// A pending payment is dropped when the host stops answering.
constexpr uint32_t LINK_TIMEOUT_MS = 6000;
constexpr size_t MAX_RECORDS = 32; // Payment requests per bundle epoch.

// Daily permission bundle v3 (packages/protocol/src/bundle.ts has the same
// encoding and golden vectors). The host streams the leaves; the device
// computes the Merkle root itself, shows every limit and full payee address,
// and only after a press stores the bundle and signs its envelope as a
// Concordium account message for the owner account. Payments are then checked
// against the stored agent leaves and per-epoch spend. Firmware ceilings below
// still apply whatever a bundle says.
const uint8_t TESTNET_GENESIS[32] = {
  0x42,0x21,0x33,0x2d,0x34,0xe1,0x69,0x41,0x68,0xc2,0xa0,0xc0,0xb3,0xfd,0x0f,0x27,
  0x38,0x09,0x61,0x2c,0xb1,0x3d,0x00,0x0d,0x5c,0x2e,0x00,0xe8,0x5f,0x50,0xf7,0x96};
constexpr size_t MAX_LEAVES = 4;
constexpr size_t MAX_PAYEES = 3;
constexpr size_t MAX_LEAF_BYTES = 2 + 16 + 32 + 8 + 40 + 1 + MAX_PAYEES * (32 + 1 + 16);
constexpr uint64_t MAX_TOTAL_BUDGET = 10000000; // 10 test CCD per bundle.
constexpr uint64_t MAX_BUNDLE_LIFETIME = 86400;
constexpr uint32_t BUNDLE_PAGE_MS = 3000;
constexpr uint32_t BUNDLE_TIMEOUT_MS = 180000;
constexpr uint32_t PAYMENT_TIMEOUT_MS = 60000;
constexpr uint32_t BUNDLE_FORMAT = 3;

struct BundlePayee { uint8_t address[32]; char label[17]; };
struct AgentPolicy {
  char agentId[17];
  uint8_t wallet[32]; // The agent's own unattended account; top-ups go only here.
  uint64_t badge;     // CIS-8004 token id.
  // Per payment: autoCap from the agent's own wallet, supervisedCap from the
  // owner after a countdown (0: never), perPaymentCap from the owner after a hold.
  uint64_t dailyCap, perPaymentCap, walletCap, autoCap, supervisedCap;
  uint8_t payeeCount;
  BundlePayee payees[MAX_PAYEES];
};
struct Bundle {
  uint32_t format;
  uint64_t epoch, issuedAt, expiresAt, totalBudget;
  uint8_t leafCount;
  uint8_t root[32], envelopeHash[32];
  AgentPolicy agents[MAX_LEAVES];
};
// One stored record per payment request. Spend is the sum of this epoch's
// Approved records, so reserving an amount and remembering its request is one
// write, made before the signature exists and never released. Redelivering a
// request returns its stored result; it can never be approved twice.
enum class RecordState : uint8_t { Free, Pending, Approved, Vetoed, Declined, Expired, Aborted };
struct Record {
  uint64_t epoch, amount, nonce, expiry;
  uint8_t requestId[32], digest[32];
  uint8_t agent, funding;
  RecordState state;
};
Record records[MAX_RECORDS] = {};
bool recordsOk = false; // False blocks payments: spend would be unknown.
struct Spend { uint64_t total, agent[MAX_LEAVES]; };
Bundle active = {}, staged = {};
Spend spend = {};
bool bundleActive = false;
// Epoch and issue time of the newest bundle ever activated. Both formats start
// with this header, so monotonicity survives a firmware format change even
// when the stored bundle itself is no longer usable.
struct BundleHeader { uint32_t format; uint64_t epoch, issuedAt; } newest = {};
bool staging = false;
size_t stagedLeaves = 0;
uint8_t stagedLeafHashes[MAX_LEAVES][32];
uint8_t envelope[14 + 96 + 32 + 1 + 32];
uint8_t bundleDigest[32];
char bundleHashHex[65];
// Review state for the pending bundle.
enum class Change : uint8_t { New, Changed, Same };
Change agentChange[MAX_LEAVES];
bool payeeIsNew[MAX_LEAVES][MAX_PAYEES];
bool walletIsNew[MAX_LEAVES];
size_t removedAgents = 0;
size_t bundlePages = 0;
size_t shownPage = SIZE_MAX;

// --- Renewal built and published by the board itself ---------------------------
// From the status page, while the board is wired to a computer, the owner can
// renew today's bundle (same limits or edited numbers). The board builds the
// new bundle from its own stored one, shows it like any bundle and, after a
// hold, signs it and publishes its commitment ("BOOP1" | epoch | bundle id) as
// a RegisterData from the owner account (the owner pays the fee). It then
// serves the bundle file at /bundle.json. Agents, wallets and payees cannot be
// changed from the page: only the numbers.
constexpr uint64_t COMMIT_ENERGY = 508; // 1 signature x 100 + (60 + 48) bytes + 300
constexpr uint32_t COMMIT_PAYLOAD = 48; // tag, u16 length, 45 data bytes
constexpr size_t COMMIT_DATA = 45;
constexpr uint64_t RENEW_LIFETIME = 86400;
// The issue time comes from wallet-proxy's clock: refuse one that jumps far
// past the newest bundle (it would block later renewals until then).
constexpr uint64_t CLOCK_JUMP_MAX = 180ULL * 86400;
constexpr uint8_t PUBLISH_TRIES = 3;
enum class PubState : uint8_t { None, HostPublishes, WaitNonce, Sending, OnChain, Failed };
struct Published {
  uint64_t epoch, nonce;
  uint64_t nonces[PUBLISH_TRIES]; // owner nonces this board used for it
  uint8_t signature[64];          // the bundle's envelope signature
  char tx[65], block[65], error[64];
  PubState state;
  uint8_t tries;
} pub = {};
bool renewOnBoard = false; // the pending bundle was built here, from the status page
bool encodingOk = false;   // this board's leaf encoding reproduces the active bundle's root
uint64_t ownerNextNonce = 0;
uint32_t ownerNonceAt = 0, publishPokeAt = 0;
const char *renewProblem();
bool publishedNonce(uint64_t nonce);

// The Boop vault (contracts/vault) holds the owner's money for agents. Only a
// message signed by this board pauses, resumes or recalls it; the board sends
// that message itself, as an owner-account transaction like a renewal.
constexpr uint64_t VAULT_INDEX = 13267, VAULT_SUBINDEX = 0;
constexpr const char *VAULT_ADMIN = "boop_vault.admin"; // 16 characters
constexpr uint32_t VAULT_PAYLOAD = 1 + 8 + 16 + 2 + 16 + 2 + 81; // update: amount, address, name, parameter
constexpr const char *VAULT_ACTIVATE = "boop_vault.activate"; // 19 characters
// Parameter: u32 LE envelope length | 175-byte envelope | 64-byte board signature.
constexpr uint32_t VAULT_ACTIVATE_PARAM = 4 + 175 + 64;
constexpr uint32_t VAULT_ACTIVATE_PAYLOAD = 1 + 8 + 16 + 2 + 19 + 2 + VAULT_ACTIVATE_PARAM;
constexpr uint64_t VAULT_ENERGY = 30000; // ceiling; the chain charges what the call uses
constexpr uint64_t VAULT_MESSAGE_LIFETIME = 600;
constexpr uint32_t VAULT_HOLD_MS = 3000; // a hold this long on the idle screen asks to pause or resume
constexpr uint8_t VAULT_SENT_KEEP = 4;
// Activate: the board hands the vault the permission it just published (no extra
// hold: the renewal's hold approved that permission, and the vault checks its signature).
enum class VaultAction : uint8_t { None, Pause, Resume, Recall, Activate };
enum class VaultState : uint8_t { Idle, WaitNonce, Sending, Done, Failed };
struct VaultStore {
  uint32_t format;
  bool paused;                            // as last confirmed on chain
  uint64_t adminNonce;                    // highest admin nonce ever signed (only goes up)
  uint64_t ownerNonces[VAULT_SENT_KEEP];  // owner nonces this board used for vault messages
  uint8_t actions[VAULT_SENT_KEEP];
  uint8_t accepted[VAULT_SENT_KEEP];     // the node took the submission (only then is the nonce ours)
  char tx[65];
} vault = {};
VaultAction vaultAsk = VaultAction::None;  // the pending request
VaultAction vaultRunning = VaultAction::None;
VaultState vaultState = VaultState::Idle;
char vaultError[64] = "";
uint8_t vaultSignature[64];
uint64_t vaultMessageNonce = 0, vaultMessageExpiry = 0;
uint64_t vaultActivatedEpoch = 0;   // newest epoch this board activated in the vault (NVS)
uint64_t vaultActivatingEpoch = 0;
bool vaultActivateWanted = false;   // set when a board renewal is on chain
uint32_t vaultPokeAt = 0;
bool vaultHoldUsed = false; // the current idle press already asked
bool vaultBusy() { return vaultState == VaultState::WaitNonce || vaultState == VaultState::Sending; }
VaultAction vaultNonceAction(uint64_t nonce) {
  for (uint8_t i = 0; i < VAULT_SENT_KEEP; ++i)
    if (vault.ownerNonces[i] && vault.ownerNonces[i] == nonce && vault.accepted[i]) return static_cast<VaultAction>(vault.actions[i]);
  return VaultAction::None;
}
void loadVault();
const char *vaultActivateProblem();
const char *vaultProblem(VaultAction action, bool onBoard = false);
const char *vaultActionWord(VaultAction action) {
  return action == VaultAction::Pause ? "pause" : action == VaultAction::Resume ? "resume" : action == VaultAction::Recall ? "recall" :
         action == VaultAction::Activate ? "activate" : "none";
}
// A computer on the ESP32's own USB port (not the COM/UART port): USB frames
// arrive. A charger or power bank sends none.
// The SOF check flickers on a healthy link, so it is smoothed: wired as soon
// as frames arrive, unplugged after 2 s without any.
bool usbWired() {
  static uint32_t lastPluggedAt = 0;
  static bool seen = false;
  if (HWCDC::isPlugged()) { lastPluggedAt = millis(); seen = true; }
  return seen && millis() - lastPluggedAt < 2000;
}

// What the screen says about Wi-Fi: "waiting" means joined and waiting for
// the laptop, which read as "no Wi-Fi".
const char *wifiLabel() {
  const char *state = wifiState();
  if (!strcmp(state, "online") || !strcmp(state, "waiting")) return "ok";
  if (!strcmp(state, "linked")) return "ok"; // also linked to the laptop; the screen just says Wi-Fi
  return state;
}

enum class RequestKind { Idle, Demo, Payment, Bundle, Settings, Key, Vault };
// Key: show or delete an agent wallet key kept on the board (wallets.h), asked
// from the wired status page. The page shows a code; the board shows the same
// code, the wallet's name and full address, and acts only after a hold. A
// shown key is handed once, within a minute, to the page holding the token.
enum class KeyAction : uint8_t { Show, Delete, Import };
enum class KeyState : uint8_t { None, Waiting, Granted, Refused, Done };
struct KeyRequest {
  KeyAction action;
  KeyState state;
  size_t slot;
  char code[5];
  char token[33];
  char address[51];
  uint32_t grantedAt;
  // Import only: held in RAM until the hold (or refusal), then wiped.
  char name[17];
  uint8_t addressBytes[32];
  uint8_t seed[32];
  uint8_t verify[32];
  bool hasVerify;
  const char *error;
} keyRequest = {};

void wipeKeySeed() {
  volatile uint8_t *wipe = keyRequest.seed;
  for (size_t i = 0; i < sizeof(keyRequest.seed); ++i) wipe[i] = 0;
}
const char *keyActionWord(KeyAction action) {
  return action == KeyAction::Show ? "show" : action == KeyAction::Delete ? "delete" : "import";
}
constexpr uint32_t KEY_GRANT_MS = 60000;
char proposedSsid[33] = {}; // Settings: a network proposed on the setup hotspot
char proposalCode[5] = {};
bool proposedScanned = false;
RequestKind requestKind = RequestKind::Idle;
struct PaymentRequest {
  uint8_t sponsor[32], recipient[32], digest[32];
  uint64_t amount, nonce, expiry;
  uint8_t requestId[32];
  size_t agent, record;
  bool replaces;  // Uses a nonce already signed once; see NONCE_WINDOW.
  bool countdown; // Signs after the countdown unless vetoed; otherwise needs a hold.
  bool funding; // Top-up of the agent's bundle wallet, not a payee payment.
  // Recipient not in the agent's list: the owner may still pay it once, only
  // after a hold on a screen that shows the full address (never a countdown).
  bool newPayee;
  const char *payeeLabel;
  char recipientText[51], sponsorText[51], digestHex[65];
} payment;
uint64_t lastSignedNonce = 0;
// Settlement outcome for the last signed payment, as reported by the host.
// The device cannot see the chain, so the screen labels it host-reported and
// it never affects what the device will sign.
enum class PaymentOutcome { None, AwaitingResult, Paid, Failed };
PaymentOutcome paymentOutcome = PaymentOutcome::None;
char settledTx[9] = {};
bool pending = false;
bool requestReleased = false;
bool holdTracking = false; // A press that started on the current request.
uint32_t pressedAt = 0;
uint32_t countdownAt = 0;
uint32_t shownSecond = UINT32_MAX;
uint8_t countdownsLeft = 0;
// While a request waits, and until the button has then been up for IDLE_MS, a
// press belongs to that request and cannot count as an idle press.
constexpr uint32_t IDLE_MS = 300;
bool pressAnswers = true;
uint32_t pressAnswersAt = 0;
// Idle face: after FACE_AFTER_MS with nothing to show, the status screen gives
// way to Boop's eyes. A press brings the status screen back; anything that asks
// or tells (request, notice, alert, setup) is drawn as before.
constexpr uint32_t FACE_AFTER_MS = 20000;
constexpr uint32_t FACE_FRAME_MS = 80;
uint32_t lastActivityAt = 0;
bool faceShowing = false;
void noteActivity() { lastActivityAt = millis(); }
// A finished payment's result (PAID, DECLINED, VETOED) stays on screen for
// RESULT_MS, then the device is idle again: status, pause hold, idle face.
// An approved payment waits up to RESULT_WAIT_MS for the settlement result.
constexpr uint32_t RESULT_MS = 8000;
constexpr uint32_t RESULT_WAIT_MS = 30000;
uint32_t resultShownAt = 0;

void setPending(bool value) {
  pending = value;
  noteActivity();
  pressAnswers = true; // Also when a request starts and ends between two loops.
  pressAnswersAt = millis();
}
// Any falling edge, even one shorter than a screen update, vetoes a countdown.
volatile bool vetoEdge = false;
void IRAM_ATTR onButtonEdge() { vetoEdge = true; }
// Host link for the pending payment; chain time is host-reported.
bool linkSeen = false;
uint32_t linkAt = 0;
uint64_t linkChainTime = 0;
uint32_t requestedAt = 0;
char challenge[65] = {};
const char *signStatus = "Waiting for request";

void hexEncode(const uint8_t *bytes, size_t size, char *out) {
  const char *hex = "0123456789abcdef";
  for (size_t i = 0; i < size; ++i) {
    out[2*i] = hex[bytes[i] >> 4];
    out[2*i+1] = hex[bytes[i] & 15];
  }
  out[2*size] = 0;
}

bool parseHex32(const char *text, uint8_t *out) {
  for (size_t i = 0; i < 64; ++i) {
    const char c = text[i];
    if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) return false;
  }
  for (size_t i = 0; i < 32; ++i) {
    auto nibble = [](char c) { return c <= '9' ? c - '0' : c - 'a' + 10; };
    out[i] = (nibble(text[2*i]) << 4) | nibble(text[2*i+1]);
  }
  return true;
}

bool parseHex(const char *text, size_t length, uint8_t *out, size_t capacity) {
  if (length == 0 || length % 2 || length / 2 > capacity) return false;
  for (size_t i = 0; i < length; ++i) {
    const char c = text[i];
    if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) return false;
  }
  for (size_t i = 0; i < length / 2; ++i) {
    auto nibble = [](char c) { return c <= '9' ? c - '0' : c - 'a' + 10; };
    out[i] = (nibble(text[2*i]) << 4) | nibble(text[2*i+1]);
  }
  return true;
}

// Space-separated fields; returns the real count even past `max`.
size_t splitFields(const char *p, const char **fields, size_t *lengths, size_t max) {
  size_t count = 0;
  while (*p && count <= max) {
    const char *end = strchr(p, ' ');
    const size_t length = end ? static_cast<size_t>(end - p) : strlen(p);
    if (count < max) { fields[count] = p; lengths[count] = length; }
    ++count;
    if (!end) break;
    p = end + 1;
  }
  return count;
}

// Strict decimal u64: digits only, no leading zero, no overflow.
bool parseU64(const char *text, size_t length, uint64_t &out) {
  if (length == 0 || length > 20 || (length > 1 && text[0] == '0')) return false;
  out = 0;
  for (size_t i = 0; i < length; ++i) {
    if (text[i] < '0' || text[i] > '9') return false;
    const uint64_t digit = text[i] - '0';
    if (out > (UINT64_MAX - digit) / 10) return false;
    out = out * 10 + digit;
  }
  return true;
}

void sha256(const uint8_t *data, size_t size, uint8_t *out) {
  SHA256 hash;
  hash.update(data, size);
  hash.finalize(out, 32);
}

// Concordium account address text: Base58Check of version 1 and 32 bytes.
void loadOwnerChecked();
void accountToBase58(const uint8_t *account, char *out) {
  uint8_t data[37];
  data[0] = 1;
  memcpy(data + 1, account, 32);
  uint8_t check[32];
  sha256(data, 33, check);
  sha256(check, 32, check);
  memcpy(data + 33, check, 4);
  const char *alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  uint8_t digits[60] = {};
  size_t count = 0;
  for (size_t i = 0; i < sizeof(data); ++i) {
    uint32_t carry = data[i];
    for (size_t j = 0; j < count; ++j) {
      carry += static_cast<uint32_t>(digits[j]) << 8;
      digits[j] = carry % 58;
      carry /= 58;
    }
    while (carry) { digits[count++] = carry % 58; carry /= 58; }
  }
  size_t length = 0;
  for (size_t i = 0; i < sizeof(data) && data[i] == 0; ++i) out[length++] = '1';
  while (count) out[length++] = alphabet[digits[--count]];
  out[length] = 0;
}

void putU64(uint8_t *out, uint64_t value) {
  for (int i = 7; i >= 0; --i) { out[i] = value & 0xff; value >>= 8; }
}

// Rebuild the exact V1 sponsored-transfer header and payload, then hash with
// the 32-byte version prefix. Matches packages/concordium/test/sponsored-ccd.
void paymentDigest(PaymentRequest &request) {
  uint8_t message[32 + 94 + PAYMENT_PAYLOAD_SIZE] = {};
  message[31] = 1;
  uint8_t *header = message + 32;
  header[0] = 0x00; header[1] = 0x01; // Sponsor present.
  memcpy(header + 2, ENROLLED_SENDER, 32);
  putU64(header + 34, request.nonce);
  putU64(header + 42, PAYMENT_ENERGY);
  header[50] = 0; header[51] = 0; header[52] = 0; header[53] = PAYMENT_PAYLOAD_SIZE;
  putU64(header + 54, request.expiry);
  memcpy(header + 62, request.sponsor, 32);
  uint8_t *body = header + 94;
  body[0] = 0x16; // Transfer with memo.
  memcpy(body + 1, request.recipient, 32);
  body[33] = 0; body[34] = 32;
  memcpy(body + 35, request.requestId, 32);
  putU64(body + 67, request.amount);
  sha256(message, sizeof(message), request.digest);
  hexEncode(request.digest, 32, request.digestHex);
}

bool loadOrCreateKey(const char *keyNamespace, uint8_t *secret, uint8_t *pub) {
  Preferences prefs;
  if (!prefs.begin(keyNamespace, false)) return false;
  if (!prefs.isKey("seed")) {
    // No RF/ADC/audio is active. Enable true entropy for this early operation.
    bootloader_random_enable();
    esp_fill_random(secret, 32);
    bootloader_random_disable();
    if (prefs.putBytes("seed", secret, 32) != 32) {
      prefs.end();
      memset(secret, 0, 32);
      return false;
    }
  }
  const bool ready = prefs.getBytesLength("seed") == 32 &&
                     prefs.getBytes("seed", secret, 32) == 32;
  prefs.end();
  if (ready) Ed25519::derivePublicKey(pub, secret);
  else memset(secret, 0, 32);
  return ready;
}

uint64_t getU64(const uint8_t *in) {
  uint64_t value = 0;
  for (int i = 0; i < 8; ++i) value = (value << 8) | in[i];
  return value;
}

bool agentChar(uint8_t c) { return (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '-'; }
bool labelChar(uint8_t c) {
  return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == ' ' || c == '.' || c == '-';
}

// Mirrors validateLeaf/checkLeafSet in bundle.ts. Returns an error code or null.
const char *parseLeaf(const uint8_t *data, size_t size, uint64_t totalBudget, AgentPolicy &out) {
  out = {};
  size_t at = 0;
  auto need = [&](size_t n) { return at + n <= size; };
  if (!need(2) || data[0] != 3) return "bundle_leaf_format";
  const size_t idLength = data[1];
  at = 2;
  if (idLength < 1 || idLength > 16 || !need(idLength)) return "bundle_leaf_format";
  for (size_t i = 0; i < idLength; ++i) if (!agentChar(data[at + i])) return "bundle_agent_id";
  memcpy(out.agentId, data + at, idLength);
  at += idLength;
  if (!need(32 + 8 + 40 + 1)) return "bundle_leaf_format";
  memcpy(out.wallet, data + at, 32);
  out.badge = getU64(data + at + 32);
  out.dailyCap = getU64(data + at + 40);
  out.perPaymentCap = getU64(data + at + 48);
  out.walletCap = getU64(data + at + 56);
  out.autoCap = getU64(data + at + 64);
  out.supervisedCap = getU64(data + at + 72);
  at += 80;
  if (!memcmp(out.wallet, ENROLLED_SENDER, 32)) return "bundle_wallet";
  out.payeeCount = data[at++];
  if (out.perPaymentCap < 1 || out.perPaymentCap > MAX_PAYMENT_MICROCCD ||
      out.dailyCap < out.perPaymentCap || out.dailyCap > totalBudget ||
      out.autoCap < 1 || out.autoCap > out.perPaymentCap || out.supervisedCap > out.perPaymentCap ||
      out.walletCap < out.autoCap || out.walletCap > out.dailyCap ||
      out.walletCap > MAX_PAYMENT_MICROCCD) return "bundle_limits";
  if (out.payeeCount < 1 || out.payeeCount > MAX_PAYEES) return "bundle_payees";
  for (size_t p = 0; p < out.payeeCount; ++p) {
    if (!need(33)) return "bundle_leaf_format";
    BundlePayee &payee = out.payees[p];
    memcpy(payee.address, data + at, 32);
    at += 32;
    const size_t length = data[at++];
    if (length < 1 || length > 16 || !need(length)) return "bundle_leaf_format";
    for (size_t i = 0; i < length; ++i) if (!labelChar(data[at + i])) return "bundle_label";
    memcpy(payee.label, data + at, length);
    at += length;
    if (!memcmp(payee.address, ENROLLED_SENDER, 32) || !memcmp(payee.address, out.wallet, 32)) return "bundle_payees";
    if (p > 0 && memcmp(out.payees[p - 1].address, payee.address, 32) >= 0) return "bundle_payees";
  }
  return at == size ? nullptr : "bundle_leaf_format";
}

void leafHash(const uint8_t *data, size_t size, uint8_t *out) {
  SHA256 hash;
  const uint8_t tag = 0;
  hash.update(&tag, 1);
  hash.update("boop:leaf:v3", 12);
  hash.update(data, size);
  hash.finalize(out, 32);
}

// The exact inverse of parseLeaf (bundle.ts encodeLeaf).
size_t encodeLeaf(const AgentPolicy &agent, uint8_t *out) {
  size_t at = 0;
  out[at++] = 3;
  const size_t idLength = strlen(agent.agentId);
  out[at++] = idLength;
  memcpy(out + at, agent.agentId, idLength); at += idLength;
  memcpy(out + at, agent.wallet, 32); at += 32;
  for (uint64_t value : {agent.badge, agent.dailyCap, agent.perPaymentCap, agent.walletCap, agent.autoCap, agent.supervisedCap}) {
    putU64(out + at, value); at += 8;
  }
  out[at++] = agent.payeeCount;
  for (size_t p = 0; p < agent.payeeCount; ++p) {
    memcpy(out + at, agent.payees[p].address, 32); at += 32;
    const size_t length = strlen(agent.payees[p].label);
    out[at++] = length;
    memcpy(out + at, agent.payees[p].label, length); at += length;
  }
  return at;
}

void merkleRoot(const uint8_t hashes[][32], size_t count, uint8_t *out);

void leafHashes(const Bundle &bundle, uint8_t hashes[][32]) {
  uint8_t bytes[MAX_LEAF_BYTES];
  for (size_t i = 0; i < bundle.leafCount; ++i) leafHash(bytes, encodeLeaf(bundle.agents[i], bytes), hashes[i]);
}

bool rootMatches(const Bundle &bundle) {
  uint8_t hashes[MAX_LEAVES][32], root[32];
  leafHashes(bundle, hashes);
  merkleRoot(hashes, bundle.leafCount, root);
  return memcmp(root, bundle.root, 32) == 0;
}

// Sibling hashes from the leaf up, as bundle.ts merkleProof.
size_t merkleProof(const uint8_t hashes[][32], size_t count, size_t index, uint8_t proof[][32]) {
  uint8_t level[MAX_LEAVES][32];
  memcpy(level, hashes, count * 32);
  size_t used = 0;
  while (count > 1) {
    if ((index ^ 1) < count) memcpy(proof[used++], level[index ^ 1], 32);
    size_t next = 0;
    for (size_t i = 0; i < count; i += 2, ++next) {
      if (i + 1 < count) {
        SHA256 hash;
        const uint8_t tag = 1;
        hash.update(&tag, 1);
        hash.update(level[i], 32);
        hash.update(level[i + 1], 32);
        hash.finalize(level[next], 32);
      } else memmove(level[next], level[i], 32);
    }
    count = next;
    index >>= 1;
  }
  return used;
}

void merkleRoot(const uint8_t hashes[][32], size_t count, uint8_t *out) {
  uint8_t level[MAX_LEAVES][32];
  memcpy(level, hashes, count * 32);
  while (count > 1) {
    size_t next = 0;
    for (size_t i = 0; i < count; i += 2, ++next) {
      if (i + 1 < count) {
        SHA256 hash;
        const uint8_t tag = 1;
        hash.update(&tag, 1);
        hash.update(level[i], 32);
        hash.update(level[i + 1], 32);
        hash.finalize(level[next], 32);
      } else memmove(level[next], level[i], 32); // Odd node promoted.
    }
    count = next;
  }
  memcpy(out, level[0], 32);
}

// Envelope bytes, its hash (the bundle id) and the account-message digest
// SHA256(owner | 8 zero bytes | envelope) that the device key signs.
void envelopeOf(const Bundle &bundle, uint8_t *out) {
  uint8_t *p = out;
  memcpy(p, "boop:bundle:v3", 14); p += 14;
  memcpy(p, TESTNET_GENESIS, 32); p += 32;
  memcpy(p, ENROLLED_SENDER, 32); p += 32;
  memcpy(p, paymentPublicKey, 32); p += 32;
  putU64(p, bundle.epoch); putU64(p + 8, bundle.issuedAt);
  putU64(p + 16, bundle.expiresAt); putU64(p + 24, bundle.totalBudget); p += 32;
  *p++ = bundle.leafCount;
  memcpy(p, bundle.root, 32);
}

void buildEnvelope(Bundle &bundle) {
  envelopeOf(bundle, envelope);
  sha256(envelope, sizeof(envelope), bundle.envelopeHash);
  hexEncode(bundle.envelopeHash, 32, bundleHashHex);
  SHA256 hash;
  const uint8_t zeros[8] = {};
  hash.update(ENROLLED_SENDER, 32);
  hash.update(zeros, 8);
  hash.update(envelope, sizeof(envelope));
  hash.finalize(bundleDigest, 32);
}

bool saveRecord(size_t index) {
  char key[8];
  snprintf(key, sizeof(key), "r%02u", static_cast<unsigned>(index));
  Preferences prefs;
  const bool stored = prefs.begin("boop-req", false) && prefs.putBytes(key, &records[index], sizeof(Record)) == sizeof(Record);
  prefs.end();
  return stored;
}

bool saveNonce() {
  Preferences prefs;
  const bool stored = prefs.begin("boop-pay-state", false) && prefs.putULong64("nonce", lastSignedNonce) == 8;
  prefs.end();
  return stored;
}

bool saveRecordState(size_t index, RecordState state) {
  records[index].state = state;
  return saveRecord(index) || saveRecord(index);
}

int findRecord(const uint8_t *requestId) {
  for (size_t i = 0; i < MAX_RECORDS; ++i)
    if (records[i].state != RecordState::Free && records[i].epoch == active.epoch &&
        !memcmp(records[i].requestId, requestId, 32)) return static_cast<int>(i);
  return -1;
}

const char *stateName(RecordState state) {
  switch (state) {
    case RecordState::Pending: return "pending";
    case RecordState::Approved: return "approved";
    case RecordState::Vetoed: return "vetoed";
    case RecordState::Declined: return "declined";
    case RecordState::Expired: return "expired";
    default: return "aborted";
  }
}

// Rebuild spend and the nonce high-water mark from the stored records. A
// request that was waiting when power was lost was never approved.
void loadRecords() {
  recordsOk = true;
  spend = {};
  const uint64_t storedNonce = lastSignedNonce;
  for (size_t i = 0; i < MAX_RECORDS; ++i) {
    char key[8];
    snprintf(key, sizeof(key), "r%02u", static_cast<unsigned>(i));
    Record &record = records[i];
    Preferences prefs;
    if (!prefs.begin("boop-req", true)) { recordsOk = i == 0; return; } // Not created yet: no records.
    const bool present = prefs.isKey(key);
    const bool read = present && prefs.getBytesLength(key) == sizeof(Record) &&
                      prefs.getBytes(key, &record, sizeof(Record)) == sizeof(Record);
    prefs.end();
    if (present && !read) { record = {}; recordsOk = false; continue; }
    if (!present) continue;
    if (record.state == RecordState::Approved && record.nonce > lastSignedNonce) lastSignedNonce = record.nonce;
    if (!bundleActive || record.epoch != active.epoch) continue;
    if (record.agent >= active.leafCount) { recordsOk = false; continue; }
    if (record.state == RecordState::Pending) { record.state = RecordState::Aborted; saveRecord(i); }
    if (record.state == RecordState::Approved) {
      spend.total += record.amount;
      spend.agent[record.agent] += record.amount;
    }
  }
  if (lastSignedNonce != storedNonce) saveNonce();
}

void loadBundle() {
  Preferences prefs;
  if (!prefs.begin("boop-bundle", true)) return;
  static uint8_t raw[2048]; // Largest stored bundle of any format.
  const size_t size = prefs.getBytesLength("active");
  if (size >= sizeof(newest) && size <= sizeof(raw) && prefs.getBytes("active", raw, sizeof(raw)) == size)
    memcpy(&newest, raw, sizeof(newest));
  bundleActive = prefs.getBytesLength("active") == sizeof(active) &&
                 prefs.getBytes("active", &active, sizeof(active)) == sizeof(active) &&
                 active.format == BUNDLE_FORMAT && active.leafCount >= 1 && active.leafCount <= MAX_LEAVES;
  prefs.end();
  if (!bundleActive) active = {};
  encodingOk = bundleActive && rootMatches(active);
  if (bundleActive && !encodingOk) logLine("BOOP_ERROR renew_encoding_mismatch");
}

void savePublished() {
  Preferences prefs;
  if (prefs.begin("boop-pub", false)) { prefs.putBytes("p", &pub, sizeof(pub)); prefs.end(); }
}

void loadPublished() {
  Preferences prefs;
  if (prefs.begin("boop-pub", true)) {
    if (prefs.getBytesLength("p") != sizeof(pub) || prefs.getBytes("p", &pub, sizeof(pub)) != sizeof(pub)) pub = {};
    prefs.end();
  }
  if (pub.state == PubState::WaitNonce || pub.state == PubState::Sending) {
    // It may or may not have reached the chain: the page offers to publish again.
    pub.state = PubState::Failed;
    snprintf(pub.error, sizeof(pub.error), "Restarted while publishing");
    savePublished();
  }
}

void formatCcd(uint64_t micro, char *out, size_t size) {
  const unsigned long long whole = micro / 1000000, fraction = micro % 1000000;
  if (!fraction) { snprintf(out, size, "%llu", whole); return; }
  char digits[8];
  snprintf(digits, sizeof(digits), "%06llu", fraction);
  for (int n = 6; n > 0 && digits[n - 1] == '0'; --n) digits[n - 1] = 0;
  snprintf(out, size, "%llu.%s", whole, digits);
}

// Unix seconds to "YYYY-MM-DD HH:MM" (UTC), civil-from-days algorithm.
void formatUtc(uint64_t t, char *out, size_t size) {
  int64_t days = static_cast<int64_t>(t / 86400) + 719468;
  const uint32_t secs = t % 86400;
  const int64_t era = days / 146097;
  const uint32_t doe = static_cast<uint32_t>(days - era * 146097);
  const uint32_t yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
  const uint32_t doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
  const uint32_t mp = (5 * doy + 2) / 153;
  const uint32_t day = doy - (153 * mp + 2) / 5 + 1;
  const uint32_t month = mp < 10 ? mp + 3 : mp - 9;
  const long long year = static_cast<long long>(yoe) + era * 400 + (month <= 2);
  snprintf(out, size, "%04lld-%02u-%02u %02u:%02u", year, month, day, secs / 3600, (secs / 60) % 60);
}

int findAgent(const Bundle &bundle, const char *agentId) {
  for (size_t i = 0; i < bundle.leafCount; ++i)
    if (strcmp(bundle.agents[i].agentId, agentId) == 0) return static_cast<int>(i);
  return -1;
}

// Compare the staged bundle with the active one for the review screens.
void computeChanges() {
  removedAgents = 0;
  bundlePages = 1;
  for (size_t i = 0; i < staged.leafCount; ++i) {
    const AgentPolicy &agent = staged.agents[i];
    const int previous = bundleActive ? findAgent(active, agent.agentId) : -1;
    const AgentPolicy *old = previous >= 0 ? &active.agents[previous] : nullptr;
    bool changed = !old || old->dailyCap != agent.dailyCap || old->perPaymentCap != agent.perPaymentCap ||
                   old->payeeCount != agent.payeeCount || old->walletCap != agent.walletCap ||
                   old->badge != agent.badge || old->autoCap != agent.autoCap || old->supervisedCap != agent.supervisedCap;
    walletIsNew[i] = !old || memcmp(old->wallet, agent.wallet, 32) != 0;
    changed |= walletIsNew[i];
    for (size_t p = 0; p < agent.payeeCount; ++p) {
      payeeIsNew[i][p] = true;
      for (size_t q = 0; old && q < old->payeeCount; ++q)
        if (!memcmp(old->payees[q].address, agent.payees[p].address, 32)) {
          payeeIsNew[i][p] = strcmp(old->payees[q].label, agent.payees[p].label) != 0;
        }
      changed |= payeeIsNew[i][p];
    }
    agentChange[i] = !old ? Change::New : changed ? Change::Changed : Change::Same;
    bundlePages += 2 + agent.payeeCount;
  }
  for (size_t j = 0; bundleActive && j < active.leafCount; ++j)
    if (findAgent(staged, active.agents[j].agentId) < 0) ++removedAgents;
}

// Load the payment seed only for one signature, check it, then wipe it.
bool signWithPaymentKey(const uint8_t *message, size_t size, char *encoded) {
  uint8_t secret[32] = {}, derived[32] = {};
  bool ready = false;
  Preferences prefs;
  if (prefs.begin("boop-pay-test", true)) {
    ready = prefs.getBytesLength("seed") == 32 && prefs.getBytes("seed", secret, 32) == 32;
    prefs.end();
  }
  if (ready) {
    Ed25519::derivePublicKey(derived, secret);
    ready = memcmp(derived, paymentPublicKey, 32) == 0;
  }
  uint8_t signature[64];
  if (ready) Ed25519::sign(signature, secret, paymentPublicKey, message, size);
  volatile uint8_t *wipe = secret;
  for (size_t i = 0; i < sizeof(secret); ++i) wipe[i] = 0;
  if (ready) hexEncode(signature, sizeof(signature), encoded);
  return ready;
}

void initializeKeys() {
  keyReady = loadOrCreateKey("boop-demo", privateKey, publicKey);
  uint8_t paymentSecret[32] = {};
  paymentKeyReady = loadOrCreateKey("boop-pay-test", paymentSecret, paymentPublicKey);
  // Volatile writes prevent optimization from retaining the temporary seed.
  volatile uint8_t *wipe = paymentSecret;
  for (size_t i = 0; i < sizeof(paymentSecret); ++i) wipe[i] = 0;
  if (keyReady && paymentKeyReady && memcmp(publicKey, paymentPublicKey, 32) == 0)
    paymentKeyReady = false;
  Preferences prefs;
  if (prefs.begin("boop-pay-state", true)) {
    lastSignedNonce = prefs.getULong64("nonce", 0);
    prefs.end();
  }
  loadBundle();
  loadRecords();
  loadOwnerChecked();
  loadPublished();
  loadVault();
  walletsLoad();
}

void drawPaymentScreen() {
  char line[32];
  const bool reported = paymentOutcome == PaymentOutcome::Paid || paymentOutcome == PaymentOutcome::Failed;
  const RecordState state = records[payment.record].state;
  const char *title = paymentOutcome == PaymentOutcome::Paid ? (payment.funding ? "FUNDED" : "PAID") :
                      paymentOutcome == PaymentOutcome::Failed ? (payment.funding ? "NOT FUNDED" : "NOT PAID") :
                      state == RecordState::Vetoed ? "VETOED" : state == RecordState::Declined ? "DECLINED" :
                      payment.funding ? "FUND" : payment.countdown ? "AUTO PAY" : "PAY";
  char amount[16], left[16];
  formatCcd(payment.amount, amount, sizeof(amount));
  if (payment.newPayee && pending) {
    // Unlisted payee: the whole address, nothing shortened, so the owner can
    // compare it with the shop's before holding.
    const AgentPolicy &agent = active.agents[payment.agent];
    snprintf(line, sizeof(line), "NEW PAYEE %s CCD", amount);
    oled.drawStr(0, 10, line);
    oled.setFont(u8g2_font_5x7_tf);
    snprintf(line, sizeof(line), "%.25s", payment.recipientText);
    oled.drawStr(0, 20, line);
    snprintf(line, sizeof(line), "%.25s", payment.recipientText + 25);
    oled.drawStr(0, 28, line);
    oled.setFont(u8g2_font_6x10_tf);
    snprintf(line, sizeof(line), "By: %.16s", agent.agentId);
    oled.drawStr(0, 39, line);
    const uint64_t used = spend.agent[payment.agent] + payment.amount;
    formatCcd(agent.dailyCap > used ? agent.dailyCap - used : 0, left, sizeof(left));
    snprintf(line, sizeof(line), "Left %s %.6s", left, payment.digestHex);
    oled.drawStr(0, 50, line);
    oled.drawStr(0, 61, holdTracking ? "Keep holding to pay" : "Hold=YES   Tap=NO");
    return;
  }
  snprintf(line, sizeof(line), "%s %s CCD", title, amount);
  oled.drawStr(0, 10, line);
  snprintf(line, sizeof(line), "To: %.17s", payment.payeeLabel);
  oled.drawStr(0, 22, line);
  // A top-up names the agent whose reviewed bundle wallet receives it.
  snprintf(line, sizeof(line), "%s: %.16s", payment.funding ? "Of" : "By", active.agents[payment.agent].agentId);
  oled.drawStr(0, 34, line);
  if (reported) {
    if (paymentOutcome == PaymentOutcome::Paid) snprintf(line, sizeof(line), "Done. Tx %s", settledTx);
    else snprintf(line, sizeof(line), "Settlement failed");
    oled.drawStr(0, 46, line);
    oled.drawStr(0, 61, "Reported by host");
    return;
  }
  // Sponsored transfer: the facilitator pays the fee. "Left" is the agent's
  // allowance after this payment.
  const AgentPolicy &agent = active.agents[payment.agent];
  const uint64_t used = spend.agent[payment.agent] + (pending ? payment.amount : 0);
  formatCcd(agent.dailyCap > used ? agent.dailyCap - used : 0, left, sizeof(left));
  snprintf(line, sizeof(line), "Left %s %.6s", left, payment.digestHex);
  oled.drawStr(0, 46, line);
  if (!pending) { oled.drawStr(0, 61, signStatus); return; }
  if (payment.countdown) {
    // Inverted bar: this screen pays by itself, unlike a hold request.
    const uint32_t elapsed = requestReleased ? millis() - countdownAt : 0;
    shownSecond = elapsed / 1000;
    const uint32_t seconds = elapsed >= COUNTDOWN_MS ? 0 : (COUNTDOWN_MS - elapsed + 999) / 1000;
    snprintf(line, sizeof(line), requestReleased ? "TAP TO STOP  %us" : "Release button", static_cast<unsigned>(seconds));
    oled.drawBox(0, 51, 128, 13);
    oled.setDrawColor(0);
    oled.drawStr(2, 61, line);
    oled.setDrawColor(1);
    return;
  }
  if (holdTracking) oled.drawStr(0, 61, "Keep holding to pay");
  else if (payment.replaces) oled.drawStr(0, 61, "Replaces. Hold=YES");
  else oled.drawStr(0, 61, "Hold=YES   Tap=NO");
}

size_t currentBundlePage() {
  return pending ? (static_cast<uint32_t>(millis() - requestedAt) / BUNDLE_PAGE_MS) % bundlePages : 0;
}

// Review pages: summary, then per agent its limits and each payee's full
// address. All values come from the device's own parse of the leaves.
void drawBundleScreen() {
  char line[32], a[16], b[16];
  const uint32_t elapsed = millis() - requestedAt;
  const size_t page = currentBundlePage();
  shownPage = page;
  if (!pending) snprintf(line, sizeof(line), "%s", signStatus);
  else if (elapsed < bundlePages * BUNDLE_PAGE_MS)
    snprintf(line, sizeof(line), "Page %u/%u", static_cast<unsigned>(page + 1), static_cast<unsigned>(bundlePages));
  else snprintf(line, sizeof(line), holdTracking ? "Keep holding" : "Hold: %.8s", bundleHashHex);
  oled.drawStr(0, 61, line);
  if (page == 0) {
    snprintf(line, sizeof(line), renewOnBoard ? "RENEW epoch %llu" : "NEW BUNDLE epoch %llu", static_cast<unsigned long long>(staged.epoch));
    oled.drawStr(0, 10, line);
    formatCcd(staged.totalBudget, a, sizeof(a));
    if (bundleActive && active.totalBudget != staged.totalBudget) {
      formatCcd(active.totalBudget, b, sizeof(b));
      snprintf(line, sizeof(line), "Budget %s CCD was %s", a, b);
    } else snprintf(line, sizeof(line), "Budget %s CCD", a);
    oled.drawStr(0, 22, line);
    if (removedAgents) snprintf(line, sizeof(line), "%u agents, %u removed", staged.leafCount, static_cast<unsigned>(removedAgents));
    else snprintf(line, sizeof(line), "%u agent%s%s", staged.leafCount, staged.leafCount == 1 ? "" : "s",
                  bundleActive ? "" : ", first");
    oled.drawStr(0, 34, line);
    char when[24];
    formatUtc(staged.expiresAt, when, sizeof(when));
    oled.setFont(u8g2_font_5x7_tf);
    snprintf(line, sizeof(line), "Ends %s UTC", when);
    oled.drawStr(0, 45, line);
    oled.setFont(u8g2_font_6x10_tf);
    return;
  }
  size_t remaining = page - 1;
  for (size_t i = 0; i < staged.leafCount; ++i) {
    const AgentPolicy &agent = staged.agents[i];
    if (remaining == 0) {
      snprintf(line, sizeof(line), "%.14s %s", agent.agentId, agentChange[i] == Change::New ? "NEW" :
               agentChange[i] == Change::Changed ? "CHANGED" : "same");
      oled.drawStr(0, 10, line);
      const int previous = bundleActive ? findAgent(active, agent.agentId) : -1;
      const AgentPolicy *old = previous >= 0 ? &active.agents[previous] : nullptr;
      auto limit = [&](int y, const char *name, uint64_t value, uint64_t before) {
        formatCcd(value, a, sizeof(a));
        if (old && before != value) {
          formatCcd(before, b, sizeof(b));
          snprintf(line, sizeof(line), "%s %s was %s", name, a, b);
        } else snprintf(line, sizeof(line), "%s %s CCD", name, a);
        oled.drawStr(0, y, line);
      };
      limit(22, "Day", agent.dailyCap, old ? old->dailyCap : 0);
      limit(34, "Hold", agent.perPaymentCap, old ? old->perPaymentCap : 0);
      limit(46, "Wait15s", agent.supervisedCap, old ? old->supervisedCap : 0);
      return;
    }
    if (remaining == 1) {
      snprintf(line, sizeof(line), "%.10s wallet%s", agent.agentId, walletIsNew[i] ? " NEW" : "");
      oled.drawStr(0, 10, line);
      formatCcd(agent.autoCap, a, sizeof(a));
      formatCcd(agent.walletCap, b, sizeof(b));
      snprintf(line, sizeof(line), "Own %s/%s #%llu", a, b, static_cast<unsigned long long>(agent.badge));
      oled.drawStr(0, 22, line);
      char address[51];
      accountToBase58(agent.wallet, address);
      oled.setFont(u8g2_font_5x7_tf);
      snprintf(line, sizeof(line), "%.25s", address);
      oled.drawStr(0, 33, line);
      snprintf(line, sizeof(line), "%.25s", address + 25);
      oled.drawStr(0, 42, line);
      oled.setFont(u8g2_font_6x10_tf);
      return;
    }
    if (remaining <= 1u + agent.payeeCount) {
      const BundlePayee &payee = agent.payees[remaining - 2];
      snprintf(line, sizeof(line), "%.14s pays%s", agent.agentId, payeeIsNew[i][remaining - 2] ? " NEW" : "");
      oled.drawStr(0, 10, line);
      oled.drawStr(0, 22, payee.label);
      char address[51];
      accountToBase58(payee.address, address);
      oled.setFont(u8g2_font_5x7_tf);
      snprintf(line, sizeof(line), "%.25s", address);
      oled.drawStr(0, 33, line);
      snprintf(line, sizeof(line), "%.25s", address + 25);
      oled.drawStr(0, 42, line);
      oled.setFont(u8g2_font_6x10_tf);
      return;
    }
    remaining -= 2 + agent.payeeCount;
  }
}

// --- The board's own view of the chain (chain_watch.cpp) ----------------------
// It reads, over Wi-Fi, what the owner account and each agent wallet did, and
// shows it. It flags two things the owner never allowed: an owner-account
// transaction this board did not sign (the account's other key was used) and
// an agent paying someone outside its reviewed list or above its own cap.
// Nothing here changes what the board will sign.
struct Notice {
  char title[22], line1[22], line2[22];
  bool alert;
  uint64_t time; // block time, Unix seconds (0: summary)
};
constexpr size_t NOTICE_KEEP = 8;
constexpr uint32_t NOTICE_MS = 6000;
Notice notices[NOTICE_KEEP] = {};
size_t noticeCount = 0; // total since boot; the ring holds the last NOTICE_KEEP
size_t lastAlert = SIZE_MAX;
bool noticeShowing = false, alertOpen = false;
uint32_t noticeShownAt = 0;
unsigned chainSeen = 0, chainFlagged = 0, awaySeen = 0, awayFlagged = 0;
uint64_t ownerChecked = 0; // owner nonces below this are accounted for
const char *shownChainState = nullptr;

void drawScreen();

void updateChainWatch() {
  char owner[CHAIN_ADDRESS], wallets[CHAIN_WALLETS][CHAIN_ADDRESS];
  accountToBase58(ENROLLED_SENDER, owner);
  size_t count = 0;
  for (size_t i = 0; bundleActive && i < active.leafCount && count < CHAIN_WALLETS; ++i)
    accountToBase58(active.agents[i].wallet, wallets[count++]);
  chainWatchSet(owner, wallets, count);
}

void loadOwnerChecked() {
  Preferences prefs;
  if (prefs.begin("boop-owner", true)) { ownerChecked = prefs.getULong64("next", 0); prefs.end(); }
}

void saveOwnerChecked() {
  Preferences prefs;
  if (prefs.begin("boop-owner", false)) { prefs.putULong64("next", ownerChecked); prefs.end(); }
}

void addNotice(bool alert, bool show, uint64_t time, const char *title, const char *line1, const char *line2) {
  const size_t index = noticeCount++ % NOTICE_KEEP;
  Notice &notice = notices[index];
  snprintf(notice.title, sizeof(notice.title), "%s", title);
  snprintf(notice.line1, sizeof(notice.line1), "%s", line1);
  snprintf(notice.line2, sizeof(notice.line2), "%s", line2);
  notice.alert = alert;
  notice.time = time;
  logPrintf("BOOP_CHAIN %s %llu %s | %s | %s\n", alert ? "alert" : "seen", static_cast<unsigned long long>(time),
            notice.title, notice.line1, notice.line2);
  if (alert) { alertOpen = true; lastAlert = index; }
  if (show || alert) { noticeShowing = true; noticeShownAt = millis(); drawScreen(); }
}

void shortAddress(const char *address, char *out, size_t size) {
  const size_t n = strlen(address);
  if (n < 10) snprintf(out, size, "%s", address);
  else snprintf(out, size, "%.6s..%s", address, address + n - 4);
}

void chainTx(const ChainEvent &event) {
  int slot = -1;
  char text[51];
  for (size_t i = 0; bundleActive && i < active.leafCount; ++i) {
    accountToBase58(active.agents[i].wallet, text);
    if (!strcmp(text, event.account)) slot = static_cast<int>(i);
  }
  if (slot < 0) return; // the bundle changed since the read
  const AgentPolicy &agent = active.agents[slot];
  char amount[16], title[32], line1[32], line2[32], who[20];
  formatCcd(event.amount, amount, sizeof(amount));
  const bool outgoing = !strcmp(event.from, event.account);
  const bool transfer = !strncmp(event.type, "transfer", 8);
  bool alert = false;
  if (!transfer) {
    snprintf(title, sizeof(title), "%.10s tx", agent.agentId);
    snprintf(line1, sizeof(line1), "%.21s", event.type);
    snprintf(line2, sizeof(line2), "%s", event.success ? "On chain" : "Failed on chain");
  } else if (outgoing) {
    const char *label = nullptr;
    for (size_t p = 0; p < agent.payeeCount; ++p) {
      accountToBase58(agent.payees[p].address, text);
      if (!strcmp(text, event.to)) label = agent.payees[p].label;
    }
    shortAddress(event.to, who, sizeof(who));
    snprintf(title, sizeof(title), "%.10s paid %s", agent.agentId, amount);
    snprintf(line1, sizeof(line1), "To: %.17s", label ? label : who);
    if (!event.success) snprintf(line2, sizeof(line2), "Failed on chain");
    else if (!label) { alert = true; snprintf(line2, sizeof(line2), "NOT ON ITS LIST"); }
    else if (event.amount > agent.autoCap) { alert = true; snprintf(line2, sizeof(line2), "OVER ITS OWN CAP"); }
    else snprintf(line2, sizeof(line2), "Own wallet, on chain");
  } else {
    char owner[51];
    accountToBase58(ENROLLED_SENDER, owner);
    shortAddress(event.from, who, sizeof(who));
    snprintf(title, sizeof(title), "%.10s got %s", agent.agentId, amount);
    snprintf(line1, sizeof(line1), "From: %.15s", !strcmp(event.from, owner) ? "owner" : who);
    snprintf(line2, sizeof(line2), "%s", event.success ? "On chain" : "Failed on chain");
  }
  ++chainSeen;
  if (alert) ++chainFlagged;
  if (event.catchUp) { ++awaySeen; if (alert) ++awayFlagged; }
  addNotice(alert, !event.catchUp, event.time, title, line1, line2);
}

void chainOwner(const ChainEvent &event) {
  if (!ownerChecked) { ownerChecked = event.nonce; saveOwnerChecked(); return; } // first look: baseline
  if (event.nonce <= ownerChecked) return;
  const uint64_t last = event.nonce - ownerChecked > 32 ? ownerChecked + 32 : event.nonce;
  for (uint64_t n = ownerChecked; n < last; ++n) {
    const Record *mine = nullptr;
    for (const Record &record : records)
      if (record.state == RecordState::Approved && record.nonce == n) mine = &record;
    char title[32], line1[32], line2[32], amount[16];
    const bool renewal = !mine && publishedNonce(n);
    const VaultAction vaultSent = mine || renewal ? VaultAction::None : vaultNonceAction(n);
    if (vaultSent != VaultAction::None) {
      snprintf(title, sizeof(title), "%s", vaultSent == VaultAction::Pause ? "Agents paused" : vaultSent == VaultAction::Resume ? "Agents resumed" :
               vaultSent == VaultAction::Activate ? "Vault updated" : "Vault recalled");
      snprintf(line1, sizeof(line1), "Vault %llu", static_cast<unsigned long long>(VAULT_INDEX));
      snprintf(line2, sizeof(line2), "Boop signed n%llu", static_cast<unsigned long long>(n));
    } else if (renewal) {
      snprintf(title, sizeof(title), "Renewal on chain");
      snprintf(line1, sizeof(line1), "Epoch %llu published", static_cast<unsigned long long>(pub.epoch));
      snprintf(line2, sizeof(line2), "Boop signed n%llu", static_cast<unsigned long long>(n));
    } else if (mine) {
      formatCcd(mine->amount, amount, sizeof(amount));
      snprintf(title, sizeof(title), "%s %s CCD", mine->funding ? "Funded" : "Owner paid", amount);
      snprintf(line1, sizeof(line1), "%s %.13s", mine->funding ? "Agent" : "For", mine->agent < active.leafCount ? active.agents[mine->agent].agentId : "?");
      snprintf(line2, sizeof(line2), "Boop signed n%llu", static_cast<unsigned long long>(n));
    } else {
      snprintf(title, sizeof(title), "OWNER SPENT!");
      snprintf(line1, sizeof(line1), "Nonce %llu not signed", static_cast<unsigned long long>(n));
      snprintf(line2, sizeof(line2), "by Boop. Check keys");
    }
    const bool ours = mine || renewal || vaultSent != VaultAction::None;
    ++chainSeen;
    if (!ours) ++chainFlagged;
    if (event.catchUp) { ++awaySeen; if (!ours) ++awayFlagged; }
    addNotice(!ours, !event.catchUp, 0, title, line1, line2);
  }
  ownerChecked = event.nonce;
  saveOwnerChecked();
}

void handleChainEvent(const ChainEvent &event) {
  if (event.kind == ChainEvent::Tx) chainTx(event);
  else if (event.kind == ChainEvent::OwnerNonce) {
    ownerNextNonce = event.nonce;
    ownerNonceAt = millis();
    chainOwner(event);
  }
  else if (event.kind == ChainEvent::RoundDone && awaySeen) {
    char line1[32], line2[32];
    snprintf(line1, sizeof(line1), "%u payment%s", awaySeen, awaySeen == 1 ? "" : "s");
    snprintf(line2, sizeof(line2), "%u flagged", awayFlagged);
    addNotice(false, true, 0, "While you were away", line1, line2);
  }
}

const char *requestName() {
  if (!pending) return "idle";
  switch (requestKind) {
    case RequestKind::Payment: return "payment";
    case RequestKind::Bundle: return "bundle";
    case RequestKind::Demo: return "demo";
    case RequestKind::Settings: return "wifi change";
    case RequestKind::Key: return keyRequest.action == KeyAction::Show ? "show key" : keyRequest.action == KeyAction::Delete ? "delete key" : "add key";
    case RequestKind::Vault: return vaultAsk == VaultAction::Pause ? "pause agents" : vaultAsk == VaultAction::Resume ? "resume agents" : "recall vault";
    default: return "idle";
  }
}

// The board's status page data (web_page.cpp). Public facts only.
void webStatusJson(String &out) {
  JsonDocument doc;
  char text[65]; // fits a 32-byte hex key (64 + 1) and a base58 address
  doc["key"] = paymentKeyReady;
  doc["display"] = displayReady;
  doc["wifi"] = wifiState();
  doc["ssid"] = wifiSsid();
  doc["chain"] = chainWatchState();
  doc["clock"] = chainWatchClock();
  doc["request"] = requestName();
  doc["seen"] = chainSeen;
  doc["flagged"] = chainFlagged;
  doc["lastSignedNonce"] = lastSignedNonce;
  doc["wired"] = usbWired();
  const char *problem = renewProblem();
  doc["canRenew"] = problem == nullptr;
  doc["renewNote"] = problem ? problem : "";
  if (pending && requestKind == RequestKind::Bundle) {
    char code[9];
    snprintf(code, sizeof(code), "%.8s", bundleHashHex);
    doc["pendingCode"] = code;
    doc["pendingRenewal"] = renewOnBoard;
    doc["pendingEpoch"] = staged.epoch;
  }
  if (pending && requestKind == RequestKind::Key) {
    JsonObject k = doc["pendingKey"].to<JsonObject>();
    k["action"] = keyActionWord(keyRequest.action);
    k["name"] = keyRequest.action == KeyAction::Import ? keyRequest.name : walletAt(keyRequest.slot).name;
  }
  {
    JsonObject limits = doc["limits"].to<JsonObject>();
    limits["agents"] = MAX_LEAVES;
    limits["payees"] = MAX_PAYEES;
    limits["budget"] = MAX_TOTAL_BUDGET;
    limits["payment"] = MAX_PAYMENT_MICROCCD;
    limits["wallets"] = WALLET_SLOTS;
  }
  hexEncode(paymentPublicKey, 32, text);
  doc["deviceKey"] = text;
  JsonArray wallets = doc["wallets"].to<JsonArray>();
  for (size_t i = 0; i < WALLET_SLOTS; ++i) {
    const WalletInfo &wallet = walletAt(i);
    if (!wallet.used) continue;
    JsonObject w = wallets.add<JsonObject>();
    w["name"] = wallet.name;
    accountToBase58(wallet.address, text);
    w["address"] = text;
  }
  {
    static const char *names[] = {"none", "laptop", "reading nonce", "sending", "on chain", "failed"};
    JsonObject p = doc["publish"].to<JsonObject>();
    p["state"] = names[static_cast<uint8_t>(pub.state) % 6];
    p["epoch"] = pub.epoch;
    p["nonce"] = pub.nonce;
    p["tries"] = pub.tries;
    char text[65];
    snprintf(text, sizeof(text), "%s", pub.tx); p["tx"] = text;
    snprintf(text, sizeof(text), "%s", pub.block); p["block"] = text;
    snprintf(text, sizeof(text), "%s", pub.error); p["error"] = text;
    p["retry"] = pub.state == PubState::Failed && bundleActive && pub.epoch == active.epoch && pub.tries < PUBLISH_TRIES;
  }
  {
    static const char *names[] = {"idle", "reading nonce", "sending", "on chain", "failed"};
    JsonObject v = doc["vault"].to<JsonObject>();
    v["index"] = VAULT_INDEX;
    v["subindex"] = VAULT_SUBINDEX;
    v["paused"] = vault.paused;
    v["state"] = names[static_cast<uint8_t>(vaultState) % 5];
    v["running"] = vaultActionWord(vaultRunning);
    v["adminNonce"] = vault.adminNonce;
    v["epoch"] = vaultActivatedEpoch; // newest permission this board activated in the vault
    const char *activateNote = vaultActivateProblem();
    v["canActivate"] = activateNote == nullptr;
    char text[65];
    snprintf(text, sizeof(text), "%s", vault.tx); v["tx"] = text;
    snprintf(text, sizeof(text), "%s", vaultError); v["error"] = text;
    const char *pause = vaultProblem(VaultAction::Pause), *resume = vaultProblem(VaultAction::Resume), *recall = vaultProblem(VaultAction::Recall);
    v["canPause"] = pause == nullptr && !vault.paused;
    v["canResume"] = resume == nullptr;
    v["canRecall"] = recall == nullptr;
    v["note"] = vault.paused ? (resume ? resume : "") : (pause ? pause : "");
  }
  doc["bundleFile"] = bundleActive && pub.state == PubState::OnChain && pub.epoch == active.epoch;
  accountToBase58(ENROLLED_SENDER, text);
  doc["owner"] = text;
  if (bundleActive) {
    JsonObject bundle = doc["bundle"].to<JsonObject>();
    bundle["epoch"] = active.epoch;
    bundle["issuedAt"] = active.issuedAt;
    bundle["expiresAt"] = active.expiresAt;
    bundle["budget"] = active.totalBudget;
    bundle["spent"] = spend.total;
  } else doc["bundle"] = nullptr;
  JsonArray agents = doc["agents"].to<JsonArray>();
  for (size_t i = 0; bundleActive && i < active.leafCount; ++i) {
    const AgentPolicy &agent = active.agents[i];
    JsonObject a = agents.add<JsonObject>();
    a["id"] = agent.agentId;
    accountToBase58(agent.wallet, text);
    a["wallet"] = text;
    a["badge"] = agent.badge;
    a["day"] = agent.dailyCap;
    a["spent"] = spend.agent[i];
    a["auto"] = agent.autoCap;
    a["countdown"] = agent.supervisedCap;
    a["hold"] = agent.perPaymentCap;
    a["topup"] = agent.walletCap;
    a["key"] = walletFind(agent.wallet) >= 0;
    JsonArray payees = a["payees"].to<JsonArray>();
    for (size_t p = 0; p < agent.payeeCount; ++p) {
      JsonObject payee = payees.add<JsonObject>();
      payee["label"] = agent.payees[p].label;
      accountToBase58(agent.payees[p].address, text);
      payee["address"] = text;
    }
  }
  JsonArray list = doc["notices"].to<JsonArray>();
  for (size_t i = noticeCount > NOTICE_KEEP ? noticeCount - NOTICE_KEEP : 0; i < noticeCount; ++i) {
    const Notice &notice = notices[i % NOTICE_KEEP];
    JsonObject n = list.add<JsonObject>();
    n["alert"] = notice.alert;
    n["time"] = notice.time;
    n["title"] = notice.title;
    n["line1"] = notice.line1;
    n["line2"] = notice.line2;
  }
  JsonArray decisions = doc["records"].to<JsonArray>();
  for (const Record &record : records) {
    if (record.state == RecordState::Free || !bundleActive || record.epoch != active.epoch) continue;
    JsonObject r = decisions.add<JsonObject>();
    r["state"] = stateName(record.state);
    r["amount"] = record.amount;
    r["nonce"] = record.nonce;
    r["funding"] = record.funding != 0;
    r["agent"] = record.agent < active.leafCount ? active.agents[record.agent].agentId : "?";
  }
  serializeJson(doc, out);
}

void drawNotice(const Notice &notice, bool alert) {
  if (alert) { oled.drawBox(0, 0, 128, 64); oled.setDrawColor(0); }
  oled.drawStr(0, 10, alert ? "! CHAIN ALERT" : "ON CHAIN");
  oled.drawStr(0, 24, notice.title);
  oled.drawStr(0, 36, notice.line1);
  oled.drawStr(0, 48, notice.line2);
  oled.drawStr(0, 62, alert ? "Press to dismiss" : "Seen by this device");
  oled.setDrawColor(1);
}

// Two rounded robot eyes that look around and blink. Paused: eyes shut.
// faceAdvance moves them; the screen is redrawn only when they changed (the
// display bus is slow, about 0.1 s a frame).
int16_t faceX = 0, faceY = 0, faceGoalX = 0, faceGoalY = 0, faceHeight = 30;
uint32_t faceNextLook = 0, faceNextBlink = 0, faceBlinkAt = 0;
bool faceAdvance() {
  const uint32_t now = millis();
  if (static_cast<int32_t>(now - faceNextLook) >= 0) {
    const uint32_t r = esp_random();
    faceGoalX = static_cast<int16_t>(r % 21) - 10;        // -10..10
    faceGoalY = static_cast<int16_t>((r >> 8) % 9) - 4;    // -4..4
    if ((r >> 16) % 3 == 0) { faceGoalX = 0; faceGoalY = 0; } // often back to centre
    faceNextLook = now + 1200 + (r >> 20) % 2600;
  }
  if (static_cast<int32_t>(now - faceNextBlink) >= 0) { faceBlinkAt = now; faceNextBlink = now + 2500 + esp_random() % 3500; }
  const int16_t x = faceX + (faceGoalX - faceX) / 2 + (faceGoalX > faceX) - (faceGoalX < faceX);
  const int16_t y = faceY + (faceGoalY - faceY) / 2 + (faceGoalY > faceY) - (faceGoalY < faceY);
  const uint32_t since = now - faceBlinkAt;
  const int16_t full = 30;
  const int16_t h = since >= 240 ? full : since < 120 ? full - static_cast<int16_t>(since * (full - 4) / 120)
                                                     : 4 + static_cast<int16_t>((since - 120) * (full - 4) / 120);
  const bool changed = x != faceX || y != faceY || h != faceHeight;
  faceX = x; faceY = y; faceHeight = h;
  return changed;
}

void drawFace() {
  const int16_t width = 30, centreY = 26 + faceY;
  for (int16_t side = 0; side < 2; ++side) {
    const int16_t cx = (side ? 88 : 40) + faceX;
    if (vault.paused) oled.drawBox(cx - width / 2, centreY + 2, width, 4); // shut
    else {
      const int16_t h = faceHeight < 4 ? 4 : faceHeight;
      oled.drawRBox(cx - width / 2, centreY - h / 2, width, h, h >= 14 ? 7 : h / 2);
    }
  }
  oled.setFont(u8g2_font_5x7_tf);
  const uint64_t clock = chainWatchClock();
  const char *caption = vault.paused ? "agents paused" : !bundleActive ? "no permission" :
                        (clock && clock >= active.expiresAt) ? "renew today" : "boop";
  oled.drawStr((128 - static_cast<int16_t>(strlen(caption)) * 5) / 2, 62, caption);
  oled.setFont(u8g2_font_6x10_tf);
}

bool faceDue() {
  return displayReady && !pending && requestKind == RequestKind::Idle && !alertOpen && !noticeShowing && !webSetupMode() &&
         static_cast<uint32_t>(millis() - lastActivityAt) >= FACE_AFTER_MS;
}

void drawScreen() {
  if (!displayReady) return;
  oled.clearBuffer();
  oled.setFont(u8g2_font_6x10_tf);
  if (requestKind == RequestKind::Payment) {
    drawPaymentScreen();
    oled.sendBuffer();
    return;
  }
  if (requestKind == RequestKind::Bundle) {
    drawBundleScreen();
    oled.sendBuffer();
    return;
  }
  if (requestKind == RequestKind::Settings) {
    char line[40];
    snprintf(line, sizeof(line), "CHANGE WIFI? code %s", proposalCode);
    oled.drawStr(0, 10, line);
    // The whole name, in the small font: 25 characters a line.
    oled.setFont(u8g2_font_5x7_tf);
    snprintf(line, sizeof(line), "%.25s", proposedSsid);
    oled.drawStr(0, 22, line);
    if (strlen(proposedSsid) > 25) { snprintf(line, sizeof(line), "%.7s", proposedSsid + 25); oled.drawStr(0, 31, line); }
    oled.drawStr(0, 42, proposedScanned ? "Network seen nearby" : "NOT SEEN IN SCAN");
    oled.drawStr(0, 51, "Same code on the phone?");
    oled.setFont(u8g2_font_6x10_tf);
    oled.drawStr(0, 61, holdTracking ? "Keep holding" : "Hold=YES   Tap=NO");
    oled.sendBuffer();
    return;
  }
  if (requestKind == RequestKind::Key) {
    char line[40];
    const bool adding = keyRequest.action == KeyAction::Import;
    snprintf(line, sizeof(line), "%s KEY? %s", keyRequest.action == KeyAction::Show ? "SHOW" : adding ? "ADD" : "DELETE", keyRequest.code);
    oled.drawStr(0, 10, line);
    oled.setFont(u8g2_font_5x7_tf);
    snprintf(line, sizeof(line), "Wallet: %.16s", adding ? keyRequest.name : walletAt(keyRequest.slot).name);
    oled.drawStr(0, 21, line);
    snprintf(line, sizeof(line), "%.25s", keyRequest.address);
    oled.drawStr(0, 30, line);
    snprintf(line, sizeof(line), "%.25s", keyRequest.address + 25);
    oled.drawStr(0, 38, line);
    oled.drawStr(0, 49, keyRequest.action == KeyAction::Delete ? "Gone for good. Same code?" : "Same code on the page?");
    oled.setFont(u8g2_font_6x10_tf);
    oled.drawStr(0, 61, holdTracking ? "Keep holding" : "Hold=YES   Tap=NO");
    oled.sendBuffer();
    return;
  }
  if (requestKind == RequestKind::Vault) {
    char line[40];
    oled.drawStr(0, 10, vaultAsk == VaultAction::Pause ? "PAUSE AGENTS?" : vaultAsk == VaultAction::Resume ? "RESUME AGENTS?" : "RECALL VAULT?");
    oled.setFont(u8g2_font_5x7_tf);
    snprintf(line, sizeof(line), "Vault %llu on testnet", static_cast<unsigned long long>(VAULT_INDEX));
    oled.drawStr(0, 21, line);
    if (vaultAsk == VaultAction::Pause) { oled.drawStr(0, 31, "Agents stop paying from"); oled.drawStr(0, 40, "the vault, and the device"); oled.drawStr(0, 49, "refuses owner payments."); }
    else if (vaultAsk == VaultAction::Resume) { oled.drawStr(0, 31, "Agents may pay again"); oled.drawStr(0, 40, "within today's limits."); }
    else { oled.drawStr(0, 31, "All vault CCD goes back"); oled.drawStr(0, 40, "to the owner account."); oled.drawStr(0, 49, "Agents stay paused."); }
    oled.setFont(u8g2_font_6x10_tf);
    oled.drawStr(0, 61, holdTracking ? "Keep holding" : "Hold=YES   Tap=NO");
    oled.sendBuffer();
    return;
  }
  if (requestKind == RequestKind::Idle && webSetupMode()) {
    char line[32];
    oled.drawStr(0, 10, webCanStopSetup() ? "WIFI SETUP  Tap=stop" : "WIFI SETUP");
    oled.drawStr(0, 22, "Phone: join Wi-Fi");
    oled.drawStr(0, 34, webSetupSsid());
    snprintf(line, sizeof(line), "Pass %s", webSetupPassword());
    oled.drawStr(0, 46, line);
    oled.drawStr(0, 61, "Open 192.168.4.1");
    oled.sendBuffer();
    return;
  }
  if (requestKind == RequestKind::Idle) {
    if (alertOpen && lastAlert < NOTICE_KEEP) { drawNotice(notices[lastAlert], true); oled.sendBuffer(); return; }
    if (noticeShowing && noticeCount) { drawNotice(notices[(noticeCount - 1) % NOTICE_KEEP], false); oled.sendBuffer(); return; }
    faceShowing = faceDue();
    if (faceShowing) { drawFace(); oled.sendBuffer(); return; }
    char line[32], left[16], total[16];
    const char *chain = chainWatchState();
    shownChainState = chain;
    if (strcmp(chain, "off") == 0) oled.drawStr(0, 10, "BOOP / TESTNET");
    else {
      snprintf(line, sizeof(line), chainSeen ? "BOOP chain %s +%u" : "BOOP chain %s", chain, chainSeen);
      oled.drawStr(0, 10, line);
    }
    if (usbWired()) {
      // Wired to a computer: the status page offers renewals and settings.
      oled.setFont(u8g2_font_5x7_tf);
      oled.drawStr(113, 7, "USB");
      oled.setFont(u8g2_font_6x10_tf);
    }
    if (vault.paused) snprintf(line, sizeof(line), "AGENTS PAUSED. WiFi %s", wifiLabel());
    else snprintf(line, sizeof(line), "%s WiFi %s", paymentKeyReady ? "Key ok." : "NO KEY.", wifiLabel());
    oled.drawStr(0, 22, line);
    if (bundleActive) {
      // The 24-hour reminder. The clock is the explorer's, for display only.
      const uint64_t now = chainWatchClock();
      const bool expired = now && now >= active.expiresAt;
      if (!now) snprintf(line, sizeof(line), "Bundle epoch %llu", static_cast<unsigned long long>(active.epoch));
      else if (expired) snprintf(line, sizeof(line), "Epoch %llu EXPIRED", static_cast<unsigned long long>(active.epoch));
      else {
        const uint64_t left = active.expiresAt - now;
        snprintf(line, sizeof(line), "Epoch %llu ends %lluh%02llum", static_cast<unsigned long long>(active.epoch),
                 static_cast<unsigned long long>(left / 3600), static_cast<unsigned long long>(left % 3600 / 60));
      }
      oled.drawStr(0, 34, line);
      formatCcd(active.totalBudget - spend.total, left, sizeof(left));
      formatCcd(active.totalBudget, total, sizeof(total));
      if (expired) snprintf(line, sizeof(line), "Renew: sign today");
      else snprintf(line, sizeof(line), "Left %s/%s CCD", left, total);
      oled.drawStr(0, 46, line);
    } else {
      oled.drawStr(0, 34, "No bundle loaded");
      oled.drawStr(0, 46, "Payments blocked");
    }
    oled.drawStr(0, 61, signStatus);
    oled.sendBuffer();
    return;
  }
  oled.drawStr(0, 10, "BOOP / SIGNING TEST");
  oled.drawStr(0, 22, "DEMO 0.05 CCD / TEST");
  oled.drawStr(0, 34, "To: data-service");
  oled.drawStr(0, 46, "NO FUNDS WILL MOVE");
  char status[24];
  if (pending) snprintf(status, sizeof(status), holdTracking ? "Keep holding" : "Hold: %.8s", challenge);
  else snprintf(status, sizeof(status), "%s", signStatus);
  oled.drawStr(0, 61, status);
  oled.sendBuffer();
}

// End the current request with a visible reason.
void finishRequest(const char *reason) {
  setPending(false); // also restarts the idle timer: the result stays readable
  requestReleased = false;
  resultShownAt = millis();
  signStatus = reason;
  logPrintf("BOOP_STATUS %s\n", reason);
  drawScreen();
}

// End a pending payment without a signature, durably.
void settleRequest(RecordState state, const char *reason) {
  records[payment.record].state = state;
  // The owner said no: the next payment needs a hold, or a tap while idle.
  if (state == RecordState::Vetoed || state == RecordState::Declined) countdownsLeft = 0;
  // If this write fails the stored record is still Pending, which a restart
  // reads as aborted: never approved.
  saveRecord(payment.record);
  finishRequest(reason);
  logPrintf("BOOP_PAY_DONE %s %s\n", payment.digestHex, stateName(state));
}

void cancelRequest(const char *reason, RecordState state = RecordState::Aborted) {
  // A cancel with nothing pending must not overwrite the last result.
  if (!pending) { logLine("BOOP_STATUS Idle"); return; }
  if (requestKind == RequestKind::Settings) {
    webProposalResult(false);
    requestKind = RequestKind::Idle;
    finishRequest(reason);
    return;
  }
  if (requestKind == RequestKind::Key) {
    keyRequest.state = KeyState::Refused;
    wipeKeySeed();
    requestKind = RequestKind::Idle;
    finishRequest(reason);
    return;
  }
  if (requestKind == RequestKind::Vault) {
    vaultAsk = VaultAction::None;
    requestKind = RequestKind::Idle;
    finishRequest(reason);
    return;
  }
  renewOnBoard = false;
  if (requestKind == RequestKind::Payment) settleRequest(state, reason);
  else finishRequest(reason);
}

bool buttonTouched() { return vetoEdge || rawPressed || stablePressed || digitalRead(BUTTON_PIN) == LOW; }

bool isAgentWallet(const uint8_t address[32]) {
  for (size_t i = 0; i < active.leafCount; ++i)
    if (!memcmp(active.agents[i].wallet, address, 32)) return true;
  return false;
}

bool isListedPayee(const AgentPolicy &agent, const uint8_t address[32]) {
  for (size_t p = 0; p < agent.payeeCount; ++p)
    if (!memcmp(agent.payees[p].address, address, 32)) return true;
  return false;
}

// Everything is checked again here, right before signing.
const char *paymentProblem() {
  const AgentPolicy &agent = active.agents[payment.agent];
  if (!recordsOk || !bundleActive || payment.agent >= active.leafCount || records[payment.record].epoch != active.epoch ||
      records[payment.record].state != RecordState::Pending) return "Request invalid";
  // Paused means paused: no owner payment or top-up either, until the board resumes.
  if (vault.paused || vaultRunning == VaultAction::Pause || vaultRunning == VaultAction::Recall) return "Agents paused";
  if (payment.funding ? memcmp(payment.recipient, agent.wallet, 32) != 0 :
      !isListedPayee(agent, payment.recipient) && (!payment.newPayee || payment.countdown || isAgentWallet(payment.recipient)))
    return "Payee not allowed";
  if (payment.amount > (payment.funding ? agent.walletCap : payment.countdown ? agent.supervisedCap : agent.perPaymentCap) ||
      spend.agent[payment.agent] + payment.amount > agent.dailyCap ||
      spend.total + payment.amount > active.totalBudget) return "Over budget";
  if (payment.expiry > active.expiresAt) return "Lease expired";
  // Link: the host answered recently. Chain time is host-reported; the chain
  // itself enforces the expiry. This catches a payment that is already too late.
  const uint32_t age = millis() - linkAt;
  if (!linkSeen || age >= LINK_TIMEOUT_MS) return "Link lost";
  if (linkChainTime + age / 1000 >= payment.expiry) return "Request expired";
  return nullptr;
}

void approvePayment() {
  setPending(false); // Consume before signing: holds cannot sign twice.
  if (const char *problem = paymentProblem()) { settleRequest(RecordState::Aborted, problem); return; }
  // Reserve durably before a signature exists: after this write the request
  // can only ever produce this one signature.
  Record &record = records[payment.record];
  record.state = RecordState::Approved;
  if (!saveRecord(payment.record)) {
    record.state = RecordState::Aborted;
    recordsOk = false; // Stored state unknown until the next boot reads it.
    finishRequest("Record store failed");
    return;
  }
  char encoded[129];
  const bool ready = signWithPaymentKey(payment.digest, 32, encoded);
  // A touch wins until the signature exists.
  if (payment.countdown && buttonTouched()) {
    memset(encoded, 0, sizeof(encoded));
    if (!saveRecordState(payment.record, RecordState::Vetoed)) recordsOk = false;
    settleRequest(RecordState::Vetoed, "VETOED");
    return;
  }
  spend.agent[payment.agent] += payment.amount;
  spend.total += payment.amount;
  if (payment.nonce > lastSignedNonce) {
    lastSignedNonce = payment.nonce;
    saveNonce(); // Also rebuilt from the record above if this write is lost.
  }
  if (!ready) { finishRequest("Payment key failed"); return; } // Stays reserved.
  if (!payment.countdown) countdownsLeft = COUNTDOWN_RUN;
  else if (countdownsLeft) --countdownsLeft;
  logPrintf("BOOP_PAYSIG %s %s\n", payment.digestHex, encoded);
  paymentOutcome = PaymentOutcome::AwaitingResult;
  signStatus = "Approved. Sending";
  drawScreen();
}

void startPublish();

// Store the reviewed bundle, start its epoch's spend at zero, then sign it.
void approveBundle() {
  setPending(false);
  if (staged.epoch <= newest.epoch) { finishRequest("Bundle superseded"); return; }
  staged.format = BUNDLE_FORMAT;
  Preferences prefs;
  const bool stored = prefs.begin("boop-bundle", false) &&
                      prefs.putBytes("active", &staged, sizeof(staged)) == sizeof(staged);
  prefs.end();
  if (!stored) { finishRequest("Bundle store failed"); return; }
  active = staged;
  bundleActive = true;
  updateChainWatch();
  newest = {active.format, active.epoch, active.issuedAt};
  // Records of earlier epochs no longer count; their slots become free.
  spend = {};
  saveNonce();
  encodingOk = rootMatches(active);
  const bool mine = renewOnBoard;
  renewOnBoard = false;
  char encoded[129];
  if (!signWithPaymentKey(bundleDigest, 32, encoded)) { finishRequest("Payment key failed"); return; }
  // Kept for /bundle.json; the laptop path publishes its own copy.
  pub = {};
  pub.epoch = active.epoch;
  parseHex(encoded, 128, pub.signature, sizeof(pub.signature));
  pub.state = mine ? PubState::WaitNonce : PubState::HostPublishes;
  savePublished();
  logPrintf("%s %s %s\n", mine ? "BOOP_RENEW_SIG" : "BOOP_BUNDLE_SIG", bundleHashHex, encoded);
  requestKind = RequestKind::Idle;
  signStatus = "Bundle active";
  if (mine) startPublish();
  drawScreen();
}

// --- Board renewals: building, publishing, serving ----------------------------
// "BOOP1" | epoch | bundle id, as bundle.ts commitmentData.
void commitmentData(const Bundle &bundle, uint8_t *out) {
  memcpy(out, "BOOP1", 5);
  putU64(out + 5, bundle.epoch);
  memcpy(out + 13, bundle.envelopeHash, 32);
}

bool publishedNonce(uint64_t nonce) {
  for (uint64_t used : pub.nonces) if (used && used == nonce) return true;
  return false;
}

const char *renewProblem() {
  if (!usbWired()) return "Read-only: plug the device into a computer (its USB port, not COM) to change anything";
  if (!bundleActive) return "No bundle on the device yet: activate the first one from the laptop";
  if (!encodingOk) return "This device cannot rebuild the stored bundle";
  if (!paymentKeyReady || !displayReady) return "The device is not ready (key or display)";
  if (pending || staging) return "The device is busy with another request";
  if (webSetupMode()) return "Wi-Fi setup is open";
  if (pub.state == PubState::WaitNonce || pub.state == PubState::Sending) return "A renewal is being published";
  if (vaultBusy()) return "A vault message is being sent";
  if (strcmp(chainWatchState(), "ok") != 0) return "The device cannot read the chain yet";
  const uint64_t now = chainWatchClock();
  if (!now) return "The device's clock is not set yet";
  if (now < newest.issuedAt) return "The device's clock is behind the last bundle";
  if (newest.issuedAt && now > newest.issuedAt + CLOCK_JUMP_MAX) return "The device's clock looks wrong";
  return nullptr;
}

void publishFailed(const char *why) {
  pub.state = PubState::Failed;
  snprintf(pub.error, sizeof(pub.error), "%s", why);
  savePublished();
  signStatus = "Publish failed";
  logPrintf("BOOP_PUBLISH failed %s\n", why);
  drawScreen();
}

// The hold already approved this bundle and its publication; what remains is
// the owner nonce, read fresh from the chain first.
void startPublish() {
  ++pub.tries;
  pub.state = PubState::WaitNonce;
  pub.error[0] = 0;
  savePublished();
  publishPokeAt = millis();
  chainWatchPoke();
  signStatus = "Publishing renewal";
  logPrintf("BOOP_PUBLISH start epoch=%llu try=%u\n", static_cast<unsigned long long>(pub.epoch), pub.tries);
  drawScreen();
}

// RegisterData from the owner account: header (sender, nonce, energy, payload
// size, expiry) and payload, signed as SHA256(header | payload) by key 1.
void sendCommitment() {
  const uint64_t now = chainWatchClock();
  if (!now) { publishFailed("Device clock not set"); return; }
  const uint64_t nonce = ownerNextNonce;
  uint8_t tx[60 + COMMIT_PAYLOAD];
  memcpy(tx, ENROLLED_SENDER, 32);
  putU64(tx + 32, nonce);
  putU64(tx + 40, COMMIT_ENERGY);
  tx[48] = 0; tx[49] = 0; tx[50] = 0; tx[51] = COMMIT_PAYLOAD;
  putU64(tx + 52, now + 600);
  tx[60] = 21; tx[61] = 0; tx[62] = COMMIT_DATA;
  commitmentData(active, tx + 63);
  uint8_t digest[32];
  sha256(tx, sizeof(tx), digest);
  // Record the nonce before the signature exists: the chain watch then knows it as ours.
  pub.nonce = nonce;
  if (pub.tries >= 1 && pub.tries <= PUBLISH_TRIES) pub.nonces[pub.tries - 1] = nonce;
  pub.state = PubState::Sending;
  pub.tx[0] = pub.block[0] = 0;
  savePublished();
  if (nonce > lastSignedNonce) { lastSignedNonce = nonce; saveNonce(); }
  char signature[129], hex[2 * sizeof(tx) + 1];
  if (!signWithPaymentKey(digest, 32, signature)) { publishFailed("Payment key failed"); return; }
  hexEncode(tx, sizeof(tx), hex);
  if (!chainPublish(hex, signature)) { publishFailed("Publisher busy"); return; }
  logPrintf("BOOP_PUBLISH sending epoch=%llu nonce=%llu\n", static_cast<unsigned long long>(pub.epoch),
            static_cast<unsigned long long>(nonce));
}

void publishStep() {
  if (pub.state == PubState::WaitNonce) {
    if (ownerNonceAt && static_cast<int32_t>(ownerNonceAt - publishPokeAt) >= 0 && ownerNextNonce) sendCommitment();
    else if (millis() - publishPokeAt > 45000) publishFailed("Owner nonce not read");
    return;
  }
  if (pub.state != PubState::Sending) return;
  const ChainPublishStatus status = chainPublishStatus();
  if (status.hash[0] && strcmp(status.hash, pub.tx) != 0) {
    snprintf(pub.tx, sizeof(pub.tx), "%s", status.hash);
    savePublished();
    logPrintf("BOOP_PUBLISH accepted %s\n", pub.tx);
  }
  if (status.state == ChainPublishStatus::Done) {
    pub.state = PubState::OnChain;
    snprintf(pub.block, sizeof(pub.block), "%s", status.block);
    savePublished();
    signStatus = "Renewed on chain";
    vaultActivateWanted = true; // next: hand the same permission to the vault
    logPrintf("BOOP_PUBLISH done %s %s\n", pub.tx, pub.block);
    drawScreen();
  } else if (status.state == ChainPublishStatus::Failed) publishFailed(status.error);
}

// --- Vault: pause, resume, recall -------------------------------------------
void loadVault() {
  Preferences prefs;
  VaultStore stored = {};
  if (prefs.begin("boop-vault", true)) {
    if (prefs.getBytes("state", &stored, sizeof(stored)) == sizeof(stored) && stored.format == 2) vault = stored;
    vaultActivatedEpoch = prefs.getULong64("activated", 0);
  }
  prefs.end();
  // A board renewal on chain that this board has not yet activated in the vault.
  vaultActivateWanted = bundleActive && pub.state == PubState::OnChain && pub.epoch == active.epoch && active.epoch > vaultActivatedEpoch;
}
void saveVaultActivated() {
  Preferences prefs;
  if (prefs.begin("boop-vault", false)) prefs.putULong64("activated", vaultActivatedEpoch);
  prefs.end();
}

// Why the board cannot activate its published permission in the vault now (nullptr: it can).
const char *vaultActivateProblem() {
  if (!bundleActive || pub.state != PubState::OnChain || pub.epoch != active.epoch) return "No device-published permission to activate";
  if (active.epoch <= vaultActivatedEpoch) return "The vault already has this permission";
  if (!paymentKeyReady) return "The device is not ready";
  if (pending || staging) return "The device is busy with another request";
  if (vaultBusy()) return "A vault message is being sent";
  if (strcmp(chainWatchState(), "ok") != 0) return "The device cannot read the chain yet";
  const uint64_t now = chainWatchClock();
  if (!now) return "The device's clock is not set yet";
  if (now >= active.expiresAt) return "The permission has expired";
  return nullptr;
}

// Same path as pause/resume (fresh owner nonce, wallet-proxy, followed to the
// end), but the parameter is the published envelope and its stored signature.
void startVaultActivate() {
  vaultActivateWanted = false;
  vaultActivatingEpoch = active.epoch;
  vaultRunning = VaultAction::Activate;
  vaultState = VaultState::WaitNonce;
  vaultError[0] = 0;
  vaultPokeAt = millis();
  chainWatchPoke();
  signStatus = "Updating vault";
  logPrintf("BOOP_VAULT activate epoch=%llu\n", static_cast<unsigned long long>(vaultActivatingEpoch));
  drawScreen();
}
void saveVault() {
  vault.format = 2;
  Preferences prefs;
  if (prefs.begin("boop-vault", false)) prefs.putBytes("state", &vault, sizeof(vault));
  prefs.end();
}

const char *vaultProblem(VaultAction action, bool onBoard) {
  // Pausing is a safety action: allowed from the page over Wi-Fi too. The hold
  // on the board is what approves it. From the page, resume and recall need
  // the wired page; asked on the board itself (long hold), resume does not.
  if (action != VaultAction::Pause && !onBoard && !usbWired()) return "Read-only: plug the device into a computer (its USB port, not COM) to resume or recall";
  if (!paymentKeyReady || !displayReady) return "The device is not ready (key or display)";
  if (pending || staging) return "The device is busy with another request";
  if (webSetupMode()) return "Wi-Fi setup is open";
  if (vaultBusy()) return "A vault message is being sent";
  if (pub.state == PubState::WaitNonce || pub.state == PubState::Sending) return "A renewal is being published";
  if (strcmp(chainWatchState(), "ok") != 0) return "The device cannot read the chain yet";
  if (!chainWatchClock()) return "The device's clock is not set yet";
  if (action == VaultAction::Resume && !vault.paused) return "The vault is not paused";
  return nullptr;
}

bool startVaultRequest(VaultAction action, bool onBoard = false) {
  if (vaultProblem(action, onBoard)) return false;
  vaultAsk = action;
  requestKind = RequestKind::Vault;
  setPending(true);
  requestReleased = false;
  holdTracking = false;
  requestedAt = millis();
  logPrintf("BOOP_PENDING vault %s\n", vaultActionWord(action));
  drawScreen();
  return true;
}

// The newest vault message never reached the chain: its owner nonce is not
// ours, so another transaction with that nonce raises the alert as usual.
void vaultDropNewest() {
  vault.ownerNonces[0] = 0;
  vault.accepted[0] = 0;
  saveVault();
}

void vaultFailed(const char *why) {
  vaultState = VaultState::Failed;
  vaultRunning = VaultAction::None;
  snprintf(vaultError, sizeof(vaultError), "%s", why);
  signStatus = "Vault not changed";
  logPrintf("BOOP_VAULT failed %s\n", why);
  drawScreen();
}

// The hold approved it: sign "boop:vault:v1" | index | subindex | action |
// nonce | expiry (big-endian) as an owner account message, then send it.
void approveVault() {
  setPending(false);
  requestKind = RequestKind::Idle;
  const VaultAction action = vaultAsk;
  vaultAsk = VaultAction::None;
  const uint64_t now = chainWatchClock();
  if (!now) { vaultFailed("Device clock not set"); return; }
  // Nonces only go up: the clock, or one more than the last, whichever is higher.
  vaultMessageNonce = now > vault.adminNonce ? now : vault.adminNonce + 1;
  vaultMessageExpiry = now + VAULT_MESSAGE_LIFETIME;
  uint8_t message[13 + 8 + 8 + 1 + 8 + 8];
  memcpy(message, "boop:vault:v1", 13);
  putU64(message + 13, VAULT_INDEX);
  putU64(message + 21, VAULT_SUBINDEX);
  message[29] = static_cast<uint8_t>(action);
  putU64(message + 30, vaultMessageNonce);
  putU64(message + 38, vaultMessageExpiry);
  uint8_t framed[32 + 8 + sizeof(message)], digest[32];
  memcpy(framed, ENROLLED_SENDER, 32);
  memset(framed + 32, 0, 8);
  memcpy(framed + 40, message, sizeof(message));
  sha256(framed, sizeof(framed), digest);
  char encoded[129];
  // Stored before the signature exists: a nonce is never signed twice.
  vault.adminNonce = vaultMessageNonce;
  saveVault();
  if (!signWithPaymentKey(digest, 32, encoded)) { vaultFailed("Payment key failed"); return; }
  parseHex(encoded, 128, vaultSignature, sizeof(vaultSignature));
  vaultRunning = action;
  vaultState = VaultState::WaitNonce;
  vaultError[0] = 0;
  vaultPokeAt = millis();
  chainWatchPoke();
  signStatus = action == VaultAction::Pause ? "Pausing agents" : action == VaultAction::Resume ? "Resuming agents" : "Recalling vault";
  logPrintf("BOOP_VAULT signed %s nonce=%llu expiry=%llu sig=%s\n", vaultActionWord(action),
            static_cast<unsigned long long>(vaultMessageNonce), static_cast<unsigned long long>(vaultMessageExpiry), encoded);
  drawScreen();
}

void putU64le(uint8_t *out, uint64_t value) {
  for (int i = 0; i < 8; ++i) out[i] = static_cast<uint8_t>(value >> (8 * i));
}

// UpdateContract from the owner account to vault.admin, signed by key 1.
void sendVaultMessage() {
  const uint64_t now = chainWatchClock();
  if (!now) { vaultFailed("Device clock not set"); return; }
  const uint64_t nonce = ownerNextNonce;
  const bool activate = vaultRunning == VaultAction::Activate;
  if (activate && (!bundleActive || active.epoch != vaultActivatingEpoch || pub.epoch != active.epoch)) { vaultFailed("Permission changed"); return; }
  const uint32_t payloadSize = activate ? VAULT_ACTIVATE_PAYLOAD : VAULT_PAYLOAD;
  uint8_t tx[60 + VAULT_ACTIVATE_PAYLOAD];
  const size_t txSize = 60 + payloadSize;
  memcpy(tx, ENROLLED_SENDER, 32);
  putU64(tx + 32, nonce);
  putU64(tx + 40, VAULT_ENERGY);
  tx[48] = 0; tx[49] = 0; tx[50] = static_cast<uint8_t>(payloadSize >> 8); tx[51] = static_cast<uint8_t>(payloadSize);
  putU64(tx + 52, now + 600);
  uint8_t *p = tx + 60;
  p[0] = 2;                       // update contract
  putU64(p + 1, 0);               // no CCD sent
  putU64(p + 9, VAULT_INDEX);
  putU64(p + 17, VAULT_SUBINDEX);
  if (activate) {
    p[25] = 0; p[26] = 19;
    memcpy(p + 27, VAULT_ACTIVATE, 19);
    p[46] = static_cast<uint8_t>(VAULT_ACTIVATE_PARAM >> 8); p[47] = static_cast<uint8_t>(VAULT_ACTIVATE_PARAM);
    p[48] = 175; p[49] = 0; p[50] = 0; p[51] = 0;  // envelope length, u32 little-endian
    envelopeOf(active, p + 52);
    memcpy(p + 52 + 175, pub.signature, 64);
  } else {
    p[25] = 0; p[26] = 16;
    memcpy(p + 27, VAULT_ADMIN, 16);
    p[43] = 0; p[44] = 81;          // parameter: action, nonce, expiry (little-endian), signature
    p[45] = static_cast<uint8_t>(vaultRunning);
    putU64le(p + 46, vaultMessageNonce);
    putU64le(p + 54, vaultMessageExpiry);
    memcpy(p + 62, vaultSignature, 64);
  }
  uint8_t digest[32];
  sha256(tx, txSize, digest);
  // Known as ours to the chain watch before it can appear.
  for (uint8_t i = VAULT_SENT_KEEP - 1; i > 0; --i) {
    vault.ownerNonces[i] = vault.ownerNonces[i - 1]; vault.actions[i] = vault.actions[i - 1]; vault.accepted[i] = vault.accepted[i - 1];
  }
  vault.ownerNonces[0] = nonce;
  vault.actions[0] = static_cast<uint8_t>(vaultRunning);
  vault.accepted[0] = 0;
  vault.tx[0] = 0;
  saveVault();
  if (nonce > lastSignedNonce) { lastSignedNonce = nonce; saveNonce(); }
  char signature[129];
  static char hex[2 * (60 + VAULT_ACTIVATE_PAYLOAD) + 1];
  if (!signWithPaymentKey(digest, 32, signature)) { vaultDropNewest(); vaultFailed("Payment key failed"); return; }
  hexEncode(tx, txSize, hex);
  if (!chainPublish(hex, signature)) { vaultDropNewest(); vaultFailed("Publisher busy"); return; }
  vaultState = VaultState::Sending;
  logPrintf("BOOP_VAULT sending %s nonce=%llu\n", vaultActionWord(vaultRunning), static_cast<unsigned long long>(nonce));
}

void vaultStep() {
  if (vaultActivateWanted && !vaultBusy()) {
    const char *problem = vaultActivateProblem();
    if (!problem) startVaultActivate();
    else if (strcmp(problem, "The vault already has this permission") == 0 || strcmp(problem, "No device-published permission to activate") == 0 ||
             strcmp(problem, "The permission has expired") == 0) vaultActivateWanted = false;
    // Otherwise (busy, chain not read yet): try again on a later loop.
  }
  if (vaultState == VaultState::WaitNonce) {
    if (ownerNonceAt && static_cast<int32_t>(ownerNonceAt - vaultPokeAt) >= 0 && ownerNextNonce) sendVaultMessage();
    else if (millis() - vaultPokeAt > 45000) vaultFailed("Owner nonce not read");
    return;
  }
  if (vaultState != VaultState::Sending) return;
  const ChainPublishStatus status = chainPublishStatus();
  if (status.hash[0] && strcmp(status.hash, vault.tx) != 0) {
    // wallet-proxy returned a submission id: the node accepted this transaction.
    snprintf(vault.tx, sizeof(vault.tx), "%s", status.hash);
    vault.accepted[0] = 1;
    saveVault();
  }
  if (status.state == ChainPublishStatus::Done && vaultRunning == VaultAction::Activate) {
    // Activation leaves pause as it was.
    vaultActivatedEpoch = vaultActivatingEpoch;
    saveVaultActivated();
    vaultState = VaultState::Done;
    signStatus = "Vault updated";
    logPrintf("BOOP_VAULT done activate epoch=%llu %s\n", static_cast<unsigned long long>(vaultActivatedEpoch), vault.tx);
    vaultRunning = VaultAction::None;
    drawScreen();
  } else if (status.state == ChainPublishStatus::Done) {
    vault.paused = vaultRunning != VaultAction::Resume;
    saveVault();
    vaultState = VaultState::Done;
    signStatus = vaultRunning == VaultAction::Pause ? "Agents paused" : vaultRunning == VaultAction::Resume ? "Agents resumed" : "Vault recalled";
    logPrintf("BOOP_VAULT done %s %s\n", vaultActionWord(vaultRunning), vault.tx);
    vaultRunning = VaultAction::None;
    drawScreen();
  } else if (status.state == ChainPublishStatus::Failed) {
    // Rejected on chain still used the nonce (it is in a block). Refused,
    // dropped or never final: the nonce is not ours.
    if (strcmp(status.error, "Rejected on chain") != 0) vaultDropNewest();
    vaultFailed(status.error);
  }
}

// POST /vault {"action":"pause"|"resume"|"recall"}: asks for a hold on the board.
bool webVaultRequest(const String &body, String &reply) {
  JsonDocument out, in;
  auto fail = [&](const char *error) { out["error"] = error; serializeJson(out, reply); return false; };
  if (body.length() > 256 || deserializeJson(in, body) || !in.is<JsonObject>()) return fail("Bad request");
  const char *word = in["action"] | "";
  if (!strcmp(word, "activate")) {
    // Retry after a failed automatic activation: the permission was approved by the renewal's hold.
    if (!usbWired()) return fail("Read-only: plug the device into a computer (its USB port, not COM)");
    if (const char *problem = vaultActivateProblem()) return fail(problem);
    startVaultActivate();
    out["ok"] = true;
    serializeJson(out, reply);
    return true;
  }
  const VaultAction action = !strcmp(word, "pause") ? VaultAction::Pause : !strcmp(word, "resume") ? VaultAction::Resume
                           : !strcmp(word, "recall") ? VaultAction::Recall : VaultAction::None;
  if (action == VaultAction::None) return fail("Bad request");
  if (const char *problem = vaultProblem(action)) return fail(problem);
  startVaultRequest(action);
  out["ok"] = true;
  serializeJson(out, reply);
  return true;
}

const char *limitsText(const char *error) {
  if (!strcmp(error, "bundle_limits"))
    return "limits must keep: own <= hold <= 1 CCD, countdown <= hold, hold <= day <= budget, own <= top-up <= day and 1 CCD";
  return error;
}

// POST /renew {"budget":micro,"agents":[{"id","wallet","badge","day","hold","countdown","auto","topup",
// "payees":[{"address","label"}]}]}: the whole next permission, agents and
// payees included. Every leaf is then checked like any bundle and the board
// pages through what is new before a hold. Same thread as the loop (webLoop),
// so no locking.
bool webRenew(const String &body, String &reply) {
  JsonDocument out;
  auto fail = [&](const char *error) { out["error"] = error; serializeJson(out, reply); return false; };
  if (const char *problem = renewProblem()) return fail(problem);
  JsonDocument in;
  if (body.length() > 4096 || deserializeJson(in, body) || !in.is<JsonObject>()) return fail("Bad request");
  Bundle next = active;
  next.epoch = (active.epoch > newest.epoch ? active.epoch : newest.epoch) + 1;
  next.issuedAt = chainWatchClock();
  next.expiresAt = next.issuedAt + RENEW_LIFETIME;
  auto number = [](JsonVariantConst value, uint64_t &target) {
    if (!value.is<uint64_t>()) return false;
    target = value.as<uint64_t>();
    return true;
  };
  if (!number(in["budget"], next.totalBudget) || next.totalBudget < 1 || next.totalBudget > MAX_TOTAL_BUDGET)
    return fail("Total budget must be more than 0 and at most 10 CCD");
  JsonArrayConst list = in["agents"];
  if (list.isNull() || list.size() < 1) return fail("Keep at least one agent");
  if (list.size() > MAX_LEAVES) return fail("At most 4 agents");
  static char message[160];
  next.leafCount = list.size();
  memset(next.agents, 0, sizeof(next.agents));
  for (size_t i = 0; i < next.leafCount; ++i) {
    JsonObjectConst a = list[i];
    AgentPolicy &agent = next.agents[i];
    const char *id = a["id"] | "";
    const size_t idLength = strlen(id);
    bool idOk = idLength >= 1 && idLength <= 16;
    for (size_t k = 0; k < idLength; ++k) idOk &= agentChar(id[k]);
    if (!idOk) return fail("Agent names: 1 to 16 lowercase letters, digits or dashes");
    memcpy(agent.agentId, id, idLength);
    if (!base58ToAccount(a["wallet"] | "", agent.wallet)) {
      snprintf(message, sizeof(message), "%s: the wallet is not a Concordium address", id);
      return fail(message);
    }
    if (!(number(a["badge"], agent.badge) && number(a["day"], agent.dailyCap) && number(a["hold"], agent.perPaymentCap) &&
          number(a["countdown"], agent.supervisedCap) && number(a["auto"], agent.autoCap) && number(a["topup"], agent.walletCap)))
      return fail("Limits must be whole numbers of micro-CCD");
    JsonArrayConst payees = a["payees"];
    if (payees.isNull() || payees.size() < 1 || payees.size() > MAX_PAYEES) {
      snprintf(message, sizeof(message), "%s: 1 to 3 payees", id);
      return fail(message);
    }
    agent.payeeCount = payees.size();
    for (size_t p = 0; p < agent.payeeCount; ++p) {
      BundlePayee &payee = agent.payees[p];
      const char *label = payees[p]["label"] | "";
      const size_t length = strlen(label);
      bool labelOk = length >= 1 && length <= 16;
      for (size_t k = 0; k < length; ++k) labelOk &= labelChar(label[k]);
      if (!labelOk) return fail("Payee names: 1 to 16 letters, digits, spaces, dots or dashes");
      memcpy(payee.label, label, length);
      if (!base58ToAccount(payees[p]["address"] | "", payee.address)) {
        snprintf(message, sizeof(message), "%s: payee %s is not a Concordium address", id, label);
        return fail(message);
      }
    }
    // Payees in address order, as the leaf requires.
    for (size_t p = 1; p < agent.payeeCount; ++p)
      for (size_t q = p; q > 0 && memcmp(agent.payees[q - 1].address, agent.payees[q].address, 32) > 0; --q) {
        BundlePayee swap = agent.payees[q - 1]; agent.payees[q - 1] = agent.payees[q]; agent.payees[q] = swap;
      }
  }
  // Leaves in agent-name order; a name only once.
  for (size_t i = 1; i < next.leafCount; ++i)
    for (size_t j = i; j > 0 && strcmp(next.agents[j - 1].agentId, next.agents[j].agentId) > 0; --j) {
      AgentPolicy swap = next.agents[j - 1]; next.agents[j - 1] = next.agents[j]; next.agents[j] = swap;
    }
  for (size_t i = 1; i < next.leafCount; ++i)
    if (!strcmp(next.agents[i - 1].agentId, next.agents[i].agentId)) return fail("Two agents have the same name");
  uint8_t bytes[MAX_LEAF_BYTES];
  for (size_t i = 0; i < next.leafCount; ++i) {
    AgentPolicy &agent = next.agents[i];
    const size_t size = encodeLeaf(agent, bytes);
    AgentPolicy check;
    if (const char *error = parseLeaf(bytes, size, next.totalBudget, check)) {
      const char *text = !strcmp(error, "bundle_wallet") ? "the owner account cannot be an agent wallet" :
                         !strcmp(error, "bundle_payees") ? "payees must differ from each other, the owner and the agent's wallet" :
                         limitsText(error);
      snprintf(message, sizeof(message), "%s: %s", agent.agentId, text);
      return fail(message);
    }
    leafHash(bytes, size, stagedLeafHashes[i]);
  }
  merkleRoot(stagedLeafHashes, next.leafCount, next.root);
  staged = next;
  stagedLeaves = next.leafCount;
  staging = false;
  buildEnvelope(staged);
  computeChanges();
  renewOnBoard = true;
  requestKind = RequestKind::Bundle;
  setPending(true);
  requestReleased = false;
  holdTracking = false;
  requestedAt = millis();
  shownPage = SIZE_MAX;
  drawScreen();
  logPrintf("BOOP_RENEW_PENDING %s epoch=%llu pages=%u\n", bundleHashHex, static_cast<unsigned long long>(staged.epoch),
            static_cast<unsigned>(bundlePages));
  char code[9];
  snprintf(code, sizeof(code), "%.8s", bundleHashHex);
  out["ok"] = true;
  out["code"] = code;
  out["epoch"] = staged.epoch;
  out["seconds"] = bundlePages * BUNDLE_PAGE_MS / 1000;
  serializeJson(out, reply);
  return true;
}

// --- Agent wallet keys from the wired status page (wallets.h) -----------------
const char *keyProblem() {
  if (!usbWired()) return "Read-only: plug the device into a computer (its USB port, not COM) to change anything";
  if (!displayReady) return "The device's display is not ready";
  if (pending || staging) return "The device is busy with another request";
  if (webSetupMode()) return "Wi-Fi setup is open";
  return nullptr;
}

bool parseKeyBody(const String &body, JsonDocument &in) {
  return body.length() <= 1024 && !deserializeJson(in, body) && in.is<JsonObject>();
}

// Starts a key request: code, token, pending hold on the board.
void startKeyRequest(KeyAction action, JsonDocument &out) {
  keyRequest.action = action;
  keyRequest.state = KeyState::Waiting;
  keyRequest.error = nullptr;
  snprintf(keyRequest.code, sizeof(keyRequest.code), "%04lu", static_cast<unsigned long>(esp_random() % 10000UL));
  uint8_t token[16];
  esp_fill_random(token, sizeof(token));
  hexEncode(token, sizeof(token), keyRequest.token);
  requestKind = RequestKind::Key;
  setPending(true);
  requestReleased = false;
  holdTracking = false;
  requestedAt = millis();
  logPrintf("BOOP_PENDING key %s %s\n", keyActionWord(action), keyRequest.address);
  drawScreen();
  out["ok"] = true;
  out["code"] = keyRequest.code;
  out["token"] = keyRequest.token;
}

// POST /keys/import {"name","address","key"(64 hex),"verifyKey"(64 hex, optional)}.
// Stored only after a hold on the board, which shows the name, the address
// and the code the asking page shows: wired is not proof of who asked.
bool webKeyImport(const String &body, String &reply) {
  JsonDocument out, in;
  auto fail = [&](const char *error) { out["error"] = error; serializeJson(out, reply); return false; };
  if (const char *problem = keyProblem()) return fail(problem);
  if (!parseKeyBody(body, in)) return fail("Bad request");
  uint8_t address[32];
  const char *addressText = in["address"] | "";
  if (!base58ToAccount(addressText, address)) return fail("The address is not a Concordium address");
  if (!memcmp(address, ENROLLED_SENDER, 32)) return fail("That is the owner account: its key never goes on the device");
  if (walletFind(address) >= 0) return fail("This wallet is already on the device");
  size_t used = 0;
  for (size_t i = 0; i < WALLET_SLOTS; ++i) used += walletAt(i).used ? 1 : 0;
  if (used >= WALLET_SLOTS) return fail("The device holds 6 wallets at most: delete one first");
  const char *name = in["name"] | "";
  const size_t nameLength = strlen(name);
  if (nameLength < 1 || nameLength > 16) return fail("Name: 1 to 16 letters, digits, spaces, dots or dashes");
  const char *keyText = in["key"] | "";
  const char *verifyText = in["verifyKey"] | "";
  keyRequest = {};
  if (strlen(keyText) != 64 || !parseHex(keyText, 64, keyRequest.seed, 32)) { wipeKeySeed(); return fail("The key is 64 hexadecimal characters"); }
  keyRequest.hasVerify = strlen(verifyText) == 64 && parseHex(verifyText, 64, keyRequest.verify, 32);
  if (strlen(verifyText) && !keyRequest.hasVerify) { wipeKeySeed(); return fail("The public key in the file is unreadable"); }
  memcpy(keyRequest.addressBytes, address, 32);
  snprintf(keyRequest.name, sizeof(keyRequest.name), "%s", name);
  snprintf(keyRequest.address, sizeof(keyRequest.address), "%s", addressText);
  startKeyRequest(KeyAction::Import, out);
  serializeJson(out, reply);
  return true;
}

// POST /keys/request {"action":"show"|"delete","address"}: asks for a hold on
// the board. Answers the code the board shows and, for show, the token that
// collects the key once.
bool webKeyRequest(const String &body, String &reply) {
  JsonDocument out, in;
  auto fail = [&](const char *error) { out["error"] = error; serializeJson(out, reply); return false; };
  if (const char *problem = keyProblem()) return fail(problem);
  if (!parseKeyBody(body, in)) return fail("Bad request");
  uint8_t address[32];
  const int slot = base58ToAccount(in["address"] | "", address) ? walletFind(address) : -1;
  if (slot < 0) return fail("That wallet's key is not on the device");
  const char *action = in["action"] | "";
  if (strcmp(action, "show") && strcmp(action, "delete")) return fail("Bad request");
  keyRequest = {};
  keyRequest.slot = slot;
  accountToBase58(address, keyRequest.address);
  startKeyRequest(!strcmp(action, "show") ? KeyAction::Show : KeyAction::Delete, out);
  serializeJson(out, reply);
  return true;
}

// POST /keys/take {"token"}: the request's state; once held, the key, one time.
bool webKeyTake(const String &body, String &reply) {
  JsonDocument out, in;
  auto answer = [&](const char *state) { out["state"] = state; serializeJson(out, reply); return true; };
  if (!parseKeyBody(body, in) || !keyRequest.token[0] || strcmp(in["token"] | "", keyRequest.token) != 0) {
    out["error"] = "Unknown request";
    serializeJson(out, reply);
    return false;
  }
  if (keyRequest.state == KeyState::Waiting) return answer("waiting");
  if (keyRequest.state == KeyState::Refused) {
    if (keyRequest.error) out["error"] = keyRequest.error;
    return answer("refused");
  }
  if (keyRequest.state == KeyState::Done) return answer("done");
  if (keyRequest.state != KeyState::Granted) return answer("refused");
  if (!usbWired() || millis() - keyRequest.grantedAt > KEY_GRANT_MS) { keyRequest.state = KeyState::Refused; return answer("expired"); }
  uint8_t seed[32];
  char text[65];
  const bool ok = walletSeed(keyRequest.slot, seed);
  keyRequest.state = KeyState::Done;
  memset(keyRequest.token, 0, sizeof(keyRequest.token));
  if (!ok) return answer("unreadable");
  hexEncode(seed, 32, text);
  volatile uint8_t *wipe = seed;
  for (size_t i = 0; i < sizeof(seed); ++i) wipe[i] = 0;
  out["key"] = text;
  memset(text, 0, sizeof(text));
  return answer("shown");
}

bool webRetryPublish(String &reply) {
  const char *problem = !usbWired() ? "Read-only: the device is not wired to a computer" :
                        !bundleActive || pub.epoch != active.epoch || pub.state != PubState::Failed ? "Nothing to publish again" :
                        pub.tries >= PUBLISH_TRIES ? "Tried 3 times: renew again instead" :
                        pending ? "The device is busy with another request" :
                        strcmp(chainWatchState(), "ok") != 0 ? "The device cannot read the chain yet" : nullptr;
  JsonDocument out;
  if (problem) out["error"] = problem;
  else { startPublish(); out["ok"] = true; }
  serializeJson(out, reply);
  return !problem;
}

// The public bundle file (BundleFile in bundle-file.ts) for a renewal this
// board published. Agents and sellers check it themselves.
bool webBundleJson(String &out, bool draft = false) {
  if (!bundleActive || (!draft && (pub.state != PubState::OnChain || pub.epoch != active.epoch))) return false;
  JsonDocument doc;
  char text[2 * MAX_LEAF_BYTES + 1];
  uint8_t bytes[sizeof(envelope)];
  envelopeOf(active, bytes);
  hexEncode(bytes, sizeof(bytes), text); doc["envelope"] = text;
  hexEncode(active.envelopeHash, 32, text); doc["envelopeHash"] = text;
  hexEncode(pub.signature, 64, text); doc["signature"] = text;
  snprintf(text, sizeof(text), "%llu", static_cast<unsigned long long>(active.epoch)); doc["epoch"] = text;
  snprintf(text, sizeof(text), "%llu", static_cast<unsigned long long>(active.issuedAt)); doc["issuedAt"] = text;
  snprintf(text, sizeof(text), "%llu", static_cast<unsigned long long>(active.expiresAt)); doc["expiresAt"] = text;
  uint8_t hashes[MAX_LEAVES][32], proof[MAX_LEAVES][32], leaf[MAX_LEAF_BYTES];
  leafHashes(active, hashes);
  JsonArray leaves = doc["leaves"].to<JsonArray>();
  JsonArray agents = doc["agents"].to<JsonArray>();
  for (size_t i = 0; i < active.leafCount; ++i) {
    const AgentPolicy &agent = active.agents[i];
    JsonObject entry = leaves.add<JsonObject>();
    snprintf(text, sizeof(text), "%s", agent.agentId); entry["agentId"] = text;
    entry["index"] = i;
    hexEncode(leaf, encodeLeaf(agent, leaf), text); entry["leaf"] = text;
    JsonArray steps = entry["proof"].to<JsonArray>();
    const size_t used = merkleProof(hashes, active.leafCount, i, proof);
    for (size_t k = 0; k < used; ++k) { hexEncode(proof[k], 32, text); steps.add(text); }
    JsonObject a = agents.add<JsonObject>();
    snprintf(text, sizeof(text), "%s", agent.agentId); a["agentId"] = text;
    hexEncode(agent.wallet, 32, text); a["wallet"] = text;
    const struct { const char *name; uint64_t value; } numbers[] = {
      {"badge", agent.badge}, {"dailyCap", agent.dailyCap}, {"perPaymentCap", agent.perPaymentCap},
      {"walletCap", agent.walletCap}, {"autoCap", agent.autoCap}, {"supervisedCap", agent.supervisedCap}};
    for (const auto &number : numbers) {
      snprintf(text, sizeof(text), "%llu", static_cast<unsigned long long>(number.value));
      a[number.name] = text;
    }
    JsonArray payees = a["payees"].to<JsonArray>();
    for (size_t p = 0; p < agent.payeeCount; ++p) {
      JsonObject payee = payees.add<JsonObject>();
      hexEncode(agent.payees[p].address, 32, text); payee["address"] = text;
      snprintf(text, sizeof(text), "%s", agent.payees[p].label); payee["label"] = text;
    }
  }
  JsonObject commitment = doc["commitment"].to<JsonObject>();
  snprintf(text, sizeof(text), "%s", pub.tx); commitment["transactionHash"] = text;
  snprintf(text, sizeof(text), "%s", pub.block); commitment["blockHash"] = text;
  uint8_t data[COMMIT_DATA];
  commitmentData(active, data);
  hexEncode(data, sizeof(data), text); commitment["data"] = text;
  hexEncode(active.root, 32, text); doc["root"] = text;
  snprintf(text, sizeof(text), "%llu", static_cast<unsigned long long>(active.totalBudget)); doc["totalBudgetMicroCCD"] = text;
  JsonObject binding = doc["binding"].to<JsonObject>();
  accountToBase58(ENROLLED_SENDER, text); binding["owner"] = text;
  hexEncode(paymentPublicKey, 32, text); binding["deviceKey"] = text;
  binding["credentialIndex"] = 0;
  binding["keyIndex"] = 1;
  doc["publishedBy"] = "board";
  doc["commitmentNonce"] = pub.nonce;
  serializeJson(doc, out);
  return true;
}

uint32_t requestTimeout() {
  return requestKind == RequestKind::Bundle ? BUNDLE_TIMEOUT_MS : PAYMENT_TIMEOUT_MS;
}

void approveRequest() {
  if (!pending || !requestReleased || !keyReady || !displayReady) return;
  const uint32_t elapsed = millis() - requestedAt;
  if (elapsed < MIN_VIEW_MS) return;
  // Every bundle page must have been on screen before a hold counts.
  if (requestKind == RequestKind::Bundle && elapsed < bundlePages * BUNDLE_PAGE_MS) return;
  if (elapsed >= requestTimeout()) {
    cancelRequest("Expired", RecordState::Expired);
    return;
  }
  // Use U8g2's detected address, including panels at 0x3D.
  Wire.beginTransmission(displayAddress);
  if (Wire.endTransmission() != 0) {
    cancelRequest("Display unavailable");
    return;
  }
  if (requestKind == RequestKind::Payment) {
    approvePayment();
    return;
  }
  if (requestKind == RequestKind::Bundle) {
    approveBundle();
    return;
  }
  if (requestKind == RequestKind::Vault) {
    approveVault();
    return;
  }
  if (requestKind == RequestKind::Settings) {
    setPending(false);
    webProposalResult(true);
    requestKind = RequestKind::Idle;
    signStatus = "Wi-Fi saved";
    logLine("BOOP_STATUS Wi-Fi saved");
    drawScreen();
    return;
  }
  if (requestKind == RequestKind::Key) {
    setPending(false);
    requestKind = RequestKind::Idle;
    if (keyRequest.action == KeyAction::Show) {
      keyRequest.state = KeyState::Granted;
      keyRequest.grantedAt = millis();
      signStatus = "Key on the page 1 min";
    } else if (keyRequest.action == KeyAction::Import) {
      keyRequest.error = walletImport(keyRequest.name, keyRequest.addressBytes, keyRequest.seed, keyRequest.hasVerify ? keyRequest.verify : nullptr);
      wipeKeySeed();
      keyRequest.state = keyRequest.error ? KeyState::Refused : KeyState::Done;
      signStatus = keyRequest.error ? "Key not saved" : "Key saved";
    } else {
      const bool deleted = walletDelete(keyRequest.slot);
      keyRequest.state = deleted ? KeyState::Done : KeyState::Refused;
      signStatus = deleted ? "Key deleted" : "Delete failed";
    }
    logPrintf("BOOP_KEY %s %s\n", keyRequest.action == KeyAction::Show ? "shown" : keyRequest.action == KeyAction::Delete ? "deleted" : (keyRequest.error ? "import-failed" : "imported"), keyRequest.address);
    drawScreen();
    return;
  }
  // Reconstruct the entire fixed demo message, never sign an opaque digest.
  char message[180];
  const int length = snprintf(message, sizeof(message),
      "[\"boop:hardware-demo:v1\",\"testnet\",\"CCD\",\"data-service\",\"50000\",\"%s\"]", challenge);
  setPending(false); // Consume before signing: holds cannot sign twice.
  uint8_t signature[64];
  Ed25519::sign(signature, privateKey, publicKey, message, length);
  char encoded[129];
  hexEncode(signature, sizeof(signature), encoded);
  logPrintf("BOOP_SIG %s %s\n", challenge, encoded);
  signStatus = "Signed test only";
  drawScreen();
}

void handleCommand(const char *line) {
  if (strncmp(line, "link ", 5) == 0) {
    // link <digest> <chain time>: the host is alive, reaches the chain and
    // still wants this exact payment.
    const char *fields[2];
    size_t lengths[2];
    uint64_t chainTime = 0;
    if (splitFields(line + 5, fields, lengths, 2) != 2 || lengths[0] != 64 || !parseU64(fields[1], lengths[1], chainTime)) {
      logLine("BOOP_ERROR invalid_link"); return;
    }
    if (!pending || requestKind != RequestKind::Payment || strncmp(fields[0], payment.digestHex, 64) != 0) {
      logLine("BOOP_ERROR link_mismatch"); return;
    }
    if (chainTime < active.issuedAt || chainTime > 0xffffffffULL || (linkSeen && chainTime < linkChainTime)) {
      logLine("BOOP_ERROR link_time"); return;
    }
    linkSeen = true;
    linkAt = millis();
    linkChainTime = chainTime;
  } else if (strcmp(line, "state") == 0) {
    unsigned used = 0;
    for (const Record &record : records) used += record.state != RecordState::Free && record.epoch == active.epoch;
    logPrintf("BOOP_STATE epoch=%llu spent=%llu budget=%llu nonce=%llu pending=%d countdowns=%u records=%u/%u display=%d ok=%d newest=%llu wifi=%s chain=%s seen=%u flagged=%u\n",
              static_cast<unsigned long long>(active.epoch), static_cast<unsigned long long>(spend.total),
              static_cast<unsigned long long>(active.totalBudget), static_cast<unsigned long long>(lastSignedNonce),
              pending, countdownsLeft, used, static_cast<unsigned>(MAX_RECORDS), displayReady, recordsOk,
              static_cast<unsigned long long>(newest.epoch), wifiState(), chainWatchState(), chainSeen, chainFlagged);
    for (size_t i = 0; bundleActive && i < active.leafCount; ++i)
      logPrintf("BOOP_AGENT %s spent=%llu day=%llu\n", active.agents[i].agentId,
                static_cast<unsigned long long>(spend.agent[i]), static_cast<unsigned long long>(active.agents[i].dailyCap));
  } else if (strncmp(line, "vault ", 6) == 0) {
    // vault pause|resume|recall: same as the page, a hold on the board approves.
    const char *word = line + 6;
    if (!strcmp(word, "activate")) {
      // vault activate: send the board-published permission to the vault now (retry after a failure).
      if (const char *problem = vaultActivateProblem()) { logPrintf("BOOP_VAULT refused %s\n", problem); return; }
      startVaultActivate();
      return;
    }
    const VaultAction action = !strcmp(word, "pause") ? VaultAction::Pause : !strcmp(word, "resume") ? VaultAction::Resume
                             : !strcmp(word, "recall") ? VaultAction::Recall : VaultAction::None;
    if (action == VaultAction::None) { logLine("BOOP_ERROR invalid_vault"); return; }
    if (const char *problem = vaultProblem(action)) { logPrintf("BOOP_VAULT refused %s\n", problem); return; }
    startVaultRequest(action);
  } else if (strcmp(line, "vault-state") == 0) {
    logPrintf("BOOP_VAULT_STATE index=%llu paused=%d state=%u running=%s adminNonce=%llu epoch=%llu tx=%s error=%s\n",
              static_cast<unsigned long long>(VAULT_INDEX), vault.paused, static_cast<unsigned>(vaultState), vaultActionWord(vaultRunning),
              static_cast<unsigned long long>(vault.adminNonce), static_cast<unsigned long long>(vaultActivatedEpoch),
              vault.tx[0] ? vault.tx : "-", vaultError[0] ? vaultError : "-");
  } else if (strcmp(line, "renew-state") == 0) {
    const char *problem = renewProblem();
    logPrintf("BOOP_RENEW wired=%d encoding=%d can=%d note=%s publish=%u epoch=%llu nonce=%llu tries=%u tx=%s error=%s\n",
              usbWired(), encodingOk, problem == nullptr, problem ? problem : "-", static_cast<unsigned>(pub.state),
              static_cast<unsigned long long>(pub.epoch), static_cast<unsigned long long>(pub.nonce), pub.tries,
              pub.tx[0] ? pub.tx : "-", pub.error[0] ? pub.error : "-");
  } else if (strcmp(line, "bundle-file") == 0) {
    // The active bundle as /bundle.json would serve it (draft: signature and
    // commitment only if this board published it). For checks against bundle.ts.
    String out;
    if (!webBundleJson(out, true)) { logLine("BOOP_BUNDLE none"); return; }
    for (size_t at = 0; at < out.length(); at += 200) logPrintf("BOOP_BUNDLE_FILE %s\n", out.substring(at, at + 200).c_str());
    logLine("BOOP_BUNDLE_FILE_END");
  } else if (strncmp(line, "commit-preview ", 15) == 0) {
    // commit-preview <nonce> <expiry>: the unsigned commitment transaction for
    // the active bundle and the digest the board would sign. Signs nothing.
    const char *fields[2];
    size_t lengths[2];
    uint64_t nonce = 0, expiry = 0;
    if (!bundleActive || splitFields(line + 15, fields, lengths, 2) != 2 || !parseU64(fields[0], lengths[0], nonce) ||
        !parseU64(fields[1], lengths[1], expiry)) { logLine("BOOP_ERROR invalid_preview"); return; }
    uint8_t tx[60 + COMMIT_PAYLOAD];
    memcpy(tx, ENROLLED_SENDER, 32);
    putU64(tx + 32, nonce);
    putU64(tx + 40, COMMIT_ENERGY);
    tx[48] = 0; tx[49] = 0; tx[50] = 0; tx[51] = COMMIT_PAYLOAD;
    putU64(tx + 52, expiry);
    tx[60] = 21; tx[61] = 0; tx[62] = COMMIT_DATA;
    commitmentData(active, tx + 63);
    uint8_t digest[32];
    sha256(tx, sizeof(tx), digest);
    char hex[2 * sizeof(tx) + 1], digestHex[65];
    hexEncode(tx, sizeof(tx), hex);
    hexEncode(digest, 32, digestHex);
    logPrintf("BOOP_COMMIT_PREVIEW %s\n", digestHex);
    logPrintf("BOOP_COMMIT_TX %.120s\n", hex);
    logPrintf("BOOP_COMMIT_TX2 %s\n", hex + 120);
  } else if (strcmp(line, "chain") == 0) {
    // What this board saw on chain, oldest first.
    const size_t first = noticeCount > NOTICE_KEEP ? noticeCount - NOTICE_KEEP : 0;
    for (size_t i = first; i < noticeCount; ++i) {
      const Notice &notice = notices[i % NOTICE_KEEP];
      logPrintf("BOOP_CHAIN_LOG %s %llu %s | %s | %s\n", notice.alert ? "alert" : "seen",
                static_cast<unsigned long long>(notice.time), notice.title, notice.line1, notice.line2);
    }
    logPrintf("BOOP_CHAIN_STATE %s seen=%u flagged=%u clock=%llu owner_checked=%llu\n", chainWatchState(), chainSeen,
              chainFlagged, static_cast<unsigned long long>(chainWatchClock()), static_cast<unsigned long long>(ownerChecked));
  } else if (strcmp(line, "key") == 0) {
    if (!keyReady) { logLine("BOOP_ERROR key_unavailable"); return; }
    char encoded[65];
    hexEncode(publicKey, sizeof(publicKey), encoded);
    logPrintf("BOOP_KEY %s\n", encoded);
  } else if (strcmp(line, "payment-key") == 0) {
    if (!paymentKeyReady) { logLine("BOOP_ERROR payment_key_unavailable"); return; }
    char encoded[65];
    hexEncode(paymentPublicKey, sizeof(paymentPublicKey), encoded);
    logPrintf("BOOP_PAYMENT_KEY %s\n", encoded);
  } else if (strcmp(line, "bundle") == 0) {
    if (!bundleActive) { logLine("BOOP_BUNDLE none"); return; }
    char root[65];
    hexEncode(active.envelopeHash, 32, root);
    logPrintf("BOOP_BUNDLE epoch=%llu expires=%llu budget=%llu spent=%llu id=%s\n",
              static_cast<unsigned long long>(active.epoch), static_cast<unsigned long long>(active.expiresAt),
              static_cast<unsigned long long>(active.totalBudget), static_cast<unsigned long long>(spend.total), root);
  } else if (strncmp(line, "bundle-begin ", 13) == 0) {
    // bundle-begin <epoch> <issuedAt> <expiresAt> <totalBudget> <leafCount>
    staging = false;
    if (pending) { logLine("BOOP_ERROR busy"); return; }
    if (!paymentKeyReady || !displayReady) { logLine("BOOP_ERROR unavailable"); return; }
    renewOnBoard = false;
    const char *fields[5];
    size_t lengths[5];
    Bundle next = {};
    uint64_t leaves = 0;
    if (splitFields(line + 13, fields, lengths, 5) != 5 ||
        !parseU64(fields[0], lengths[0], next.epoch) || !parseU64(fields[1], lengths[1], next.issuedAt) ||
        !parseU64(fields[2], lengths[2], next.expiresAt) || !parseU64(fields[3], lengths[3], next.totalBudget) ||
        !parseU64(fields[4], lengths[4], leaves)) { logLine("BOOP_ERROR invalid_bundle"); return; }
    // Epochs only move forward, including across restarts (stored in NVS).
    if (next.epoch == 0 || next.epoch <= newest.epoch) { logLine("BOOP_ERROR bundle_superseded"); return; }
    // The device has no clock; issue times may not go backwards either.
    if (next.issuedAt == 0 || next.issuedAt < newest.issuedAt) { logLine("BOOP_ERROR bundle_stale"); return; }
    if (next.expiresAt <= next.issuedAt || next.expiresAt - next.issuedAt > MAX_BUNDLE_LIFETIME ||
        next.expiresAt > 0xffffffffULL) { logLine("BOOP_ERROR bundle_window"); return; }
    if (next.totalBudget == 0 || next.totalBudget > MAX_TOTAL_BUDGET) { logLine("BOOP_ERROR bundle_budget"); return; }
    if (leaves == 0 || leaves > MAX_LEAVES) { logLine("BOOP_ERROR bundle_leaves"); return; }
    next.leafCount = static_cast<uint8_t>(leaves);
    staged = next;
    stagedLeaves = 0;
    staging = true;
    logLine("BOOP_BUNDLE_READY");
  } else if (strncmp(line, "bundle-leaf ", 12) == 0) {
    if (!staging || pending) { logLine("BOOP_ERROR no_bundle_staged"); return; }
    staging = false; // Any error below aborts the whole bundle.
    if (stagedLeaves >= staged.leafCount) { logLine("BOOP_ERROR bundle_leaves"); return; }
    uint8_t bytes[MAX_LEAF_BYTES];
    const size_t length = strlen(line + 12);
    if (!parseHex(line + 12, length, bytes, sizeof(bytes))) { logLine("BOOP_ERROR bundle_leaf_format"); return; }
    AgentPolicy &agent = staged.agents[stagedLeaves];
    if (const char *error = parseLeaf(bytes, length / 2, staged.totalBudget, agent)) {
      logPrintf("BOOP_ERROR %s\n", error); return;
    }
    if (stagedLeaves > 0) {
      const int order = strcmp(staged.agents[stagedLeaves - 1].agentId, agent.agentId);
      if (order == 0) { logLine("BOOP_ERROR bundle_duplicate_agent"); return; }
      if (order > 0) { logLine("BOOP_ERROR bundle_order"); return; }
    }
    for (size_t i = 0; i < stagedLeaves; ++i)
      if (!memcmp(staged.agents[i].wallet, agent.wallet, 32)) { logLine("BOOP_ERROR bundle_wallet"); return; }
    leafHash(bytes, length / 2, stagedLeafHashes[stagedLeaves]);
    ++stagedLeaves;
    staging = true;
    logPrintf("BOOP_BUNDLE_LEAF %u\n", static_cast<unsigned>(stagedLeaves));
  } else if (strncmp(line, "bundle-commit ", 14) == 0) {
    // bundle-commit <expected root>: catches transport changes; the device
    // reviews and signs only what it parsed and hashed itself.
    if (!staging || pending) { logLine("BOOP_ERROR no_bundle_staged"); return; }
    staging = false;
    uint8_t expected[32];
    if (strlen(line + 14) != 64 || !parseHex32(line + 14, expected)) { logLine("BOOP_ERROR invalid_bundle"); return; }
    if (stagedLeaves != staged.leafCount) { logLine("BOOP_ERROR bundle_leaves"); return; }
    merkleRoot(stagedLeafHashes, stagedLeaves, staged.root);
    if (memcmp(staged.root, expected, 32) != 0) { logLine("BOOP_ERROR bundle_root_mismatch"); return; }
    buildEnvelope(staged);
    computeChanges();
    requestKind = RequestKind::Bundle;
    setPending(true);
    requestReleased = false;
    holdTracking = false;
    requestedAt = millis();
    shownPage = SIZE_MAX;
    drawScreen();
    logPrintf("BOOP_BUNDLE_PENDING %s pages=%u\n", bundleHashHex, static_cast<unsigned>(bundlePages));
  } else if (strncmp(line, "pay ", 4) == 0 || strncmp(line, "fund ", 5) == 0) {
    // pay <requestId> <epoch> <agentId> <sender> <sponsor> <recipient> <microCCD> <nonce> <expiry>
    // fund <requestId> <epoch> <agentId> <sender> <sponsor> <microCCD> <nonce> <expiry>
    // The request id becomes the transaction's memo. fund has no recipient
    // field: the device pays only the wallet it reviewed in the active bundle.
    if (!paymentKeyReady || !displayReady) { logLine("BOOP_ERROR unavailable"); return; }
    const bool funding = line[0] == 'f';
    const size_t expected = funding ? 8 : 9, at = funding ? 5 : 6; // First numeric field after the accounts.
    const char *fields[9] = {};
    size_t lengths[9] = {};
    const size_t count = splitFields(line + (funding ? 5 : 4), fields, lengths, 9);
    PaymentRequest request = {};
    request.funding = funding;
    uint8_t sender[32];
    uint64_t epoch = 0;
    char agentId[17] = {};
    if (count != expected || lengths[0] != 64 || !parseHex32(fields[0], request.requestId) ||
        !parseU64(fields[1], lengths[1], epoch) || lengths[2] < 1 || lengths[2] > 16 || lengths[3] != 64 || lengths[4] != 64 ||
        !parseHex32(fields[3], sender) || !parseHex32(fields[4], request.sponsor) ||
        (!funding && (lengths[5] != 64 || !parseHex32(fields[5], request.recipient))) ||
        !parseU64(fields[at], lengths[at], request.amount) ||
        !parseU64(fields[at + 1], lengths[at + 1], request.nonce) ||
        !parseU64(fields[at + 2], lengths[at + 2], request.expiry)) {
      logLine("BOOP_ERROR invalid_payment"); return;
    }
    memcpy(agentId, fields[2], lengths[2]);
    if (memcmp(sender, ENROLLED_SENDER, 32) != 0) { logLine("BOOP_ERROR sender_not_enrolled"); return; }
    if (!bundleActive) { logLine("BOOP_ERROR no_bundle"); return; }
    if (!recordsOk) { logLine("BOOP_ERROR records_unreadable"); return; }
    if (epoch != active.epoch) { logLine("BOOP_ERROR epoch_mismatch"); return; }
    const int agentIndex = findAgent(active, agentId);
    if (agentIndex < 0) { logLine("BOOP_ERROR agent_not_allowed"); return; }
    const AgentPolicy &agent = active.agents[agentIndex];
    request.agent = static_cast<size_t>(agentIndex);
    if (funding) memcpy(request.recipient, agent.wallet, 32);
    paymentDigest(request);
    // Redelivery comes before every limit: a request is judged once, and the
    // digest covers every field that could have been changed.
    const int known = findRecord(request.requestId);
    if (known >= 0) {
      const Record &record = records[known];
      if (memcmp(record.digest, request.digest, 32) || record.agent != agentIndex || record.funding != funding) {
        logLine("BOOP_ERROR request_conflict"); return;
      }
      logPrintf("BOOP_PAY_DONE %s %s\n", request.digestHex, stateName(record.state));
      char encoded[129];
      // Same bytes, same nonce: the repeated signature cannot pay twice.
      if (record.state == RecordState::Approved && signWithPaymentKey(record.digest, 32, encoded))
        logPrintf("BOOP_PAYSIG %s %s\n", request.digestHex, encoded);
      return;
    }
    if (pending) { logLine("BOOP_ERROR busy"); return; }
    if (request.amount == 0 || request.amount > MAX_PAYMENT_MICROCCD) { logLine("BOOP_ERROR amount_limit"); return; }
    if (request.nonce == 0 || request.nonce + NONCE_WINDOW < lastSignedNonce ||
        request.nonce > lastSignedNonce + NONCE_WINDOW) { logLine("BOOP_ERROR nonce_window"); return; }
    request.replaces = request.nonce <= lastSignedNonce;
    if (request.expiry == 0 || request.expiry > 0xffffffffULL) { logLine("BOOP_ERROR invalid_expiry"); return; }
    if (!memcmp(request.sponsor, ENROLLED_SENDER, 32) || !memcmp(request.recipient, ENROLLED_SENDER, 32)) {
      logLine("BOOP_ERROR self_reference"); return;
    }
    // Bundle policy: payee, per-payment cap, agent and total budgets.
    request.payeeLabel = funding ? "agent wallet" : nullptr;
    for (size_t p = 0; !funding && p < agent.payeeCount; ++p)
      if (!memcmp(agent.payees[p].address, request.recipient, 32)) request.payeeLabel = agent.payees[p].label;
    request.newPayee = !request.payeeLabel;
    if (request.newPayee) {
      // An unlisted payee is shown in full and needs a hold. Never an agent
      // wallet: that would move owner money past the wallet top-up limit.
      if (isAgentWallet(request.recipient)) { logLine("BOOP_ERROR payee_is_agent_wallet"); return; }
      request.payeeLabel = "new payee";
    }
    if (request.amount > (funding ? agent.walletCap : agent.perPaymentCap)) { logLine("BOOP_ERROR amount_limit"); return; }
    // The chain rejects a transaction after its expiry, so bounding it by the
    // bundle's expiry makes the lease end on chain time without a device clock.
    if (request.expiry > active.expiresAt || request.expiry < active.issuedAt) { logLine("BOOP_ERROR lease_expired"); return; }
    if (spend.agent[agentIndex] + request.amount > agent.dailyCap) { logLine("BOOP_ERROR agent_budget"); return; }
    if (spend.total + request.amount > active.totalBudget) { logLine("BOOP_ERROR total_budget"); return; }
    // Paused: refused before anything is shown or stored (approvePayment checks again
    // for a pause that lands during the countdown).
    if (vault.paused || vaultRunning == VaultAction::Pause || vaultRunning == VaultAction::Recall) {
      signStatus = "Refused: paused";
      drawScreen();
      logLine("BOOP_ERROR agents_paused");
      return;
    }
    size_t slot = 0;
    while (slot < MAX_RECORDS && records[slot].state != RecordState::Free && records[slot].epoch == active.epoch) ++slot;
    if (slot == MAX_RECORDS) { logLine("BOOP_ERROR request_log_full"); return; }
    Record record = {};
    record.epoch = active.epoch; record.amount = request.amount;
    record.nonce = request.nonce; record.expiry = request.expiry;
    memcpy(record.requestId, request.requestId, 32);
    memcpy(record.digest, request.digest, 32);
    record.agent = static_cast<uint8_t>(agentIndex);
    record.funding = funding;
    record.state = RecordState::Pending;
    records[slot] = record;
    if (!saveRecord(slot)) { records[slot] = {}; recordsOk = false; logLine("BOOP_ERROR record_store"); return; }
    request.record = slot;
    // The device picks the approval; the host cannot ask for the easier one.
    request.countdown = !funding && !request.newPayee && !request.replaces && countdownsLeft > 0 && request.amount <= agent.supervisedCap;
    accountToBase58(request.recipient, request.recipientText);
    accountToBase58(request.sponsor, request.sponsorText);
    payment = request;
    requestKind = RequestKind::Payment;
    paymentOutcome = PaymentOutcome::None;
    setPending(true);
    requestReleased = false;
    holdTracking = false;
    linkSeen = false;
    linkChainTime = 0;
    requestedAt = linkAt = millis();
    vetoEdge = false;
    drawScreen();
    logPrintf("BOOP_PAY_PENDING %s %s %s %s%s\n", payment.digestHex, payment.recipientText, payment.sponsorText,
              payment.countdown ? "countdown" : "hold", payment.newPayee ? " new_payee" : "");
  } else if (strncmp(line, "pay-result ", 11) == 0) {
    // pay-result <digest> paid <txhash> | pay-result <digest> failed
    const char *digest = line + 11;
    const size_t rest = strlen(digest);
    const bool paid = rest == 64 + 6 + 64 && strncmp(digest + 64, " paid ", 6) == 0;
    const bool failed = rest == 64 + 7 && strcmp(digest + 64, " failed") == 0;
    uint8_t parsed[32];
    if ((!paid && !failed) || !parseHex32(digest, parsed) || (paid && !parseHex32(digest + 70, parsed))) {
      logLine("BOOP_ERROR invalid_result"); return;
    }
    // Also after the result screen gave way to the idle screen.
    if (pending || paymentOutcome != PaymentOutcome::AwaitingResult) {
      logLine("BOOP_ERROR no_result_expected"); return;
    }
    if (strncmp(digest, payment.digestHex, 64) != 0) { logLine("BOOP_ERROR result_mismatch"); return; }
    if (paid) {
      memcpy(settledTx, digest + 70, 8);
      settledTx[8] = '\0';
      paymentOutcome = PaymentOutcome::Paid;
      signStatus = "Paid";
      logPrintf("BOOP_STATUS Paid %s\n", settledTx);
    } else {
      paymentOutcome = PaymentOutcome::Failed;
      signStatus = "Not paid";
      logLine("BOOP_STATUS Settlement failed");
    }
    resultShownAt = millis();
    noteActivity();
    drawScreen();
  } else if (strcmp(line, "cancel") == 0) {
    cancelRequest("Cancelled");
  } else if (strncmp(line, "demo ", 5) == 0) {
    const char *nonce = line + 5;
    bool valid = strlen(nonce) == 64;
    for (size_t i = 0; valid && i < 64; ++i)
      valid = (nonce[i] >= '0' && nonce[i] <= '9') || (nonce[i] >= 'a' && nonce[i] <= 'f');
    if (!valid) { logLine("BOOP_ERROR invalid_challenge"); return; }
    if (pending) { logLine("BOOP_ERROR busy"); return; }
    if (!keyReady || !displayReady) { logLine("BOOP_ERROR unavailable"); return; }
    memcpy(challenge, nonce, 65);
    requestKind = RequestKind::Demo;
    setPending(true);
    requestReleased = false;
    holdTracking = false;
    requestedAt = millis();
    drawScreen();
    logPrintf("BOOP_PENDING %s\n", challenge);
  } else {
    logLine("BOOP_ERROR unknown_command");
  }
}

// Separate bounded buffers prevent two USB interfaces combining commands.
struct CommandBuffer { char data[512] = {}; size_t length = 0; bool overflow = false; };
CommandBuffer uartCommand, usbCommand;
void readCommands(Stream &port, CommandBuffer &buffer) { // USB only: Wi-Fi has its own reader
  unsigned budget = 96; // Keep button/expiry polling responsive under serial flooding.
  while (port.available() && budget--) {
    const char c = port.read();
    if (c == '\n') {
      if (!buffer.overflow) {
        buffer.data[buffer.length] = 0;
        if (strcmp(buffer.data, "wifi-setup") == 0) webStartSetup();
        else if (!wifiUsbCommand(buffer.data)) handleCommand(buffer.data);
      } else logLine("BOOP_ERROR line_too_long");
      buffer.length = 0;
      buffer.overflow = false;
    } else if (buffer.length < sizeof(buffer.data) - 1 && !buffer.overflow) {
      if (c < 32 || c > 126) buffer.overflow = true;
      else buffer.data[buffer.length++] = c;
    } else buffer.overflow = true;
  }
}

// Address-only probes on the two OLED pins; never drive unrelated GPIOs.
void diagnoseOledBus() {
  Wire.end();
  pinMode(SDA_PIN, INPUT_PULLUP);
  pinMode(SCL_PIN, INPUT_PULLUP);
  delay(10);
  unsigned sdaHigh = 0, sclHigh = 0;
  for (unsigned i = 0; i < 100; ++i) {
    sdaHigh += digitalRead(SDA_PIN) == HIGH;
    sclHigh += digitalRead(SCL_PIN) == HIGH;
    delay(1);
  }
  logPrintf("Idle with internal pullups: GPIO8 HIGH=%u/100 GPIO9 HIGH=%u/100 button=%d\n",
            sdaHigh, sclHigh, digitalRead(BUTTON_PIN));
  logLine("HIGH does not prove jumper continuity or OLED power.");
  for (unsigned reversed = 0; reversed < 2; ++reversed) {
    for (uint32_t hz : {100000UL, 10000UL}) {
      const uint8_t sda = reversed ? SCL_PIN : SDA_PIN;
      const uint8_t scl = reversed ? SDA_PIN : SCL_PIN;
      if (!Wire.begin(sda, scl, hz)) {
        logLine("I2C controller initialization failed");
        Wire.end();
        continue;
      }
      Wire.setTimeOut(20);
      unsigned ack = 0, nack = 0, timeout = 0, other = 0;
      for (uint8_t address = 0x08; address <= 0x77; ++address) {
        Wire.beginTransmission(address);
        const uint8_t result = Wire.endTransmission();
        if (result == 0) {
          ++ack;
          logPrintf("ACK SDA=%u SCL=%u Hz=%lu address=0x%02X\n", sda, scl,
                    static_cast<unsigned long>(hz), address);
        } else if (result == 2) ++nack;
        else if (result == 5) ++timeout;
        else ++other;
      }
      logPrintf("Scan SDA=%u SCL=%u Hz=%lu: ACK=%u NACK=%u timeout=%u other=%u\n",
                sda, scl, static_cast<unsigned long>(hz), ack, nack, timeout, other);
      Wire.end();
    }
  }
  logLine("Diagnostic complete; restoring SDA=8 SCL=9. Reset to repeat diagnostics after fixing wiring.");
  Wire.begin(SDA_PIN, SCL_PIN, 100000);
  Wire.setTimeOut(50);
}

void setup() {
  // A payment command is longer than the default 256 bytes and may arrive
  // while the screen is being drawn.
  Serial0.setRxBufferSize(2048);
  Serial.setRxBufferSize(2048);
  Serial0.begin(115200);
  Serial.begin(115200);
  // A computer on the USB port that never opens it does not read: without
  // this, every log line would wait 100 ms for room and the board would crawl.
  Serial.setTxTimeoutMs(0);
  // Never wait indefinitely for a serial monitor; the display works standalone.
  delay(1200);
  pinMode(BUTTON_PIN, INPUT_PULLUP);
  rawPressed = digitalRead(BUTTON_PIN) == LOW;
  stablePressed = rawPressed;
  armed = !rawPressed; // A button held at boot must be released before counting.
  lastChange = millis();
  attachInterrupt(digitalPinToInterrupt(BUTTON_PIN), onButtonEdge, FALLING);

  logPrintf("Boop bundle v3; controller=%s; testnet payments (max 1 CCD each)\n", CONTROLLER);
  logPrintf("Flash=%lu bytes PSRAM_heap=%lu bytes\n",
                static_cast<unsigned long>(ESP.getFlashChipSize()),
                static_cast<unsigned long>(ESP.getPsramSize()));
  if (ESP.getFlashChipSize() != 16UL * 1024 * 1024 || ESP.getPsramSize() < 7UL * 1024 * 1024 || ESP.getPsramSize() > 8UL * 1024 * 1024) {
    logLine("Unexpected flash capacity or PSRAM heap range; inspect before adding signing.");
  }

  initializeKeys();
  logLine(keyReady ? "Test key ready (public export only)" : "Test key failed; signing disabled");
  logLine(paymentKeyReady ? "Payment key ready; enrolled sender only; hold to sign" : "Payment key unavailable");
  if (bundleActive) logPrintf("Bundle epoch=%llu spent=%llu/%llu\n", static_cast<unsigned long long>(active.epoch), static_cast<unsigned long long>(spend.total), static_cast<unsigned long long>(active.totalBudget));
  else logPrintf("No usable bundle (newest epoch=%llu); payments blocked until one is confirmed\n", static_cast<unsigned long long>(newest.epoch));
  logPrintf("Last signed payment nonce=%llu\n", static_cast<unsigned long long>(lastSignedNonce));
  diagnoseOledBus();
  Wire.begin(SDA_PIN, SCL_PIN);
  Wire.setClock(100000);
  Wire.setTimeOut(50);
  uint8_t detectedAddress = 0;
  unsigned candidates = 0;
  for (uint8_t address = 0x08; address <= 0x77; ++address) {
    Wire.beginTransmission(address);
    if (Wire.endTransmission() == 0) {
      logPrintf("I2C device at 0x%02X\n", address);
      if (address == 0x3C || address == 0x3D) {
        detectedAddress = address;
        ++candidates;
      }
    }
  }
  logPrintf("Display scan complete: candidates=%u\n", candidates);
  if (candidates == 1) {
    // U8g2 takes the 8-bit address; the scanner reports a 7-bit address.
    displayAddress = detectedAddress;
    oled.setI2CAddress(detectedAddress << 1);
    oled.setBusClock(100000);
    // U8g2 configures GPIOs before Wire.begin; release the scanner bus first
    // so begin reinstalls the hardware pin routing after that GPIO setup.
    Wire.end();
    logLine("Starting OLED initialization");
    oled.begin();
    logLine("OLED initialization returned");
    displayReady = true;
    logLine("Drawing first frame");
    drawScreen();
    logLine("Display initialized; visually confirm text. Address does not identify controller.");
  } else {
    logLine("Expected one OLED at 0x3C/0x3D; check wiring. Button test remains active.");
  }
  // After the keys exist: their entropy was gathered before any radio started.
  wifiBegin();
  chainWatchBegin();
  updateChainWatch();
  // Wi-Fi setup hotspot: when no network is saved, or the button is held 3 s now.
  bool holdSetup = false;
  if (digitalRead(BUTTON_PIN) == LOW) {
    if (displayReady) {
      oled.clearBuffer();
      oled.drawStr(0, 22, "Keep holding 3 s");
      oled.drawStr(0, 34, "for Wi-Fi setup");
      oled.sendBuffer();
    }
    const uint32_t start = millis();
    while (digitalRead(BUTTON_PIN) == LOW && millis() - start < 3000) delay(10);
    holdSetup = millis() - start >= 3000;
  }
  webBegin(holdSetup || !wifiHasNetwork());
  drawScreen();
}

void loop() {
  readCommands(Serial0, uartCommand);
  readCommands(Serial, usbCommand);
  wifiLoop(!pending);
  webLoop();
  if (!pending && webTakeProposal(proposedSsid, proposalCode, proposedScanned)) {
    requestKind = RequestKind::Settings;
    setPending(true);
    requestReleased = false;
    holdTracking = false;
    requestedAt = millis();
    logPrintf("BOOP_PENDING wifi %s\n", proposedSsid);
    drawScreen();
  }
  ChainEvent chainEvent;
  for (int i = 0; i < 4 && chainWatchNext(chainEvent); ++i) handleChainEvent(chainEvent);
  publishStep();
  vaultStep();
  const uint32_t now = millis();
  static bool shownWired = false;
  const bool wired = usbWired();
  const bool wiredChanged = wired != shownWired;
  if (wiredChanged) { shownWired = wired; logPrintf("BOOP_USB %s\n", wired ? "wired" : "unplugged"); }
  if (!pending && requestKind == RequestKind::Payment &&
      static_cast<uint32_t>(now - resultShownAt) >= (paymentOutcome == PaymentOutcome::AwaitingResult ? RESULT_WAIT_MS : RESULT_MS)) {
    requestKind = RequestKind::Idle;
    noteActivity();
    drawScreen();
  }
  if (!pending && requestKind == RequestKind::Idle) {
    static uint32_t idleDrawnAt = 0;
    static uint32_t faceDrawnAt = 0;
    if (noticeShowing && !alertOpen && now - noticeShownAt >= NOTICE_MS) { noticeShowing = false; drawScreen(); }
    else if (faceDue() ? (!faceShowing || (now - faceDrawnAt >= FACE_FRAME_MS && (faceDrawnAt = now, faceAdvance())) ||
                          now - idleDrawnAt >= 30000) : faceShowing) { idleDrawnAt = now; drawScreen(); }
    else if (!faceShowing && (wiredChanged || chainWatchState() != shownChainState || now - idleDrawnAt >= 30000)) { idleDrawnAt = now; drawScreen(); }
  }
  if (pending) { pressAnswers = true; pressAnswersAt = now; }
  const bool sampled = digitalRead(BUTTON_PIN) == LOW;
  if (sampled != rawPressed) {
    rawPressed = sampled;
    lastChange = now;
  }
  if (rawPressed != stablePressed && static_cast<uint32_t>(now - lastChange) >= DEBOUNCE_MS) {
    stablePressed = rawPressed;
    if (!stablePressed) {
      armed = true;
      // Released before the hold completed: a tap. It says no to a payment and
      // nothing to a bundle or demo request; it never approves.
      if (holdTracking) {
        holdTracking = false;
        if (pending && requestKind == RequestKind::Payment) settleRequest(RecordState::Declined, "Declined");
        else if (pending && requestKind == RequestKind::Settings) cancelRequest("Wi-Fi not changed");
        else if (pending && requestKind == RequestKind::Key) cancelRequest("Key request refused");
        else if (pending && requestKind == RequestKind::Vault) cancelRequest("Vault not changed");
        else drawScreen();
      }
    } else if (armed) {
      armed = false;
      ++presses;
      pressedAt = now;
      // Someone is here: the eyes give way to the status screen.
      const bool waking = faceShowing || (!pending && requestKind == RequestKind::Payment);
      if (!pending) requestKind = RequestKind::Idle; // a press dismisses a finished payment's result
      noteActivity();
      if (waking) drawScreen();
      // The button works and someone is here. A press that answers a request
      // counts only once it has approved it; a veto or decline earns nothing.
      if (!pending && !pressAnswers) countdownsLeft = COUNTDOWN_RUN;
      if (!pending && (alertOpen || noticeShowing)) { alertOpen = false; noticeShowing = false; drawScreen(); }
      // A press while the setup hotspot is open closes it (back to the saved network).
      else if (!pending && !pressAnswers && webStopSetup()) drawScreen();
      logPrintf("button_pressed count=%lu\n", static_cast<unsigned long>(presses));
      if (pending && requestReleased && !(requestKind == RequestKind::Payment && payment.countdown)) {
        holdTracking = true;
        drawScreen();
      }
    }
  }
  if (!pending && pressAnswers && !rawPressed && !stablePressed && digitalRead(BUTTON_PIN) == HIGH &&
      static_cast<uint32_t>(now - lastChange) >= IDLE_MS && static_cast<uint32_t>(now - pressAnswersAt) >= IDLE_MS) pressAnswers = false;
  // A long hold on the idle screen: pause the agents (or resume them when paused).
  if (!stablePressed) vaultHoldUsed = false;
  // Not a press that just answered a request (a hold that approved a payment and kept going).
  if (!pending && !pressAnswers && requestKind == RequestKind::Idle && stablePressed && rawPressed && !vaultHoldUsed &&
      static_cast<uint32_t>(now - pressedAt) >= VAULT_HOLD_MS && !alertOpen && !noticeShowing && !webSetupMode()) {
    vaultHoldUsed = true;
    const VaultAction action = vault.paused ? VaultAction::Resume : VaultAction::Pause;
    if (const char *problem = vaultProblem(action, true)) {
      signStatus = action == VaultAction::Resume ? "Resume not possible" : "Pause not possible";
      logPrintf("BOOP_VAULT refused %s\n", problem);
      drawScreen();
    } else startVaultRequest(action, true);
  }
  if (pending && holdTracking && stablePressed && rawPressed && static_cast<uint32_t>(now - pressedAt) >= HOLD_MS) {
    holdTracking = false;
    approveRequest();
  }
  const bool countdown = pending && requestKind == RequestKind::Payment && payment.countdown;
  const bool up = !rawPressed && !stablePressed && static_cast<uint32_t>(now - lastChange) >= DEBOUNCE_MS;
  if (countdown) {
    if (!requestReleased) {
      // A button held from before must be released first; then any touch vetoes.
      if (up && digitalRead(BUTTON_PIN) == HIGH) {
        requestReleased = true;
        vetoEdge = false;
        countdownAt = now;
        drawScreen();
      }
    } else if (buttonTouched()) {
      settleRequest(RecordState::Vetoed, "VETOED");
    } else if (static_cast<uint32_t>(now - countdownAt) >= COUNTDOWN_MS) {
      Wire.beginTransmission(displayAddress);
      if (Wire.endTransmission() != 0) settleRequest(RecordState::Aborted, "Display unavailable");
      else approvePayment();
    } else if ((now - countdownAt) / 1000 != shownSecond) drawScreen();
  } else if (pending && up && static_cast<uint32_t>(now - requestedAt) >= MIN_VIEW_MS) requestReleased = true;
  if (pending && requestKind == RequestKind::Payment && static_cast<uint32_t>(millis() - linkAt) >= LINK_TIMEOUT_MS)
    settleRequest(RecordState::Aborted, "Link lost");
  if (pending && static_cast<uint32_t>(now - requestedAt) >= requestTimeout()) cancelRequest("Expired", RecordState::Expired);
  // Advance the bundle review pages.
  if (pending && requestKind == RequestKind::Bundle && currentBundlePage() != shownPage) drawScreen();
  if (static_cast<uint32_t>(now - lastHeartbeat) >= 5000) {
    lastHeartbeat = now;
    logPrintf("boop_alive controller=%s display_initialized=%d presses=%lu\n",
                  CONTROLLER, displayReady, static_cast<unsigned long>(presses));
  }
  delay(1);
}
