#!/usr/bin/env python3
"""gen_gmid — standalone gm/ID dataset generator (plain ngspice; no MCP, no agent).

This is the reproducible recipe behind the shipped tables. For every
``(device, corner, temp, L, vsb)`` in the matrix below it:
  1. builds a self-running ngspice deck (``gmid_decks.build_deck(..., wrdata_to=)``)
     that sweeps the DC grid twice — the full drain-voltage range at the PDK's step,
     then 0..0.3 V at 25 mV — and runs a noise analysis at every grid point, which also
     gives the capacitances there,
  2. runs it under ``ngspice -b`` (a project ``.spiceinit`` sets ``ngbehavior=hsa``
     so the PDKs' sectioned ``.lib`` parse correctly),
  3. parses the headerless ``wrdata`` egress positionally, merges the two sweeps into
     one drain-voltage axis, adds up the total capacitance at each terminal
     (``gmid_decks.CAPACITANCES``), and joins each point's noise and capacitances to it by
     its (vgs, vds),
  4. assembles one ``mostab`` table per device with Apache-2.0 attribution, the slope of
     its flicker noise and the drawn drain, and
  5. runs a generation-side sanity gate (grid, finiteness, polarity, gm/Id range,
     noise sign and noise factor).

Requires only python + ngspice 47 + a fetched PDK. Point ``PDK_ROOT`` at it, and
``--ngspice`` or ``NGSPICE`` at the simulator if it is not on the path. Linux
distributions often package an older release, which does not print the overlap
capacitances, so the generator stops on any other version.

    PDK_ROOT=/path/to/pdks python3 tools/gen_gmid.py sky130 --out data/pdk
    PDK_ROOT=/path/to/pdks python3 tools/gen_gmid.py gf180  --out data/pdk

A finished table can take one more length. ``--add-length`` simulates that length alone and
puts its rows into each table that ``--only`` names, so a design that needs 1.04 um does not
need a full run:

    PDK_ROOT=/path/to/pdks python3 tools/gen_gmid.py sky130 --out data/pdk \\
        --only sky130_fd_pr__pfet_01v8__ --add-length 1.04

Each table is a CSV. Where Node and ``dist/table.mjs`` are there (``npm ci && npm run
build``), the script also makes its table file (.gmid), which the app opens without reading
the numbers. ``node dist/table.mjs pack <table.csv>`` makes it later, and on another machine.

(Fetch the PDKs first, e.g. `volare enable --pdk sky130 <hash>` /
`--pdk gf180mcu <hash>`; see data/pdk/PROVENANCE.md for the build used.)
"""
from __future__ import annotations

import argparse
import contextlib
import csv
import functools
import itertools
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile

from gmid_decks import (
    CAP_PARAMS,
    CAPACITANCES,
    GF180,
    NGSPICE_VERSION,
    NOISE_PARAMS,
    SAVE_PARAMS,
    SKY130,
    SLOPE_HZ,
    _g,
    build_deck,
    parse_point_row,
    parse_wrdata_row,
    point_columns,
    wrdata_columns,
)
from mostab_io import write_mostab

# Per-PDK attribution stamped into each table's meta (both PDKs are Apache-2.0;
# see data/pdk/PROVENANCE.md for the full notice). The data is DERIVED (DC sweeps
# of the compact models), which also satisfies Apache-2.0 §4(b) "state changes".
SOURCES = {
    "sky130": "SkyWater Open Source PDK sky130A (c) The SkyWater PDK Authors; "
              "Apache-2.0; derived data simulated with ngspice (not the model files)",
    "gf180mcu": "GF180MCU Open PDK gf180mcuD (c) GlobalFoundries PDK Authors; "
                "Apache-2.0; derived data simulated with ngspice (not the model files)",
}

# The command that makes a table file (cli/table.ts). The build writes it.
TABLE_COMMAND = os.path.normpath(
    os.path.join(os.path.dirname(os.path.abspath(__file__)), os.pardir, "dist", "table.mjs"))

VGS_STEP = 0.008  # 10 mV is the workbench's gm/ID-fidelity bar; 8 mV clears it with margin.

# (step, stop) of the fine drain-voltage sweep added below each PDK's coarse vds step.
# A device's current bends hardest between vds = 0 and a little above its saturation
# voltage, and interpolating a coarse grid there reads it low: for the sky130 nfet at
# L = 0.5 um, vgs = 0.81 V, vds = 0.186 V (vdsat 0.16 V), the 0.2 V grid reads id 5.6 %
# low and gds 45 % high, the 25 mV grid 0.1 % low and 3 % high.
VDS_FINE = (0.025, 0.3)

BOLTZMANN = 1.380649e-23  # J/K, for the noise-factor sanity check
# The window the noise factor is expected in at full drive (see _qa): sth/(4kT (gm + gmb)), the
# workbench's own definition of gamma, where the table carries gmb, and sth/(4kT gm) where not.
NOISE_FACTOR_LO, NOISE_FACTOR_HI = 0.01, 100
# The temperature _qa reads a table at when it carries no `# temp:` line (the generator always
# writes one); said in the warnings whenever it is used.
DEFAULT_TEMP_C = 27.0

