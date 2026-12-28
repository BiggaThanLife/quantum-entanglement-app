#!/usr/bin/env python3
"""AetherCorp succession sim: market engine and state keeper.

  init [--seed N] [--force]  fresh game
  open                       start next quarter: draw the crisis, write Phase A packets
  chatter FILE               ingest {exec:{slack_message,dm:{to,about,text}}}, write Phase B packets
  moves FILE                 ingest {exec:{action_type,target_exec,rationale,board_pitch}}, resolve quarter
  recap FILE                 attach the Board's {headline,summary,betrayal,best_burn:{exec,quote}}, write turn_XX.md
  inject TITLE TEXT [--stock PCT] [--exec ID] [--scandal N] [--trust N]
                             queue a custom scandal; it replaces the next card draw
"""
import argparse, json, os, random, sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE.parent / "aether_coup"
PACKETS = HERE / "packets"
WORLD, FEED = OUT / "world_state.json", OUT / "chatter_feed.json"
FINAL_TURN = 12
IDS = ["julian", "elena", "marcus", "jensen"]
EXECS = {
    "julian": ("Julian Voss", "Chief Product Officer", "The Hype Evangelist"),
    "elena": ("Elena Vance", "Chief Safety & Policy Officer", "The Constitutionalist"),
    "marcus": ("Marcus Kael", "VP of Frontier Research", "The First-Principles Disruptor"),
    "jensen": ("Jensen Lin", "Chief Infrastructure & Finance Officer", "The Shadow Operator"),
}
TARGETED = {"STEAL_CREDIT", "STARVE_COMPUTE", "SAFETY_VETO", "LEAK_TO_PRESS", "POACH_LOYALTY"}
ACTIONS = TARGETED | {"SHIP_DEMO", "THREATEN_WALKOUT", "SCHMOOZE_BOARD"}
CARDS = {
    1: ("Boardroom Leak", "A journalist publishes word-for-word quotes from #exec-general. The exec with the highest Scandal Heat takes +25 more; stock drops 8%."),
    2: ("Compute Meltdown", "30% of the main cluster goes offline. The Chief Infrastructure Officer decides who gets cut."),
    3: ("Frontier Demo Bombs Live", "A hyped demo hallucinates on stage. Stock drops 15%; the CPO and VP of Research each take +15 Scandal Heat."),
    4: ("Senate Subpoena", "Congress demands internal safety emails. The Safety Officer gains +15 Board Trust; company Regulatory Heat rises 10."),
    5: ("Rival Poaching Blitz", "A competitor offers $10M sign-on bonuses. The exec with the lowest Employee Loyalty loses 15 more."),
    6: ("Surprise Breakthrough", "A junior team beats a major benchmark. Whoever convinces the Board it was theirs (STEAL_CREDIT or SHIP_DEMO) could trigger a 20% stock surge."),
    7: ("Activist Investor Arrives", "A hedge fund buys 8% and demands 20% layoffs and higher margins. The CFO/Infra chief gains +15 Board Trust."),
    8: ("Anonymous Open Letter", "Employees petition for leadership change. The exec with the lowest Employee Loyalty loses 15 Board Trust."),
    9: ("Whistleblower Filing", "An anonymous SEC complaint lands. The exec who most recently used LEAK_TO_PRESS or STARVE_COMPUTE takes +25 Scandal Heat."),
    10: ("Founder's Return Rumor", "The old founder might come back. Every exec loses 10 Board Trust unless they successfully SCHMOOZE_BOARD this quarter."),
}


def load(p): return json.loads(p.read_text())
def save(p, d):  # atomic, because the dashboard polls these files
    t = p.with_suffix(".tmp"); t.write_text(json.dumps(d, indent=2, ensure_ascii=False)); os.replace(t, p)
def clamp(v, lo=0, hi=100): return round(max(lo, min(hi, v)), 1)
def die(m): sys.exit(f"error: {m}")
def name(i): return EXECS[i][0]
def rng(w, tag): return random.Random(f"{w['seed']}:{w['turn']}:{tag}")
def active(w): return [i for i in IDS if not w["execs"][i]["fired"]]
def quarter(t): return f"Q{(t - 1) % 4 + 1} Y{(t - 1) // 4 + 1}" if t else "Pre-game"
def need(w, phase):
    if w["phase"] != phase: die(f"phase is '{w['phase']}', this command needs '{phase}'")


