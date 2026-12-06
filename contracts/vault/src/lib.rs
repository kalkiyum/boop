//! Boop vault.
//!
//! The owner's money for agents sits here instead of in the agents' own
//! wallets. An agent holds only a key that can ask the vault to pay; the vault
//! pays only what the board's daily permission allows, and nothing at all
//! while the board has paused it.
//!
//! * `activate`: the daily permission (bundle v3 envelope) and the board's
//!   signature over it, exactly as the board already signs it: Ed25519 over
//!   SHA256(owner | 8 zero bytes | envelope). Anyone may submit it; only the
//!   signature counts. Epochs only go up.
//! * `pay`: an agent proves its leaf of today's permission (Merkle proof) and
//!   names a payee and amount. The vault checks: not paused, permission
//!   current, sender is the leaf's wallet, payee listed in the leaf, amount at
//!   most the leaf's auto cap, the agent's total this epoch at most its wallet
//!   cap, everything this epoch at most the total budget. Then it pays.
//! * `admin`: pause, resume or recall, each carrying a board signature over
//!   "boop:vault:v1" | contract index | subindex | action | nonce | expiry
//!   (u64 big-endian), as the account message digest above. Nonces only go up;
//!   a message past its expiry is refused. Recall pauses and sends the whole
//!   balance to the owner account, the only place money can go besides a
//!   listed payee.
//!
//! The board key is checked twice: against the key fixed at init, and with
//! `check_account_signature` against the owner account's key slot, so the
//! signature must come from a key that is on the owner account right now. The
//! owner account's other keys (a browser wallet, a laptop) cannot resume or
//! activate anything.
#![cfg_attr(target_arch = "wasm32", no_std)]

use concordium_std::{collections::BTreeMap, *};

pub const BUNDLE_DOMAIN: &[u8; 14] = b"boop:bundle:v3";
pub const LEAF_DOMAIN: &[u8; 12] = b"boop:leaf:v3";
pub const ADMIN_DOMAIN: &[u8; 13] = b"boop:vault:v1";
pub const ENVELOPE_SIZE: usize = 175;
pub const MAX_LEAVES: u8 = 4;
pub const MAX_PAYEES: u8 = 3;
/// Seconds an envelope may be ahead of the chain clock.
pub const CLOCK_SKEW: u64 = 120;

pub const ACTION_PAUSE: u8 = 1;
pub const ACTION_RESUME: u8 = 2;
pub const ACTION_RECALL: u8 = 3;

/// Rejection reasons; the order fixes the codes (-1, -2, ...) that clients decode.
#[derive(Debug, PartialEq, Eq, Reject, Serialize, SchemaType)]
pub enum Error {
    ParseParams,      // -1
    LogFull,          // -2
    LogMalformed,     // -3
    Paused,           // -4
    NoPermission,     // -5
    Expired,          // -6
    NotYetValid,      // -7
    BadProof,         // -8
    BadLeaf,          // -9
    NotAgent,         // -10
    PayeeNotAllowed,  // -11
    AmountOverCap,    // -12
    OverAgentBudget,  // -13
    OverTotalBudget,  // -14
    InsufficientFunds,// -15
    BadEnvelope,      // -16
    WrongGenesis,     // -17
    WrongOwner,       // -18
    WrongDevice,      // -19
    BadSignature,     // -20
    StaleEpoch,       // -21
    StaleNonce,       // -22
    MessageExpired,   // -23
    BadAction,        // -24
    TransferFailed,   // -25
}

impl From<ParseError> for Error {
    fn from(_: ParseError) -> Self { Error::ParseParams }
}
impl From<LogError> for Error {
    fn from(e: LogError) -> Self {
        match e {
            LogError::Full => Error::LogFull,
            LogError::Malformed => Error::LogMalformed,
        }
    }
}
impl From<TransferError> for Error {
    fn from(e: TransferError) -> Self {
        match e {
            TransferError::AmountTooLarge => Error::InsufficientFunds,
            TransferError::MissingAccount => Error::TransferFailed,
        }
    }
}
impl From<CheckAccountSignatureError> for Error {
    fn from(_: CheckAccountSignatureError) -> Self { Error::BadSignature }
}

pub type VaultResult<T> = Result<T, Error>;

