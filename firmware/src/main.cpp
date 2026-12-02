#include <Arduino.h>
#include <Wire.h>
#include <U8g2lib.h>
#include <stdarg.h>
#include <Preferences.h>
#include <Ed25519.h>
#include <SHA256.h>
#include <esp_system.h>
#include <bootloader_random.h>

// Keep diagnostics accessible through either board USB connector.
void logPrintf(const char *format, ...) {
  char message[256];
  va_list args;
  va_start(args, format);
  vsnprintf(message, sizeof(message), format, args);
  va_end(args);
  Serial0.print(message);
  if (Serial) Serial.print(message);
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
constexpr uint64_t PAYMENT_ENERGY = 635;
constexpr uint32_t PAYMENT_PAYLOAD_SIZE = 41;
// Accept only nonces just above the last signed one: a host cannot get a far
// future nonce approved (signing lockout or a held, later-valid signature).
// The owner's wallet key also uses this account, hence a small window, not +1.
constexpr uint64_t NONCE_WINDOW = 16;

// Daily permission bundle v2 (packages/protocol/src/bundle.ts has the same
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
constexpr size_t MAX_LEAF_BYTES = 2 + 16 + 32 + 8 + 24 + 1 + MAX_PAYEES * (32 + 1 + 16);
constexpr uint64_t MAX_TOTAL_BUDGET = 10000000; // 10 test CCD per bundle.
constexpr uint64_t MAX_BUNDLE_LIFETIME = 86400;
constexpr uint32_t BUNDLE_PAGE_MS = 3000;
constexpr uint32_t BUNDLE_TIMEOUT_MS = 180000;
constexpr uint32_t PAYMENT_TIMEOUT_MS = 60000;
constexpr uint32_t BUNDLE_FORMAT = 2;

struct BundlePayee { uint8_t address[32]; char label[17]; };
struct AgentPolicy {
  char agentId[17];
  uint8_t wallet[32]; // The agent's own unattended account; top-ups go only here.
  uint64_t badge;     // CIS-8004 token id.
  uint64_t dailyCap, perPaymentCap, walletCap;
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
// Spend is tagged with its epoch: a stale record never carries into, or
// resets, a different bundle. Reserved before signing, never released.
struct Spend { uint64_t epoch, total, agent[MAX_LEAVES]; };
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

enum class RequestKind { Idle, Demo, Payment, Bundle };
RequestKind requestKind = RequestKind::Idle;
struct PaymentRequest {
  uint8_t sponsor[32], recipient[32], digest[32];
  uint64_t amount, nonce, expiry;
  size_t agent;
  bool funding; // Top-up of the agent's bundle wallet, not a payee payment.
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
  uint8_t message[32 + 94 + 41] = {};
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
  body[0] = 0x03; // Transfer.
  memcpy(body + 1, request.recipient, 32);
  putU64(body + 33, request.amount);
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
  if (!need(2) || data[0] != 2) return "bundle_leaf_format";
  const size_t idLength = data[1];
  at = 2;
  if (idLength < 1 || idLength > 16 || !need(idLength)) return "bundle_leaf_format";
  for (size_t i = 0; i < idLength; ++i) if (!agentChar(data[at + i])) return "bundle_agent_id";
  memcpy(out.agentId, data + at, idLength);
  at += idLength;
  if (!need(32 + 8 + 24 + 1)) return "bundle_leaf_format";
  memcpy(out.wallet, data + at, 32);
  out.badge = getU64(data + at + 32);
  out.dailyCap = getU64(data + at + 40);
  out.perPaymentCap = getU64(data + at + 48);
  out.walletCap = getU64(data + at + 56);
  at += 64;
  if (!memcmp(out.wallet, ENROLLED_SENDER, 32)) return "bundle_wallet";
  out.payeeCount = data[at++];
  if (out.perPaymentCap < 1 || out.perPaymentCap > MAX_PAYMENT_MICROCCD ||
      out.dailyCap < out.perPaymentCap || out.dailyCap > totalBudget ||
      out.walletCap < out.perPaymentCap || out.walletCap > out.dailyCap ||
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
  hash.update("boop:leaf:v2", 12);
  hash.update(data, size);
  hash.finalize(out, 32);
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
void buildEnvelope(Bundle &bundle) {
  uint8_t *p = envelope;
  memcpy(p, "boop:bundle:v2", 14); p += 14;
  memcpy(p, TESTNET_GENESIS, 32); p += 32;
  memcpy(p, ENROLLED_SENDER, 32); p += 32;
  memcpy(p, paymentPublicKey, 32); p += 32;
  putU64(p, bundle.epoch); putU64(p + 8, bundle.issuedAt);
  putU64(p + 16, bundle.expiresAt); putU64(p + 24, bundle.totalBudget); p += 32;
  *p++ = bundle.leafCount;
  memcpy(p, bundle.root, 32);
  sha256(envelope, sizeof(envelope), bundle.envelopeHash);
  hexEncode(bundle.envelopeHash, 32, bundleHashHex);
  SHA256 hash;
  const uint8_t zeros[8] = {};
  hash.update(ENROLLED_SENDER, 32);
  hash.update(zeros, 8);
  hash.update(envelope, sizeof(envelope));
  hash.finalize(bundleDigest, 32);
}

bool saveSpend() {
  Preferences prefs;
  const bool stored = prefs.begin("boop-bundle", false) && prefs.putBytes("spend", &spend, sizeof(spend)) == sizeof(spend);
  prefs.end();
  return stored;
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
  Spend stored = {};
  const bool spendOk = prefs.getBytesLength("spend") == sizeof(stored) &&
                       prefs.getBytes("spend", &stored, sizeof(stored)) == sizeof(stored);
  prefs.end();
  if (!bundleActive) { active = {}; return; }
  // A record from another epoch is stale: the active bundle starts from zero.
  if (spendOk && stored.epoch == active.epoch) spend = stored;
  else { spend = {}; spend.epoch = active.epoch; }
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
                   old->badge != agent.badge;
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
}

void drawPaymentScreen() {
  char line[24];
  const bool reported = paymentOutcome == PaymentOutcome::Paid || paymentOutcome == PaymentOutcome::Failed;
  const char *title = paymentOutcome == PaymentOutcome::Paid ? (payment.funding ? "FUNDED" : "PAID") :
                      paymentOutcome == PaymentOutcome::Failed ? (payment.funding ? "NOT FUNDED" : "NOT PAID") :
                      payment.funding ? "FUND" : "PAY";
  char amount[16], left[16];
  formatCcd(payment.amount, amount, sizeof(amount));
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
  // Sponsored transfer: the sender pays no fee; the facilitator does. "Left"
  // is the agent's allowance after this payment (after reservation once signed).
  const AgentPolicy &agent = active.agents[payment.agent];
  const uint64_t used = spend.agent[payment.agent] + (pending ? payment.amount : 0);
  formatCcd(agent.dailyCap > used ? agent.dailyCap - used : 0, left, sizeof(left));
  snprintf(line, sizeof(line), "Fee 0. Left %s", left);
  oled.drawStr(0, 46, line);
  if (pending) snprintf(line, sizeof(line), "Press: %.8s", payment.digestHex);
  else snprintf(line, sizeof(line), "%s", signStatus);
  oled.drawStr(0, 61, line);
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
  else snprintf(line, sizeof(line), "Press: %.8s", bundleHashHex);
  oled.drawStr(0, 61, line);
  if (page == 0) {
    snprintf(line, sizeof(line), "NEW BUNDLE epoch %llu", static_cast<unsigned long long>(staged.epoch));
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
      oled.drawStr(0, 10, agent.agentId);
      oled.drawStr(0, 22, agentChange[i] == Change::New ? "New agent" :
                          agentChange[i] == Change::Changed ? "Limits changed" : "Unchanged");
      const int previous = bundleActive ? findAgent(active, agent.agentId) : -1;
      const AgentPolicy *old = previous >= 0 ? &active.agents[previous] : nullptr;
      formatCcd(agent.dailyCap, a, sizeof(a));
      if (old && old->dailyCap != agent.dailyCap) {
        formatCcd(old->dailyCap, b, sizeof(b));
        snprintf(line, sizeof(line), "Day %s was %s", a, b);
      } else snprintf(line, sizeof(line), "Day %s CCD", a);
      oled.drawStr(0, 34, line);
      formatCcd(agent.perPaymentCap, a, sizeof(a));
      if (old && old->perPaymentCap != agent.perPaymentCap) {
        formatCcd(old->perPaymentCap, b, sizeof(b));
        snprintf(line, sizeof(line), "Each %s was %s", a, b);
      } else snprintf(line, sizeof(line), "Each %s CCD", a);
      oled.drawStr(0, 46, line);
      return;
    }
    if (remaining == 1) {
      snprintf(line, sizeof(line), "%.10s wallet%s", agent.agentId, walletIsNew[i] ? " NEW" : "");
      oled.drawStr(0, 10, line);
      formatCcd(agent.walletCap, a, sizeof(a));
      snprintf(line, sizeof(line), "Cap %s Badge %llu", a, static_cast<unsigned long long>(agent.badge));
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
  if (requestKind == RequestKind::Idle) {
    char line[32], left[16], total[16];
    oled.drawStr(0, 10, "BOOP / TESTNET");
    oled.drawStr(0, 22, paymentKeyReady ? "Payment key ready" : "Payment key missing");
    if (bundleActive) {
      snprintf(line, sizeof(line), "Bundle epoch %llu", static_cast<unsigned long long>(active.epoch));
      oled.drawStr(0, 34, line);
      formatCcd(active.totalBudget - spend.total, left, sizeof(left));
      formatCcd(active.totalBudget, total, sizeof(total));
      snprintf(line, sizeof(line), "Left %s/%s CCD", left, total);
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
  if (pending) snprintf(status, sizeof(status), "Press: %.8s", challenge);
  else snprintf(status, sizeof(status), "%s", signStatus);
  oled.drawStr(0, 61, status);
  oled.sendBuffer();
}

// End the current request with a visible reason.
void finishRequest(const char *reason) {
  pending = false;
  requestReleased = false;
  signStatus = reason;
  logPrintf("BOOP_STATUS %s\n", reason);
  drawScreen();
}

void cancelRequest(const char *reason) {
  // A cancel with nothing pending must not overwrite the last result.
  if (!pending) { logLine("BOOP_STATUS Idle"); return; }
  finishRequest(reason);
}

void approvePayment() {
  pending = false; // Consume before signing: holds cannot sign twice.
  if (payment.nonce <= lastSignedNonce) { finishRequest("Nonce reused"); return; }
  // Re-check the bundle limits at signing time.
  const AgentPolicy &agent = active.agents[payment.agent];
  if (!bundleActive || spend.epoch != active.epoch || payment.agent >= active.leafCount ||
      payment.amount > (payment.funding ? agent.walletCap : agent.perPaymentCap) || payment.expiry > active.expiresAt ||
      spend.agent[payment.agent] + payment.amount > agent.dailyCap ||
      spend.total + payment.amount > active.totalBudget) { finishRequest("Over budget"); return; }
  // Reserve the spend, then persist the nonce, both before signing, so a reset
  // can neither re-sign the nonce nor forget the spend. Never released.
  spend.agent[payment.agent] += payment.amount;
  spend.total += payment.amount;
  if (!saveSpend()) {
    spend.agent[payment.agent] -= payment.amount;
    spend.total -= payment.amount;
    finishRequest("Spend store failed");
    return;
  }
  Preferences prefs;
  bool stored = prefs.begin("boop-pay-state", false) &&
                prefs.putULong64("nonce", payment.nonce) == 8;
  prefs.end();
  if (!stored) { finishRequest("Nonce store failed"); return; }
  lastSignedNonce = payment.nonce;
  char encoded[129];
  if (!signWithPaymentKey(payment.digest, 32, encoded)) { finishRequest("Payment key failed"); return; }
  logPrintf("BOOP_PAYSIG %s %s\n", payment.digestHex, encoded);
  paymentOutcome = PaymentOutcome::AwaitingResult;
  signStatus = "Approved. Sending";
  drawScreen();
}

// Store the reviewed bundle, start its epoch's spend at zero, then sign it.
void approveBundle() {
  pending = false;
  if (staged.epoch <= newest.epoch) { finishRequest("Bundle superseded"); return; }
  staged.format = BUNDLE_FORMAT;
  Preferences prefs;
  const bool stored = prefs.begin("boop-bundle", false) &&
                      prefs.putBytes("active", &staged, sizeof(staged)) == sizeof(staged);
  prefs.end();
  if (!stored) { finishRequest("Bundle store failed"); return; }
  active = staged;
  bundleActive = true;
  newest = {active.format, active.epoch, active.issuedAt};
  // If this write fails the stored record has an older epoch, which loadBundle
  // also reads as zero spend for this bundle.
  spend = {};
  spend.epoch = active.epoch;
  saveSpend();
  char encoded[129];
  if (!signWithPaymentKey(bundleDigest, 32, encoded)) { finishRequest("Payment key failed"); return; }
  logPrintf("BOOP_BUNDLE_SIG %s %s\n", bundleHashHex, encoded);
  requestKind = RequestKind::Idle;
  signStatus = "Bundle active";
  drawScreen();
}

uint32_t requestTimeout() {
  return requestKind == RequestKind::Bundle ? BUNDLE_TIMEOUT_MS : PAYMENT_TIMEOUT_MS;
}

void approveRequest() {
  if (!pending || !requestReleased || !keyReady || !displayReady) return;
  const uint32_t elapsed = millis() - requestedAt;
  if (elapsed < MIN_VIEW_MS) return;
  // Every bundle page must have been on screen before a press counts.
  if (requestKind == RequestKind::Bundle && elapsed < bundlePages * BUNDLE_PAGE_MS) return;
  if (elapsed >= requestTimeout()) {
    cancelRequest("Expired");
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
  // Reconstruct the entire fixed demo message, never sign an opaque digest.
  char message[180];
  const int length = snprintf(message, sizeof(message),
      "[\"boop:hardware-demo:v1\",\"testnet\",\"CCD\",\"data-service\",\"50000\",\"%s\"]", challenge);
  pending = false; // Consume before signing: holds cannot sign twice.
  uint8_t signature[64];
  Ed25519::sign(signature, privateKey, publicKey, message, length);
  char encoded[129];
  hexEncode(signature, sizeof(signature), encoded);
  logPrintf("BOOP_SIG %s %s\n", challenge, encoded);
  signStatus = "Signed test only";
  drawScreen();
}

void handleCommand(const char *line) {
  if (strcmp(line, "key") == 0) {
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
    pending = true;
    requestReleased = false;
    requestedAt = millis();
    shownPage = SIZE_MAX;
    drawScreen();
    logPrintf("BOOP_BUNDLE_PENDING %s pages=%u\n", bundleHashHex, static_cast<unsigned>(bundlePages));
  } else if (strncmp(line, "pay ", 4) == 0 || strncmp(line, "fund ", 5) == 0) {
    // pay <agentId> <sender> <sponsor> <recipient> <microCCD> <nonce> <expiry>
    // fund <agentId> <sender> <sponsor> <microCCD> <nonce> <expiry>
    // fund has no recipient field: the device pays only the wallet it reviewed
    // in the active bundle.
    if (pending) { logLine("BOOP_ERROR busy"); return; }
    if (!paymentKeyReady || !displayReady) { logLine("BOOP_ERROR unavailable"); return; }
    const bool funding = line[0] == 'f';
    const size_t expected = funding ? 6 : 7, at = funding ? 3 : 4; // First numeric field.
    const char *fields[7] = {};
    size_t lengths[7] = {};
    const size_t count = splitFields(line + (funding ? 5 : 4), fields, lengths, 7);
    PaymentRequest request = {};
    request.funding = funding;
    uint8_t sender[32];
    char agentId[17] = {};
    if (count != expected || lengths[0] < 1 || lengths[0] > 16 || lengths[1] != 64 || lengths[2] != 64 ||
        !parseHex32(fields[1], sender) || !parseHex32(fields[2], request.sponsor) ||
        (!funding && (lengths[3] != 64 || !parseHex32(fields[3], request.recipient))) ||
        !parseU64(fields[at], lengths[at], request.amount) ||
        !parseU64(fields[at + 1], lengths[at + 1], request.nonce) ||
        !parseU64(fields[at + 2], lengths[at + 2], request.expiry)) {
      logLine("BOOP_ERROR invalid_payment"); return;
    }
    memcpy(agentId, fields[0], lengths[0]);
    if (memcmp(sender, ENROLLED_SENDER, 32) != 0) { logLine("BOOP_ERROR sender_not_enrolled"); return; }
    if (request.amount == 0 || request.amount > MAX_PAYMENT_MICROCCD) { logLine("BOOP_ERROR amount_limit"); return; }
    if (request.nonce <= lastSignedNonce) { logLine("BOOP_ERROR nonce_reused"); return; }
    if (request.nonce > lastSignedNonce + NONCE_WINDOW) { logLine("BOOP_ERROR nonce_window"); return; }
    if (request.expiry == 0 || request.expiry > 0xffffffffULL) { logLine("BOOP_ERROR invalid_expiry"); return; }
    if (!memcmp(request.sponsor, ENROLLED_SENDER, 32) || !memcmp(request.recipient, ENROLLED_SENDER, 32)) {
      logLine("BOOP_ERROR self_reference"); return;
    }
    // Bundle policy: agent, payee, per-payment cap, agent and total budgets.
    if (!bundleActive) { logLine("BOOP_ERROR no_bundle"); return; }
    const int agentIndex = findAgent(active, agentId);
    if (agentIndex < 0) { logLine("BOOP_ERROR agent_not_allowed"); return; }
    const AgentPolicy &agent = active.agents[agentIndex];
    request.agent = static_cast<size_t>(agentIndex);
    request.payeeLabel = funding ? "agent wallet" : nullptr;
    if (funding) memcpy(request.recipient, agent.wallet, 32);
    for (size_t p = 0; !funding && p < agent.payeeCount; ++p)
      if (!memcmp(agent.payees[p].address, request.recipient, 32)) request.payeeLabel = agent.payees[p].label;
    if (!request.payeeLabel) { logLine("BOOP_ERROR payee_not_allowed"); return; }
    if (request.amount > (funding ? agent.walletCap : agent.perPaymentCap)) { logLine("BOOP_ERROR amount_limit"); return; }
    // The chain rejects a transaction after its expiry, so bounding it by the
    // bundle's expiry makes the lease end on chain time without a device clock.
    if (request.expiry > active.expiresAt || request.expiry < active.issuedAt) { logLine("BOOP_ERROR lease_expired"); return; }
    if (spend.agent[agentIndex] + request.amount > agent.dailyCap) { logLine("BOOP_ERROR agent_budget"); return; }
    if (spend.total + request.amount > active.totalBudget) { logLine("BOOP_ERROR total_budget"); return; }
    accountToBase58(request.recipient, request.recipientText);
    accountToBase58(request.sponsor, request.sponsorText);
    paymentDigest(request);
    payment = request;
    requestKind = RequestKind::Payment;
    paymentOutcome = PaymentOutcome::None;
    pending = true;
    requestReleased = false;
    requestedAt = millis();
    drawScreen();
    logPrintf("BOOP_PAY_PENDING %s %s %s\n", payment.digestHex, payment.recipientText, payment.sponsorText);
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
    if (pending || requestKind != RequestKind::Payment || paymentOutcome != PaymentOutcome::AwaitingResult) {
      logLine("BOOP_ERROR no_result_expected"); return;
    }
    if (strncmp(digest, payment.digestHex, 64) != 0) { logLine("BOOP_ERROR result_mismatch"); return; }
    if (paid) {
      memcpy(settledTx, digest + 70, 8);
      settledTx[8] = '\0';
      paymentOutcome = PaymentOutcome::Paid;
      logPrintf("BOOP_STATUS Paid %s\n", settledTx);
    } else {
      paymentOutcome = PaymentOutcome::Failed;
      logLine("BOOP_STATUS Settlement failed");
    }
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
    pending = true;
    requestReleased = false;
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
void readCommands(Stream &port, CommandBuffer &buffer) {
  unsigned budget = 96; // Keep button/expiry polling responsive under serial flooding.
  while (port.available() && budget--) {
    const char c = port.read();
    if (c == '\n') {
      if (!buffer.overflow) {
        buffer.data[buffer.length] = 0;
        handleCommand(buffer.data);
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
  Serial0.begin(115200);
  Serial.begin(115200);
  // Never wait indefinitely for a serial monitor; the display works standalone.
  delay(1200);
  pinMode(BUTTON_PIN, INPUT_PULLUP);
  rawPressed = digitalRead(BUTTON_PIN) == LOW;
  stablePressed = rawPressed;
  armed = !rawPressed; // A button held at boot must be released before counting.
  lastChange = millis();

  logPrintf("Boop bundle v2; controller=%s; testnet payments (max 1 CCD each)\n", CONTROLLER);
  logPrintf("Flash=%lu bytes PSRAM_heap=%lu bytes\n",
                static_cast<unsigned long>(ESP.getFlashChipSize()),
                static_cast<unsigned long>(ESP.getPsramSize()));
  if (ESP.getFlashChipSize() != 16UL * 1024 * 1024 || ESP.getPsramSize() < 7UL * 1024 * 1024 || ESP.getPsramSize() > 8UL * 1024 * 1024) {
    logLine("Unexpected flash capacity or PSRAM heap range; inspect before adding signing.");
  }

  initializeKeys();
  logLine(keyReady ? "Test key ready (public export only)" : "Test key failed; signing disabled");
  logLine(paymentKeyReady ? "Payment key ready; enrolled sender only; press to sign" : "Payment key unavailable");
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
}

void loop() {
  readCommands(Serial0, uartCommand);
  readCommands(Serial, usbCommand);
  const uint32_t now = millis();
  const bool sampled = digitalRead(BUTTON_PIN) == LOW;
  if (sampled != rawPressed) {
    rawPressed = sampled;
    lastChange = now;
  }
  if (rawPressed != stablePressed && static_cast<uint32_t>(now - lastChange) >= DEBOUNCE_MS) {
    stablePressed = rawPressed;
    if (!stablePressed) armed = true;
    else if (armed) {
      armed = false;
      ++presses;
      logPrintf("button_pressed count=%lu (test only)\n", static_cast<unsigned long>(presses));
      approveRequest();
    }
  }
  if (pending && !rawPressed && !stablePressed &&
      static_cast<uint32_t>(now - lastChange) >= DEBOUNCE_MS &&
      static_cast<uint32_t>(now - requestedAt) >= MIN_VIEW_MS) requestReleased = true;
  if (pending && static_cast<uint32_t>(now - requestedAt) >= requestTimeout()) cancelRequest("Expired");
  // Advance the bundle review pages.
  if (pending && requestKind == RequestKind::Bundle && currentBundlePage() != shownPage) drawScreen();
  if (static_cast<uint32_t>(now - lastHeartbeat) >= 5000) {
    lastHeartbeat = now;
    logPrintf("boop_alive controller=%s display_initialized=%d presses=%lu\n",
                  CONTROLLER, displayReady, static_cast<unsigned long>(presses));
  }
  delay(1);
}