# Noise columns a device's tables leave out, with the reason. The sky130 5 V nfet's model
# cards declare BSIM4 version 4.5, and for that version ngspice evaluates the channel
# thermal noise (tnoimod = 1) to NaN over the strong-inversion triode region at
# L <= 1 um (at L = 0.5 um, vgs above 2.3-2.8 V with vds below 1.0-1.2 V, at each of
# tt/27 C, ss/-40 C and ff/125 C); the same cards with the version set to 4.8 give finite
# values there. A mostab cell must be a finite number, so its tables carry sfl, which is
# finite everywhere, but no sth.
NOISE_OMIT = {"sky130_fd_pr__nfet_g5v0d10v5": {"sth"}}

# The smallest channel width that the design rules of the process let a device be drawn at, in um.
# sky130 rule difftap.2 gives 0.42 um for every channel outside a standard cell, and gf180mcu rule
# DF.2a gives 0.22 um for the 3.3 V devices and 0.3 um for the 6 V devices. A device that is not
# listed has no `# min_width:` line in its tables.
MIN_WIDTH_UM = {
    "sky130_fd_pr__nfet_01v8": 0.42,
    "sky130_fd_pr__pfet_01v8": 0.42,
    "sky130_fd_pr__nfet_01v8_lvt": 0.42,
    "sky130_fd_pr__pfet_01v8_lvt": 0.42,
    "sky130_fd_pr__pfet_01v8_hvt": 0.42,
    "sky130_fd_pr__nfet_g5v0d10v5": 0.42,
    "sky130_fd_pr__pfet_g5v0d10v5": 0.42,
    "nfet_03v3": 0.22,
    "pfet_03v3": 0.22,
    "nfet_06v0": 0.3,
    "pfet_06v0": 0.3,
}

# The values of one grid point, in order: the columns of the DC sweep, the capacitance and
# the noise columns, and the flicker PSD at SLOPE_HZ, which only the slope of the table reads.
POINT = [*SAVE_PARAMS, *CAPACITANCES, *NOISE_PARAMS, "sfl_slope"]
# How far the slope of the flicker noise may vary between the points of one table. BSIM4 has
# one slope for each device (the model parameter ef), so it varies by rounding alone.
EF_TOLERANCE = 1e-3

# The matrix IS the spec: per device a valid-L grid (respecting each device's
# model-bin min L); per PDK the corner LIST, temperature LIST, char width, vsb
# sweep, and coarse vds step (VDS_FINE adds the dense points near zero). Every
# (device x corner x temp) combination yields one mostab table (named
# <device>__<corner>__<temp>C.mostab.csv).
#
# Corners: only the process corners that change the FET model (tt/ss/ff for the
# transistor itself; sky130's sf/fs are N-vs-P skew, _mm/mc are statistical, and
# ll/hh are interconnect-only — all out of scope for a per-device gm/ID table).
# Temps: the standard -40/27/125 C verification bracket. Devices: the standard
# analog-sizing flavors only; native/zero-Vt devices (nfet_*_nvt) are excluded
# because they ship as discrete fixed-geometry ESD models, not continuously
# sizable transistors, so they cannot carry a gm/ID L-sweep.
#
# Lengths: a PDK model is a set of bins, each fitted over its own span of lengths, so a
# quantity runs smoothly along L inside a bin and bends at the edge between two bins. Each
# list below holds the edges that bend it most and at least one length inside each bin wider
# than 0.1 um, placed where a sweep of 28 to 46 lengths showed the largest error between
# stored lengths. The sky130 1.8 V devices need the most lengths: their bins are narrow
# (edges at 0.18, 0.25, 0.5 and 1 um), and inside one of them gm/gds can rise fourfold.
# A full run stores every listed length, and more of them between (LENGTH_STEP).
_L_SKY130_1V8 = [0.15, 0.165, 0.18, 0.22, 0.25, 0.28, 0.4, 0.5, 0.56, 0.7, 1.0, 1.4, 2.0]
# The high-Vt pfet's gm/gds more than doubles from 0.5 to 0.53 um, so it takes two more there.
_L_SKY130_PFET_HVT = sorted([*_L_SKY130_1V8, 0.45, 0.52])
_L_SKY130_PFET_LVT = [0.35, 0.4, 0.5, 0.65, 1.0, 1.2, 1.5, 2.0]
_L_SKY130_5V = [0.5, 0.57, 0.6, 0.7, 0.8, 1.0, 1.4, 2.0]
_L_GF180_3V3 = [0.28, 0.32, 0.4, 0.5, 0.7, 1.0, 1.4, 2.0]
_L_GF180_6V = [0.6, 0.75, 1.0, 1.4, 2.0]

# The widest step from one stored length to the next, as a ratio. The app finds only stored lengths,
# so a wide step can make a transistor longer than its design needs. One step of 1.1 is 10 % in
# length, and 21 % in gate area at the same W/L.
LENGTH_STEP = 1.1

# The header lines that say how a table was simulated. One table holds one device at one condition
# from one simulator, so a length joins a finished table only where all of these are the same.
SETTINGS = ("device", "corner", "temp", "W", "simulator", "pdk", "polarity", "drain_length",
            "finger_width")
# How far a value of a stored length may move when it is simulated again: one unit of the last of
# its 6 digits. A larger move means other model files or another way to simulate.
REPEAT_TOLERANCE = 1e-5

