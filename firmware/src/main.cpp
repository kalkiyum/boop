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

// Device-side payee allowlist: only these recipients can be paid, and the OLED
// shows the label instead of a truncated address a host could imitate.
// Changing it requires a firmware update (M2 moves this into a signed bundle).
struct Payee { uint8_t address[32]; const char *label; };
const Payee PAYEES[] = {
  // 4U4gvpxoctFBo6dQ6PvhoETdsNfPzWEnUpqH1AvaxRSowhYNMj (testnet demo resource)
  {{0xc8,0x8a,0x1b,0xb7,0xaf,0xf1,0xdd,0xd2,0x0c,0x87,0x80,0xc0,0xd7,0xfb,0x0b,0x74,
    0x62,0x8f,0x5e,0xcc,0xa3,0x42,0x84,0xac,0xca,0x38,0x3f,0xd0,0x92,0x31,0xc8,0xbe},
   "Boop demo API"},
};

const Payee *findPayee(const uint8_t *address) {
  for (const Payee &payee : PAYEES)
    if (memcmp(payee.address, address, 32) == 0) return &payee;
  return nullptr;
}

enum class RequestKind { Idle, Demo, Payment };
RequestKind requestKind = RequestKind::Idle;
struct PaymentRequest {
  uint8_t sponsor[32], recipient[32], digest[32];
  uint64_t amount, nonce, expiry;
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
}