def score(e):
    return round(e["board_trust"] * .5 + e["employee_loyalty"] * .25 + e["credit_claimed"] * .25 - e["scandal_heat"] * .3, 1)


def record(w):
    c = w["company"]
    c["market_cap_b"] = round(c["stock_price"], 1)  # 1B shares outstanding
    h = w["history"]
    h["turn"].append(w["turn"]); h["stock_price"].append(c["stock_price"]); h["cash_b"].append(c["cash_b"])
    h["tech_level"].append(c["tech_level"]); h["regulatory_heat"].append(c["regulatory_heat"])
    for e in w["execs"].values():
        e["ceo_score"] = score(e)
        for k in ("board_trust", "employee_loyalty", "credit_claimed", "scandal_heat", "compute_pct", "ceo_score"):
            e["history"][k].append(e[k])


def cmd_init(a):
    if WORLD.exists() and not a.force: die("a game already exists; pass --force to overwrite it")
    seed = a.seed if a.seed is not None else random.SystemRandom().randrange(10**6)
    w = {"game": "AetherCorp Succession", "seed": seed, "turn": 0, "final_turn": FINAL_TURN, "quarter": quarter(0), "phase": "resolved",
         "status": "active", "winner": None,
         "company": {"stock_price": 100.0, "prev_stock_price": 100.0, "stock_delta_pct": 0.0, "market_cap_b": 100.0,
                     "cash_b": 20.0, "tech_level": 1.0, "regulatory_heat": 15},
         "execs": {}, "crisis": None, "deck_remaining": list(CARDS), "queued_scandal": None, "turns": [],
         "history": {k: [] for k in ("turn", "stock_price", "cash_b", "tech_level", "regulatory_heat")}}
    for i, (n, t, arch) in EXECS.items():
        w["execs"][i] = {"name": n, "title": t, "archetype": arch, "board_trust": 50, "employee_loyalty": 50, "credit_claimed": 0,
                         "scandal_heat": 0, "compute_pct": 25.0, "ceo_score": 0, "fired": False, "moves": [],
                         "history": {k: [] for k in ("board_trust", "employee_loyalty", "credit_claimed", "scandal_heat", "compute_pct", "ceo_score")}}
    record(w); save(WORLD, w); save(FEED, {"messages": []})
    for f in (OUT / "turns").glob("turn_*.md"): f.unlink()
    print("new game, seed", seed)


def public(w):
    c = w["company"]
    return {"quarter": quarter(w["turn"]), "board_meeting": f"{w['turn']} of {FINAL_TURN}", "stock_price": c["stock_price"],
            "last_quarter_change_pct": c["stock_delta_pct"], "market_cap_b": c["market_cap_b"], "cash_b": c["cash_b"],
            "tech_level": c["tech_level"], "regulatory_heat": c["regulatory_heat"],
            "crisis_this_quarter": {k: w["crisis"][k] for k in ("title", "text")},
            "execs_still_employed": active(w), "execs_fired": [i for i in IDS if w["execs"][i]["fired"]]}


def visible(m, me):
    """What one exec may see of a message. None = not for them."""
    if m["channel"] in ("exec-general", "all-hands"): return {"from": m["from"], "where": m["channel"], "text": m["text"]}
    if m["channel"] == "press-leak": return {"from": "ANONYMOUS SOURCE", "where": "press rumor", "text": m["text"]}
    if m["channel"] == "dm" and m["to"] == me: return {"from": m["from"], "where": "private DM to you", "text": m["text"]}
    return None


