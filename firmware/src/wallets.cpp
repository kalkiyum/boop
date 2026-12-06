#include "wallets.h"
#include <Ed25519.h>
#include <Preferences.h>
#include <SHA256.h>

namespace {
constexpr const char *NS = "boop-wallets";
WalletInfo slots[WALLET_SLOTS] = {};

void key(char *out, char kind, size_t slot) { out[0] = kind; out[1] = '0' + slot; out[2] = 0; }

void doubleSha(const uint8_t *data, size_t size, uint8_t *out) {
  SHA256 hash;
  hash.update(data, size);
  hash.finalize(out, 32);
  hash.reset();
  hash.update(out, 32);
  hash.finalize(out, 32);
}

bool nameOk(const char *name) {
  const size_t length = strlen(name);
  if (length < 1 || length > 16) return false;
  for (size_t i = 0; i < length; ++i) {
    const char c = name[i];
    if (!((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '-' || c == ' ' || c == '.')) return false;
  }
  return true;
}
}  // namespace

void walletsLoad() {
  Preferences prefs;
  if (!prefs.begin(NS, true)) return;
  for (size_t i = 0; i < WALLET_SLOTS; ++i) {
    char k[3];
    key(k, 'm', i);
    WalletInfo info = {};
    if (prefs.getBytesLength(k) == sizeof(info) && prefs.getBytes(k, &info, sizeof(info)) == sizeof(info) && info.used) {
      info.name[16] = 0;
      slots[i] = info;
    }
  }
  prefs.end();
}

const WalletInfo &walletAt(size_t slot) { return slots[slot < WALLET_SLOTS ? slot : 0]; }

int walletFind(const uint8_t address[32]) {
  for (size_t i = 0; i < WALLET_SLOTS; ++i)
    if (slots[i].used && !memcmp(slots[i].address, address, 32)) return static_cast<int>(i);
  return -1;
}

const char *walletImport(const char *name, const uint8_t address[32], const uint8_t seed[32], const uint8_t *verifyKey) {
  if (!nameOk(name)) return "Name: 1 to 16 letters, digits, spaces, dots or dashes";
  if (walletFind(address) >= 0) return "This wallet is already on the device";
  WalletInfo info = {};
  info.used = true;
  snprintf(info.name, sizeof(info.name), "%s", name);
  memcpy(info.address, address, 32);
  Ed25519::derivePublicKey(info.verifyKey, seed);
  if (verifyKey && memcmp(verifyKey, info.verifyKey, 32) != 0) return "The key does not match the file's public key";
  size_t slot = WALLET_SLOTS;
  for (size_t i = 0; i < WALLET_SLOTS && slot == WALLET_SLOTS; ++i) if (!slots[i].used) slot = i;
  if (slot == WALLET_SLOTS) return "The device holds 6 wallets at most: delete one first";
  Preferences prefs;
  char m[3], s[3];
  key(m, 'm', slot);
  key(s, 's', slot);
  // Seed first: a slot whose metadata exists always has its seed.
  const bool ok = prefs.begin(NS, false) && prefs.putBytes(s, seed, 32) == 32 && prefs.putBytes(m, &info, sizeof(info)) == sizeof(info);
  prefs.end();
  if (!ok) return "Could not store the key";
  slots[slot] = info;
  return nullptr;
}

bool walletDelete(size_t slot) {
  if (slot >= WALLET_SLOTS || !slots[slot].used) return false;
  Preferences prefs;
  char m[3], s[3];
  key(m, 'm', slot);
  key(s, 's', slot);
  if (!prefs.begin(NS, false)) return false;
  const uint8_t zero[32] = {};
  prefs.putBytes(s, zero, 32); // overwrite, then remove
  const bool ok = prefs.remove(m);
  prefs.remove(s);
  prefs.end();
  if (ok) slots[slot] = {};
  return ok;
}

bool walletSeed(size_t slot, uint8_t out[32]) {
  if (slot >= WALLET_SLOTS || !slots[slot].used) return false;
  Preferences prefs;
  char s[3];
  key(s, 's', slot);
  bool ok = prefs.begin(NS, true) && prefs.getBytesLength(s) == 32 && prefs.getBytes(s, out, 32) == 32;
  prefs.end();
  if (ok) {
    uint8_t pub[32];
    Ed25519::derivePublicKey(pub, out);
    ok = !memcmp(pub, slots[slot].verifyKey, 32);
  }
  if (!ok) memset(out, 0, 32);
  return ok;
}

bool base58ToAccount(const char *text, uint8_t out[32]) {
  static const char *alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  const size_t length = strlen(text);
  if (length < 40 || length > 60) return false;
  uint8_t bytes[40] = {}; // big-endian, right-aligned
  for (size_t i = 0; i < length; ++i) {
    const char *at = strchr(alphabet, text[i]);
    if (!at || !text[i]) return false;
    uint32_t carry = static_cast<uint32_t>(at - alphabet);
    for (int j = sizeof(bytes) - 1; j >= 0; --j) {
      carry += 58u * bytes[j];
      bytes[j] = carry & 0xff;
      carry >>= 8;
    }
    if (carry) return false;
  }
  // 37 bytes: version 1, 32 address bytes, 4 checksum bytes.
  for (size_t i = 0; i < sizeof(bytes) - 37; ++i) if (bytes[i]) return false;
  const uint8_t *data = bytes + sizeof(bytes) - 37;
  if (data[0] != 1) return false;
  uint8_t check[32];
  doubleSha(data, 33, check);
  if (memcmp(check, data + 33, 4) != 0) return false;
  memcpy(out, data + 1, 32);
  return true;
}
