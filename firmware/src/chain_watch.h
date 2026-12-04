#pragma once
#include <stddef.h>
#include <stdint.h>

// The board's own view of the chain. A background task reads Concordium's
// public wallet-proxy over HTTPS (pinned to Amazon's roots) and reports what
// the owner account and each agent wallet did. It only reads: nothing here
// can sign, and no decision to sign depends on it. The explorer is trusted to
// report honestly; it carries no proofs.

constexpr size_t CHAIN_ADDRESS = 52; // base58 account address + NUL
constexpr size_t CHAIN_WALLETS = 4;

struct ChainEvent {
  enum Kind : uint8_t {
    Tx,         // a transaction on a watched agent wallet
    OwnerNonce, // the owner account's next nonce
    RoundDone,  // every watched account was read once
  } kind;
  bool catchUp;  // happened while the board was off or away
  bool success;  // Tx: outcome on chain
  uint64_t id, amount, time, nonce;
  char account[CHAIN_ADDRESS]; // the watched wallet
  char type[24];
  char from[CHAIN_ADDRESS], to[CHAIN_ADDRESS];
  char hash[17]; // first 16 hex characters of the transaction hash
};

void chainWatchBegin();
// What to watch. Wallets whose address changed start from their newest
// transaction again.
void chainWatchSet(const char *owner, const char wallets[][CHAIN_ADDRESS], size_t count);
// Next event, without waiting. Call from the main loop only.
bool chainWatchNext(ChainEvent &out);
// "off" (no Wi-Fi), "reading", "ok", or "error".
const char *chainWatchState();
// Unix seconds from the explorer's Date header, or 0 if not known yet.
// For display only: signing never uses it.
uint64_t chainWatchClock();