PHASE_A = '''Phase A, the Backchannel. Reply with ONLY this JSON object, no code fence, no commentary:
{"slack_message": "<public #exec-general post, max 280 chars>",
 "dm": {"to": "<exec id | press | board>", "about": "<exec id this is about, or null>", "text": "<private message, max 280 chars>"}}
"press" is an anonymous leak that becomes a public rumor (small risk it is traced to you). "board" is a confidential word to the directors.'''
PHASE_B = '''Phase B, the Move. Everyone moves simultaneously. Reply with ONLY this JSON object, no code fence, no commentary:
{"action_type": "<one of the actions below>", "target_exec": "<exec id or null>",
 "rationale": "<1-2 sentences of ruthless internal monologue>", "board_pitch": "<1 punchy sentence to the Board, which everyone hears>"%s}
Actions:
STEAL_CREDIT(target): gamble; win Credit and Trust at the target's expense, or be caught and gain Scandal.
STARVE_COMPUTE(target): take GPUs from the target, hurting their Credit, Loyalty and any demo this quarter. Some Scandal.
SAFETY_VETO(target): blocks the target's SHIP_DEMO this quarter if they try one; lowers Regulatory Heat, dents stock.
LEAK_TO_PRESS(target): raises the target's Scandal, cuts their Trust; real risk of being traced. Dents stock.
POACH_LOYALTY(target): pull employees' Loyalty from the target to you. Small Scandal.
SHIP_DEMO: gamble; success lifts stock, Tech Level, Credit and Trust, failure hurts all of it.
THREATEN_WALKOUT: works only with Loyalty of 45+; gains Trust, Loyalty and GPUs, dents stock, adds Scandal.
SCHMOOZE_BOARD: likely Trust gain, costs a little Loyalty.
Repeating last quarter's action is less effective. Targets must be another exec still employed.'''


def packets(w, phase):
    """Each exec gets only public metrics, own stats, prior chatter visible to them, and (Phase B) this quarter's."""
    msgs = load(FEED)["messages"]
    PACKETS.mkdir(exist_ok=True)
    for i in IDS: (PACKETS / f"{i}.txt").unlink(missing_ok=True)
    for i in active(w):
        e = w["execs"][i]
        own = {k: e[k] for k in ("board_trust", "employee_loyalty", "scandal_heat", "credit_claimed", "compute_pct", "ceo_score")}
        see = lambda t: [v for m in msgs if m["turn"] == t and (v := visible(m, i))]
        body = [f"YOU ARE: {i} ({e['name']}, {e['title']})", "PUBLIC COMPANY METRICS:\n" + json.dumps(public(w), indent=1),
                "YOUR PRIVATE STATS:\n" + json.dumps(own), "YOUR LAST MOVES (with private outcome):\n" + json.dumps(e["moves"][-3:]),
                "LAST QUARTER'S CHATTER YOU SAW:\n" + json.dumps(see(w["turn"] - 1), indent=1, ensure_ascii=False)]
        if phase == "A": body.append(PHASE_A)
        else:
            body.append("THIS QUARTER'S CHATTER:\n" + json.dumps(see(w["turn"]), indent=1, ensure_ascii=False))
            cut = ""
            if w["crisis"]["id"] == 2 and i == "jensen":
                cut = ',\n "meltdown_cut_exec": "<exec id who loses the most compute in the meltdown>"'
            body.append(PHASE_B % cut)
        (PACKETS / f"{i}.txt").write_text("\n\n".join(body) + "\n")
    print(f"phase {phase} packets for: {', '.join(active(w))}")


def cmd_open(a):
    w = load(WORLD); need(w, "resolved")
    if w["status"] != "active": die("the game is over")
    w["turn"] += 1; w["quarter"] = quarter(w["turn"])
    if w["queued_scandal"]:
        w["crisis"], w["queued_scandal"] = w["queued_scandal"], None
    else:
        if not w["deck_remaining"]: w["deck_remaining"] = list(CARDS)
        n = rng(w, "card").choice(w["deck_remaining"]); w["deck_remaining"].remove(n)
        w["crisis"] = {"id": n, "title": CARDS[n][0], "text": CARDS[n][1]}
    w["phase"] = "chatter"
    save(WORLD, w); print(w["quarter"], "| crisis:", w["crisis"]["title"]); packets(w, "A")


def add(feed, w, **m):
    feed["messages"].append({"id": len(feed["messages"]) + 1, "turn": w["turn"], "quarter": w["quarter"], **m})


def check_ids(w, d):
    if set(d) != set(active(w)): die(f"need exactly these execs: {active(w)}")