#[derive(Serialize, SchemaType, Clone, Copy, PartialEq, Eq, Debug)]
pub struct InitParams {
    pub owner: AccountAddress,
    /// The board's Ed25519 public key.
    pub device_key: [u8; 32],
    /// Where that key sits on the owner account.
    pub device_credential: u8,
    pub device_key_index: u8,
    pub genesis: [u8; 32],
}

/// The active daily permission, as decoded from its envelope.
#[derive(Serialize, SchemaType, Clone, Copy, PartialEq, Eq, Debug, Default)]
pub struct Permission {
    pub epoch: u64,
    pub issued_at: u64,
    pub expires_at: u64,
    pub total_budget: u64,
    pub leaf_count: u8,
    pub root: [u8; 32],
}

#[derive(Serialize, SchemaType, Clone, Copy, PartialEq, Eq, Debug, Default)]
pub struct Spent {
    pub epoch: u64,
    pub amount: u64,
}

#[derive(Serial, DeserialWithState)]
#[concordium(state_parameter = "S")]
pub struct State<S = StateApi> {
    config: InitParams,
    paused: bool,
    admin_nonce: u64,
    permission: Option<Permission>,
    total: Spent,
    /// Per agent id: what it spent in the epoch named.
    agents: StateMap<String, Spent, S>,
}

#[derive(Serialize, SchemaType, Debug, PartialEq, Eq)]
pub enum Event {
    Deposited { from: Address, amount: Amount },
    Activated { epoch: u64, expires_at: u64 },
    Paid { epoch: u64, agent: String, payee: AccountAddress, amount: Amount, request: [u8; 32] },
    Paused { nonce: u64 },
    Resumed { nonce: u64 },
    Recalled { nonce: u64, amount: Amount },
}

#[init(contract = "boop_vault", parameter = "InitParams", event = "Event")]
fn init(ctx: &InitContext, state_builder: &mut StateBuilder) -> InitResult<State> {
    let config: InitParams = ctx.parameter_cursor().get()?;
    Ok(State {
        config,
        paused: false,
        admin_nonce: 0,
        permission: None,
        total: Spent::default(),
        agents: state_builder.new_map(),
    })
}

/// Anyone may add funds.
#[receive(contract = "boop_vault", name = "deposit", payable, enable_logger, error = "Error")]
fn deposit(ctx: &ReceiveContext, _host: &Host<State>, amount: Amount, logger: &mut impl HasLogger) -> VaultResult<()> {
    logger.log(&Event::Deposited { from: ctx.sender(), amount })?;
    Ok(())
}

fn now_seconds(ctx: &ReceiveContext) -> u64 { ctx.metadata().slot_time().timestamp_millis() / 1000 }

fn be_u64(bytes: &[u8]) -> u64 {
    let mut out = [0u8; 8];
    out.copy_from_slice(&bytes[..8]);
    u64::from_be_bytes(out)
}

fn sha256_parts(crypto: &impl HasCryptoPrimitives, parts: &[&[u8]]) -> [u8; 32] {
    let mut all = Vec::new();
    for part in parts {
        all.extend_from_slice(part);
    }
    crypto.hash_sha2_256(&all).0
}

/// Concordium account message digest: what the board's key signs.
fn account_message_digest(crypto: &impl HasCryptoPrimitives, owner: &AccountAddress, message: &[u8]) -> [u8; 32] {
    sha256_parts(crypto, &[&owner.0, &[0u8; 8], message])
}

/// The digest must be signed by the board key fixed at init, and that key must
/// be in the owner account's slot now (the chain checks the account's keys).
fn check_board_signature(
    host: &Host<State>,
    crypto: &impl HasCryptoPrimitives,
    digest: &[u8; 32],
    signature: &[u8; 64],
) -> VaultResult<()> {
    let config = host.state().config;
    let sig = SignatureEd25519(*signature);
    ensure!(crypto.verify_ed25519_signature(PublicKeyEd25519(config.device_key), sig, digest), Error::BadSignature);
    let mut credential = BTreeMap::new();
    credential.insert(config.device_key_index, Signature::Ed25519(sig));
    let mut sigs = BTreeMap::new();
    sigs.insert(config.device_credential, CredentialSignatures { sigs: credential });
    let ok = host.check_account_signature(config.owner, &AccountSignatures { sigs }, digest)?;
    ensure!(ok, Error::BadSignature);
    Ok(())
}