MATRIX = {
    "sky130": {
        "pdk": SKY130, "W_um": 1.0,
        "corners": ["tt", "ss", "ff"], "temps": [27.0, -40.0, 125.0],
        "vsb": [0.0, 0.3, 0.6, 0.9], "vds_step": lambda vdd: 0.2,
        "devices": [
            ("sky130_fd_pr__nfet_01v8", "n", 1.8, _L_SKY130_1V8),
            ("sky130_fd_pr__pfet_01v8", "p", 1.8, _L_SKY130_1V8),
            ("sky130_fd_pr__nfet_01v8_lvt", "n", 1.8, _L_SKY130_1V8),
            ("sky130_fd_pr__pfet_01v8_lvt", "p", 1.8, _L_SKY130_PFET_LVT),  # min L 0.35u
            ("sky130_fd_pr__pfet_01v8_hvt", "p", 1.8, _L_SKY130_PFET_HVT),  # completes the 1.8V Vt triad
            ("sky130_fd_pr__nfet_g5v0d10v5", "n", 5.0, _L_SKY130_5V),  # 5V-gate/10.5V-drain I/O NMOS (min L 0.5u)
            ("sky130_fd_pr__pfet_g5v0d10v5", "p", 5.0, _L_SKY130_5V),  # 5V-gate/10.5V-drain I/O PMOS
        ],
    },
    "gf180": {
        "pdk": GF180, "W_um": 10.0,
        "corners": ["typical", "ss", "ff"], "temps": [27.0, -40.0, 125.0],
        "vsb": [0.0, 0.3, 0.6, 0.9], "vds_step": lambda vdd: vdd / 12.0,
        "devices": [
            ("nfet_03v3", "n", 3.3, _L_GF180_3V3),
            ("pfet_03v3", "p", 3.3, _L_GF180_3V3),
            ("nfet_06v0", "n", 6.0, _L_GF180_6V),
            ("pfet_06v0", "p", 6.0, _L_GF180_6V),
        ],
    },
}


def fill_lengths(lengths, step):
    """``lengths`` (um) with more of them between, so that each is at most ``step`` times the one
    before it. From one length to the next, the script takes the roundest number that is more than
    half of a step away, and at least 5 nm away."""
    def after(x):
        for unit in (1, 0.5, 0.1, 0.05, 0.02, 0.01, 0.005):
            n = math.floor(x * step / unit + 1e-6)
            if n * unit > x * math.sqrt(step):
                return round(n * unit, 3)
        return round(x + 0.005, 3)

    out = set(lengths)
    for a, b in itertools.pairwise(sorted(out)):
        while b > max(a * step, a + 0.005) + 1e-9:
            a = after(a)
            out.add(a)
    return sorted(out)


def _run_one(pdk, subckt, t, vdd, corner, temp, L_um, W_um, vsb, vds_step, workdir, ngspice):
    """Run one deck, return [(vgs, vds, values in ``POINT`` order)] for every grid point."""
    cir, out, nout = (os.path.join(workdir, n) for n in ("d.cir", "d.csv", "n.txt"))
    deck = build_deck(pdk, subckt=subckt, dev_type=t, vdd=vdd, corner=corner, temp=temp,
                      L_um=L_um, W_um=W_um, vsb=vsb, vgs_step=VGS_STEP, vds_step=vds_step,
                      vds_fine=VDS_FINE, wrdata_to="d.csv", points_to="n.txt")
    with open(cir, "w") as f:
        f.write(deck)
    for path in (out, nout):  # the deck appends to both, so start each run without them
        if os.path.exists(path):
            os.remove(path)
    r = subprocess.run([ngspice, "-b", "d.cir"], cwd=workdir, capture_output=True,
                       text=True, timeout=600)
    where = f"{subckt} L={L_um} vsb={vsb}"
    if not os.path.exists(out) or not os.path.exists(nout):
        raise RuntimeError(f"{where}: ngspice wrote no output\n{r.stderr[-600:]}")
    rows, skipped = _read_rows(out, wrdata_columns(), parse_wrdata_row)
    lines, nskipped = _read_rows(nout, point_columns(), lambda v: v)
    if not rows:
        raise RuntimeError(f"{where}: empty wrdata")
    if skipped or nskipped:  # surface silent data loss rather than shipping a short table as valid
        print(f"   note: {where}: skipped {skipped} unparseable wrdata line(s) and "
              f"{nskipped} unparseable noise line(s)", file=sys.stderr)
    # ngspice writes 0 for an output that the model does not provide or did not compute, and a
    # sum would hide it: the column would still look like a capacitance. The gate-body overlap
    # is the one part that is truly 0 in some model cards (every sky130 pfet).
    for i, p in enumerate(CAP_PARAMS, start=point_columns() - len(CAP_PARAMS)):
        if p != "cgbo" and all(v[i] == 0 for v in lines):
            raise RuntimeError(f"{where}: {p} is 0 at every point, so the simulator did not "
                               f"compute it and the capacitances would miss that part")
    return _join(rows, dict(map(parse_point_row, lines)), where)


def _simulate(runs, *, keep, **setup):
    """Run every ``(L, vsb)`` of ``runs`` for one table, and go on past a run that fails, which
    is reported. Returns the table rows with the ``POINT`` values at ``keep``, all values of every
    point, and the runs that failed."""
    rows, points, failed = [], [], []
    for L, vsb in runs:
        try:
            pts = _run_one(L_um=L, vsb=vsb, **setup)
        except Exception as e:  # noqa: BLE001 — report and continue the matrix
            print(f"   FAIL {setup['subckt']} {setup['corner']}/{int(setup['temp'])}C L={L} "
                  f"vsb={vsb}: {e}", file=sys.stderr)
            failed.append(f"L={_g(L)}u vsb={_g(vsb)}")
            continue
        for vgs, vds, values in pts:
            rows.append([_g(L * 1e-6), _g(vds), _g(vsb), _g(vgs)] + [_g(values[i]) for i in keep])
            points.append(values)
    return rows, points, failed


