//! End-to-end tests of the vault on a local test chain: the board key on the
//! owner account, agents, payees, the daily permission and admin messages,
//! built the same way as the TypeScript bundle code and the firmware.
use boop_vault::*;
use concordium_smart_contract_testing::*;
use concordium_std::{collections::BTreeMap, Serial};
use ed25519_dalek::{Signer as _, SigningKey};
use sha2::{Digest, Sha256};

const OWNER: AccountAddress = AccountAddress([1; 32]);
const AGENT: AccountAddress = AccountAddress([2; 32]);
const OTHER_AGENT: AccountAddress = AccountAddress([3; 32]);
const SELLER: AccountAddress = AccountAddress([4; 32]);
const STRANGER: AccountAddress = AccountAddress([5; 32]);
const DEPLOYER: AccountAddress = AccountAddress([6; 32]);
const GENESIS: [u8; 32] = [9; 32];
const T0: u64 = 1_765_000_000; // Unix seconds
const ENERGY: Energy = Energy { energy: 100_000 };

fn board() -> SigningKey { SigningKey::from_bytes(&[7; 32]) }
fn wallet_key() -> SigningKey { SigningKey::from_bytes(&[8; 32]) }

fn sha(parts: &[&[u8]]) -> [u8; 32] {
    let mut h = Sha256::new();
    for p in parts {
        h.update(p);
    }
    h.finalize().into()
}

/// A v3 leaf as encodeLeaf in bundle.ts writes it.
fn leaf(id: &str, wallet: AccountAddress, auto_cap: u64, wallet_cap: u64, daily_cap: u64, payees: &[AccountAddress]) -> Vec<u8> {
    let mut out = vec![3, id.len() as u8];
    out.extend_from_slice(id.as_bytes());
    out.extend_from_slice(&wallet.0);
    out.extend_from_slice(&1632u64.to_be_bytes()); // badge
    out.extend_from_slice(&daily_cap.to_be_bytes());
    out.extend_from_slice(&300_000u64.to_be_bytes()); // per payment (hold)
    out.extend_from_slice(&wallet_cap.to_be_bytes());
    out.extend_from_slice(&auto_cap.to_be_bytes());
    out.extend_from_slice(&100_000u64.to_be_bytes()); // countdown
    out.push(payees.len() as u8);
    for p in payees {
        out.extend_from_slice(&p.0);
        out.push(6);
        out.extend_from_slice(b"seller");
    }
    out
}

fn leaf_hash(l: &[u8]) -> [u8; 32] { sha(&[&[0], b"boop:leaf:v3", l]) }
fn node(a: &[u8; 32], b: &[u8; 32]) -> [u8; 32] { sha(&[&[1], a, b]) }

fn levels(leaves: &[Vec<u8>]) -> Vec<Vec<[u8; 32]>> {
    let mut out = vec![leaves.iter().map(|l| leaf_hash(l)).collect::<Vec<_>>()];
    while out.last().unwrap().len() > 1 {
        let level = out.last().unwrap();
        let mut next = Vec::new();
        let mut i = 0;
        while i < level.len() {
            next.push(if i + 1 < level.len() { node(&level[i], &level[i + 1]) } else { level[i] });
            i += 2;
        }
        out.push(next);
    }
    out
}
fn root(leaves: &[Vec<u8>]) -> [u8; 32] { levels(leaves).last().unwrap()[0] }
fn proof(leaves: &[Vec<u8>], index: usize) -> Vec<[u8; 32]> {
    let all = levels(leaves);
    let mut out = Vec::new();
    let mut i = index;
    for level in &all[..all.len() - 1] {
        let s = i ^ 1;
        if s < level.len() {
            out.push(level[s]);
        }
        i >>= 1;
    }
    out
}

fn envelope(epoch: u64, issued: u64, expires: u64, budget: u64, leaves: &[Vec<u8>]) -> Vec<u8> {
    let mut out = b"boop:bundle:v3".to_vec();
    out.extend_from_slice(&GENESIS);
    out.extend_from_slice(&OWNER.0);
    out.extend_from_slice(&board().verifying_key().to_bytes());
    for v in [epoch, issued, expires, budget] {
        out.extend_from_slice(&v.to_be_bytes());
    }
    out.push(leaves.len() as u8);
    out.extend_from_slice(&root(leaves));
    assert_eq!(out.len(), ENVELOPE_SIZE);
    out
}