#[derive(Serialize, SchemaType)]
pub struct ActivateParams {
    pub envelope: Vec<u8>,
    pub signature: [u8; 64],
}

/// Decode a v3 envelope; the field layout matches packages/protocol/src/bundle.ts.
pub fn decode_envelope(bytes: &[u8]) -> Option<([u8; 32], [u8; 32], [u8; 32], Permission)> {
    if bytes.len() != ENVELOPE_SIZE || &bytes[..14] != BUNDLE_DOMAIN {
        return None;
    }
    let h = |from: usize| {
        let mut out = [0u8; 32];
        out.copy_from_slice(&bytes[from..from + 32]);
        out
    };
    let permission = Permission {
        epoch: be_u64(&bytes[110..]),
        issued_at: be_u64(&bytes[118..]),
        expires_at: be_u64(&bytes[126..]),
        total_budget: be_u64(&bytes[134..]),
        leaf_count: bytes[142],
        root: h(143),
    };
    if permission.epoch == 0
        || permission.expires_at <= permission.issued_at
        || permission.leaf_count == 0
        || permission.leaf_count > MAX_LEAVES
        || permission.total_budget == 0
    {
        return None;
    }
    Some((h(14), h(46), h(78), permission))
}

#[receive(
    contract = "boop_vault",
    name = "activate",
    parameter = "ActivateParams",
    mutable,
    enable_logger,
    crypto_primitives,
    error = "Error"
)]
fn activate(
    ctx: &ReceiveContext,
    host: &mut Host<State>,
    logger: &mut impl HasLogger,
    crypto: &impl HasCryptoPrimitives,
) -> VaultResult<()> {
    let params: ActivateParams = ctx.parameter_cursor().get()?;
    let (genesis, owner, device, permission) = decode_envelope(&params.envelope).ok_or(Error::BadEnvelope)?;
    let config = host.state().config;
    ensure!(genesis == config.genesis, Error::WrongGenesis);
    ensure!(owner == config.owner.0, Error::WrongOwner);
    ensure!(device == config.device_key, Error::WrongDevice);
    if let Some(current) = host.state().permission {
        ensure!(permission.epoch > current.epoch, Error::StaleEpoch);
    }
    ensure!(now_seconds(ctx) < permission.expires_at, Error::Expired);
    let digest = account_message_digest(crypto, &config.owner, &params.envelope);
    check_board_signature(host, crypto, &digest, &params.signature)?;
    let state = host.state_mut();
    state.permission = Some(permission);
    state.total = Spent { epoch: permission.epoch, amount: 0 };
    logger.log(&Event::Activated { epoch: permission.epoch, expires_at: permission.expires_at })?;
    Ok(())
}

/// The fields of a v3 leaf the vault enforces.
#[derive(Debug, PartialEq, Eq)]
pub struct Leaf {
    pub agent_id: String,
    pub wallet: [u8; 32],
    pub daily_cap: u64,
    pub wallet_cap: u64,
    pub auto_cap: u64,
    pub payees: Vec<[u8; 32]>,
}

/// Decode a v3 leaf; layout as in packages/protocol/src/bundle.ts.
pub fn decode_leaf(bytes: &[u8]) -> Option<Leaf> {
    let mut at = 0usize;
    let mut take = |n: usize| -> Option<&[u8]> {
        if at + n > bytes.len() {
            return None;
        }
        let out = &bytes[at..at + n];
        at += n;
        Some(out)
    };
    if take(1)?[0] != 3 {
        return None;
    }
    let id_len = take(1)?[0] as usize;
    if id_len == 0 || id_len > 16 {
        return None;
    }
    let id = take(id_len)?;
    if !id.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'-') {
        return None;
    }
    let mut wallet = [0u8; 32];
    wallet.copy_from_slice(take(32)?);
    let _badge = take(8)?;
    let daily_cap = be_u64(take(8)?);
    let _per_payment_cap = take(8)?;
    let wallet_cap = be_u64(take(8)?);
    let auto_cap = be_u64(take(8)?);
    let _supervised_cap = take(8)?;
    let count = take(1)?[0];
    if count == 0 || count > MAX_PAYEES {
        return None;
    }
    let mut payees = Vec::new();
    for _ in 0..count {
        let mut payee = [0u8; 32];
        payee.copy_from_slice(take(32)?);
        let label_len = take(1)?[0] as usize;
        take(label_len)?;
        payees.push(payee);
    }
    if at != bytes.len() {
        return None;
    }
    Some(Leaf {
        agent_id: String::from_utf8(id.to_vec()).ok()?,
        wallet,
        daily_cap,
        wallet_cap,
        auto_cap,
        payees,
    })
}

