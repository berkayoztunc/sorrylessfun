import Sorryless

/-! What every theorem rests on. `scripts/check-axioms.sh` fails unless all of it is
`propext`, `Quot.sound`, `Classical.choice` or lean-svm's `bv_decide` lemmas (no `sorryAx`). -/

open Sorryless

#print axioms Math.cp_keeps_k
#print axioms Math.cp_never_drains
#print axioms Math.inv_init
#print axioms Math.inv_iff_cover
#print axioms Math.buy_keeps_k
#print axioms Math.buy_keeps_inv
#print axioms Math.sell_keeps_k
#print axioms Math.sell_solvent
#print axioms Math.sell_keeps_inv
#print axioms Math.round_trip_no_profit
#print axioms Math.buy_within_target
#print axioms Math.buyEff_le
#print axioms Math.buy_raises_price
#print axioms Math.sell_lowers_price
#print axioms Math.lp_price_continuity
#print axioms Math.total_supply_bound
#print axioms Math.zero_fee
#print axioms Verify.buyStep_ok
#print axioms Verify.buyStep_complete
#print axioms Verify.sellStep_ok
#print axioms Verify.sellStep_complete
#print axioms Verify.migrateStep_ok
#print axioms Verify.migrateStep_incomplete
#print axioms Verify.requireTrading_migrated
#print axioms Verify.requireTrading_ok
#print axioms Math.div_le_div_cross
#print axioms Math.buyOut_mono
#print axioms Math.sellOut_mono
#print axioms Math.earlier_buy_never_helps
#print axioms Math.buy_pays_at_least_spot
#print axioms Math.sell_gets_at_most_spot
#print axioms Math.split_core
#print axioms Math.split_buy_no_gain
#print axioms Handlers.buy_ok
#print axioms Handlers.buy_ok_math
#print axioms Handlers.moveLamports_ok
#print axioms Handlers.sell_ok
#print axioms Handlers.sell_ok_math
#print axioms Handlers.migrateAccounts_ok
#print axioms Handlers.migrate_ok
#print axioms Handlers.migrate_ok_math
#print axioms Handlers.checkLaunchMint_ok
#print axioms Handlers.initCurve_ok
#print axioms Handlers.checkCurve_ok
#print axioms Handlers.pubkeyEq_ok
#print axioms Handlers.readU64_congr
#print axioms Verify.mulDiv64_ok_sp
#print axioms Verify.buyStep_full_slippage
#print axioms Verify.buyStep_last_buy