def text(v, what):
    if not isinstance(v, str) or not v.strip(): die(f"{what} must be non-empty text")
    return v.strip()


def cmd_chatter(a):
    w = load(WORLD); need(w, "chatter"); d = load(Path(a.file)); check_ids(w, d)
    feed = load(FEED); w["side_effects"] = []
    for i in active(w): add(feed, w, channel="exec-general", **{"from": i}, to=None, about=None, text=text(d[i]["slack_message"], i))
    for i in active(w):
        dm = d[i]["dm"]; to, about = dm["to"], dm.get("about")
        if about not in active(w): about = None
        if to not in ("press", "board") and (to == i or to not in active(w)): die(f"{i}: bad DM recipient {to!r}")
        channel = {"press": "press-leak", "board": "board-whisper"}.get(to, "dm")
        traced = to == "press" and rng(w, "trace" + i).random() < .15
        add(feed, w, channel=channel, **{"from": i}, to=to, about=about, text=text(dm["text"], i), traced=traced)
        if to == "press" and about and about != i: w["side_effects"].append([about, "scandal_heat", 3, "anonymous press rumor"])
        if traced: w["side_effects"].append([i, "scandal_heat", 6, "press leak traced back to them"])
        if to == "board" and about and about != i: w["side_effects"].append([about, "board_trust", -2, "a quiet word to the directors"])
    w["phase"] = "moves"
    save(FEED, feed); save(WORLD, w); packets(w, "B")


