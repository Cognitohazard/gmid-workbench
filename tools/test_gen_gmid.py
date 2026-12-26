#!/usr/bin/env python3
"""Self-test for gen_gmid's assembly and sanity gate (no numpy/ngspice).

Run:  python3 tools/test_gen_gmid.py

Feeds _qa crafted mostab CSVs and asserts its (faults, warns) verdict: a clean table
passes; a missing column, non-finite value, a column that is 0 everywhere, incomplete
grid, a length or body bias of the matrix missing, dead device, a wrong-signed sweep
axis (the polarity mix-up the gate exists to catch), or a noise PSD of the wrong sign
each fault; a gm/Id peak or a noise factor outside its sane window only warns, and so
does a check that ran on a default or did not run. Guards that a hard fault is reported
as one, so gen_gmid's exit code reflects it. Also checks the drain-voltage axis (dense
near zero, coarse above, a full grid when non-uniform), the merge of the two DC sweeps
with the noise, that a table with a failed run says so in its header, and that the
generator refuses another simulator version, a run where a part of a capacitance was not
computed, and a flicker slope that is not one number. A length added to a finished table
gives the file of a full run, or leaves the file alone. A table file always holds the
numbers of the CSV beside it.
"""
from __future__ import annotations

import contextlib
import io
import itertools
import math
import os
import re
import sys
import tempfile
from types import SimpleNamespace

import gen_gmid
from gmid_decks import _g, drain_voltages, sweep_values
from mostab_io import write_mostab

HEAD = ["l", "vds", "vsb", "vgs", "id", "gm", "gds", "sth", "sfl"]

# A clean NMOS block: one L, vsb=0, a 2x2 VGS x VDS grid, gm/Id peak = 20 (in window),
# noise factor sth/(4kT gm) about 1.1 at full drive (in window).
CLEAN = [
    (1e-7, 0.5, 0.0, 0.4, 1.0e-6, 2.0e-5, 1e-7, 1e-24, 1e-18),
    (1e-7, 1.0, 0.0, 0.4, 1.1e-6, 2.2e-5, 1e-7, 1e-24, 1e-18),
    (1e-7, 0.5, 0.0, 0.8, 5.0e-6, 5.0e-5, 1e-7, 1e-24, 1e-18),
    (1e-7, 1.0, 0.0, 0.8, 5.5e-6, 5.5e-5, 1e-7, 1e-24, 1e-18),
]


def _write(path, rows, head=HEAD, meta=None):
    # Format via _g exactly as gen_gmid does, so e.g. vsb=0.0 becomes the "0" that
    # _qa keys its vsb=0 block on. The temperature is stated, as the generator states it.
    write_mostab(path, head, [[_g(c) for c in r] for r in rows],
                 meta if meta is not None else {"device": "t", "temp": 27.0})


def _with(row, **cols):
    """``row`` with the named columns replaced."""
    r = list(row)
    for name, value in cols.items():
        r[HEAD.index(name)] = value
    return tuple(r)


def qa(p, rows, head=HEAD, dev="n", meta=None, **kw):
    """Write ``rows`` under ``head`` to ``p`` and run the sanity gate on it as device ``dev``:
    its (faults, warns). Keyword arguments go to the gate."""
    _write(p, rows, head, meta)
    return gen_gmid._qa(p, dev, **kw)