void drawPaymentScreen() {
  char line[24];
  const bool reported = paymentOutcome == PaymentOutcome::Paid || paymentOutcome == PaymentOutcome::Failed;
  const char *title = paymentOutcome == PaymentOutcome::Paid ? "PAID" :
                      paymentOutcome == PaymentOutcome::Failed ? "NOT PAID" : "TESTNET PAY";
  snprintf(line, sizeof(line), "%s nonce %llu", title, static_cast<unsigned long long>(payment.nonce));
  oled.drawStr(0, 10, line);
  snprintf(line, sizeof(line), "%llu.%06llu CCD",
           static_cast<unsigned long long>(payment.amount / 1000000),
           static_cast<unsigned long long>(payment.amount % 1000000));
  oled.drawStr(0, 22, line);
  snprintf(line, sizeof(line), "To: %.17s", payment.payeeLabel);
  oled.drawStr(0, 34, line);
  if (reported) {
    if (paymentOutcome == PaymentOutcome::Paid) snprintf(line, sizeof(line), "Done. Tx %s", settledTx);
    else snprintf(line, sizeof(line), "Settlement failed");
    oled.drawStr(0, 46, line);
    oled.drawStr(0, 61, "Reported by host");
    return;
  }
  // Sponsored transfer: the sender pays no fee; the facilitator does.
  oled.drawStr(0, 46, "Fee 0 CCD, sponsored");
  if (pending) snprintf(line, sizeof(line), "Press: %.8s", payment.digestHex);
  else snprintf(line, sizeof(line), "%s", signStatus);
  oled.drawStr(0, 61, line);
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
  if (requestKind == RequestKind::Idle) {
    oled.drawStr(0, 10, "BOOP / TESTNET");
    oled.drawStr(0, 22, paymentKeyReady ? "Payment key ready" : "Payment key missing");
    oled.drawStr(0, 34, "Limit 1 CCD each");
    oled.drawStr(0, 46, "Approve with button");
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
  // Persist the nonce before signing so a reset cannot re-sign it.
  Preferences prefs;
  bool stored = prefs.begin("boop-pay-state", false) &&
                prefs.putULong64("nonce", payment.nonce) == 8;
  prefs.end();
  if (!stored) { finishRequest("Nonce store failed"); return; }
  lastSignedNonce = payment.nonce;
  uint8_t secret[32] = {}, derived[32] = {};
  bool ready = false;
  if (prefs.begin("boop-pay-test", true)) {
    ready = prefs.getBytesLength("seed") == 32 && prefs.getBytes("seed", secret, 32) == 32;
    prefs.end();
  }
  if (ready) {
    Ed25519::derivePublicKey(derived, secret);
    ready = memcmp(derived, paymentPublicKey, 32) == 0;
  }
  uint8_t signature[64];
  if (ready) Ed25519::sign(signature, secret, paymentPublicKey, payment.digest, 32);
  volatile uint8_t *wipe = secret;
  for (size_t i = 0; i < sizeof(secret); ++i) wipe[i] = 0;
  if (!ready) { finishRequest("Payment key failed"); return; }
  char encoded[129];
  hexEncode(signature, sizeof(signature), encoded);
  logPrintf("BOOP_PAYSIG %s %s\n", payment.digestHex, encoded);
  paymentOutcome = PaymentOutcome::AwaitingResult;
  signStatus = "Approved. Sending";
  drawScreen();
}

void approveRequest() {
  if (!pending || !requestReleased || !keyReady || !displayReady) return;
  if (static_cast<uint32_t>(millis() - requestedAt) < MIN_VIEW_MS) return;
  if (static_cast<uint32_t>(millis() - requestedAt) >= 60000) {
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
  } else if (strncmp(line, "pay ", 4) == 0) {
    // pay <sender> <sponsor> <recipient> <microCCD> <nonce> <expiry>
    if (pending) { logLine("BOOP_ERROR busy"); return; }
    if (!paymentKeyReady || !displayReady) { logLine("BOOP_ERROR unavailable"); return; }
    const char *fields[6];
    size_t lengths[6], count = 0;
    for (const char *p = line + 4; *p && count < 7;) {
      const char *end = strchr(p, ' ');
      const size_t length = end ? static_cast<size_t>(end - p) : strlen(p);
      if (count < 6) { fields[count] = p; lengths[count] = length; }
      ++count;
      if (!end) break;
      p = end + 1;
    }
    PaymentRequest request = {};
    uint8_t sender[32];
    if (count != 6 || lengths[0] != 64 || lengths[1] != 64 || lengths[2] != 64 ||
        !parseHex32(fields[0], sender) || !parseHex32(fields[1], request.sponsor) ||
        !parseHex32(fields[2], request.recipient) ||
        !parseU64(fields[3], lengths[3], request.amount) ||
        !parseU64(fields[4], lengths[4], request.nonce) ||
        !parseU64(fields[5], lengths[5], request.expiry)) {
      logLine("BOOP_ERROR invalid_payment"); return;
    }
    if (memcmp(sender, ENROLLED_SENDER, 32) != 0) { logLine("BOOP_ERROR sender_not_enrolled"); return; }
    if (request.amount == 0 || request.amount > MAX_PAYMENT_MICROCCD) { logLine("BOOP_ERROR amount_limit"); return; }
    if (request.nonce <= lastSignedNonce) { logLine("BOOP_ERROR nonce_reused"); return; }
    if (request.nonce > lastSignedNonce + NONCE_WINDOW) { logLine("BOOP_ERROR nonce_window"); return; }
    if (request.expiry == 0 || request.expiry > 0xffffffffULL) { logLine("BOOP_ERROR invalid_expiry"); return; }
    if (!memcmp(request.sponsor, ENROLLED_SENDER, 32) || !memcmp(request.recipient, ENROLLED_SENDER, 32)) {
      logLine("BOOP_ERROR self_reference"); return;
    }
    request.payeeLabel = nullptr;
    if (const Payee *payee = findPayee(request.recipient)) request.payeeLabel = payee->label;
    else { logLine("BOOP_ERROR payee_not_allowed"); return; }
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
struct CommandBuffer { char data[320] = {}; size_t length = 0; bool overflow = false; };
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

  logPrintf("Boop demo signing; controller=%s; testnet payments (max 1 CCD)\n", CONTROLLER);
  logPrintf("Flash=%lu bytes PSRAM_heap=%lu bytes\n",
                static_cast<unsigned long>(ESP.getFlashChipSize()),
                static_cast<unsigned long>(ESP.getPsramSize()));
  if (ESP.getFlashChipSize() != 16UL * 1024 * 1024 || ESP.getPsramSize() < 7UL * 1024 * 1024 || ESP.getPsramSize() > 8UL * 1024 * 1024) {
    logLine("Unexpected flash capacity or PSRAM heap range; inspect before adding signing.");
  }

  initializeKeys();
  logLine(keyReady ? "Test key ready (public export only)" : "Test key failed; signing disabled");
  logLine(paymentKeyReady ? "Payment key ready; enrolled sender only; press to sign" : "Payment key unavailable");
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
  if (pending && static_cast<uint32_t>(now - requestedAt) >= 60000) cancelRequest("Expired");
  if (static_cast<uint32_t>(now - lastHeartbeat) >= 5000) {
    lastHeartbeat = now;
    logPrintf("boop_alive controller=%s display_initialized=%d presses=%lu\n",
                  CONTROLLER, displayReady, static_cast<unsigned long>(presses));
  }
  delay(1);
}