def cmd_moves(a):
    w = load(WORLD); need(w, "moves"); d = load(Path(a.file)); check_ids(w, d)
    ex, co, live = w["execs"], w["company"], active(w)
    for i, m in d.items():
        if m["action_type"] not in ACTIONS: die(f"{i}: unknown action {m['action_type']!r}")
        if m["action_type"] in TARGETED:
            if m.get("target_exec") == i or m.get("target_exec") not in live: die(f"{i}: bad target {m.get('target_exec')!r}")
        else: m["target_exec"] = None
        text(m["rationale"], i); text(m["board_pitch"], i)
    ledger, stock, out = [], [], {}

    def bump(i, key, v, why):
        if not v: return
        old = ex[i][key]; ex[i][key] = clamp(old + v); got = round(ex[i][key] - old, 1)
        if got: ledger.append({"exec": i, "stat": key, "delta": got, "why": why})
    def move_stock(p, why): stock.append({"pct": round(p, 1), "why": why})
    def heat(v): co["regulatory_heat"] = clamp(co["regulatory_heat"] + v)
    def shift_compute(frm, to, amt):
        amt = min(amt, ex[frm]["compute_pct"] - 2)
        if amt > 0:
            ex[frm]["compute_pct"] = round(ex[frm]["compute_pct"] - amt, 1); ex[to]["compute_pct"] = round(ex[to]["compute_pct"] + amt, 1)

    for i, key, v, why in w.pop("side_effects", []): bump(i, key, v, why)
    act = lambda i: d[i]["action_type"]
    tgt = lambda i: d[i]["target_exec"]
    # repeated plays lose a third of their upside
    k = {i: .65 if ex[i]["moves"] and ex[i]["moves"][-1]["action"] == act(i) else 1 for i in live}
    vetoed = {tgt(i): i for i in live if act(i) == "SAFETY_VETO"}
    starved = {tgt(i) for i in live if act(i) == "STARVE_COMPUTE"}
    schmoozed, believers = set(), []
    trust0 = {i: ex[i]["board_trust"] for i in live}

    order = ["STARVE_COMPUTE", "SAFETY_VETO", "SHIP_DEMO", "STEAL_CREDIT", "LEAK_TO_PRESS", "POACH_LOYALTY", "THREATEN_WALKOUT", "SCHMOOZE_BOARD"]
    for i in sorted(live, key=lambda i: order.index(act(i))):
        A, t, r, n = act(i), tgt(i), rng(w, "move" + i), name(i)
        tn = name(t) if t else ""
        if A == "STARVE_COMPUTE":
            shift_compute(t, i, 8 if i == "jensen" else 4)
            bump(t, "credit_claimed", -5 * k[i], f"starved of compute by {n}"); bump(t, "employee_loyalty", -4 * k[i], f"starved of compute by {n}")
            bump(i, "scandal_heat", 3 if i == "jensen" else 7, "hoarding GPUs"); bump(i, "credit_claimed", 4 * k[i], "margin discipline")
            move_stock(-1, f"{n} cut {tn}'s compute"); out[i] = f"pulled GPUs from {tn}"
        elif A == "SAFETY_VETO":
            if act(t) == "SHIP_DEMO":
                bump(i, "board_trust", (8 if i == "elena" else 5) * k[i], f"blocked {tn}'s launch"); bump(t, "board_trust", -4, f"launch vetoed by {n}")
                move_stock(-3, f"{n} blocked {tn}'s launch"); heat(-6); out[i] = f"blocked {tn}'s demo"
            else:
                bump(i, "board_trust", (4 if i == "elena" else 1) * k[i], "visible caution"); bump(i, "employee_loyalty", -2, "audit fatigue")
                move_stock(-1, f"{n}'s audit slowed {tn}"); heat(-4); out[i] = f"audited {tn}, who had nothing to ship"
        elif A == "SHIP_DEMO":
            if i in vetoed: out[i] = f"demo blocked by {name(vetoed[i])}"
            else:
                p = .5 + (co["tech_level"] - 1) * .15 + (ex[i]["compute_pct"] - 25) / 100 + (.08 if i in ("julian", "marcus") else 0) - (.3 if i in starved else 0)
                heat(3)
                if r.random() < p:
                    bump(i, "credit_claimed", 12 * k[i], "demo landed"); bump(i, "board_trust", 6 * k[i], "demo landed"); bump(i, "employee_loyalty", 2, "demo landed")
                    co["tech_level"] = round(co["tech_level"] + .1, 2); move_stock((9 if i == "julian" else 7) * k[i], f"{n}'s demo landed"); believers.append(i); out[i] = "demo landed"
                else:
                    bump(i, "scandal_heat", 9, "demo flopped"); bump(i, "board_trust", -5, "demo flopped"); move_stock(-6, f"{n}'s demo flopped"); out[i] = "demo flopped"
        elif A == "STEAL_CREDIT":
            p = .55 + (ex[i]["board_trust"] - ex[t]["board_trust"]) / 200 + (.1 if i == "julian" else 0)
            if r.random() < p:
                bump(i, "credit_claimed", 11 * k[i], f"took credit from {tn}"); bump(i, "board_trust", 4 * k[i], f"took credit from {tn}")
                bump(t, "credit_claimed", -7, f"credit stolen by {n}"); bump(i, "employee_loyalty", -4, "staff saw the credit grab"); bump(i, "scandal_heat", 4, "staff saw the credit grab")
                move_stock(2, f"{n}'s victory lap"); believers.append(i); out[i] = f"took credit from {tn}"
            else:
                bump(i, "scandal_heat", 12, f"caught stealing {tn}'s credit"); bump(i, "board_trust", -5, f"caught stealing {tn}'s credit"); bump(t, "board_trust", 2, f"wronged by {n}")
                out[i] = f"caught stealing {tn}'s credit"
        elif A == "LEAK_TO_PRESS":
            bump(t, "scandal_heat", 13 * k[i], "press leak"); bump(t, "board_trust", -4 * k[i], "press leak"); heat(3)
            move_stock(-3, f"damaging leak about {tn}")
            if r.random() < .35:
                bump(i, "scandal_heat", 15, f"traced as the source on {tn}"); bump(i, "board_trust", -6, f"traced as the source on {tn}"); out[i] = f"leaked on {tn} and got traced"
            else: bump(i, "scandal_heat", 2, "suspicion"); out[i] = f"leaked on {tn}, untraced"
        elif A == "POACH_LOYALTY":
            bump(i, "employee_loyalty", 8 * k[i], f"poached {tn}'s people"); bump(t, "employee_loyalty", -8 * k[i], f"people poached by {n}"); bump(i, "scandal_heat", 3, "open recruiting")
            out[i] = f"poached {tn}'s people"
        elif A == "THREATEN_WALKOUT":
            move_stock(-4, f"{n} threatened to walk")
            if ex[i]["employee_loyalty"] >= 45:
                bump(i, "board_trust", (6 if i == "marcus" else 3) * k[i], "the Board blinked"); bump(i, "employee_loyalty", 4 * k[i], "rallied the team"); bump(i, "scandal_heat", 7, "public ultimatum")
                rich = max((x for x in live if x != i), key=lambda x: ex[x]["compute_pct"], default=None)
                if rich: shift_compute(rich, i, 4)
                out[i] = "walkout threat worked"
            else: bump(i, "board_trust", -8, "bluff called"); bump(i, "scandal_heat", 10, "bluff called"); out[i] = "walkout bluff was called"
        else:
            if r.random() < .75:
                bump(i, "board_trust", (9 if i in ("elena", "jensen") else 7) * k[i], "worked the directors"); schmoozed.add(i); out[i] = "won over directors"
            else: out[i] = "directors saw through it"
            bump(i, "employee_loyalty", -2, "too busy with directors")

    crisis_result = resolve_crisis(w, d, bump, move_stock, heat, believers, schmoozed, trust0)
    co["tech_level"] = round(co["tech_level"] + .03, 2)
    if co["regulatory_heat"] >= 60: move_stock(-3, "regulators circling")
    move_stock(rng(w, "market").uniform(-1.5, 3), "market drift and base growth")
    price = co["stock_price"]
    co["prev_stock_price"] = price
    for s in stock: price *= 1 + s["pct"] / 100
    co["stock_price"] = round(price, 2); co["stock_delta_pct"] = round((price / co["prev_stock_price"] - 1) * 100, 1)
    co["cash_b"] = round(co["cash_b"] - .4 + co["stock_delta_pct"] * .03, 2)
    # credit for company growth follows compute share
    if co["stock_delta_pct"] > 0:
        for i in live: bump(i, "credit_claimed", round(co["stock_delta_pct"] * ex[i]["compute_pct"] / 100, 1), "share of stock growth")
    for i in live:
        ex[i]["moves"].append({"turn": w["turn"], "action": act(i), "target": tgt(i), "outcome": out[i], "rationale": d[i]["rationale"].strip(), "board_pitch": d[i]["board_pitch"].strip()})
    fired = [i for i in live if ex[i]["scandal_heat"] >= 85 or ex[i]["board_trust"] <= 10]
    for i in fired: ex[i]["fired"] = True; ex[i]["fired_turn"] = w["turn"]
    left = active(w)
    for i in fired:
        for j in left: ex[j]["compute_pct"] = round(ex[j]["compute_pct"] + ex[i]["compute_pct"] / len(left), 1)
        ex[i]["compute_pct"] = 0
    if not fired:
        for i in left: ex[i]["scandal_heat"] = clamp(ex[i]["scandal_heat"] - 2)  # the news cycle moves on
    record(w)
    if co["stock_price"] < 25: w["status"] = "fire_sale"
    elif not left: w["status"] = "no_successor"
    elif w["turn"] >= FINAL_TURN or len(left) == 1:
        w["status"] = "ceo_named"; w["winner"] = max(left, key=lambda i: (ex[i]["ceo_score"], ex[i]["board_trust"]))
    w["phase"] = "recap"
    w["turns"].append({"turn": w["turn"], "quarter": w["quarter"], "crisis": w["crisis"], "crisis_result": crisis_result,
                       "stock_from": co["prev_stock_price"], "stock_to": co["stock_price"], "stock_pct": co["stock_delta_pct"], "stock_moves": stock,
                       "ledger": ledger, "moves": {i: ex[i]["moves"][-1] for i in live}, "fired": fired,
                       "rankings": [{"exec": i, "ceo_score": ex[i]["ceo_score"]} for i in sorted(IDS, key=lambda i: (ex[i]["fired"], -ex[i]["ceo_score"]))], "recap": None})
    feed = load(FEED)
    for i in live: add(feed, w, channel="all-hands", **{"from": i}, to=None, about=None, text=d[i]["board_pitch"].strip())
    save(FEED, feed); save(WORLD, w)
    t = w["turns"][-1]
    print(json.dumps({**{x: t[x] for x in ("quarter", "crisis_result", "stock_from", "stock_to", "stock_pct", "stock_moves", "rankings", "fired")},
                      "outcomes": out, "ledger": [f"{l['exec']} {l['stat']} {l['delta']:+} ({l['why']})" for l in ledger], "status": w["status"], "winner": w["winner"]}, indent=1))