def simulator(ngspice):
    """The simulator's name and version for the table's header. Stops on any version but
    ``NGSPICE_VERSION``, so that every table comes from one known simulator."""
    try:
        said = subprocess.run([ngspice, "--version"], capture_output=True, text=True,
                              timeout=60).stdout
    except OSError as e:
        sys.exit(f"cannot run {ngspice}: {e}")
    found = re.search(r"ngspice-(\d+)", said)
    if not found or int(found[1]) != NGSPICE_VERSION:
        sys.exit(f"{ngspice} is {found[0] if found else 'not ngspice'}; the tables need "
                 f"ngspice-{NGSPICE_VERSION}. Give its path with --ngspice.")
    return found[0]


def flicker_slope(points):
    """The slope EF of the flicker noise along frequency, ``sfl(f) = sfl / f^EF``, from the
    PSDs at 1 Hz and at ``SLOPE_HZ``. ``points`` are value lists in ``POINT`` order. A point
    without a drain current has no flicker noise. The simulator can give it a PSD near 1e-162,
    which is the rounding of a zero, so such a point does not count.
    Returns ``(EF, None)``, or ``(None, fault)`` where one number does not describe the
    table or no point has flicker noise."""
    i_id, i_sfl, i_slope = (POINT.index(c) for c in ("id", "sfl", "sfl_slope"))
    lo, hi = math.inf, -math.inf
    for v in points:
        if v[i_id] != 0 and v[i_sfl] > 0 and v[i_slope] > 0:
            ef = math.log(v[i_sfl] / v[i_slope], SLOPE_HZ)
            lo, hi = min(lo, ef), max(hi, ef)
    if lo > hi:
        return None, "no point has flicker noise, so its slope is not known"
    if hi - lo > EF_TOLERANCE:
        return None, f"the flicker slope runs from {lo:.4g} to {hi:.4g}, so no single EF holds"
    return round((lo + hi) / 2, 4), None


def _read_rows(path, ncol, decode):
    """Parse a whitespace-separated numeric egress file: each line with at least
    ``ncol`` numbers is passed (its first ``ncol``) to ``decode``. Returns
    ``(decoded rows, count of non-blank lines that were not)``."""
    rows, skipped = [], 0
    with open(path) as f:
        for line in f:
            parts = line.split()
            if len(parts) < ncol:
                if parts:  # a non-blank but malformed line; blank lines don't count
                    skipped += 1
                continue
            try:
                v = [float(x) for x in parts[:ncol]]
            except ValueError:
                skipped += 1
                continue
            rows.append(decode(v))
    return rows, skipped


def _join(rows, noise, where=""):
    """Merge one run's DC rows into one grid and attach each point's noise and capacitances.

    ``rows`` are ``(vgs, vds, params)`` in file order: the coarse sweep, then the fine
    sweep appended. A grid point is its formatted (vgs, vds) coordinate; where both
    sweeps visit one (vds = 0, and coarse values inside the fine range) the coarse row,
    which comes first, is kept, so every point of the coarse grid carries exactly the
    values a coarse-only sweep gives. ``noise`` maps each coordinate to the values that
    the noise analysis gives there (``POINT`` after ``SAVE_PARAMS``). The two must cover
    the same points: a point with DC data and no noise, or the reverse, is an error, never
    a gap filled in. Returns the merged rows ordered by |vds| then |vgs| (the coarse
    sweep's own order), each with those values appended.
    """
    pts = {}
    for vgs, vds, params in rows:
        pts.setdefault((_g(vgs), _g(vds)), (vgs, vds, params))
    no_noise, no_dc = pts.keys() - noise.keys(), noise.keys() - pts.keys()
    if no_noise or no_dc:
        example = min(no_noise or no_dc)
        raise RuntimeError(f"{where}: noise and DC grids disagree: {len(no_noise)} DC "
                           f"point(s) without noise, {len(no_dc)} noise point(s) without "
                           f"DC (e.g. vgs={example[0]} vds={example[1]})")
    ordered = sorted(pts.items(), key=lambda kv: (abs(kv[1][1]), abs(kv[1][0])))
    # Flicker noise is zero where no drain current flows. At a point with id exactly 0 the
    # simulator can return a non-finite flicker value instead (0/0 inside the model); that is
    # the one non-finite value with a physical reading, and it is written as 0 and counted
    # aloud. Every other non-finite value stays as it is, for the sanity gate to refuse.
    i_id, i_sfl = POINT.index("id"), POINT.index("sfl")
    zeroed = 0
    merged = []
    for key, (vgs, vds, params) in ordered:
        values = [*params, *noise[key]]
        if values[i_id] == 0 and not math.isfinite(values[i_sfl]):
            values[i_sfl] = 0.0
            zeroed += 1
        merged.append((vgs, vds, values))
    if zeroed:
        print(f"   note: {where}: {zeroed} flicker value(s) at zero drain current were "
              f"non-finite and are written as 0")
    return merged