def check_qa(p) -> None:
    # Clean NMOS: no faults, no warnings.
    faults, warns = qa(p, CLEAN)
    assert not faults and not warns, (faults, warns)

    # Same table read as PMOS: a positive vgs axis is a polarity mix-up -> fault.
    faults, warns = gen_gmid._qa(p, "p")
    assert any("PMOS" in m for m in faults), (faults, warns)

    # A missing required column -> fault.
    faults, warns = qa(p, [r[:6] for r in CLEAN], HEAD[:6])
    assert any("GDS" in m for m in faults), (faults, warns)

    # A non-finite value -> fault.
    faults, warns = qa(p, [_with(CLEAN[0], id=float("nan")), *CLEAN[1:]])
    assert any("non-finite" in m for m in faults), (faults, warns)

    # An incomplete VGS x VDS grid (3 of 4 points) -> fault.
    faults, warns = qa(p, CLEAN[:3])
    assert any("incomplete" in m for m in faults), (faults, warns)

    # A duplicated point masking a missing one keeps the row count (2x2 = 4 rows)
    # but is still a hole in the grid -> fault. A row-count-only check blesses this.
    faults, warns = qa(p, [CLEAN[0], CLEAN[0], CLEAN[1], CLEAN[2]])
    assert any("duplicate" in m for m in faults), (faults, warns)

    # A dead device (id ~ 0 at full drive) -> fault.
    faults, warns = qa(p, [_with(r, id=1e-12, gm=2e-11, gds=1e-13, sth=1e-35, sfl=1e-35) for r in CLEAN])
    assert any("dead" in m for m in faults), (faults, warns)

    # A gm/Id peak outside [5,60] is a soft warning, not a fault.
    faults, warns = qa(p, [_with(r, gm=r[HEAD.index("id")] * 100, sth=1e-23) for r in CLEAN])
    assert not faults and any("gm/Id" in m for m in warns), (faults, warns)


def check_noise(p) -> None:
    # The noise columns are required unless the device omits one on purpose.
    faults, warns = qa(p, [r[:8] for r in CLEAN], HEAD[:8])
    assert any("SFL" in m for m in faults), (faults, warns)
    faults, warns = qa(p, [(*r[:7], r[8]) for r in CLEAN], [*HEAD[:7], "sfl"])
    assert any("STH" in m for m in faults), (faults, warns)
    faults, warns = gen_gmid._qa(p, "n", noise=("sfl",))   # sth omitted on purpose
    assert not faults and not warns, (faults, warns)

    # Thermal noise is present at every bias, so a zero sth is a fault.
    faults, warns = qa(p, [_with(CLEAN[0], sth=0.0), *CLEAN[1:]])
    assert any("STH" in m and "non-positive" in m for m in faults), (faults, warns)

    # A negative flicker PSD -> fault.
    faults, warns = qa(p, [_with(CLEAN[0], sfl=-1e-18), *CLEAN[1:]])
    assert any("SFL" in m and "negative" in m for m in faults), (faults, warns)

    # Flicker noise is 0 exactly where no current flows (vds = 0) ...
    zero_vds = [(1e-7, 0.0, 0.0, vg, 0.0, 0.0, 1e-6, 1e-25, 0.0) for vg in (0.4, 0.8)]
    faults, warns = qa(p, [*zero_vds, *CLEAN])
    assert not faults and not warns, (faults, warns)
    # ... and nowhere else: a zero sfl at a point carrying current is a fault.
    faults, warns = qa(p, [_with(CLEAN[0], sfl=0.0), *CLEAN[1:]])
    assert any("carry drain current" in m for m in faults), (faults, warns)

    # A density written where the PSD belongs (sth = sqrt of the PSD, about 1e-12) puts
    # the noise factor near 1e12: a soft warning, not a fault.
    faults, warns = qa(p, [_with(r, sth=1e-12) for r in CLEAN])
    assert not faults and any("noise factor" in m for m in warns), (faults, warns)


