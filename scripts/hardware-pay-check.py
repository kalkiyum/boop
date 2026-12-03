"""No-press checks: device digests/envelope hashes equal the host's; bad requests rejected.
Usage: npx tsx scripts/hardware-bundle-cases.ts ... > cases.json
       .venv/bin/python scripts/hardware-pay-check.py PORT cases.json"""
import json, sys, time, serial
cases = json.load(open(sys.argv[2]))
ok = True
with serial.Serial(sys.argv[1], 115200, timeout=0.2, exclusive=True) as d:
    time.sleep(4); d.reset_input_buffer(); d.write(b'cancel\n'); time.sleep(0.5); d.reset_input_buffer()
    for c in cases:
        if 'cmd' in c: d.write((c['cmd'] + '\n').encode())
        end = time.monotonic() + c.get('wait', 3); got = None
        while time.monotonic() < end:
            line = d.readline().decode('ascii', 'replace').strip()
            if line.startswith(('BOOP_PAYSIG', 'BOOP_BUNDLE_SIG')): print('UNEXPECTED SIGNATURE'); sys.exit(2)
            # PAY_DONE also follows every ended request; read it only as an answer to a repeat.
            if line.startswith('BOOP_PAY_DONE') and c['expect'].startswith('BOOP_PAY_DONE'): got = line; break
            if line.startswith(('BOOP_PAY_PENDING', 'BOOP_ERROR', 'BOOP_STATUS', 'BOOP_BUNDLE')): got = line; break
        good = got == c['expect']; ok &= good
        print(('PASS ' if good else 'FAIL ') + (c.get('cmd') or f"wait {c['wait']}s")[:44] + '... -> ' + str(got))
    d.write(b'cancel\n')
print('ALL PASS' if ok else 'FAILURES'); sys.exit(0 if ok else 1)