def _qa(path, dev_type, noise=tuple(NOISE_PARAMS), lengths=None, vsbs=None):
    """Sanity-check one assembled mostab. Returns ``(faults, warns)`` — two message
    lists. Any ``faults`` is a HARD problem — a missing column, a non-finite value, a
    column that is 0 at every point, a duplicated or incomplete grid, a length or body
    bias missing from the matrix, a dead device, a sweep-axis polarity mix-up, or a
    noise PSD of the wrong sign — and fails the generator's exit code. ``warns`` are
    soft suspicions (a gm/Id peak or a noise factor outside its sane window) that a
    valid corner device can trip, and the checks that could not run or ran on a
    default, so they don't fail. The real data-trust gate is the workbench importer +
    ``qa``; this catches gross generation faults before anything ships. Severity is
    decided by which list a check appends to. ``noise`` names the noise columns the
    table must carry (all of them unless ``NOISE_OMIT`` drops one); ``lengths`` (um)
    and ``vsbs`` (V), when given, are the matrix the table was generated over, every
    pair of which must be in it.
    """
    with open(path) as f:
        lines = f.read().splitlines()
    temp = next((float(ln.split(":", 1)[1]) for ln in lines
                 if ln.lower().startswith("# temp:")), None)
    rows = [r for r in csv.reader(lines) if r and not r[0].startswith("#")]
    head, data = rows[0], rows[1:]
    col = {name: i for i, name in enumerate(head)}
    for k in ("L", "VDS", "VSB", "VGS", "ID", "GM", "GDS", *(n.upper() for n in noise)):
        if k not in col:
            return [f"missing column {k}"], []
    faults, warns = [], []
    if temp is None:
        temp = DEFAULT_TEMP_C
        warns.append(f"no # temp: line — read at {DEFAULT_TEMP_C:g} C for the noise factor")
    # finiteness
    bad = sum(1 for r in data for v in r if v in ("nan", "inf", "-inf"))
    if bad:
        faults.append(f"{bad} non-finite values")
    # A column that is 0 at every point is not data: ngspice writes 0 for an op-point
    # parameter the model does not provide (an unrecognized save), and a table would ship
    # it as a measured value.
    axes = {"L", "VDS", "VSB", "VGS"}
    for name, i in col.items():
        if name not in axes and data and all(_num(r[i]) == 0 for r in data):
            faults.append(f"{name} is 0 at every point — a parameter the model does not "
                          f"provide is written as 0, so the column is not data")
    # noise sign: channel thermal noise is present at every bias, even with no current
    # (vds = 0); flicker noise scales with the drain current, so it is 0 exactly where
    # none flows and positive everywhere else.
    if "sth" in noise:
        sth_bad = sum(1 for r in data if not float(r[col["STH"]]) > 0)
        if sth_bad:
            faults.append(f"STH has {sth_bad} non-positive value(s)")
    if "sfl" in noise:
        sfl_neg = sum(1 for r in data if float(r[col["SFL"]]) < 0)
        if sfl_neg:
            faults.append(f"SFL has {sfl_neg} negative value(s)")
        sfl_zero = sum(1 for r in data
                       if float(r[col["SFL"]]) == 0 and float(r[col["ID"]]) != 0)
        if sfl_zero:
            faults.append(f"SFL is 0 at {sfl_zero} point(s) that carry drain current")
    # grid completeness: every (L,VSB) block must be a duplicate-free, complete
    # rectangular VGS x VDS grid. Every coordinate lies in xs*ys by construction, so a
    # unique count below len(xs)*len(ys) means a missing point, and a row count above the
    # unique count means a duplicate masking one (e.g. two sweep values that collapse to
    # the same formatted coordinate).
    blocks = {}
    for r in data:
        blocks.setdefault((r[col["L"]], r[col["VSB"]]), []).append((r[col["VGS"]], r[col["VDS"]]))
    for (L, vsb), pts in blocks.items():
        xs, ys, uniq = {p[0] for p in pts}, {p[1] for p in pts}, set(pts)
        if len(uniq) != len(pts):
            faults.append(f"L={L} vsb={vsb}: {len(pts) - len(uniq)} duplicate (VGS,VDS) point(s)")
        if len(uniq) != len(xs) * len(ys):
            faults.append(f"L={L} vsb={vsb}: grid {len(xs)}x{len(ys)} incomplete "
                          f"({len(uniq)} of {len(xs) * len(ys)} points)")
    # Every (L, vsb) pair of the matrix is a block. A length whose every run failed leaves no
    # rows at all, and the table would import as one with a shorter length axis; a pair
    # missing beside its siblings leaves a grid the importer refuses. Both are said here.
    if lengths is not None and vsbs is not None:
        have = set(blocks)
        for L in lengths:
            Ls = _g(L * 1e-6)
            missing = [_g(v) for v in vsbs if (Ls, _g(v)) not in have]
            if len(missing) == len(vsbs):
                faults.append(f"L={Ls}: no rows — the length is missing from the table")
            elif missing:
                faults.append(f"L={Ls}: no rows at vsb={', '.join(missing)}")
    # physical: id/W at strong inversion, gm/Id peak, polarity. Use the smallest-L,
    # vsb=0 block at max |VGS|,|VDS|.
    v0 = [r for r in data if r[col["VSB"]] == "0"]
    if not v0:
        warns.append("no vsb = 0 rows — the full-drive checks (dead device, polarity, gm/Id "
                     "peak, noise factor) did not run")
    if v0:
        Lmin = min(v0, key=lambda r: float(r[col["L"]]))[col["L"]]
        blk = [r for r in v0 if r[col["L"]] == Lmin]
        drive = max(blk, key=lambda r: abs(float(r[col["VGS"]])) + abs(float(r[col["VDS"]])))
        idv, vgsv = float(drive[col["ID"]]), float(drive[col["VGS"]])
        # ngspice + workbench PMOS convention: MAGNITUDE id/gm/gds, SIGNED-negative vgs axis.
        # So check the device is alive (|id| sane) and the sweep axis sign matches the type.
        if abs(idv) < 1e-9:
            faults.append(f"id={idv:.2e} ~0 at full drive (dead device?)")
        if dev_type == "p" and vgsv >= 0:
            faults.append(f"PMOS vgs={vgsv} >=0 (expected signed-negative axis)")
        if dev_type == "n" and vgsv <= 0:
            faults.append(f"NMOS vgs={vgsv} <=0 (expected positive axis)")
        # gm/Id peak across the smallest-L vsb=0 sweep should land in a sane window
        ratios = [abs(float(r[col["GM"]])) / abs(float(r[col["ID"]]))
                  for r in blk if abs(float(r[col["ID"]])) > 1e-12]
        if ratios:
            pk = max(ratios)
            if not (5 < pk < 60):
                warns.append(f"gm/Id peak {pk:.1f} outside [5,60] (suspect)")
        # noise factor at full drive: between about 0.2 and 12 for these models, so a value
        # far outside the window is a unit slip (a density left unsquared is off by about
        # 1e12, a lost 4kT by about 1e20). Read as the workbench reads gamma: against
        # gm + gmb where the table carries gmb, against gm alone where it does not.
        gmv = abs(float(drive[col["GM"]]))
        gmb = abs(float(drive[col["GMBS"]])) if "GMBS" in col else None
        form = "sth/(4kT gm)" if gmb is None else "sth/(4kT (gm + gmb))"
        g = gmv + (gmb or 0.0)
        if "sth" in noise and g > 0:
            nf = float(drive[col["STH"]]) / (4 * BOLTZMANN * (temp + 273.15) * g)
            if not (NOISE_FACTOR_LO < nf < NOISE_FACTOR_HI):
                warns.append(f"noise factor {form} {nf:.3g} at full drive outside "
                             f"[{NOISE_FACTOR_LO},{NOISE_FACTOR_HI}] (suspect)")
    return faults, warns