def check_defaults_and_matrix(p) -> None:
    # A table with no # temp: line is read at 27 C, and the warning says so.
    faults, warns = qa(p, CLEAN, meta={"device": "t"})
    assert not faults and warns == ["no # temp: line — read at 27 C for the noise factor"], warns

    # A column that is 0 at every point is a parameter the model did not provide -> fault.
    head = [*HEAD, "cgg"]
    faults, warns = qa(p, [(*r, 0.0) for r in CLEAN], head)
    assert any(m.startswith("CGG is 0 at every point") for m in faults), (faults, warns)
    faults, warns = qa(p, [(*r, 1e-15) for r in CLEAN], head)
    assert not faults, faults

    # With no vsb = 0 rows the full-drive checks do not run, and the warning says so.
    faults, warns = qa(p, [_with(r, vsb=0.3) for r in CLEAN])
    assert not faults and any("full-drive checks" in m for m in warns), (faults, warns)

    # Every (L, vsb) pair of the matrix is a block: a length with no rows at all, or a body
    # bias missing beside its siblings, is a fault; the full matrix passes.
    two = [*CLEAN, *(_with(r, vsb=0.3) for r in CLEAN)]
    faults, warns = qa(p, two, lengths=[0.1], vsbs=[0.0, 0.3])
    assert not faults, faults
    faults, warns = qa(p, two, lengths=[0.1, 0.5], vsbs=[0.0, 0.3])
    assert faults == ["L=5e-07: no rows — the length is missing from the table"], faults
    faults, warns = qa(p, CLEAN, lengths=[0.1], vsbs=[0.0, 0.3])
    assert faults == ["L=1e-07: no rows at vsb=0.3"], faults

    # The noise factor is read as the workbench reads gamma: against gm + gmb where the table
    # carries gmb. A gmb of 99 gm brings a factor of about 1.1 down to about 0.011 (inside the
    # window); against gm alone it would stay 1.1. At 9999 gm it leaves the window, named so.
    head = [*HEAD, "gmbs"]
    faults, warns = qa(p, [(*r, 99 * r[HEAD.index("gm")]) for r in CLEAN], head)
    assert not faults and not warns, (faults, warns)
    faults, warns = qa(p, [(*r, 9999 * r[HEAD.index("gm")]) for r in CLEAN], head)
    assert any(m.startswith("noise factor sth/(4kT (gm + gmb))") for m in warns), warns
    faults, warns = qa(p, [_with(r, sth=1e-12) for r in CLEAN])
    assert any(m.startswith("noise factor sth/(4kT gm) ") for m in warns), warns


@contextlib.contextmanager
def fake_process(devices, run, sim="ngspice-0", pack=None):
    """The process ``fake`` with one condition and these devices. ``run`` stands in for ngspice, and
    ``pack`` for the command that makes a table file. Without it, that command is not there."""
    gen_gmid.MATRIX["fake"] = {
        "pdk": SimpleNamespace(name="fake", drain_um=0.3), "W_um": 1.0, "corners": ["tt"],
        "temps": [27.0], "vsb": [0.0, 0.3], "vds_step": lambda vdd: 0.5, "devices": devices,
    }
    real = gen_gmid._run_one, gen_gmid.simulator, gen_gmid.packer
    gen_gmid._run_one, gen_gmid.simulator = run, lambda ngspice: sim
    gen_gmid.packer = lambda: (pack, None if pack else "a test has no Node")
    try:
        yield
    finally:
        gen_gmid._run_one, gen_gmid.simulator, gen_gmid.packer = real
        del gen_gmid.MATRIX["fake"]


def generate(tmp, *args, said=False):
    """Run the generator on ``fake`` and return its exit code, and with ``said`` its messages. A full
    run stores only the listed lengths."""
    if "--add-length" not in args:
        args = (*args, "--length-step", "9")
    return run_main("fake", "--out", tmp, *args, said=said)


def run_main(*args, said=False):
    out, code = io.StringIO(), 0
    with contextlib.redirect_stdout(out if said else sys.stdout):
        try:
            gen_gmid.main(list(args))
        except SystemExit as e:
            code = e.code
    return (code, out.getvalue()) if said else code


def points(L_um, vsb, scale=1.0, slope=0.9, **_):
    """A run of 2x2 points that depends on the length. The last value is the flicker PSD at
    10 Hz."""
    n = len(gen_gmid.POINT)
    return [(vg, vd, [i := scale * 1e-5 * vg * (1 + vd) * (1 + vsb) / L_um] * (n - 1) + [i / 10**slope])
            for vd in (0.5, 1.0) for vg in (0.4, 0.8)]