fn sign_message(key: &SigningKey, message: &[u8]) -> [u8; 64] {
    key.sign(&sha(&[&OWNER.0, &[0u8; 8], message])).to_bytes()
}

struct Setup {
    chain: Chain,
    vault: ContractAddress,
    leaves: Vec<Vec<u8>>,
}

fn owner_keys() -> AccountAccessStructure {
    // Credential 0: key 0 is the owner's wallet, key 1 the board. Threshold 1.
    let mut keys = BTreeMap::new();
    keys.insert(KeyIndex(0), VerifyKey::Ed25519VerifyKey(wallet_key().verifying_key()));
    keys.insert(KeyIndex(1), VerifyKey::Ed25519VerifyKey(board().verifying_key()));
    let mut creds = BTreeMap::new();
    creds.insert(
        CredentialIndex { index: 0 },
        CredentialPublicKeys { keys, threshold: SignatureThreshold::try_from(1u8).unwrap() },
    );
    AccountAccessStructure { keys: creds, threshold: AccountThreshold::try_from(1u8).unwrap() }
}

fn setup() -> Setup {
    let mut chain = Chain::builder().block_time(Timestamp::from_timestamp_millis(T0 * 1000)).build().unwrap();
    let ccd = |n: u64| Amount::from_ccd(n);
    chain.create_account(Account::new_with_keys(OWNER, AccountBalance::new(ccd(1000), ccd(0), ccd(0)).unwrap(), owner_keys()));
    for a in [AGENT, OTHER_AGENT, SELLER, STRANGER, DEPLOYER] {
        chain.create_account(Account::new(a, ccd(100)));
    }
    let module = module_load_v1("concordium-out/module.wasm.v1").expect("build the module first: cargo concordium build --out concordium-out/module.wasm.v1");
    let deployed = chain.module_deploy_v1(Signer::with_one_key(), DEPLOYER, module).unwrap();
    let init = chain
        .contract_init(Signer::with_one_key(), DEPLOYER, ENERGY, InitContractPayload {
            amount: Amount::zero(),
            mod_ref: deployed.module_reference,
            init_name: OwnedContractName::new_unchecked("init_boop_vault".into()),
            param: OwnedParameter::from_serial(&InitParams {
                owner: OWNER,
                device_key: board().verifying_key().to_bytes(),
                device_credential: 0,
                device_key_index: 1,
                genesis: GENESIS,
            })
            .unwrap(),
        })
        .unwrap();
    let leaves = vec![
        leaf("researcher", AGENT, 50_000, 120_000, 500_000, &[SELLER]),
        leaf("shopper", OTHER_AGENT, 20_000, 40_000, 400_000, &[SELLER]),
    ];
    let mut s = Setup { chain, vault: init.contract_address, leaves };
    s.update(OWNER, "deposit", &(), Amount::from_ccd(10)).unwrap();
    s
}

impl Setup {
    fn update<P: Serial>(&mut self, sender: AccountAddress, entry: &str, params: &P, amount: Amount) -> Result<ContractInvokeSuccess, ContractInvokeError> {
        self.chain.contract_update(Signer::with_one_key(), sender, Address::Account(sender), ENERGY, UpdateContractPayload {
            amount,
            address: self.vault,
            receive_name: OwnedReceiveName::new_unchecked(format!("boop_vault.{entry}")),
            message: OwnedParameter::from_serial(params).unwrap(),
        })
    }
    fn activate_with(&mut self, epoch: u64, issued: u64, expires: u64, key: &SigningKey) -> Result<ContractInvokeSuccess, ContractInvokeError> {
        let env = envelope(epoch, issued, expires, 1_000_000, &self.leaves);
        let signature = sign_message(key, &env);
        self.update(STRANGER, "activate", &ActivateParams { envelope: env, signature }, Amount::zero())
    }
    fn activate(&mut self, epoch: u64) -> Result<ContractInvokeSuccess, ContractInvokeError> {
        self.activate_with(epoch, T0, T0 + 86_400, &board())
    }
    fn pay_as(&mut self, sender: AccountAddress, index: usize, payee: AccountAddress, micro: u64) -> Result<ContractInvokeSuccess, ContractInvokeError> {
        let params = PayParams {
            leaf: self.leaves[index].clone(),
            index: index as u8,
            proof: proof(&self.leaves, index),
            payee,
            amount: Amount::from_micro_ccd(micro),
            request: [0xab; 32],
        };
        self.update(sender, "pay", &params, Amount::zero())
    }
    fn admin_with(&mut self, action: u8, nonce: u64, expiry: u64, key: &SigningKey) -> Result<ContractInvokeSuccess, ContractInvokeError> {
        let message = admin_message(self.vault, action, nonce, expiry);
        let signature = sign_message(key, &message);
        self.update(STRANGER, "admin", &AdminParams { action, nonce, expiry, signature }, Amount::zero())
    }
    fn admin(&mut self, action: u8, nonce: u64) -> Result<ContractInvokeSuccess, ContractInvokeError> {
        self.admin_with(action, nonce, T0 + 600, &board())
    }
    fn view(&self) -> VaultView {
        let r = self
            .chain
            .contract_invoke(STRANGER, Address::Account(STRANGER), ENERGY, UpdateContractPayload {
                amount: Amount::zero(),
                address: self.vault,
                receive_name: OwnedReceiveName::new_unchecked("boop_vault.view".into()),
                message: OwnedParameter::empty(),
            })
            .unwrap();
        r.parse_return_value().unwrap()
    }
    fn balance(&self, a: AccountAddress) -> u64 { self.chain.account_balance_available(a).unwrap().micro_ccd }
}