/// Same tree as bundle.ts: leaf = SHA256(0 | domain | leaf), node = SHA256(1 | l | r),
/// an odd last node is promoted unchanged.
pub fn verify_proof(
    crypto: &impl HasCryptoPrimitives,
    leaf: &[u8],
    index: u8,
    count: u8,
    proof: &[[u8; 32]],
    root: &[u8; 32],
) -> bool {
    if index >= count || count > MAX_LEAVES {
        return false;
    }
    let mut hash = sha256_parts(crypto, &[&[0u8], LEAF_DOMAIN, leaf]);
    let mut i = index as usize;
    let mut width = count as usize;
    let mut used = 0usize;
    while width > 1 {
        let sibling = i ^ 1;
        if sibling < width {
            let Some(other) = proof.get(used) else { return false };
            used += 1;
            hash = if i & 1 == 1 {
                sha256_parts(crypto, &[&[1u8], other, &hash])
            } else {
                sha256_parts(crypto, &[&[1u8], &hash, other])
            };
        }
        i >>= 1;
        width = (width + 1) / 2;
    }
    used == proof.len() && &hash == root
}

#[derive(Serialize, SchemaType)]
pub struct PayParams {
    pub leaf: Vec<u8>,
    pub index: u8,
    pub proof: Vec<[u8; 32]>,
    pub payee: AccountAddress,
    pub amount: Amount,
    /// The seller's request memo, so the seller can find its own payment.
    pub request: [u8; 32],
}

#[receive(
    contract = "boop_vault",
    name = "pay",
    parameter = "PayParams",
    mutable,
    enable_logger,
    crypto_primitives,
    error = "Error"
)]
fn pay(
    ctx: &ReceiveContext,
    host: &mut Host<State>,
    logger: &mut impl HasLogger,
    crypto: &impl HasCryptoPrimitives,
) -> VaultResult<()> {
    let params: PayParams = ctx.parameter_cursor().get()?;
    ensure!(!host.state().paused, Error::Paused);
    let permission = host.state().permission.ok_or(Error::NoPermission)?;
    let now = now_seconds(ctx);
    ensure!(now < permission.expires_at, Error::Expired);
    ensure!(now + CLOCK_SKEW >= permission.issued_at, Error::NotYetValid);
    ensure!(
        verify_proof(crypto, &params.leaf, params.index, permission.leaf_count, &params.proof, &permission.root),
        Error::BadProof
    );
    let leaf = decode_leaf(&params.leaf).ok_or(Error::BadLeaf)?;
    let sender = match ctx.sender() {
        Address::Account(account) => account,
        Address::Contract(_) => bail!(Error::NotAgent),
    };
    ensure!(sender.0 == leaf.wallet, Error::NotAgent);
    ensure!(leaf.payees.iter().any(|p| *p == params.payee.0), Error::PayeeNotAllowed);
    let amount = params.amount.micro_ccd;
    ensure!(amount >= 1 && amount <= leaf.auto_cap, Error::AmountOverCap);

    let previous = host
        .state()
        .agents
        .get(&leaf.agent_id)
        .map(|s| *s)
        .filter(|s| s.epoch == permission.epoch)
        .map(|s| s.amount)
        .unwrap_or(0);
    let agent_total = previous.checked_add(amount).ok_or(Error::OverAgentBudget)?;
    ensure!(agent_total <= leaf.wallet_cap && agent_total <= leaf.daily_cap, Error::OverAgentBudget);
    let state_total = host.state().total;
    let spent_total = if state_total.epoch == permission.epoch { state_total.amount } else { 0 };
    let all_total = spent_total.checked_add(amount).ok_or(Error::OverTotalBudget)?;
    ensure!(all_total <= permission.total_budget, Error::OverTotalBudget);
    ensure!(host.self_balance() >= params.amount, Error::InsufficientFunds);

    {
        let state = host.state_mut();
        let _ = state.agents.insert(leaf.agent_id.clone(), Spent { epoch: permission.epoch, amount: agent_total });
        state.total = Spent { epoch: permission.epoch, amount: all_total };
    }
    host.invoke_transfer(&params.payee, params.amount)?;
    logger.log(&Event::Paid {
        epoch: permission.epoch,
        agent: leaf.agent_id,
        payee: params.payee,
        amount: params.amount,
        request: params.request,
    })?;
    Ok(())
}

