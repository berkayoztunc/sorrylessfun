//! Sorryless in LiteSVM: Agave's runtime with the real SPL Token, Token-2022 and associated
//! token account programs, and the real Lean AMM (vendor/lean_amm.so) at its mainnet address.
//!
//! Every amount the program moves is compared with the formulas of `Sorryless.Math` worked out here;
//! every attack it must refuse is tried; a long random run checks after each step that the curve
//! holds exactly the SOL it counts and its invariant holds; a full curve is migrated into a 0%-fee
//! Lean AMM pool whose LP tokens are burnt, and then traded on.
//!
//!     cargo run --release --manifest-path tests/Cargo.toml

use {
    litesvm::LiteSVM,
    solana_account::Account,
    solana_address::{address, Address},
    solana_instruction::{account_meta::AccountMeta, Instruction},
    solana_keypair::Keypair,
    solana_message::Message,
    solana_signer::Signer,
    solana_transaction::Transaction,
};

const TOKEN: Address = address!("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const TOKEN_2022: Address = address!("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
const ATA: Address = address!("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
const SYSTEM: Address = address!("11111111111111111111111111111111");
const WSOL: Address = address!("So11111111111111111111111111111111111111112");
const AMM: Address = address!("AMXwyCL9aEBrbEWdMEi1ro89VCwPhNrQPdeRkGCf9n8E");
const COMPUTE_BUDGET: Address = address!("ComputeBudget111111111111111111111111111111");

// ---------------------------------------------------------------- the formulas of Sorryless.Math

const V0: u64 = 30_000_000_000;
const T0: u64 = 1_073_000_000_000_000;
const TARGET: u64 = 85_000_000_000;
const RENT: u64 = 1_781_760;

fn mul_div(a: u64, b: u64, d: u64) -> u64 {
    (a as u128 * b as u128 / d as u128) as u64
}
fn buy_eff(r: u64, l: u64) -> u64 {
    l.min(TARGET - r)
}
fn buy_out(r: u64, s: u64, e: u64) -> u64 {
    mul_div(e, T0 - s, V0 + r + e)
}
fn sell_out(r: u64, s: u64, t: u64) -> u64 {
    mul_div(t, V0 + r, T0 - s + t)
}
fn lp_tokens(r: u64, s: u64) -> u64 {
    mul_div(r, T0 - s, V0 + r)
}
/// `Math.Inv`: V0 * T0 ≤ (V0 + r) * (T0 - s)
fn inv(r: u64, s: u64) -> bool {
    s < T0 && (V0 as u128 * T0 as u128) <= (V0 + r) as u128 * (T0 - s) as u128
}
fn isqrt(x: u128) -> u128 {
    if x <= 1 {
        return x;
    }
    let mut y = (x as f64).sqrt() as u128;
    while y * y > x {
        y -= 1;
    }
    while (y + 1) * (y + 1) <= x {
        y += 1;
    }
    y
}

// ---------------------------------------------------------------- the chain

struct Chain {
    svm: LiteSVM,
    payer: Keypair,
    program: Address,
    passed: u32,
}

impl Chain {
    fn new() -> Chain {
        let mut svm = LiteSVM::new();
        let payer = Keypair::new();
        let program = Address::new_unique();
        let bc = std::fs::read("build/sorryless.so").expect("build/sorryless.so missing: run make");
        let amm = std::fs::read("vendor/lean_amm.so").expect("vendor/lean_amm.so missing");
        svm.add_program(program, &bc).expect("the launchpad does not load");
        svm.add_program(AMM, &amm).expect("the AMM does not load");
        svm.airdrop(&payer.pubkey(), 1_000_000_000_000).unwrap();
        if svm.get_account(&WSOL).is_none() {
            // the native mint: no authority, no supply, 9 decimals, initialized
            let mut d = vec![0u8; 82];
            d[44] = 9;
            d[45] = 1;
            svm.set_account(WSOL, Account { lamports: 1_000_000_000, data: d, owner: TOKEN, ..Default::default() }).unwrap();
        }
        Chain { svm, payer, program, passed: 0 }
    }

    fn send(&mut self, ixs: &[Instruction], signers: &[&Keypair]) -> Result<u64, String> {
        self.svm.expire_blockhash();
        let mut all_ixs = vec![Instruction {
            program_id: COMPUTE_BUDGET,
            accounts: vec![],
            data: { let mut d = vec![2u8]; d.extend_from_slice(&1_400_000u32.to_le_bytes()); d },
        }];
        all_ixs.extend_from_slice(ixs);
        let msg = Message::new(&all_ixs, Some(&self.payer.pubkey()));
        let mut all: Vec<&Keypair> = vec![&self.payer];
        all.extend_from_slice(signers);
        let tx = Transaction::new(&all, msg, self.svm.latest_blockhash());
        match self.svm.send_transaction(tx) {
            Ok(m) => Ok(m.compute_units_consumed),
            Err(e) => Err(format!("{:?} {:?}", e.err, e.meta.logs.iter().rev().take(14).collect::<Vec<_>>())),
        }
    }

    fn data(&self, a: &Address) -> Vec<u8> {
        self.svm.get_account(a).map(|x| x.data).unwrap_or_default()
    }
    fn lamports(&self, a: &Address) -> u64 {
        self.svm.get_account(a).map(|x| x.lamports).unwrap_or(0)
    }
    fn u64_at(&self, a: &Address, o: usize) -> u64 {
        u64::from_le_bytes(self.data(a)[o..o + 8].try_into().unwrap())
    }
    fn balance(&self, token_account: &Address) -> u64 {
        self.u64_at(token_account, 64)
    }

    fn ok(&mut self, what: &str, r: Result<u64, String>) -> u64 {
        match r {
            Ok(cu) => {
                self.passed += 1;
                println!("  ok   {what} ({cu} CU)");
                cu
            }
            Err(e) => panic!("FAILED: {what}: {e}"),
        }
    }
    fn refused(&mut self, what: &str, r: Result<u64, String>, expect: &str) {
        match r {
            Ok(_) => panic!("FAILED (accepted): {what}"),
            Err(e) => {
                assert!(e.contains(expect), "FAILED: {what}: expected {expect}, got {e}");
                self.passed += 1;
                println!("  ok   refused: {what} ({expect})");
            }
        }
    }
    fn check(&mut self, what: &str, cond: bool) {
        assert!(cond, "FAILED: {what}");
        self.passed += 1;
        println!("  ok   {what}");
    }

    fn user(&mut self, sol: u64) -> Keypair {
        let k = Keypair::new();
        self.svm.airdrop(&k.pubkey(), sol).unwrap();
        k
    }

    fn ata(&mut self, prog: Address, mint: &Address, owner: &Address) -> Address {
        let (ata, _) = Address::find_program_address(&[owner.as_ref(), prog.as_ref(), mint.as_ref()], &ATA);
        if self.svm.get_account(&ata).is_some() {
            return ata;
        }
        let ix = Instruction {
            program_id: ATA,
            accounts: vec![
                AccountMeta::new(self.payer.pubkey(), true),
                AccountMeta::new(ata, false),
                AccountMeta::new_readonly(*owner, false),
                AccountMeta::new_readonly(*mint, false),
                AccountMeta::new_readonly(SYSTEM, false),
                AccountMeta::new_readonly(prog, false),
            ],
            data: vec![1],
        };
        self.send(&[ix], &[]).expect("the associated token account is not made");
        ata
    }

    fn curve_of(&self, mint: &Address) -> (Address, u8) {
        Address::find_program_address(&[b"curv", mint.as_ref()], &self.program)
    }

    /// A Token-2022 mint with metadata, as the launch page makes it: metadata pointer to itself,
    /// 6 decimals, no freeze authority, metadata made immutable, mint authority handed to `auth`.
    /// `variant` breaks it for the attack tests.
    fn launch_mint(&mut self, auth: Option<Address>, variant: &str) -> Address {
        let mint = Address::new_unique();
        let payer = self.payer.pubkey();
        let extra_close = variant == "close-authority";
        let base = 166 + 4 + 64 + if extra_close { 4 + 32 } else { 0 };
        self.svm.set_account(mint, Account { lamports: 1_000_000_000, data: vec![0; base], owner: TOKEN_2022, ..Default::default() }).unwrap();
        let mut ixs = vec![];
        let mut mp = vec![39u8, 0];
        mp.extend_from_slice(&[0u8; 32]);
        mp.extend_from_slice(mint.as_ref());
        ixs.push(Instruction { program_id: TOKEN_2022, accounts: vec![AccountMeta::new(mint, false)], data: mp });
        if extra_close {
            let mut d = vec![25u8, 1];
            d.extend_from_slice(payer.as_ref());
            ixs.push(Instruction { program_id: TOKEN_2022, accounts: vec![AccountMeta::new(mint, false)], data: d });
        }
        let decimals = if variant == "decimals" { 9 } else { 6 };
        let mut im = vec![20u8, decimals];
        im.extend_from_slice(payer.as_ref());
        if variant == "freeze" {
            im.push(1);
            im.extend_from_slice(payer.as_ref());
        } else {
            im.push(0);
        }
        ixs.push(Instruction { program_id: TOKEN_2022, accounts: vec![AccountMeta::new(mint, false)], data: im });
        let mut md = vec![210u8, 225, 30, 162, 88, 184, 77, 141];
        for s in ["Lean Coin", "LEAN", "https://example.org/lean.json"] {
            md.extend_from_slice(&(s.len() as u32).to_le_bytes());
            md.extend_from_slice(s.as_bytes());
        }
        ixs.push(Instruction {
            program_id: TOKEN_2022,
            accounts: vec![
                AccountMeta::new(mint, false),
                AccountMeta::new_readonly(payer, false),
                AccountMeta::new_readonly(mint, false),
                AccountMeta::new_readonly(payer, true),
            ],
            data: md,
        });
        let mut ua = vec![215u8, 228, 166, 228, 84, 100, 86, 123];
        ua.extend_from_slice(&[0u8; 32]);
        ixs.push(Instruction {
            program_id: TOKEN_2022,
            accounts: vec![AccountMeta::new(mint, false), AccountMeta::new_readonly(payer, true)],
            data: ua,
        });
        if variant == "premint" {
            let a = self.ata_ix_target(TOKEN_2022, &mint, &payer);
            self.send(&ixs, &[]).expect("mint");
            ixs = vec![];
            self.ata(TOKEN_2022, &mint, &payer);
            let mut d = vec![7u8];
            d.extend_from_slice(&5u64.to_le_bytes());
            ixs.push(Instruction {
                program_id: TOKEN_2022,
                accounts: vec![AccountMeta::new(mint, false), AccountMeta::new(a, false), AccountMeta::new_readonly(payer, true)],
                data: d,
            });
        }
        if let Some(a) = auth {
            let mut sa = vec![6u8, 0, 1];
            sa.extend_from_slice(a.as_ref());
            ixs.push(Instruction {
                program_id: TOKEN_2022,
                accounts: vec![AccountMeta::new(mint, false), AccountMeta::new_readonly(payer, true)],
                data: sa,
            });
        }
        self.send(&ixs, &[]).expect("the launch mint is not made");
        mint
    }

    fn ata_ix_target(&self, prog: Address, mint: &Address, owner: &Address) -> Address {
        Address::find_program_address(&[owner.as_ref(), prog.as_ref(), mint.as_ref()], &ATA).0
    }

    fn init_ix(&self, creator: &Address, curve: Address, mint: Address, bump: u8) -> Instruction {
        Instruction {
            program_id: self.program,
            accounts: vec![
                AccountMeta::new(*creator, true),
                AccountMeta::new(curve, false),
                AccountMeta::new_readonly(mint, false),
                AccountMeta::new_readonly(SYSTEM, false),
                AccountMeta::new_readonly(TOKEN_2022, false),
            ],
            data: vec![0, bump],
        }
    }

    fn buy_ix(&self, buyer: &Address, curve: Address, mint: Address, ata: Address, lamports: u64, min_out: u64) -> Instruction {
        let mut data = vec![1u8];
        data.extend_from_slice(&lamports.to_le_bytes());
        data.extend_from_slice(&min_out.to_le_bytes());
        Instruction {
            program_id: self.program,
            accounts: vec![
                AccountMeta::new(*buyer, true),
                AccountMeta::new(curve, false),
                AccountMeta::new(mint, false),
                AccountMeta::new(ata, false),
                AccountMeta::new_readonly(TOKEN_2022, false),
                AccountMeta::new_readonly(SYSTEM, false),
            ],
            data,
        }
    }

    fn sell_ix(&self, seller: &Address, curve: Address, mint: Address, ata: Address, tokens: u64, min_out: u64) -> Instruction {
        let mut data = vec![2u8];
        data.extend_from_slice(&tokens.to_le_bytes());
        data.extend_from_slice(&min_out.to_le_bytes());
        Instruction {
            program_id: self.program,
            accounts: vec![
                AccountMeta::new(*seller, true),
                AccountMeta::new(curve, false),
                AccountMeta::new(mint, false),
                AccountMeta::new(ata, false),
                AccountMeta::new_readonly(TOKEN_2022, false),
            ],
            data,
        }
    }

    /// A launched curve: (mint, curve).
    fn launch(&mut self) -> (Address, Address) {
        // the curve PDA depends on the mint, the mint's authority on the curve: make the mint first
        // with the payer as authority, hand it over in the same breath as InitCurve
        let mint = self.launch_mint(None, "");
        let (curve, bump) = self.curve_of(&mint);
        let payer = self.payer.pubkey();
        let mut sa = vec![6u8, 0, 1];
        sa.extend_from_slice(curve.as_ref());
        let set_auth = Instruction {
            program_id: TOKEN_2022,
            accounts: vec![AccountMeta::new(mint, false), AccountMeta::new_readonly(payer, true)],
            data: sa,
        };
        let init = self.init_ix(&payer, curve, mint, bump);
        let r = self.send(&[set_auth, init], &[]);
        self.ok("InitCurve", r);
        (mint, curve)
    }

    fn curve_state(&self, curve: &Address) -> (u8, u64, u64) {
        let d = self.data(curve);
        (d[8], u64::from_le_bytes(d[80..88].try_into().unwrap()), u64::from_le_bytes(d[88..96].try_into().unwrap()))
    }
}

/// A tiny deterministic generator for the random run.
struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
    fn below(&mut self, n: u64) -> u64 {
        self.next() % n.max(1)
    }
}

// ---------------------------------------------------------------- tests

fn test_init(c: &mut Chain) {
    println!("InitCurve");
    let (mint, curve) = c.launch();
    let d = c.data(&curve);
    c.check("curve is the program's, 128 bytes", c.svm.get_account(&curve).unwrap().owner == c.program && d.len() == 128);
    c.check("magic, status trading, mint, creator recorded",
        &d[0..8] == b"LEANBC01" && d[8] == 1 && &d[16..48] == mint.as_ref() && &d[48..80] == c.payer.pubkey().as_ref());
    c.check("curve holds its rent", c.lamports(&curve) >= RENT);
    let (_, bump) = c.curve_of(&mint);
    let payer = c.payer.pubkey();
    let again = c.init_ix(&payer, curve, mint, bump);
    let r = c.send(&[again], &[]);
    c.refused("second InitCurve", r, "AccountAlreadyInitialized");

    for (variant, expect) in [("freeze", "InvalidAccountData"), ("decimals", "InvalidAccountData"),
                              ("close-authority", "InvalidAccountData"), ("premint", "InvalidAccountData")] {
        let probe = c.launch_mint(None, variant);
        let (cv, b) = c.curve_of(&probe);
        let mut sa = vec![6u8, 0, 1];
        sa.extend_from_slice(cv.as_ref());
        let set_auth = Instruction {
            program_id: TOKEN_2022,
            accounts: vec![AccountMeta::new(probe, false), AccountMeta::new_readonly(payer, true)],
            data: sa,
        };
        let init = c.init_ix(&payer, cv, probe, b);
        let r = c.send(&[set_auth, init], &[]);
        c.refused(&format!("mint with {variant}"), r, expect);
    }
    // the mint authority is not the curve
    let probe = c.launch_mint(None, "");
    let (cv, b) = c.curve_of(&probe);
    let init = c.init_ix(&payer, cv, probe, b);
    let r = c.send(&[init], &[]);
    c.refused("mint whose authority is not the curve", r, "InvalidAccountData");
    // a curve address that is not the mint's PDA
    let probe = c.launch_mint(None, "");
    let (cv, b) = c.curve_of(&probe);
    let fake = Address::new_unique();
    let mut sa = vec![6u8, 0, 1];
    sa.extend_from_slice(fake.as_ref());
    let set_auth = Instruction {
        program_id: TOKEN_2022,
        accounts: vec![AccountMeta::new(probe, false), AccountMeta::new_readonly(payer, true)],
        data: sa,
    };
    let init = c.init_ix(&payer, fake, probe, b);
    let r = c.send(&[set_auth, init], &[]);
    c.refused("curve that is not the mint's PDA", r, "");
    let _ = cv;
    // a wrong bump
    let probe = c.launch_mint(None, "");
    let (cv, b) = c.curve_of(&probe);
    let mut sa = vec![6u8, 0, 1];
    sa.extend_from_slice(cv.as_ref());
    let set_auth = Instruction {
        program_id: TOKEN_2022,
        accounts: vec![AccountMeta::new(probe, false), AccountMeta::new_readonly(payer, true)],
        data: sa,
    };
    let init = c.init_ix(&payer, cv, probe, b.wrapping_sub(1));
    let r = c.send(&[set_auth, init], &[]);
    c.refused("wrong bump", r, "");
}

fn test_trade(c: &mut Chain) {
    println!("Buy and sell, against the formulas");
    let (mint, curve) = c.launch();
    let alice = c.user(500_000_000_000);
    let ata = c.ata(TOKEN_2022, &mint, &alice.pubkey());
    let (_, r0, s0) = c.curve_state(&curve);
    let lam0 = c.lamports(&curve);
    let want = buy_out(r0, s0, 1_000_000_000);
    let ix = c.buy_ix(&alice.pubkey(), curve, mint, ata, 1_000_000_000, want);
    let r = c.send(&[ix], &[&alice]);
    c.ok("buy 1 SOL", r);
    c.check(&format!("tokens = Math.buyOut = {want}"), c.balance(&ata) == want);
    let (_, r1, s1) = c.curve_state(&curve);
    c.check("real SOL and tokens sold counted", r1 == 1_000_000_000 && s1 == want);
    c.check("curve lamports grew by exactly the SOL paid (no fee)", c.lamports(&curve) == lam0 + 1_000_000_000);
    c.check("Inv holds", inv(r1, s1));

    let ix = c.buy_ix(&alice.pubkey(), curve, mint, ata, 1_000_000_000, buy_out(r1, s1, 1_000_000_000) + 1);
    let r = c.send(&[ix], &[&alice]);
    c.refused("buy below the minimum", r, "Custom(2)");

    let half = want / 2;
    let gross = sell_out(r1, s1, half);
    let before = c.lamports(&alice.pubkey());
    let ix = c.sell_ix(&alice.pubkey(), curve, mint, ata, half, gross);
    let r = c.send(&[ix], &[&alice]);
    c.ok("sell half", r);
    c.check(&format!("lamports = Math.sellOut = {gross}"), c.lamports(&alice.pubkey()) == before + gross);
    let (_, r2, s2) = c.curve_state(&curve);
    c.check("curve counts and holds the same SOL", r2 == r1 - gross && s2 == s1 - half && c.lamports(&curve) == lam0 + r2);

    let ix = c.sell_ix(&alice.pubkey(), curve, mint, ata, c.balance(&ata) + 1, 0);
    let r = c.send(&[ix], &[&alice]);
    c.refused("sell more than held", r, "");
    let bob = c.user(10_000_000_000);
    let bob_ata = c.ata(TOKEN_2022, &mint, &bob.pubkey());
    let ix = c.sell_ix(&bob.pubkey(), curve, mint, ata, 1, 0);
    let r = c.send(&[ix], &[&bob]);
    c.refused("sell someone else's tokens", r, "");
    let _ = bob_ata;
    // a buy whose minted tokens would go to a mint of another curve
    let (mint2, curve2) = c.launch();
    let ix = c.buy_ix(&alice.pubkey(), curve2, mint, ata, 1_000_000, 0);
    let r = c.send(&[ix], &[&alice]);
    c.refused("buy with another curve's mint", r, "InvalidAccountData");
    let fake_t22 = Address::new_unique();
    let mut ix = c.buy_ix(&alice.pubkey(), curve, mint, ata, 1_000_000, 0);
    ix.accounts[4] = AccountMeta::new_readonly(fake_t22, false);
    let r = c.send(&[ix], &[&alice]);
    c.refused("buy with a fake token program", r, "");
    let _ = mint2;

    // round trip: buy then sell everything bought, never a profit
    let (_, r3, s3) = c.curve_state(&curve);
    let got = buy_out(r3, s3, 2_000_000_000);
    let before_ata = c.balance(&ata);
    let ix = c.buy_ix(&alice.pubkey(), curve, mint, ata, 2_000_000_000, 0);
    let r = c.send(&[ix], &[&alice]);
    c.ok("buy 2 SOL", r);
    let ix = c.sell_ix(&alice.pubkey(), curve, mint, ata, got, 0);
    let back_before = c.lamports(&alice.pubkey());
    let r = c.send(&[ix], &[&alice]);
    c.ok("sell what was bought", r);
    let back = c.lamports(&alice.pubkey()) - back_before;
    c.check(&format!("round trip returns {back} ≤ 2 SOL"), back <= 2_000_000_000 && c.balance(&ata) == before_ata);
}

fn test_random(c: &mut Chain) {
    println!("Random run: 4 traders, 600 operations");
    let (mint, curve) = c.launch();
    let users: Vec<Keypair> = (0..4).map(|_| c.user(200_000_000_000)).collect();
    let atas: Vec<Address> = users.iter().map(|u| c.ata(TOKEN_2022, &mint, &u.pubkey())).collect();
    let base = c.lamports(&curve);
    let mut rng = Rng(0x9e3779b97f4a7c15);
    let (mut ok, mut steps) = (0, 0);
    for _ in 0..600 {
        let i = rng.below(4) as usize;
        let (st, r, s) = c.curve_state(&curve);
        if st != 1 || r == TARGET {
            break;
        }
        steps += 1;
        if rng.below(3) < 2 {
            let l = 1_000_000 + rng.below(3_000_000_000);
            let e = buy_eff(r, l);
            let want = buy_out(r, s, e);
            let before = c.balance(&atas[i]);
            let ix = c.buy_ix(&users[i].pubkey(), curve, mint, atas[i], l, 0);
            if c.send(&[ix], &[&users[i]]).is_ok() {
                ok += 1;
                assert_eq!(c.balance(&atas[i]) - before, want, "buy mismatch");
                let (_, r2, s2) = c.curve_state(&curve);
                assert!(r2 == r + e && s2 == s + want);
            }
        } else {
            let held = c.balance(&atas[i]);
            if held == 0 {
                continue;
            }
            let t = 1 + rng.below(held);
            let want = sell_out(r, s, t);
            let before = c.lamports(&users[i].pubkey());
            let ix = c.sell_ix(&users[i].pubkey(), curve, mint, atas[i], t, 0);
            if c.send(&[ix], &[&users[i]]).is_ok() {
                ok += 1;
                assert_eq!(c.lamports(&users[i].pubkey()) - before, want, "sell mismatch");
            }
        }
        let (_, r, s) = c.curve_state(&curve);
        assert!(inv(r, s), "Inv broken at r={r} s={s}");
        assert_eq!(c.lamports(&curve), base + r, "curve lamports drifted from real SOL");
        let supply = c.u64_at(&mint, 36);
        assert_eq!(supply, s, "mint supply drifted from tokens sold");
    }
    c.check(&format!("{ok} of {steps} random trades matched the formulas; Inv, SOL and supply held after each"), ok > 0);
    // everyone sells everything: the curve can pay them all (Math.sell_solvent)
    for i in 0..4 {
        let held = c.balance(&atas[i]);
        if held == 0 {
            continue;
        }
        let (st, r, _) = c.curve_state(&curve);
        if st != 1 || r == TARGET {
            break;
        }
        let ix = c.sell_ix(&users[i].pubkey(), curve, mint, atas[i], held, 0);
        let r = c.send(&[ix], &[&users[i]]);
        c.ok(&format!("trader {i} sells everything"), r);
    }
    let (_, r, s) = c.curve_state(&curve);
    c.check(&format!("all sold back: {s} tokens out, {r} lamports of dust stay with the curve"), s == 0 || r > 0);
}

/// Fill a curve to TARGET; returns (mint, curve, buyer, buyer ata).
fn fill(c: &mut Chain) -> (Address, Address, Keypair, Address) {
    let (mint, curve) = c.launch();
    let whale = c.user(200_000_000_000);
    let ata = c.ata(TOKEN_2022, &mint, &whale.pubkey());
    let ix = c.buy_ix(&whale.pubkey(), curve, mint, ata, 40_000_000_000, 0);
    let r = c.send(&[ix], &[&whale]);
    c.ok("buy 40 SOL", r);
    let (_, r, s) = c.curve_state(&curve);
    let before = c.lamports(&whale.pubkey());
    let ix = c.buy_ix(&whale.pubkey(), curve, mint, ata, 100_000_000_000, 0);
    let res = c.send(&[ix], &[&whale]);
    c.ok("buy 100 SOL into a curve 45 SOL from full", res);
    let paid = before - c.lamports(&whale.pubkey());
    c.check(&format!("only the {} lamports that fill it are taken", TARGET - r), paid == TARGET - r);
    let (st, r2, s2) = c.curve_state(&curve);
    c.check(&format!("complete: real SOL = TARGET, {} tokens sold", s2), st == 1 && r2 == TARGET && s2 == s + buy_out(r, s, TARGET - r));
    (mint, curve, whale, ata)
}

/// The last buys before completion: a buyer asking for more than the room left gets the rest, pays
/// only for it, and is not failed by slippage when another buyer took part of the room first.
fn test_last_buys(c: &mut Chain) {
    println!("The last buys");
    let (mint, curve) = c.launch();
    let whale = c.user(200_000_000_000);
    let wata = c.ata(TOKEN_2022, &mint, &whale.pubkey());
    let ix = c.buy_ix(&whale.pubkey(), curve, mint, wata, 80_000_000_000, 0);
    let r = c.send(&[ix], &[&whale]);
    c.ok("fill to 80 SOL", r);
    let (_, r0, s0) = c.curve_state(&curve);
    // Bob quotes 10 SOL with 3% slippage at the current state: only 5 SOL of room
    let bob = c.user(50_000_000_000);
    let bata = c.ata(TOKEN_2022, &mint, &bob.pubkey());
    let intent = 10_000_000_000u64;
    let q_eff = buy_eff(r0, intent);
    let q_out = buy_out(r0, s0, q_eff);
    let min_out = mul_div(q_out * 97 / 100, intent, q_eff); // the price limit, for the whole intent
    // Alice gets in first with 2 SOL
    let alice = c.user(50_000_000_000);
    let aata = c.ata(TOKEN_2022, &mint, &alice.pubkey());
    let ix = c.buy_ix(&alice.pubkey(), curve, mint, aata, 2_000_000_000, 0);
    let r = c.send(&[ix], &[&alice]);
    c.ok("alice front-runs with 2 SOL", r);
    let (_, r1, s1) = c.curve_state(&curve);
    let before = c.lamports(&bob.pubkey());
    let ix = c.buy_ix(&bob.pubkey(), curve, mint, bata, intent, min_out);
    let r = c.send(&[ix], &[&bob]);
    c.ok("bob's 10 SOL buy, quoted with 5 SOL of room, now 3 left", r);
    let paid = before - c.lamports(&bob.pubkey());
    c.check(&format!("bob paid only the {} lamports left", TARGET - r1), paid == TARGET - r1);
    c.check("bob got Math.buyOut of what he paid", c.balance(&bata) == buy_out(r1, s1, TARGET - r1));
    let (st, r2, _) = c.curve_state(&curve);
    c.check("curve complete at exactly TARGET", st == 1 && r2 == TARGET);
    // a third buyer, too late: refused, charged nothing
    let carol = c.user(10_000_000_000);
    let cata = c.ata(TOKEN_2022, &mint, &carol.pubkey());
    let before = c.lamports(&carol.pubkey());
    let ix = c.buy_ix(&carol.pubkey(), curve, mint, cata, 1_000_000_000, 0);
    let r = c.send(&[ix], &[&carol]);
    c.refused("carol's buy after completion", r, "Custom(1)");
    c.check("carol was charged nothing", c.lamports(&carol.pubkey()) == before);
    // a slippage limit the partial fill does not meet still fails
    let (mint2, curve2) = c.launch();
    let wata2 = c.ata(TOKEN_2022, &mint2, &whale.pubkey());
    let ix = c.buy_ix(&whale.pubkey(), curve2, mint2, wata2, 84_000_000_000, 0);
    let r = c.send(&[ix], &[&whale]);
    c.ok("second curve to 84 SOL", r);
    let (_, r3, s3) = c.curve_state(&curve2);
    let dan = c.user(50_000_000_000);
    let data = c.ata(TOKEN_2022, &mint2, &dan.pubkey());
    let greedy = buy_out(r3, s3, 1_000_000_000) * 11; // a price 10% better than the curve gives
    let ix = c.buy_ix(&dan.pubkey(), curve2, mint2, data, 10_000_000_000, greedy);
    let r = c.send(&[ix], &[&dan]);
    c.refused("a partial fill below the asked price", r, "Custom(2)");
}

fn test_complete(c: &mut Chain) {
    println!("A complete curve");
    let (mint, curve, whale, ata) = fill(c);
    let ix = c.buy_ix(&whale.pubkey(), curve, mint, ata, 1_000_000, 0);
    let r = c.send(&[ix], &[&whale]);
    c.refused("buy after complete", r, "Custom(1)");
    let ix = c.sell_ix(&whale.pubkey(), curve, mint, ata, 1_000, 0);
    let r = c.send(&[ix], &[&whale]);
    c.refused("sell after complete", r, "Custom(1)");
}

struct Pool {
    pool: Keypair,
    auth: Address,
    bump: u8,
    lp_mint: Address,
    vault_a: Address,
    vault_b: Address,
    curve_tok: Address,
    curve_wsol: Address,
    curve_lp: Address,
}

/// What a crank makes before migrating: a 256-byte pool account of the AMM's, its LP mint
/// (authority the pool's authority), the vaults, and the curve's three token accounts.
fn prepare(c: &mut Chain, mint: &Address, curve: &Address) -> Pool {
    let pool = Keypair::new();
    c.svm.set_account(pool.pubkey(), Account { lamports: 10_000_000, data: vec![0; 256], owner: AMM, ..Default::default() }).unwrap();
    let (auth, bump) = Address::find_program_address(&[b"auth", pool.pubkey().as_ref()], &AMM);
    let lp_mint = Address::new_unique();
    c.svm.set_account(lp_mint, Account { lamports: 10_000_000, data: vec![0; 82], owner: TOKEN, ..Default::default() }).unwrap();
    let mut im = vec![20u8, 9];
    im.extend_from_slice(auth.as_ref());
    im.push(0);
    c.send(&[Instruction { program_id: TOKEN, accounts: vec![AccountMeta::new(lp_mint, false)], data: im }], &[]).expect("lp mint");
    let vault_a = c.ata(TOKEN_2022, mint, &auth);
    let vault_b = c.ata(TOKEN, &WSOL, &auth);
    let curve_tok = c.ata(TOKEN_2022, mint, curve);
    let curve_wsol = c.ata(TOKEN, &WSOL, curve);
    let curve_lp = c.ata(TOKEN, &lp_mint, curve);
    Pool { pool, auth, bump, lp_mint, vault_a, vault_b, curve_tok, curve_wsol, curve_lp }
}

fn migrate_ix(c: &Chain, cranker: &Address, mint: &Address, curve: &Address, p: &Pool, amm: Address) -> Instruction {
    Instruction {
        program_id: c.program,
        accounts: vec![
            AccountMeta::new(*cranker, true),
            AccountMeta::new(*curve, false),
            AccountMeta::new(*mint, false),
            AccountMeta::new_readonly(WSOL, false),
            AccountMeta::new(p.curve_tok, false),
            AccountMeta::new(p.curve_wsol, false),
            AccountMeta::new(p.curve_lp, false),
            AccountMeta::new(p.pool.pubkey(), true),
            AccountMeta::new(p.auth, false),
            AccountMeta::new(p.vault_a, false),
            AccountMeta::new(p.vault_b, false),
            AccountMeta::new(p.lp_mint, false),
            AccountMeta::new_readonly(SYSTEM, false),
            AccountMeta::new_readonly(TOKEN, false),
            AccountMeta::new_readonly(TOKEN_2022, false),
            AccountMeta::new_readonly(amm, false),
        ],
        data: vec![3, p.bump],
    }
}

fn test_migrate(c: &mut Chain) {
    println!("Migration to the Lean AMM");
    // too early
    let (mint0, curve0) = c.launch();
    let p0 = prepare(c, &mint0, &curve0);
    let payer = c.payer.pubkey();
    let ix = migrate_ix(c, &payer, &mint0, &curve0, &p0, AMM);
    let r = c.send(&[ix], &[&p0.pool]);
    c.refused("migrate an incomplete curve", r, "Custom(3)");

    let (mint, curve, whale, whale_ata) = fill(c);
    let (_, real, sold) = c.curve_state(&curve);
    let p = prepare(c, &mint, &curve);
    let fake_amm = Address::new_unique();
    let ix = migrate_ix(c, &payer, &mint, &curve, &p, fake_amm);
    let r = c.send(&[ix], &[&p.pool]);
    c.refused("migrate into a program that is not the Lean AMM", r, "");
    let mut ix = migrate_ix(c, &payer, &mint, &curve, &p, AMM);
    let theirs = c.ata(TOKEN, &p.lp_mint, &payer);
    ix.accounts[6] = AccountMeta::new(theirs, false);
    let r = c.send(&[ix], &[&p.pool]);
    c.refused("migrate with the LP sent to the cranker", r, "InvalidAccountData");

    let lam_before = c.lamports(&curve);
    let ix = migrate_ix(c, &payer, &mint, &curve, &p, AMM);
    let r = c.send(&[ix], &[&p.pool]);
    let cu = c.ok("migrate", r);
    let lp = lp_tokens(real, sold);
    let pd = c.data(&p.pool.pubkey());
    let u = |o: usize| u64::from_le_bytes(pd[o..o + 8].try_into().unwrap());
    c.check("pool opened by the Lean AMM, fee 0", &pd[0..8] == b"LEANAMM1" && u16::from_le_bytes([pd[12], pd[13]]) == 0);
    c.check(&format!("pool reserves = (Math.lpTokens = {lp}, real SOL = {real})"), u(208) == lp && u(216) == real);
    c.check("vaults hold exactly the reserves", c.balance(&p.vault_a) == lp && c.balance(&p.vault_b) == real);
    // Lean AMM's firstShares: √(a·b) if a·b fits in 64 bits, else √a·√b
    let shares = match lp.checked_mul(real) { Some(x) => isqrt(x as u128), None => isqrt(lp as u128) * isqrt(real as u128) };
    c.check(&format!("pool shares = firstShares = {shares}"), u(224) as u128 == shares);
    c.check("every LP token burnt: LP supply 0, curve LP account empty", c.u64_at(&p.lp_mint, 36) == 0 && c.balance(&p.curve_lp) == 0);
    let md = c.data(&mint);
    c.check("mint authority removed for ever", md[0..4] == [0, 0, 0, 0]);
    c.check(&format!("total supply = sold + pool = {} ≤ T0", sold + lp), c.u64_at(&mint, 36) == sold + lp && sold + lp < T0);
    let (st, r2, _) = c.curve_state(&curve);
    let cd = c.data(&curve);
    c.check("curve migrated, pool recorded, real SOL 0", st == 2 && r2 == 0 && &cd[96..128] == p.pool.pubkey().as_ref());
    c.check("curve keeps only its rent", c.lamports(&curve) == lam_before - real);
    c.check("pool price ≥ curve's last price, by less than one token",
        (lp as u128) * ((V0 + real) as u128) <= (real as u128) * ((T0 - sold) as u128)
        && (real as u128) * ((T0 - sold) as u128) < ((lp + 1) as u128) * ((V0 + real) as u128));
    println!("       migrate used {cu} CU");

    let p2 = prepare(c, &mint, &curve);
    let ix = migrate_ix(c, &payer, &mint, &curve, &p2, AMM);
    let r = c.send(&[ix], &[&p2.pool]);
    c.refused("migrate twice", r, "Custom(4)");
    let ix = c.buy_ix(&whale.pubkey(), curve, mint, whale_ata, 1_000_000, 0);
    let r = c.send(&[ix], &[&whale]);
    c.refused("buy after migration", r, "Custom(4)");

    // trading goes on in the pool: sell tokens for SOL on the Lean AMM (A → B)
    let whale_wsol = c.ata(TOKEN, &WSOL, &whale.pubkey());
    let amount = c.balance(&whale_ata) / 10;
    let (res_a, res_b) = (u(208), u(216));
    let want = mul_div(amount, res_b, res_a + amount);
    let mut data = vec![2u8, 0];
    data.extend_from_slice(&amount.to_le_bytes());
    data.extend_from_slice(&want.to_le_bytes());
    let swap = Instruction {
        program_id: AMM,
        accounts: vec![
            AccountMeta::new_readonly(whale.pubkey(), true),
            AccountMeta::new(p.pool.pubkey(), false),
            AccountMeta::new_readonly(p.auth, false),
            AccountMeta::new_readonly(mint, false),
            AccountMeta::new_readonly(WSOL, false),
            AccountMeta::new(p.vault_a, false),
            AccountMeta::new(p.vault_b, false),
            AccountMeta::new(whale_ata, false),
            AccountMeta::new(whale_wsol, false),
            AccountMeta::new_readonly(TOKEN_2022, false),
            AccountMeta::new_readonly(TOKEN, false),
        ],
        data,
    };
    let r = c.send(&[swap], &[&whale]);
    c.ok("swap on the migrated 0%-fee pool", r);
    c.check(&format!("swap paid {want} lamports of WSOL, no fee"), c.balance(&whale_wsol) == want);
}

fn main() {
    let mut c = Chain::new();
    test_init(&mut c);
    test_trade(&mut c);
    test_random(&mut c);
    test_last_buys(&mut c);
    test_complete(&mut c);
    test_migrate(&mut c);
    println!("\nall {} checks passed", c.passed);
}