def check_failed_run(tmp) -> None:
    # A run that fails is reported, the table is still written with what did run, its header
    # says which runs are missing, and the exit code is 1.
    def run(L_um, vsb, **_):
        if (L_um, vsb) == (0.2, 0.3):
            raise RuntimeError("simulated failure")
        return points(L_um, vsb)

    with fake_process([("dev", "n", 1.0, [0.1, 0.2]), ("nfet_03v3", "n", 1.0, [0.1])], run):
        assert generate(tmp) == 1, "a failed run left the exit code at 0"
    with open(os.path.join(tmp, "fake", "dev__tt__27C.mostab.csv")) as f:
        header = [ln for ln in f.read().splitlines() if ln.startswith("#")]
    assert ("# note: incomplete: 1 run(s) failed and are missing from this table "
            "(L=0.2u vsb=0.3)") in header, header
    # The header also states the simulator that ran, the drawn drain, the finger and the slope.
    for line in ("# simulator: ngspice-0", "# drain_length: 3e-07", "# finger_width: 1e-06",
                 "# EF: 0.9"):
        assert line in header, (line, header)
    # The smallest width is written for a device whose process rule is listed, and for no other.
    assert not any(ln.startswith("# min_width:") for ln in header), header
    with open(os.path.join(tmp, "fake", "nfet_03v3__tt__27C.mostab.csv")) as f:
        assert "# min_width: 2.2e-07" in f.read().splitlines()
    listed = {d for spec in gen_gmid.MATRIX.values() for d, *_ in spec["devices"]}
    assert set(gen_gmid.MIN_WIDTH_UM) == listed, listed ^ set(gen_gmid.MIN_WIDTH_UM)


def check_add_length(tmp) -> None:
    # A length that joins a finished table gives the file of a full run with that length, to the
    # byte. A line that the user added to the header stays.
    path = os.path.join(tmp, "fake", "dev__tt__27C.mostab.csv")
    add = ("--only", "dev__", "--add-length", "0.15")

    def dev(*lengths, run=points, **kw):
        return fake_process([("dev", "n", 1.0, list(lengths))], run, **kw)

    def read():
        with open(path, newline="") as f:
            return f.read()

    def write(text):
        with open(path, "w", newline="") as f:
            f.write(text)

    with dev(0.1, 0.15, 0.2, 0.3):
        assert generate(tmp) == 0
    full = read()
    with dev(0.1, 0.2, 0.3):
        assert generate(tmp) == 0
        own = read().replace("# temp: 27.0\n", "# temp: 27.0\n# AVT: 5e-9\n")
        write(own)
        assert generate(tmp, *add) == 0
        assert read() == full.replace("# temp: 27.0\n", "# temp: 27.0\n# AVT: 5e-9\n")
        assert generate(tmp, *add) == 0, "a length that the table stores is no failure"
        assert read().count("1.5e-07") == full.count("1.5e-07"), "the length was stored twice"

    # The file stays as it was, and the exit code is 1, where the length does not belong to it.
    def changed(at, **change):
        """A run in which the length ``at`` comes out different."""
        return lambda L_um, vsb, **_: points(L_um, vsb, **(change if L_um == at else {}))

    def failing(L_um, vsb, **_):
        if (L_um, vsb) == (0.15, 0.3):
            raise RuntimeError("simulated failure")
        return points(L_um, vsb)

    def hole(L_um, vsb, **_):
        return points(L_um, vsb)[:3 if L_um == 0.15 else 4]

    def refused(why, said, text=own, **kw):
        write(text)
        with dev(0.1, 0.2, 0.3, **kw):
            code, out = generate(tmp, *add, said=True)
        assert code == 1 and said in out, (why, code, out)
        assert read() == text, why
        assert not os.path.exists(f"{path}.part"), "a half-written table was left behind"

    refused("simulator", "simulator is ngspice-0", sim="ngspice-1")
    refused("models of the length below", "other model files", run=changed(0.1, scale=1.0001))
    refused("models of the length above", "other model files", run=changed(0.2, scale=1.0001))
    refused("grid", "other VGS or VDS points", run=lambda **kw: points(**kw)[:2])
    refused("failed run", "1 run(s) of the new length failed", run=failing)
    refused("slope of the new length", "flicker slope", run=changed(0.15, slope=1.1))
    refused("gate", "incomplete", run=hole)
    for key in gen_gmid.SETTINGS:
        refused(key, f"{key} is 7", re.sub(f"(?m)^# {key}: .*$", f"# {key}: 7", own))
    refused("columns", "columns", own.replace(",GM,", ",GX,"))
    refused("body bias", "VSB values", own + own.splitlines(True)[-1].replace(",0.3,", ",0.6,"))
    refused("incomplete", "failed", own.replace("# AVT", "# note: incomplete: 1 run(s) failed\n# AVT"))
    refused("cut row", "is not added", own[:-40])

    # A second run on the same table stops, and leaves the first one's file.
    write(own)
    with open(f"{path}.part", "w"), dev(0.1, 0.2, 0.3):
        code, out = generate(tmp, *add, said=True)
    assert code == 1 and "another run" in out and read() == own, out
    os.remove(f"{path}.part")

    # A table that is refused does not stop the ones after it.
    devices = [(name, "n", 1.0, [0.1, 0.2]) for name in ("dev", "dev__b")]
    with fake_process(devices, points):
        assert generate(tmp) == 0
        write("# only a header\n")
        assert generate(tmp, *add) == 1
        with open(os.path.join(tmp, "fake", "dev__b__tt__27C.mostab.csv")) as f:
            assert "1.5e-07" in f.read(), "the table after a refused one did not get the length"

    # A device that the process does not have is an error, and so is a length for every device.
    with dev(0.1):
        assert generate(tmp, "--only", "other__", "--add-length", "0.15") not in (0, None)
        assert generate(tmp, "--add-length", "0.15") == 2
        assert generate(tmp, "--only", "dev__", "--add-length", "inf") == 2