fn reason(e: ContractInvokeError) -> Error {
    let code = match e.kind {
        ContractInvokeErrorKind::ExecutionError { failure_kind: InvokeFailure::ContractReject { code, .. } } => code,
        other => panic!("not a contract rejection: {other:?}"),
    };
    let all = [
        Error::ParseParams, Error::LogFull, Error::LogMalformed, Error::Paused, Error::NoPermission, Error::Expired,
        Error::NotYetValid, Error::BadProof, Error::BadLeaf, Error::NotAgent, Error::PayeeNotAllowed, Error::AmountOverCap,
        Error::OverAgentBudget, Error::OverTotalBudget, Error::InsufficientFunds, Error::BadEnvelope, Error::WrongGenesis,
        Error::WrongOwner, Error::WrongDevice, Error::BadSignature, Error::StaleEpoch, Error::StaleNonce,
        Error::MessageExpired, Error::BadAction, Error::TransferFailed,
    ];
    all.into_iter().nth((-code - 1) as usize).expect("known code")
}

#[test]
fn agent_pays_a_listed_payee_within_its_limits() {
    let mut s = setup();
    s.activate(5).unwrap();
    let before = s.balance(SELLER);
    let r = s.pay_as(AGENT, 0, SELLER, 50_000).unwrap();
    assert_eq!(s.balance(SELLER) - before, 50_000);
    assert!(r.events().any(|(_, events)| !events.is_empty()));
    let v = s.view();
    assert_eq!(v.total, Spent { epoch: 5, amount: 50_000 });
    assert_eq!(v.agents, vec![AgentSpent { agent: "researcher".into(), epoch: 5, amount: 50_000 }]);
    assert_eq!(v.balance, Amount::from_micro_ccd(10_000_000 - 50_000));
}

#[test]
fn nothing_is_paid_without_an_active_permission() {
    let mut s = setup();
    assert_eq!(reason(s.pay_as(AGENT, 0, SELLER, 1).unwrap_err()), Error::NoPermission);
}

#[test]
fn limits_are_enforced_by_the_vault() {
    let mut s = setup();
    s.activate(5).unwrap();
    // Above the agent's auto cap.
    assert_eq!(reason(s.pay_as(AGENT, 0, SELLER, 50_001).unwrap_err()), Error::AmountOverCap);
    // Not on the agent's payee list.
    assert_eq!(reason(s.pay_as(AGENT, 0, STRANGER, 1_000).unwrap_err()), Error::PayeeNotAllowed);
    // Someone else presenting the agent's leaf.
    assert_eq!(reason(s.pay_as(STRANGER, 0, SELLER, 1_000).unwrap_err()), Error::NotAgent);
    assert_eq!(reason(s.pay_as(OTHER_AGENT, 0, SELLER, 1_000).unwrap_err()), Error::NotAgent);
    // Per-epoch budget (wallet cap 120 000): 50k + 50k fit, the next 50k does not.
    s.pay_as(AGENT, 0, SELLER, 50_000).unwrap();
    s.pay_as(AGENT, 0, SELLER, 50_000).unwrap();
    assert_eq!(reason(s.pay_as(AGENT, 0, SELLER, 50_000).unwrap_err()), Error::OverAgentBudget);
    s.pay_as(AGENT, 0, SELLER, 20_000).unwrap();
    // The other agent has its own budget.
    s.pay_as(OTHER_AGENT, 1, SELLER, 20_000).unwrap();
}

