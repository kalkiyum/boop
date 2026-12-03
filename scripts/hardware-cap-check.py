"""On-device caps and reboot recovery with real spend already recorded. Never approves anything:
a signature is a failure. Usage: hardware-cap-check.py PORT BUNDLE.json NEXT_NONCE OWNER_HEX PAYEE_HEX"""
import json, os, sys, time, serial
port, bundle, nonce = sys.argv[1], json.load(open(sys.argv[2])), int(sys.argv[3])
epoch, expiry = bundle['epoch'], int(bundle['expiresAt']) - 60
owner, main = sys.argv[4], sys.argv[5]  # account hex
ok = True
def read(d, starts, t):
    end = time.monotonic() + t
    while time.monotonic() < end:
        l = d.readline().decode('ascii', 'replace').strip()
        if l.startswith('BOOP_PAYSIG'): print('UNEXPECTED SIGNATURE', l); sys.exit(2)
        if l.startswith(starts): return l
def check(name, got, want):
    global ok
    good = bool(got) and got.startswith(want); ok &= good
    print(('PASS ' if good else 'FAIL ') + name + ' -> ' + str(got))
pay = lambda i, agent, amount: f'pay {i} {epoch} {agent} {owner} {main} {main} {amount} {nonce} {expiry}\n'.encode()
new = lambda: os.urandom(32).hex()
def state(d):
    d.write(b'state\n'); l = read(d, 'BOOP_STATE', 3); out = [l]
    end = time.monotonic() + 1
    while time.monotonic() < end:
        x = d.readline().decode('ascii', 'replace').strip()
        if x.startswith('BOOP_AGENT'): out.append(x)
    return out
def reset(d):
    d.setDTR(False); d.setRTS(True); time.sleep(.1); d.setRTS(False); time.sleep(8); d.reset_input_buffer()
with serial.Serial(port, 115200, timeout=0.2, exclusive=True) as d:
    time.sleep(4); d.reset_input_buffer()
    before = state(d); print('\n'.join(map(str, before)))
    d.write(pay(new(), 'researcher', 100001)); check('researcher over its daily cap (0.5 spent of 0.6)', read(d, ('BOOP_ERROR', 'BOOP_PAY_PENDING'), 3), 'BOOP_ERROR agent_budget')
    d.write(pay(new(), 'sim-shopper', 300001)); check('sim-shopper within its own caps, over the fleet budget (0.5 spent of 0.8)', read(d, ('BOOP_ERROR', 'BOOP_PAY_PENDING'), 3), 'BOOP_ERROR total_budget')
    one = new()
    d.write(pay(one, 'researcher', 100000)); got = read(d, ('BOOP_ERROR', 'BOOP_PAY_PENDING'), 3); check('exactly the remaining daily cap is allowed to wait', got, 'BOOP_PAY_PENDING')
    digest = got.split()[1]
    reset(d)
    d.write(pay(one, 'researcher', 100000)); check('request pending at a reset is aborted, not resumed', read(d, ('BOOP_ERROR', 'BOOP_PAY_PENDING', 'BOOP_PAY_DONE'), 3), f'BOOP_PAY_DONE {digest} aborted')
    after = state(d); print('\n'.join(map(str, after)))
    pick = lambda l: [x for x in (l or '').split() if x.startswith(('epoch=', 'spent=', 'budget=', 'nonce='))]
    check('spend, budget and nonce survive the reset', str(pick(after[0])), str(pick(before[0])))
    d.write(b'cancel\n')
print('ALL PASS' if ok else 'FAILURES'); sys.exit(0 if ok else 1)