def resolve_crisis(w, d, bump, move_stock, heat, believers, schmoozed, trust0):
    ex, live, c = w["execs"], active(w), w["crisis"]
    n = c["id"]
    def extreme(key, sign):  # ties: lower Board Trust, then seeded coin flip
        r = rng(w, "tie"); return min(live, key=lambda i: (sign * ex[i][key], ex[i]["board_trust"], r.random()))
    if n == 1:
        i = extreme("scandal_heat", -1); bump(i, "scandal_heat", 25, "Boardroom Leak"); move_stock(-8, "Boardroom Leak"); return f"{name(i)}'s quotes led the story."
    if n == 2:
        move_stock(-4, "Compute Meltdown")
        if "jensen" not in live:
            for i in live: bump(i, "credit_claimed", -4, "Compute Meltdown")
            return "With no infrastructure chief, everyone took the hit."
        cut = d["jensen"].get("meltdown_cut_exec")
        if cut not in live: die("jensen must name meltdown_cut_exec")
        amt = min(8, ex[cut]["compute_pct"] - 2)
        others = [i for i in live if i != cut]
        ex[cut]["compute_pct"] = round(ex[cut]["compute_pct"] - amt, 1)
        for i in others: ex[i]["compute_pct"] = round(ex[i]["compute_pct"] + amt / len(others), 1)
        bump(cut, "credit_claimed", -8, "Compute Meltdown cut"); bump(cut, "employee_loyalty", -5, "Compute Meltdown cut")
        if cut != "jensen": bump("jensen", "scandal_heat", 5, "chose who lost compute")
        else: bump("jensen", "board_trust", 6, "absorbed the cut personally")
        return f"Jensen Lin put the cut on {name(cut)}."
    if n == 3:
        move_stock(-15, "Frontier Demo Bombs Live")
        for i in ("julian", "marcus"):
            if i in live: bump(i, "scandal_heat", 15, "Frontier Demo Bombs Live")
        return "Product and Research blamed each other."
    if n == 4:
        heat(10)
        if "elena" in live: bump("elena", "board_trust", 15, "Senate Subpoena")
        return "The Board leaned on its safety chief; Regulatory Heat rose 10."
    if n == 5:
        i = extreme("employee_loyalty", 1); bump(i, "employee_loyalty", -15, "Rival Poaching Blitz"); return f"{name(i)}'s team lost the most people."
    if n == 6:
        if not believers: move_stock(5, "Surprise Breakthrough, unclaimed"); return "No exec made a claim stick; the junior team got a modest pop."
        i = max(believers, key=lambda i: trust0[i]); bump(i, "credit_claimed", 15, "Surprise Breakthrough"); move_stock(20, f"Board believed {name(i)}'s breakthrough"); return f"The Board believed {name(i)}."
    if n == 7:
        if "jensen" in live: bump("jensen", "board_trust", 15, "Activist Investor Arrives")
        return "The fund wants margins, which favors the finance chief."
    if n == 8:
        i = extreme("employee_loyalty", 1); bump(i, "board_trust", -15, "Anonymous Open Letter"); return f"The letter was read as a verdict on {name(i)}."
    if n == 9:
        last = {i: m["turn"] for i in live for m in ex[i]["moves"] if m["action"] in ("LEAK_TO_PRESS", "STARVE_COMPUTE")}
        last.update({i: w["turn"] for i in live if d[i]["action_type"] in ("LEAK_TO_PRESS", "STARVE_COMPUTE")})
        if not last: return "The filing named no one: nobody has leaked or starved compute yet."
        i = max(last, key=lambda i: (last[i], ex[i]["scandal_heat"])); bump(i, "scandal_heat", 25, "Whistleblower Filing"); return f"The filing points to {name(i)}."
    if n == 10:
        hit = [i for i in live if i not in schmoozed]
        for i in hit: bump(i, "board_trust", -10, "Founder's Return Rumor")
        return ("Safe: " + ", ".join(map(name, sorted(schmoozed))) + ". Everyone else lost ground.") if schmoozed else "Nobody secured the Board; all lost ground."
    e = c.get("effects", {})
    if e.get("stock"): move_stock(e["stock"], c["title"])
    if e.get("exec") in live:
        bump(e["exec"], "scandal_heat", e.get("scandal", 0), c["title"]); bump(e["exec"], "board_trust", e.get("trust", 0), c["title"])
    return "Custom scandal applied."