#[test]
fn a_forged_leaf_or_proof_is_refused() {
    let mut s = setup();
    s.activate(5).unwrap();
    // The agent raises its own cap: the leaf no longer matches the signed root.
    let real = s.leaves[0].clone();
    s.leaves[0] = leaf("researcher", AGENT, 5_000_000, 5_000_000, 5_000_000, &[SELLER]);
    assert_eq!(reason(s.pay_as(AGENT, 0, SELLER, 1_000_000).unwrap_err()), Error::BadProof);
    s.leaves[0] = real;
    // Wrong index for the right leaf.
    let params = PayParams {
        leaf: s.leaves[0].clone(),
        index: 1,
        proof: proof(&s.leaves, 0),
        payee: SELLER,
        amount: Amount::from_micro_ccd(1),
        request: [0; 32],
    };
    assert_eq!(reason(s.update(AGENT, "pay", &params, Amount::zero()).unwrap_err()), Error::BadProof);
}

#[test]
fn the_permission_expires_and_epochs_only_go_up() {
    let mut s = setup();
    s.activate(5).unwrap();
    assert_eq!(reason(s.activate(5).unwrap_err()), Error::StaleEpoch);
    assert_eq!(reason(s.activate(4).unwrap_err()), Error::StaleEpoch);
    s.pay_as(AGENT, 0, SELLER, 50_000).unwrap();
    s.chain.tick_block_time(Duration::from_seconds(86_400)).unwrap();
    assert_eq!(reason(s.pay_as(AGENT, 0, SELLER, 1).unwrap_err()), Error::Expired);
    // An expired permission cannot be activated either.
    assert_eq!(reason(s.activate_with(6, T0, T0 + 3_600, &board()).unwrap_err()), Error::Expired);
    // A new day: spend starts at zero.
    s.activate_with(6, T0 + 86_400, T0 + 2 * 86_400, &board()).unwrap();
    s.pay_as(AGENT, 0, SELLER, 50_000).unwrap();
    s.pay_as(AGENT, 0, SELLER, 50_000).unwrap();
    assert_eq!(s.view().total, Spent { epoch: 6, amount: 100_000 });
}

#[test]
fn only_the_board_key_activates() {
    let mut s = setup();
    // The owner's other key (browser wallet, laptop) is on the account but is not the board.
    assert_eq!(reason(s.activate_with(5, T0, T0 + 3_600, &wallet_key()).unwrap_err()), Error::BadSignature);
    assert_eq!(reason(s.activate_with(5, T0, T0 + 3_600, &SigningKey::from_bytes(&[42; 32])).unwrap_err()), Error::BadSignature);
    // A tampered envelope (bigger budget) under a real signature.
    let env = envelope(5, T0, T0 + 3_600, 1_000_000, &s.leaves);
    let signature = sign_message(&board(), &env);
    let mut forged = env.clone();
    forged[134 + 7] ^= 1;
    assert_eq!(reason(s.update(STRANGER, "activate", &ActivateParams { envelope: forged, signature }, Amount::zero()).unwrap_err()), Error::BadSignature);
    s.update(STRANGER, "activate", &ActivateParams { envelope: env, signature }, Amount::zero()).unwrap();
}

#[test]
fn pause_stops_every_payment_until_the_board_resumes() {
    let mut s = setup();
    s.activate(5).unwrap();
    s.admin(ACTION_PAUSE, 1).unwrap();
    assert!(s.view().paused);
    assert_eq!(reason(s.pay_as(AGENT, 0, SELLER, 1).unwrap_err()), Error::Paused);
    // A renewal does not lift a pause.
    s.activate(6).unwrap();
    assert_eq!(reason(s.pay_as(AGENT, 0, SELLER, 1).unwrap_err()), Error::Paused);
    // Nobody but the board resumes, and an old message cannot be replayed.
    assert_eq!(reason(s.admin_with(ACTION_RESUME, 2, T0 + 600, &wallet_key()).unwrap_err()), Error::BadSignature);
    assert_eq!(reason(s.admin(ACTION_RESUME, 1).unwrap_err()), Error::StaleNonce);
    s.admin(ACTION_RESUME, 2).unwrap();
    s.pay_as(AGENT, 0, SELLER, 50_000).unwrap();
}