def _num(cell):
    """A table cell as a number; a non-finite or unreadable one is NaN (the finiteness check
    reports those)."""
    try:
        return float(cell)
    except ValueError:
        return math.nan


def _add_length(path, L, vsbs, meta, head, dev_type, noise, simulate):
    """Put the rows of one more length ``L`` (um) into the finished table at ``path``. Its other
    rows and its header stay as they are, to the byte. Returns the warnings of the sanity gate,
    or None where the table already stores the length. Raises an error, and leaves the file
    alone, where the new rows would not belong to the table or a run or the gate fails."""
    part = f"{path}.part"
    try:
        # Held until the table is replaced, so that two runs cannot change one table together.
        new = open(part, "x", newline="")  # noqa: SIM115
    except FileExistsError:
        raise RuntimeError(f"another run is adding a length to it. If none is, one was stopped "
                           f"halfway: delete {part}") from None
    try:
        with new:
            top, stored = _with_length(path, L, vsbs, meta, head, simulate)
            if stored is None:
                return None
            new.writelines(top)
            for s in sorted(stored, key=float):
                new.writelines(stored[s])
        faults, warns = _qa(part, dev_type, noise, lengths=[float(s) * 1e6 for s in stored],
                            vsbs=vsbs)
        if faults:
            raise RuntimeError("; ".join(faults))
        os.replace(part, path)
    finally:
        if os.path.exists(part):
            os.remove(part)
    return warns