def check_pack(tmp) -> None:
    # Each finished CSV gets its table file. The stand-in for the command copies the CSV into it.
    path = os.path.join(tmp, "fake", "dev__tt__27C.mostab.csv")
    made = os.path.join(tmp, "fake", "dev__tt__27C.gmid")
    copy = "import sys; p = sys.argv[1]; open(p[:-11] + '.gmid', 'w').write(open(p).read())"
    works = [sys.executable, "-c", copy]
    fails = [sys.executable, "-c", "raise SystemExit('the disk is full')"]
    add = ("--only", "dev__", "--add-length", "0.15")

    def dev(pack=works, run=points):
        return fake_process([("dev", "n", 1.0, [0.1, 0.2])], run, pack=pack)

    def same():
        with open(path) as a, open(made) as b:
            return a.read() == b.read()

    with dev():
        assert generate(tmp) == 0 and same()
        assert generate(tmp, *add) == 0 and same(), "the table file is without the added length"

    # A table file never stays beside a CSV with other numbers.
    for why, said, pack, run in (
            ("the command fails", "no table file: the disk is full", fails, points),
            ("the command is not there", "a test has no Node", None, points),
            ("the table fails the gate", "incomplete", works, lambda **kw: points(**kw)[:3])):
        with dev():
            assert generate(tmp) == 0 and same()
        with dev(pack, run):
            code, out = generate(tmp, said=True)
        assert said in out and code == (0 if pack is None else 1), (why, code, out)
        assert os.path.exists(path) and not os.path.exists(made), why
    with dev():
        assert generate(tmp) == 0
    with dev(fails):
        code, out = generate(tmp, *add, said=True)
        assert code == 1 and "no table file" in out, out

    # A CSV goes only where its table file is made.
    with dev(fails):
        assert generate(tmp, "--drop-csv") == 1 and os.path.exists(path)
    with dev(None):
        assert generate(tmp, "--drop-csv") == 2 and os.path.exists(path)
    with dev():
        assert generate(tmp, *add, "--drop-csv") == 2 and os.path.exists(path)
        assert generate(tmp, "--drop-csv") == 0 and os.path.exists(made)
        assert not os.path.exists(path)