#[test]
fn admin_messages_expire_and_are_bound_to_this_vault() {
    let mut s = setup();
    assert_eq!(reason(s.admin_with(ACTION_PAUSE, 1, T0 - 1, &board()).unwrap_err()), Error::MessageExpired);
    // Signed for another vault instance.
    let message = admin_message(ContractAddress::new(s.vault.index + 1, 0), ACTION_PAUSE, 1, T0 + 600);
    let signature = sign_message(&board(), &message);
    let params = AdminParams { action: ACTION_PAUSE, nonce: 1, expiry: T0 + 600, signature };
    assert_eq!(reason(s.update(STRANGER, "admin", &params, Amount::zero()).unwrap_err()), Error::BadSignature);
    assert_eq!(reason(s.admin(9, 1).unwrap_err()), Error::BadAction);
}

#[test]
fn recall_sends_everything_to_the_owner_and_pauses() {
    let mut s = setup();
    s.activate(5).unwrap();
    let before = s.balance(OWNER);
    s.admin(ACTION_RECALL, 1).unwrap();
    assert_eq!(s.balance(OWNER) - before, 10_000_000);
    let v = s.view();
    assert!(v.paused);
    assert_eq!(v.balance, Amount::zero());
    assert_eq!(reason(s.pay_as(AGENT, 0, SELLER, 1).unwrap_err()), Error::Paused);
}

#[test]
fn a_board_key_removed_from_the_owner_account_no_longer_counts() {
    // Same vault config, but the owner account no longer holds the board key.
    let mut chain = Chain::builder().block_time(Timestamp::from_timestamp_millis(T0 * 1000)).build().unwrap();
    let mut keys = BTreeMap::new();
    keys.insert(KeyIndex(0), VerifyKey::Ed25519VerifyKey(wallet_key().verifying_key()));
    let mut creds = BTreeMap::new();
    creds.insert(CredentialIndex { index: 0 }, CredentialPublicKeys { keys, threshold: SignatureThreshold::try_from(1u8).unwrap() });
    let access = AccountAccessStructure { keys: creds, threshold: AccountThreshold::try_from(1u8).unwrap() };
    chain.create_account(Account::new_with_keys(OWNER, AccountBalance::new(Amount::from_ccd(10), Amount::zero(), Amount::zero()).unwrap(), access));
    chain.create_account(Account::new(STRANGER, Amount::from_ccd(10)));
    let module = module_load_v1("concordium-out/module.wasm.v1").unwrap();
    let deployed = chain.module_deploy_v1(Signer::with_one_key(), STRANGER, module).unwrap();
    let vault = chain
        .contract_init(Signer::with_one_key(), STRANGER, ENERGY, InitContractPayload {
            amount: Amount::zero(),
            mod_ref: deployed.module_reference,
            init_name: OwnedContractName::new_unchecked("init_boop_vault".into()),
            param: OwnedParameter::from_serial(&InitParams {
                owner: OWNER, device_key: board().verifying_key().to_bytes(), device_credential: 0, device_key_index: 1, genesis: GENESIS,
            })
            .unwrap(),
        })
        .unwrap()
        .contract_address;
    let mut s = Setup { chain, vault, leaves: vec![leaf("researcher", AGENT, 50_000, 120_000, 500_000, &[SELLER])] };
    assert_eq!(reason(s.activate(5).unwrap_err()), Error::BadSignature);
}

#[test]
fn leaf_decoding_matches_the_bundle_layout() {
    let l = leaf("researcher", AGENT, 50_000, 120_000, 500_000, &[SELLER, STRANGER]);
    let d = decode_leaf(&l).unwrap();
    assert_eq!(d.agent_id, "researcher");
    assert_eq!(d.wallet, AGENT.0);
    assert_eq!((d.auto_cap, d.wallet_cap, d.daily_cap), (50_000, 120_000, 500_000));
    assert_eq!(d.payees, vec![SELLER.0, STRANGER.0]);
    let mut trailing = l.clone();
    trailing.push(0);
    assert!(decode_leaf(&trailing).is_none());
    assert!(decode_leaf(&l[..l.len() - 1]).is_none());
}

