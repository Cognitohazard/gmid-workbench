#!/usr/bin/env python3
"""Compare the capacitance columns of the generated tables with an AC analysis.

The table generator adds up each total capacitance from the operating-point outputs of BSIM4
(``CAPACITANCES`` in tools/gmid_decks.py). An AC analysis gives the same totals another way: it
drives one terminal of the device and reads the current into each terminal. This script does
both at a few bias points for every device of the generator's matrix, at its shortest and its
longest length, with and without body bias, and prints the largest difference of each column
as a part of cgg.

    PDK_ROOT=/path/to/pdks python3 tools/verify/cap_ac.py [--ngspice PATH] [DEVICE ...]

DEVICE is a part of a device name; without one, every device runs. The exit code is 1 where a
gate column differs by more than GATE_TOL, or a drain or source column by more than END_TOL.
The drain and the source differ a little more, because the AC current also passes through the
resistance of the body.
"""
from __future__ import annotations

import argparse
import math
import os
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from gen_gmid import MATRIX, simulator  # noqa: E402
from gmid_decks import CAP_PARAMS, CAPACITANCES, capacitances, diffusion, op_vectors  # noqa: E402

FREQ = 1e6
# Gate and drain voltages, as parts of the supply: off, near threshold and full drive, in
# triode and in saturation.
GATES = (0, 0.3, 0.45, 0.7, 1)
DRAINS = (0.02, 0.1, 0.5, 1)
VSB = (0.0, 0.9)
# Each column as (terminal whose current is read, terminal that is driven).
MATRIX_ENTRY = {"cgg": "gg", "cgs": "gs", "cgd": "gd", "cdd": "dd", "css": "ss"}
GATE_TOL, END_TOL = 1e-4, 1e-3


def deck(pdk, subckt, dev_type, vdd, corner, L_um, W_um, vsb):
    """One deck that prints, at each bias point, the operating-point outputs and the capacitance
    that the AC current of each driven terminal gives."""
    s = 1 if dev_type == "n" else -1
    u = "u" if pdk.si_units else ""
    outputs = op_vectors(pdk, subckt, CAP_PARAMS)
    lines = [
        f"* {subckt} L={L_um}u: operating-point capacitances against AC",
        *(f".param {p}" for p in pdk.pre_params),
        *pdk.corner_lines(corner),
        ".temp 27",
        f"XM1 d g s b {subckt} L={L_um}{u} W={W_um}{u} nf=1 {diffusion(pdk, W_um, 1)}",
        "vg g 0 dc 0 ac 0", "vd d 0 dc 0 ac 0", "vs s 0 dc 0 ac 0", f"vb b 0 dc {-s * vsb}",
        ".control",
    ]
    for g in GATES:
        for d in DRAINS:
            lines += [f"alter vg dc={s * g * vdd}", f"alter vd dc={s * d * vdd}", "op",
                      f"echo OP {g} {d} " + " ".join(f"$&{v}" for v in outputs)]
            for t in "gds":
                lines += [f"alter v{t} ac=1", f"ac lin 1 {FREQ} {FREQ}",
                          *(f"let c{i} = -imag(i(v{i}))/{2 * math.pi * FREQ}" for i in "gds"),
                          f"echo AC {t} $&cg $&cd $&cs", f"alter v{t} ac=0"]
            lines.append("destroy all")
    return "\n".join([*lines, "quit", ".endc", ".end"]) + "\n"


def compare(job, ngspice):
    """The largest difference of each column over one deck's bias points, as a part of cgg."""
    pdk, subckt, *_ = job
    with tempfile.TemporaryDirectory(prefix="cap_ac_") as cwd:
        for name, text in ((".spiceinit", "set ngbehavior=hsa\n"), ("d.cir", deck(*job))):
            with open(os.path.join(cwd, name), "w") as f:
                f.write(text)
        out = subprocess.run([ngspice, "-b", "d.cir"], cwd=cwd, capture_output=True, text=True,
                             timeout=600)
    points = []
    for words in (line.split() for line in out.stdout.splitlines()):
        if words[:1] == ["OP"]:
            totals = capacitances([float(x) for x in words[3:]])
            points.append(({}, dict(zip(CAPACITANCES, totals, strict=True))))
        elif words[:1] == ["AC"]:
            for i, c in zip("gds", words[2:], strict=True):
                points[-1][0][i + words[1]] = float(c)
    if len(points) != len(GATES) * len(DRAINS):
        raise RuntimeError(f"{subckt}: {len(points)} bias points came back\n{out.stderr[-600:]}")
    return {col: max(abs(op[col] - ac[entry]) / ac["gg"] for ac, op in points)
            for col, entry in MATRIX_ENTRY.items()}


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("device", nargs="*")
    ap.add_argument("--ngspice", default=os.environ.get("NGSPICE", "ngspice"))
    args = ap.parse_args()
    print(f"{simulator(args.ngspice)}: largest |operating point - AC| / cgg")
    jobs = [(spec["pdk"], subckt, t, vdd, spec["corners"][0], L, spec["W_um"], vsb)
            for spec in MATRIX.values() for subckt, t, vdd, lengths in spec["devices"]
            if not args.device or any(d in subckt for d in args.device)
            for L in (lengths[0], lengths[-1]) for vsb in VSB]
    failed = False
    with ThreadPoolExecutor(os.cpu_count()) as pool:
        for job, worst in zip(jobs, pool.map(lambda j: compare(j, args.ngspice), jobs), strict=True):
            bad = [c for c, w in worst.items() if w > (GATE_TOL if c[1] == "g" else END_TOL)]
            failed |= bool(bad)
            print(f"[{'FAIL' if bad else 'ok '}] {job[1]:30s} L={job[5]:<5g} vsb={job[7]:<4g}"
                  + "".join(f" {c} {w:.1e}" for c, w in worst.items()))
    sys.exit(failed)


if __name__ == "__main__":
    main()