def check_fill(tmp) -> None:
    # Every listed length stays, no step is wider than asked, and each new length is a multiple
    # of 5 nm.
    lists = [L for spec in gen_gmid.MATRIX.values() for *_, L in spec["devices"]]
    for listed, step in itertools.product(lists, (1.05, 1.1, 1.2, 1.5)):
        out = gen_gmid.fill_lengths(listed, step)
        assert set(listed) <= set(out) and out == sorted(out), out
        assert max(b / a for a, b in itertools.pairwise(out)) <= step + 1e-6, (step, out)
        assert all(round(x / 0.005, 6).is_integer() for x in out), out
    assert gen_gmid.fill_lengths([0.5, 0.7, 1.0], 1.1) == [
        0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95, 1.0]
    # Where the ratio asks for less than 5 nm, the step is 5 nm.
    assert gen_gmid.fill_lengths([0.03, 0.042], 1.1) == [0.03, 0.035, 0.04, 0.042]
    # The help text says that a step of 2 stores only the listed lengths.
    assert all(gen_gmid.fill_lengths(listed, 2) == listed for listed in lists)

    def stored(*args):
        """The lengths that a full run of a device with two listed lengths simulates."""
        ran = set()

        def run(**kw):
            ran.add(kw["L_um"])
            return points(**kw)

        with fake_process([("dev", "n", 1.0, [1.0, 2.0])], run):
            assert run_main("fake", "--out", tmp, *args) == 0
        return sorted(ran)

    # A full run fills the steps to 1.1 on its own, and the option sets another step.
    assert stored() == [1.0, 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 2.0]
    assert stored("--length-step", "1.2") == [1.0, 1.2, 1.4, 1.6, 1.9, 2.0]
    assert stored("--length-step", "2") == [1.0, 2.0]
    assert run_main("sky130", "--length-step", "1") == 2


def check_slope() -> None:
    def point(sfl, at_slope):
        v = [1.0] * len(gen_gmid.POINT)
        v[gen_gmid.POINT.index("sfl")], v[gen_gmid.POINT.index("sfl_slope")] = sfl, at_slope
        return v

    # One slope at every point that has flicker noise; a point without it says nothing.
    flat = [point(1e-18, 1e-18 / 10**0.84), point(3e-20, 3e-20 / 10**0.84), point(0.0, 0.0)]
    assert gen_gmid.flicker_slope(flat) == (0.84, None)
    # A PSD without a drain current is the rounding of a zero, and its slope says nothing.
    rounding = point(3.6e-162, 6.1e-163)
    rounding[gen_gmid.POINT.index("id")] = 0.0
    assert gen_gmid.flicker_slope([*flat, rounding]) == (0.84, None)
    # A slope that moves with bias, or no flicker noise at all, is a fault and gives no number.
    ef, fault = gen_gmid.flicker_slope([*flat, point(1e-18, 1e-19)])
    assert ef is None and "from 0.84 to 1" in fault, fault
    ef, fault = gen_gmid.flicker_slope([point(0.0, 0.0)])
    assert ef is None and "not known" in fault, fault


def check_simulator(tmp) -> None:
    # The version that ran is recorded, and any other version stops the generator.
    for said, want in (("ngspice-47", "ngspice-47"), ("ngspice-42", None), ("spice3f5", None)):
        fake = os.path.join(tmp, "ngspice")
        with open(fake, "w") as f:
            f.write(f"#!/bin/sh\necho '** {said} : Circuit level simulation program'\n")
        os.chmod(fake, 0o755)
        try:
            got = gen_gmid.simulator(fake)
        except SystemExit as e:
            got = None
            assert "ngspice-47" in str(e.code), e.code
        assert got == want, (said, got)


