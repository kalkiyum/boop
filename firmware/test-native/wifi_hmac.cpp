// Same calls as firmware/src/wifi_link.cpp, built natively.
#include <SHA256.h>
#include <stdio.h>
#include <string.h>
#include <stdint.h>
static void hex(const uint8_t *d, size_t n) { for (size_t i = 0; i < n; ++i) printf("%02x", d[i]); printf("\n"); }
void hmac(const uint8_t *key, const char *label, const uint8_t *a, size_t al, const uint8_t *b, size_t bl, uint8_t out[32]) {
  SHA256 sha; sha.resetHMAC(key, 32); sha.update(label, strlen(label));
  if (al) sha.update(a, al); if (bl) sha.update(b, bl); sha.finalizeHMAC(key, 32, out, 32);
}
void frameTag(const uint8_t *session, char direction, uint64_t seq, const char *payload, size_t length) {
  uint8_t header[9]; header[0] = (uint8_t)direction;
  for (int i = 0; i < 8; ++i) header[1 + i] = (uint8_t)(seq >> (56 - 8 * i));
  uint8_t full[32]; SHA256 sha; sha.resetHMAC(session, 32); sha.update(header, sizeof(header)); sha.update(payload, length);
  sha.finalizeHMAC(session, 32, full, 32); hex(full, 16);
}
int main() {
  uint8_t key[32], dn[16], hn[16], out[32];
  for (int i = 0; i < 32; ++i) key[i] = i * 7 + 1;
  for (int i = 0; i < 16; ++i) { dn[i] = 0xa0 + i; hn[i] = 0x10 + 3 * i; }
  hmac(key, "boop:wifi:host", dn, 16, hn, 16, out); hex(out, 32);
  hmac(key, "boop:wifi:device", dn, 16, hn, 16, out); hex(out, 32);
  hmac(key, "boop:wifi:session", dn, 16, hn, 16, out); hex(out, 32);
  const char *p = "pay 1234 5 researcher abc";
  frameTag(out, 'H', 1, p, strlen(p));
  frameTag(out, 'D', 0x0102030405060708ULL, "BOOP_PONG", 9);
  const char *b = "4022 192.168.1.23";
  hmac(key, "boop:wifi:beacon", (const uint8_t *)b, strlen(b), nullptr, 0, out); hex(out, 16);
}