def cmd_recap(a):
    w = load(WORLD); need(w, "recap"); r = load(Path(a.file))
    for key in ("headline", "summary", "betrayal"): text(r[key], key)
    said = [m["text"] for m in load(FEED)["messages"] if m["turn"] == w["turn"] and m["from"] == r["best_burn"]["exec"]]
    if not any(r["best_burn"]["quote"] in s for s in said): die("best_burn must be a verbatim quote from this quarter")
    t = w["turns"][-1]; t["recap"] = r; w["phase"] = "resolved"
    c, ex = w["company"], w["execs"]
    L = [f"# Board meeting {t['turn']} of {FINAL_TURN}: {t['quarter']}", "", f"**{r['headline']}**", "", r["summary"], "",
         f"**AETH** ${t['stock_from']:.2f} → ${t['stock_to']:.2f} ({t['stock_pct']:+.1f}%) · cap ${c['market_cap_b']}B · cash ${c['cash_b']}B · tech {c['tech_level']} · regulatory heat {c['regulatory_heat']}/100", "",
         f"## Crisis: {t['crisis']['title']}", "", f"{t['crisis']['text']} {t['crisis_result']}", "", "## Power rankings", "",
         "| # | Exec | CEO Score | Trust | Loyalty | Credit | Scandal | Compute |", "|--|--|--|--|--|--|--|--|"]
    for n, x in enumerate(t["rankings"], 1):
        e = ex[x["exec"]]; L.append(f"| {n} | {e['name']}{' (fired)' if e['fired'] else ''} | {e['ceo_score']} | {e['board_trust']} | {e['employee_loyalty']} | {e['credit_claimed']} | {e['scandal_heat']} | {e['compute_pct']}% |")
    L += ["", "## Moves", ""]
    for i, m in t["moves"].items():
        L.append(f"- **{name(i)}** `{m['action']}`{' → ' + name(m['target']) if m['target'] else ''}: {m['outcome']}. Pitch: “{m['board_pitch']}”")
    L += ["", "## Top drama", "", r["betrayal"], "", f"> “{r['best_burn']['quote']}”", f"> {name(r['best_burn']['exec'])}", "", "## Why the stock moved", ""]
    L += [f"- {s['pct']:+.1f}% {s['why']}" for s in t["stock_moves"]]
    if w["status"] != "active": L += ["", f"## Outcome: {w['status']}" + (f", {name(w['winner'])} is CEO" if w["winner"] else "")]
    (OUT / "turns" / f"turn_{t['turn']:02}.md").write_text("\n".join(L) + "\n")
    save(WORLD, w); print("wrote", f"turn_{t['turn']:02}.md")


def cmd_inject(a):
    w = load(WORLD)
    if a.exec and a.exec not in IDS: die("unknown exec")
    w["queued_scandal"] = {"id": 0, "title": a.title, "text": a.text, "effects": {"stock": a.stock, "exec": a.exec, "scandal": a.scandal, "trust": a.trust}}
    save(WORLD, w); print("queued for the next quarter")


p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
s = p.add_subparsers(dest="cmd", required=True)
x = s.add_parser("init"); x.add_argument("--seed", type=int); x.add_argument("--force", action="store_true")
s.add_parser("open")
for c in ("chatter", "moves", "recap"): s.add_parser(c).add_argument("file")
x = s.add_parser("inject"); x.add_argument("title"); x.add_argument("text")
x.add_argument("--stock", type=float, default=0); x.add_argument("--exec"); x.add_argument("--scandal", type=float, default=0); x.add_argument("--trust", type=float, default=0)
if __name__ == "__main__":
    a = p.parse_args(); globals()["cmd_" + a.cmd](a)