def check_capacitance(tmp) -> None:
    # One run's two files become table values, with each capacitance added up. An output that is
    # 0 at every point was not computed: the run is an error, because the sum would hide it.
    n_dc, caps = len(gen_gmid.SAVE_PARAMS), gen_gmid.CAP_PARAMS

    def run_with(junction):
        def fake_ngspice(cmd, cwd, **_):
            # wrdata writes the gate voltage before each value.
            points = [1.0, 1.0, 0.1] + [junction if p == "capbd" else 1.0 for p in caps]
            for name, row in (("d.csv", lambda vg: [vg, 0.0] + [vg, 1.0] * n_dc),
                              ("n.txt", lambda vg: [vg, 0.0] + points)):
                with open(os.path.join(cwd, name), "w") as f:
                    f.writelines(" ".join(map(str, row(vg))) + "\n" for vg in (0.0, 0.5))
            return SimpleNamespace(stderr="")

        real = gen_gmid.subprocess.run, gen_gmid.build_deck
        gen_gmid.subprocess.run, gen_gmid.build_deck = fake_ngspice, lambda *a, **k: ""
        try:
            return gen_gmid._run_one(None, "dev", "n", 1.0, "tt", 27.0, 0.1, 1.0, 0.0, 0.5, tmp, "x")
        finally:
            gen_gmid.subprocess.run, gen_gmid.build_deck = real

    for _, _, values in run_with(3.0):
        got = dict(zip(gen_gmid.POINT, values, strict=True))
        assert (got["cgg"], got["cgd"], got["cdd"], got["cjd"]) == (4.0, 0.0, 5.0, 3.0), got
    try:
        run_with(0.0)
    except RuntimeError as e:
        assert "capbd is 0 at every point" in str(e), e
    else:
        raise AssertionError("a run without the junction capacitance was accepted")


def check_axis(p) -> None:
    # The drain-voltage axis: 25 mV steps to 0.3 V, then the coarse step; the coarse
    # points are all on it, and no two values become the same table coordinate.
    fine = gen_gmid.VDS_FINE
    sky = [_g(v) for v in drain_voltages(1.8, 0.2, fine)]
    assert sky == ["0", "0.025", "0.05", "0.075", "0.1", "0.125", "0.15", "0.175", "0.2",
                   "0.225", "0.25", "0.275", "0.3", "0.4", "0.6", "0.8", "1", "1.2", "1.4",
                   "1.6", "1.8"], sky
    for vdd, step, n in ((1.8, 0.2, 21), (5.0, 0.2, 37), (3.3, 3.3 / 12, 24), (6.0, 0.5, 25)):
        axis = [_g(v) for v in drain_voltages(vdd, step, fine)]
        assert len(axis) == len(set(axis)) == n, (vdd, axis)
        assert {_g(v) for v in sweep_values(vdd, step)} <= set(axis), (vdd, axis)
    # sweep_values keeps an end point the step reaches within rounding (0.3 at 25 mV is
    # 12 steps) and stops short of one it overshoots (3.3 at 8 mV ends at 3.296).
    assert len(sweep_values(0.3, 0.025)) == 13 and _g(sweep_values(0.3, 0.025)[-1]) == "0.3"
    assert len(sweep_values(3.3, 0.008)) == 413 and _g(sweep_values(3.3, 0.008)[-1]) == "3.296"

    # A full grid on a non-uniform vds axis passes the grid check ...
    rows = [(1e-7, vd, 0.0, vg, 1e-6 * vd + vg * 1e-6, 2e-5 * vg, 1e-7, 1e-24, 1e-18)
            for vd in (0.025, 0.05, 0.3, 1.0) for vg in (0.4, 0.8)]
    faults, warns = qa(p, rows)
    assert not faults, (faults, warns)
    # ... and a missing dense point is a hole in it.
    faults, warns = qa(p, rows[1:])
    assert any("incomplete" in m for m in faults), (faults, warns)


