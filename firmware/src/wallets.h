#pragma once
#include <Arduino.h>

// Agent wallet keys kept on the board (testnet, capped agent wallets only).
//
// A Concordium account can only be created from an identity in Concordium
// Wallet, so the owner creates the agent's account there, exports its key and
// imports it here from the wired status page. The board keeps the key in NVS
// (not encrypted: the ESP32 is not a secure element) and gives it back only
// after a hold on the board, to hand it to the agent. The owner account's key
// is never accepted. The board does not sign with these keys.

constexpr size_t WALLET_SLOTS = 6;

struct WalletInfo {
  bool used;
  char name[17];
  uint8_t address[32];
  uint8_t verifyKey[32];
};

void walletsLoad();
const WalletInfo &walletAt(size_t slot);
int walletFind(const uint8_t address[32]);
// Null on success, else a message for the page.
const char *walletImport(const char *name, const uint8_t address[32], const uint8_t seed[32], const uint8_t *verifyKey);
bool walletDelete(size_t slot);
// Reads the seed for one use; the caller wipes it.
bool walletSeed(size_t slot, uint8_t out[32]);

// Concordium address text (Base58Check, version 1) to its 32 bytes.
bool base58ToAccount(const char *text, uint8_t out[32]);
