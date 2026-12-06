"""A vetoing press must not refill the countdowns. Needs a person; cancels after 10 s without a veto.
Usage: hardware-veto-gate.py PORT BUNDLE.json NEXT_NONCE OWNER_HEX PAYEE_HEX AMOUNT"""
import json, os, sys, time, serial
port, bundle, nonce, owner, main, amount = sys.argv[1], json.load(open(sys.argv[2])), sys.argv[3], sys.argv[4], sys.argv[5], sys.argv[6]
expiry = min(int(time.time()) + 170, int(bundle['expiresAt']) - 60)
def lines(d, t):
    end = time.monotonic() + t
    while time.monotonic() < end:
        l = d.readline().decode('ascii', 'replace').strip()
        if l and not l.startswith('boop_alive'): print(l, flush=True); yield l
def countdowns(d):
    d.write(b'state\n')
    for l in lines(d, 3):
        if l.startswith('BOOP_STATE'): return int(l.split('countdowns=')[1].split()[0])
def say(x): print('# ' + x, flush=True)
with serial.Serial(port, 115200, timeout=0.2, exclusive=True) as d:
    time.sleep(6); d.reset_input_buffer()
    say(f'start countdowns={countdowns(d)}')
    say('waiting for an idle tap')
    for l in lines(d, 150):
        if l.startswith('button_pressed'): break
    else: sys.exit('no tap')
    time.sleep(2); first = countdowns(d); say(f'after idle tap countdowns={first}')
    d.write(f"pay {os.urandom(32).hex()} {bundle['epoch']} researcher {owner} {main} {main} {amount} {nonce} {expiry}\n".encode())
    digest = None; done = None; beat = 0; shown = 0
    end = time.monotonic() + 40
    while time.monotonic() < end and not done:
        for l in lines(d, 1):
            if l.startswith('BOOP_PAY_PENDING'): digest = l.split()[1]; shown = time.monotonic(); say(l.split()[-1])
            if l.startswith('BOOP_ERROR'): sys.exit(l)
            if l.startswith('BOOP_PAYSIG'): sys.exit('SIGNED: nobody vetoed')
            if l.startswith('BOOP_PAY_DONE'): done = l.split()[-1]; break
        # Never let the countdown run out: it would sign a real payment.
        if digest and not done and time.monotonic() - shown > 10: d.write(b'cancel\n'); time.sleep(1); sys.exit('nobody vetoed in 10 s; cancelled')
        if digest and not done and time.monotonic() - beat > 2: d.write(f'link {digest} {int(time.time())}\n'.encode()); beat = time.monotonic()
    # The vetoing press itself must also have been registered, or this proves nothing.
    late = any(l.startswith('button_pressed') for l in lines(d, 4)); say(f'vetoing press registered={late}')
    after = countdowns(d); say(f'{done}; countdowns after the veto={after}')
    say('waiting for a new idle tap')
    for l in lines(d, 150):
        if l.startswith('button_pressed'): break
    time.sleep(2); last = countdowns(d); say(f'after a new idle tap countdowns={last}')
ok = first == 3 and done == 'vetoed' and late and after == 0 and last == 3
print('PASS' if ok else 'FAIL'); sys.exit(0 if ok else 1)