def check_join() -> None:
    # Coarse sweep (vds 0, 0.2) then the fine one appended (vds 0, 0.1, 0.2): the shared
    # coordinates keep the coarse rows, even where the fine sweep's float differs in the
    # last bits; rows come out ordered by |vds| then |vgs|, each with its noise appended.
    coarse = [(vg, vd, [f"c{vg}/{vd}"]) for vd in (0.0, 0.2) for vg in (0.0, 0.5)]
    fine = [(vg, vd, [f"f{vg}/{vd}"]) for vd in (0.0, 0.1, 0.1 + 0.1000000000000001)
            for vg in (0.0, 0.5)]
    noise = {(_g(vg), _g(vd)): [1.0, 2.0] for vd in (0.0, 0.1, 0.2) for vg in (0.0, 0.5)}
    out = gen_gmid._join(coarse + fine, noise)
    assert [(_g(vg), _g(vd), p[0]) for vg, vd, p in out] == [
        ("0", "0", "c0.0/0.0"), ("0.5", "0", "c0.5/0.0"),
        ("0", "0.1", "f0.0/0.1"), ("0.5", "0.1", "f0.5/0.1"),
        ("0", "0.2", "c0.0/0.2"), ("0.5", "0.2", "c0.5/0.2"),
    ], out
    assert all(p[1:] == [1.0, 2.0] for _, _, p in out), out

    # A signed PMOS sweep orders by magnitude, as the sweep runs.
    pm = [(vg, vd, [0]) for vd in (0.0, -0.2) for vg in (0.0, -0.5)]
    out = gen_gmid._join(pm, {(_g(vg), _g(vd)): [1.0, 2.0] for vg, vd, _ in pm})
    assert [(vg, vd) for vg, vd, _ in out] == [(0.0, 0.0), (-0.5, 0.0), (0.0, -0.2), (-0.5, -0.2)]

    # Flicker noise at a point with exactly zero drain current may come back non-finite from
    # the simulator; it is written as 0 there and nowhere else (a non-finite value at a point
    # that carries current stays as it is, for the sanity gate to refuse).
    n_dc, n_point = len(gen_gmid.SAVE_PARAMS), len(gen_gmid.POINT)
    i_id, i_sfl = gen_gmid.POINT.index("id"), gen_gmid.POINT.index("sfl")
    params_at = lambda idv: [idv if i == i_id else 1.0 for i in range(n_dc)]  # noqa: E731
    no_flicker = [float("nan") if i == i_sfl else 1.0 for i in range(n_dc, n_point)]
    pts = [(0.0, 0.0, params_at(0.0)), (0.5, 0.0, params_at(3e-6))]
    nz = {("0", "0"): no_flicker, ("0.5", "0"): no_flicker}
    out = gen_gmid._join(pts, nz)
    assert out[0][2][i_sfl] == 0.0, out[0]
    assert math.isnan(out[1][2][i_sfl]), out[1]

    # A DC point without noise, or noise without a DC point, is an error, never a gap.
    for bad in ({k: v for k, v in noise.items() if k != ("0.5", "0.1")},
                {**noise, ("0.5", "0.3"): [1.0, 2.0]}):
        try:
            gen_gmid._join(coarse + fine, bad)
        except RuntimeError as e:
            assert "disagree" in str(e), e
        else:
            raise AssertionError("mismatched noise and DC grids were joined")


def main() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        p = os.path.join(tmp, "t.csv")
        check_qa(p)
        check_noise(p)
        check_defaults_and_matrix(p)
        check_axis(p)
        check_failed_run(tmp)
        check_add_length(tmp)
        check_pack(tmp)
        check_fill(tmp)
        check_simulator(tmp)
        check_capacitance(tmp)
    check_join()
    check_slope()
    print("OK — _qa faults on column/finite/zero column/grid/matrix/dead/polarity/noise sign; "
          "gm/Id and noise factor bands, a default temperature and skipped checks are soft "
          "warns; a failed run is stamped in the header; drain axis and sweep/noise join hold; "
          "one flicker slope, one simulator version and every part of a capacitance are required; "
          "a length joins a finished table or leaves it alone; a table file holds the numbers "
          "of its CSV")


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("run this self-test without -O; it relies on assert")
    main()
