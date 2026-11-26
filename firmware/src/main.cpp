#include <Arduino.h>
#include <Wire.h>
#include <U8g2lib.h>
#include <stdarg.h>
#include <Preferences.h>
#include <Ed25519.h>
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
// Unenrolled testnet payment candidate, isolated from the signing-demo identity.
// No command can sign with this key in this firmware increment.
uint8_t paymentPublicKey[32];
bool paymentKeyReady = false;
bool pending = false;
bool requestReleased = false;
uint32_t requestedAt = 0;
char challenge[65] = {};
const char *signStatus = "Waiting for host";

void hexEncode(const uint8_t *bytes, size_t size, char *out) {
  const char *hex = "0123456789abcdef";
  for (size_t i = 0; i < size; ++i) {
    out[2*i] = hex[bytes[i] >> 4];
    out[2*i+1] = hex[bytes[i] & 15];
  }
  out[2*size] = 0;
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
}

void drawScreen() {
  if (!displayReady) return;
  oled.clearBuffer();
  oled.setFont(u8g2_font_6x10_tf);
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

void cancelRequest(const char *reason) {
  pending = false;
  requestReleased = false;
  signStatus = reason;
  logPrintf("BOOP_STATUS %s\n", reason);
  drawScreen();
}

void approveRequest() {
  if (!pending || !requestReleased || !keyReady || !displayReady) return;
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
struct CommandBuffer { char data[80] = {}; size_t length = 0; bool overflow = false; };
CommandBuffer uartCommand, usbCommand;
void readCommands(Stream &port, CommandBuffer &buffer) {
  unsigned budget = 80; // Keep button/expiry polling responsive under serial flooding.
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

  logPrintf("Boop demo signing; controller=%s; no payments\n", CONTROLLER);
  logPrintf("Flash=%lu bytes PSRAM_heap=%lu bytes\n",
                static_cast<unsigned long>(ESP.getFlashChipSize()),
                static_cast<unsigned long>(ESP.getPsramSize()));
  if (ESP.getFlashChipSize() != 16UL * 1024 * 1024 || ESP.getPsramSize() < 7UL * 1024 * 1024 || ESP.getPsramSize() > 8UL * 1024 * 1024) {
    logLine("Unexpected flash capacity or PSRAM heap range; inspect before adding signing.");
  }

  initializeKeys();
  logLine(keyReady ? "Test key ready (public export only)" : "Test key failed; signing disabled");
  logLine(paymentKeyReady ? "Payment candidate ready; NOT enrolled; signing disabled" : "Payment candidate unavailable");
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
      static_cast<uint32_t>(now - requestedAt) >= DEBOUNCE_MS) requestReleased = true;
  if (pending && static_cast<uint32_t>(now - requestedAt) >= 60000) cancelRequest("Expired");
  if (static_cast<uint32_t>(now - lastHeartbeat) >= 5000) {
    lastHeartbeat = now;
    logPrintf("boop_alive controller=%s display_initialized=%d presses=%lu\n",
                  CONTROLLER, displayReady, static_cast<unsigned long>(presses));
  }
  delay(1);
}