#[derive(Serialize, SchemaType)]
pub struct AdminParams {
    pub action: u8,
    pub nonce: u64,
    /// Unix seconds; the message is refused after this.
    pub expiry: u64,
    pub signature: [u8; 64],
}

/// The message the board signs for an admin action.
pub fn admin_message(contract: ContractAddress, action: u8, nonce: u64, expiry: u64) -> Vec<u8> {
    let mut m = Vec::with_capacity(13 + 8 + 8 + 1 + 8 + 8);
    m.extend_from_slice(ADMIN_DOMAIN);
    m.extend_from_slice(&contract.index.to_be_bytes());
    m.extend_from_slice(&contract.subindex.to_be_bytes());
    m.push(action);
    m.extend_from_slice(&nonce.to_be_bytes());
    m.extend_from_slice(&expiry.to_be_bytes());
    m
}

#[receive(
    contract = "boop_vault",
    name = "admin",
    parameter = "AdminParams",
    mutable,
    enable_logger,
    crypto_primitives,
    error = "Error"
)]
fn admin(
    ctx: &ReceiveContext,
    host: &mut Host<State>,
    logger: &mut impl HasLogger,
    crypto: &impl HasCryptoPrimitives,
) -> VaultResult<()> {
    let params: AdminParams = ctx.parameter_cursor().get()?;
    ensure!(matches!(params.action, ACTION_PAUSE | ACTION_RESUME | ACTION_RECALL), Error::BadAction);
    ensure!(params.nonce > host.state().admin_nonce, Error::StaleNonce);
    ensure!(now_seconds(ctx) <= params.expiry, Error::MessageExpired);
    let config = host.state().config;
    let message = admin_message(ctx.self_address(), params.action, params.nonce, params.expiry);
    let digest = account_message_digest(crypto, &config.owner, &message);
    check_board_signature(host, crypto, &digest, &params.signature)?;
    host.state_mut().admin_nonce = params.nonce;
    match params.action {
        ACTION_PAUSE => {
            host.state_mut().paused = true;
            logger.log(&Event::Paused { nonce: params.nonce })?;
        }
        ACTION_RESUME => {
            host.state_mut().paused = false;
            logger.log(&Event::Resumed { nonce: params.nonce })?;
        }
        _ => {
            host.state_mut().paused = true;
            let amount = host.self_balance();
            if amount.micro_ccd > 0 {
                host.invoke_transfer(&config.owner, amount)?;
            }
            logger.log(&Event::Recalled { nonce: params.nonce, amount })?;
        }
    }
    Ok(())
}

#[derive(Serialize, SchemaType, Debug, PartialEq, Eq)]
pub struct AgentSpent {
    pub agent: String,
    pub epoch: u64,
    pub amount: u64,
}

#[derive(Serialize, SchemaType, Debug, PartialEq, Eq)]
pub struct VaultView {
    pub owner: AccountAddress,
    pub device_key: [u8; 32],
    pub paused: bool,
    pub admin_nonce: u64,
    pub balance: Amount,
    pub permission: Option<Permission>,
    pub total: Spent,
    pub agents: Vec<AgentSpent>,
}

#[receive(contract = "boop_vault", name = "view", return_value = "VaultView", error = "Error")]
fn view(_ctx: &ReceiveContext, host: &Host<State>) -> VaultResult<VaultView> {
    let s = host.state();
    Ok(VaultView {
        owner: s.config.owner,
        device_key: s.config.device_key,
        paused: s.paused,
        admin_nonce: s.admin_nonce,
        balance: host.self_balance(),
        permission: s.permission,
        total: s.total,
        agents: s.agents.iter().map(|(k, v)| AgentSpent { agent: k.clone(), epoch: v.epoch, amount: v.amount }).collect(),
    })
}