def _with_length(path, L, vsbs, meta, head, simulate):
    """The lines above the rows of the table at ``path``, and its lines by stored length with
    those of ``L`` (um) among them, or None in place of the second where it already stores ``L``.

    ``meta`` and ``head`` are the header and the column names that a full run would write now, and
    ``simulate(runs)`` gives the rows, the values and the failures of a list of (L, vsb) runs. The
    header does not name the build of the PDK, so the stored length on each side of ``L`` is
    simulated again at one body bias, and its values must come out as they are stored. The PDK
    models are fitted in bins of length, and ``L`` is in the bin of at least one of the two."""
    with open(path, newline="") as f:
        lines = [ln for ln in f if ln.strip()]
    n = next((i for i, ln in enumerate(lines) if not ln.startswith("#")), None)
    if n is None:
        raise RuntimeError("the file holds no table")
    said = {k.strip(): v.strip() for k, _, v in (ln[1:].partition(":") for ln in lines[:n])}
    names = lines[n].rstrip("\r\n")
    stored = {}
    for ln in lines[n + 1:]:
        stored.setdefault(ln.split(",", 1)[0], []).append(ln)

    differ = [f"{k} is {said.get(k, 'not stated')} and not {meta[k]}"
              for k in SETTINGS if said.get(k) != str(meta[k])]
    if names.lower().split(",") != head:
        differ.append("its columns are not the ones that this script writes")
    elif {ln.split(",", 3)[2] for of in stored.values() for ln in of} != {_g(v) for v in vsbs}:
        differ.append("its VSB values are not the ones that this script simulates")
    if differ:
        raise RuntimeError(f"the table was made in another way: {'; '.join(differ)}")
    if said.get("note", "").startswith("incomplete"):
        raise RuntimeError("a run of this table failed, so make the whole table again first")
    if _g(L * 1e-6) in stored:
        return lines[:n + 1], None

    below = [s for s in stored if float(s) < L * 1e-6]
    above = [s for s in stored if float(s) > L * 1e-6]
    beside = [pick(side, key=float) for pick, side in ((max, below), (min, above)) if side]
    old = [r for s in beside for r in csv.reader(stored[s]) if r[2] == _g(vsbs[0])]
    # Rounded, because a stored length can be the edge of a model bin: 0.8, not 0.7999.
    again, _, failed = simulate([(float(_g(float(s) * 1e6)), vsbs[0]) for s in beside])
    if failed:
        raise RuntimeError("a stored length beside the new one did not run")
    if [r[:4] for r in old] != [r[:4] for r in again]:
        raise RuntimeError("the table has other VGS or VDS points than this script")
    # Without a current, two builds of one ngspice version can differ: one gives a flicker noise of
    # 0 and the other 1e-124 A^2/Hz.
    i_id = head.index("id")
    moved = sum(not math.isclose(float(a), float(b), rel_tol=REPEAT_TOLERANCE)
                for r, s in zip(old, again, strict=True) if float(r[i_id]) != 0
                for a, b in zip(r, s, strict=True))
    if moved:
        raise RuntimeError(f"{moved} value(s) of the stored lengths beside it come out different "
                           f"now, so the table was made with other model files")

    rows, points, failed = simulate([(L, vsb) for vsb in vsbs])
    if failed:
        raise RuntimeError(f"{len(failed)} run(s) of the new length failed")
    ef, fault = flicker_slope(points)
    if fault or not abs(ef - float(said.get("EF", "nan"))) <= EF_TOLERANCE:
        raise RuntimeError(fault or f"the flicker slope of the new length is {ef}, and the table "
                                    f"has {said.get('EF', 'none')}")
    end = lines[n][len(names):]
    stored[rows[0][0]] = [",".join(r) + end for r in rows]
    return lines[:n + 1], stored


def packer():
    """The command line that makes the table file of a CSV (cli/table.ts), or None with the reason
    where it cannot run here."""
    node = shutil.which("node")
    if not node:
        return None, "Node is not installed"
    if not os.path.exists(TABLE_COMMAND):
        return None, "dist/table.mjs is not built (npm ci && npm run build)"
    return [node, TABLE_COMMAND, "pack"], None


def _pack(path, command):
    """Make the table file beside the CSV at ``path``, where ``command`` can. The file of an
    earlier sweep holds other numbers than the CSV has now, so it goes first. Returns what the
    command says where it fails."""
    with contextlib.suppress(FileNotFoundError):
        os.remove(path.removesuffix(".mostab.csv") + ".gmid")
    if not command:
        return None
    ran = subprocess.run([*command, path], capture_output=True, text=True, check=False)
    return (ran.stderr.strip() or "stopped") if ran.returncode else None