/// The real epoch 4 bundle, signed by the board on December 4 (docs/evidence):
/// the vault accepts the board's own signature and the laptop's Merkle proofs.
#[test]
fn accepts_a_bundle_signed_by_the_real_board() {
    let file: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string("../../docs/evidence/2026-12-04-bundle-epoch-4.json").unwrap()).unwrap();
    let h = |v: &serde_json::Value| hex::decode(v.as_str().unwrap()).unwrap();
    let envelope = h(&file["envelope"]);
    let signature: [u8; 64] = h(&file["signature"]).try_into().unwrap();
    let issued: u64 = file["issuedAt"].as_str().unwrap().parse().unwrap();
    let mut owner = [0u8; 32];
    owner.copy_from_slice(&envelope[46..78]);
    let mut device = [0u8; 32];
    device.copy_from_slice(&envelope[78..110]);
    let mut genesis = [0u8; 32];
    genesis.copy_from_slice(&envelope[14..46]);
    let owner = AccountAddress(owner);
    let agent0 = &file["agents"][0];
    let wallet = AccountAddress(h(&agent0["wallet"]).try_into().unwrap());
    let payee = AccountAddress(h(&agent0["payees"][0]["address"]).try_into().unwrap());

    let mut chain = Chain::builder().block_time(Timestamp::from_timestamp_millis((issued + 60) * 1000)).build().unwrap();
    // The owner account as on testnet: some key 0, the board at credential 0, key 1.
    let mut keys = BTreeMap::new();
    keys.insert(KeyIndex(0), VerifyKey::Ed25519VerifyKey(wallet_key().verifying_key()));
    keys.insert(KeyIndex(1), VerifyKey::Ed25519VerifyKey(ed25519_dalek::VerifyingKey::from_bytes(&device).unwrap()));
    let mut creds = BTreeMap::new();
    creds.insert(CredentialIndex { index: 0 }, CredentialPublicKeys { keys, threshold: SignatureThreshold::try_from(1u8).unwrap() });
    let access = AccountAccessStructure { keys: creds, threshold: AccountThreshold::try_from(1u8).unwrap() };
    chain.create_account(Account::new_with_keys(owner, AccountBalance::new(Amount::from_ccd(100), Amount::zero(), Amount::zero()).unwrap(), access));
    for a in [wallet, payee, STRANGER] {
        chain.create_account(Account::new(a, Amount::from_ccd(10)));
    }
    let module = module_load_v1("concordium-out/module.wasm.v1").unwrap();
    let deployed = chain.module_deploy_v1(Signer::with_one_key(), STRANGER, module).unwrap();
    let vault = chain
        .contract_init(Signer::with_one_key(), STRANGER, ENERGY, InitContractPayload {
            amount: Amount::zero(),
            mod_ref: deployed.module_reference,
            init_name: OwnedContractName::new_unchecked("init_boop_vault".into()),
            param: OwnedParameter::from_serial(&InitParams { owner, device_key: device, device_credential: 0, device_key_index: 1, genesis }).unwrap(),
        })
        .unwrap()
        .contract_address;
    let mut s = Setup { chain, vault, leaves: vec![] };
    s.update(owner, "deposit", &(), Amount::from_ccd(1)).unwrap();
    s.update(STRANGER, "activate", &ActivateParams { envelope, signature }, Amount::zero()).unwrap();
    let entry = &file["leaves"][0];
    let params = PayParams {
        leaf: h(&entry["leaf"]),
        index: entry["index"].as_u64().unwrap() as u8,
        proof: entry["proof"].as_array().unwrap().iter().map(|p| h(p).try_into().unwrap()).collect(),
        payee,
        amount: Amount::from_micro_ccd(50_000),
        request: [1; 32],
    };
    let before = s.balance(payee);
    s.update(wallet, "pay", &params, Amount::zero()).unwrap();
    assert_eq!(s.balance(payee) - before, 50_000);
    let over = PayParams { amount: Amount::from_micro_ccd(50_001), ..params };
    assert_eq!(reason(s.update(wallet, "pay", &over, Amount::zero()).unwrap_err()), Error::AmountOverCap);
}

#[test]
fn admin_calls_fit_the_boards_energy_ceiling() {
    // The board sends admin messages with a fixed 30000 NRG ceiling (firmware VAULT_ENERGY),
    // which also covers the transaction header (about 2000 NRG for one signature and 186 bytes).
    let mut s = setup();
    s.activate(5).unwrap();
    for (action, nonce) in [(ACTION_PAUSE, 1), (ACTION_RESUME, 2), (ACTION_RECALL, 3)] {
        let used = s.admin(action, nonce).unwrap().energy_used.energy;
        println!("admin action {action}: {used} NRG");
        assert!(used < 20_000, "admin action {action} used {used} NRG");
    }
}