def main(argv=None) -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("pdk", choices=list(MATRIX))
    ap.add_argument("--out", default="data/pdk")
    ap.add_argument("--ngspice", default=os.environ.get("NGSPICE", "ngspice"))
    ap.add_argument("--only", default=None, metavar="SUBSTRING",
                    help="generate only the tables whose <device>__<corner>__<temp>C name "
                         "contains SUBSTRING (one table re-run after a fix)")
    how = ap.add_mutually_exclusive_group()
    how.add_argument("--add-length", type=float, default=None, metavar="UM",
                    help="simulate this one length, in um, and put it into the finished tables "
                         "that --only names. The rest of each table stays as it is")
    how.add_argument("--length-step", type=float, default=LENGTH_STEP, metavar="RATIO",
                    help="store more lengths between the listed ones, so that each is at most "
                         "RATIO times the one before it (default: %(default)s). For example, 1.2 "
                         "makes smaller tables, and 2 stores only the listed lengths")
    ap.add_argument("--drop-csv", action="store_true",
                    help="delete each CSV when its table file is made and every number in it is "
                         "compared. --add-length needs the CSV")
    args = ap.parse_args(argv)
    pack, no_pack = packer()
    if args.drop_csv and no_pack:
        ap.error(f"--drop-csv keeps only the table files, and {no_pack}")
    if args.drop_csv and args.add_length is not None:
        ap.error("--add-length needs the CSV that --drop-csv deletes")
    if not args.length_step > 1:
        ap.error("--length-step is a ratio above 1, for example 1.1")
    if args.add_length is not None and not 0 < args.add_length < math.inf:
        ap.error("--add-length is a length in um, for example 1.04")
    if args.add_length is not None and not args.only:
        ap.error("--add-length needs --only, which names the tables that get the length")

    sim = simulator(args.ngspice)
    spec = MATRIX[args.pdk]
    pdk, W = spec["pdk"], spec["W_um"]
    corners, temps = spec["corners"], spec["temps"]
    outdir = os.path.join(args.out, pdk.name)
    os.makedirs(outdir, exist_ok=True)
    # TemporaryDirectory cleans the scratch decks/rawfiles on exit (incl. errors).
    with tempfile.TemporaryDirectory(prefix="gen_gmid_") as workdir:
        # ngbehavior=hsa (sourced from CWD) so sectioned `.lib file corner` parses
        # (the default ngbehavior's LTspice-compat mode reads the corner as a filename).
        with open(os.path.join(workdir, ".spiceinit"), "w") as f:
            f.write("set ngbehavior=hsa\n")

        ntab = len(corners) * len(temps) * len(spec["devices"])
        print(f"== {pdk.name}: {ntab} tables ({len(spec['devices'])} devices x "
              f"{len(corners)} corners x {len(temps)} temps) into {outdir} "
              f"({sim}: {args.ngspice}) ==")
        if no_pack:
            print(f"The tables are CSV files only, because {no_pack}.")
        failures = 0    # decks that failed to run
        qa_faults = 0   # assembled tables that failed the sanity gate
        matched = 0     # tables that --only names
        not_added = 0   # finished tables that did not get the length of --add-length
        not_packed = 0  # tables without a table file, though the command is there
        # product() iterates leftmost-slowest, so corner/temp stay outer and the
        # nominal (tt/typical, 27C) tables still generate first.
        for corner, temp, (subckt, t, vdd, LS) in itertools.product(corners, temps, spec["devices"]):
            if args.only and args.only not in f"{subckt}__{corner}__{int(temp)}C":
                continue
            matched += 1
            LS = fill_lengths(LS, args.length_step)
            vds_step = spec["vds_step"](vdd)
            # Every run yields the values of POINT; keep the table columns but the omitted.
            noise = [n for n in NOISE_PARAMS if n not in NOISE_OMIT.get(subckt, ())]
            names = [*SAVE_PARAMS, *CAPACITANCES, *noise]
            head = ["l", "vds", "vsb", "vgs", *names]
            simulate = functools.partial(
                _simulate, keep=[POINT.index(c) for c in names], pdk=pdk, subckt=subckt, t=t,
                vdd=vdd, corner=corner, temp=temp, W_um=W, vds_step=vds_step, workdir=workdir,
                ngspice=args.ngspice)
            out = os.path.join(outdir, f"{subckt}__{corner}__{int(temp)}C.mostab.csv")
            # Polarity is stamped explicitly for BOTH device types, and pdk names the
            # technology: together with the device name they are the identity the app
            # groups corner variants by, so an undeclared field would fall back to
            # name-only grouping.
            # The junction part of cdd and css holds for the drawn drain and finger alone, so
            # the header states both. Each run has one finger.
            meta = {"mostab": "0.1", "device": subckt, "corner": corner, "temp": temp,
                    "W": _g(W * 1e-6), "simulator": sim, "license": "Apache-2.0",
                    "source": SOURCES.get(pdk.name, pdk.name),
                    "pdk": pdk.name, "polarity": t,
                    "drain_length": _g(pdk.drain_um * 1e-6), "finger_width": _g(W * 1e-6)}
            if subckt in MIN_WIDTH_UM:
                meta["min_width"] = _g(MIN_WIDTH_UM[subckt] * 1e-6)
            about = f"{subckt:30s} {corner:8s} {int(temp):4d}C"

            if args.add_length is not None:
                L = args.add_length
                try:
                    warns = _add_length(out, L, spec["vsb"], meta, head, t, noise, simulate)
                # A damaged file gives a ValueError or an IndexError, and the other tables go on.
                except (OSError, RuntimeError, ValueError, IndexError) as e:
                    not_added += 1
                    print(f"[FAIL] {about}  L={_g(L)}u is not added: {e}")
                    continue
                print(f"[{'WARN' if warns else 'ok '}] {about}  L={_g(L)}u "
                      + ("is already stored" if warns is None
                         else f"added  {'; '.join(warns) or 'clean'}"))
                if warns is not None and (why := _pack(out, pack)):
                    not_packed += 1
                    print(f"[FAIL] {about}  no table file: {why}")
                continue

            rows, points, failed = simulate([(L, vsb) for L in LS for vsb in spec["vsb"]])
            failures += len(failed)
            ef, slope_fault = flicker_slope(points)
            if ef is not None:
                meta["EF"] = _g(ef)
            # A table some of whose runs failed is still written, so the runs that did finish
            # can be looked at, but its header says which are missing, and the exit code is 1.
            if failed:
                meta["note"] = (f"incomplete: {len(failed)} run(s) failed and are missing "
                                f"from this table ({'; '.join(failed)})")
            write_mostab(out, head, rows, meta)
            faults, warns = _qa(out, t, noise, lengths=LS, vsbs=spec["vsb"])
            if slope_fault:
                faults.append(slope_fault)
            if faults:
                qa_faults += 1
            # A table that failed the gate gets none, and the one of an earlier sweep goes.
            why = _pack(out, None if faults else pack)
            if why:
                not_packed += 1
                faults.append(f"no table file: {why}")
            elif args.drop_csv and not faults:
                os.remove(out)
            tag = "FAIL" if faults else ("WARN" if warns else "ok ")
            print(f"[{tag}] {about}  "
                  f"{len(rows):6d} rows  {'; '.join(faults + warns) or 'clean'}")
        if not matched:
            sys.exit(f"no table of {args.pdk} has {args.only!r} in its name")
        if not_added:
            print(f"\n{not_added} table(s) did not get the length and are as they were — see "
                  f"above.", file=sys.stderr)
        if failures or qa_faults or not_added or not_packed:
            if failures:
                print(f"\n{failures} deck(s) failed to run — see above.", file=sys.stderr)
            if qa_faults:
                print(f"{qa_faults} table(s) failed QA — see above.", file=sys.stderr)
            if not_packed:
                print(f"{not_packed} table(s) have no table file — see above.", file=sys.stderr)
            sys.exit(1)
        print(f"== done: {pdk.name} -> {outdir} ==")


if __name__ == "__main__":
    main()
