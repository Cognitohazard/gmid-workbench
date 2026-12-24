#!/usr/bin/env python3
"""gmid_decks — build ngspice gm/ID ``.dc``-sweep decks for open-PDK devices.

One deck per ``(device, corner, temp, L, vsb)``: a nested ``.dc Vg … Vd …`` (vgs
inner / fine, vds outer / coarse), the corner models loaded via the PDK's own
mechanism (``.include`` of a corner file for sky130; sectioned ``.lib file
section`` for gf180/IHP), the device subckt instance ``XM1``, and ``.save all``
plus the internal small-signal params at the hierarchical
``@<prefix>.xm1.<internal>[param]`` address.

Conventions (verified live):
- sky130: L/W in MICRONS (bare), internal device ``m<subckt>``, corner via
  ``.include corners/<corner>.spice`` (sectioned ``.lib`` works too once ngspice
  runs with ``ngbehavior=hsa`` — set via a project ``.spiceinit`` — otherwise the
  runner's LTspice-compat ``lt`` mode reads the corner name as a filename).
- gf180mcu: L/W in METERS (use ``u`` suffix), internal device ``m0``, corner via
  sectioned ``.lib '<sm141064.ngspice>' typical`` (needs the ``ngbehavior=hsa``
  ``.spiceinit``; there is no standalone corner file to ``.include``).
- IHP sg13g2: OSDI PSP103 devices (``save_prefix='n'``); deck must ``osdi`` the
  compiled ``.osdi`` first (handled by the caller), corner via sectioned ``.lib``.

PMOS is swept negative (the mostab importer canonicalises sign); vsb applies a
bulk bias (NMOS bulk below source, PMOS bulk above); temperature via ``.temp``, stated in
every deck.

Two optional additions to the self-running deck:
- ``vds_fine=(step, stop)`` runs a second nested ``dc`` over ``vd = 0 … stop`` at the
  finer step and appends it to the same ``wrdata`` file, so the drain-voltage axis is
  dense near zero (the saturation knee) and coarse above.
- ``points_to=`` runs one ``noise`` analysis at every (vgs, vds) point of that axis, and
  writes the noise and the capacitances of the point. ``HO`` turns the drain current into
  ``v(o)`` at 1 V/A, so the output noise is the drain noise current and its per-device
  parts give the thermal and the flicker drain-current densities in A/√Hz; their squares
  at 1 Hz are the mostab ``sth`` and ``sfl`` columns. The analysis also reads the flicker
  density at ``SLOPE_HZ``, which gives the slope of the flicker noise along frequency. A
  noise analysis cannot run inside a ``dc`` sweep, so the deck loops over the grid with
  ``alter`` and echoes one line per point.

Capacitances. BSIM4 prints the channel part of each capacitance, the overlap and the
junction as separate outputs. A table holds the total at each terminal, as ngspice adds
it up for its own simulation (``CAPACITANCES``). ngspice prints the overlap from version
44, so the generator requires one fixed version (``NGSPICE_VERSION``). The outputs are read
at the operating point of the noise analysis and not from the ``dc`` sweep, because during
a sweep the BSIM4 4.6 model of ngspice (the gf180mcu ``pfet_06v0``) leaves the channel part
and the junction at 0. The junction depends on the drawn drain and source, so each deck
draws them (``Pdk.drain_um``).
"""
from __future__ import annotations

import json
import math
import os
from collections.abc import Callable
from dataclasses import dataclass

# The ngspice release that the tables are made with. Every table records it.
NGSPICE_VERSION = 47

# BSIM4 op-point outputs that the dc sweep saves, each one a column of the table. gm/gds/id
# are load-bearing for gm/ID; the rest are standard. A name the model does not provide comes
# back as 0 at every point (a fake column), so we keep to the common set, and the generator's
# sanity gate refuses a column that is 0 everywhere.
SAVE_PARAMS = ["gm", "gds", "id", "vth", "vdsat", "gmbs"]

# The capacitance columns, and the BSIM4 op-point outputs that each one adds up.
#
# cgg, cgs, cgd, cdd and css are entries of the matrix that ngspice stamps for the device:
# the channel part, plus the overlap (cgso, cgdo, cgbo), plus the junction (capbd, capbs) at
# the drain and the source. An entry between two terminals is negative in BSIM's sign
# convention, so its overlap is subtracted. cjd and cjs are the junction part alone.
CAPACITANCES = {
    "cgg": {"cgg": 1, "cgso": 1, "cgdo": 1, "cgbo": 1},
    "cgs": {"cgs": 1, "cgso": -1},
    "cgd": {"cgd": 1, "cgdo": -1},
    "cdd": {"cdd": 1, "cgdo": 1, "capbd": 1},
    "css": {"css": 1, "cgso": 1, "capbs": 1},
    "cjd": {"capbd": 1},
    "cjs": {"capbs": 1},
}
# The outputs that those sums read, each one once.
CAP_PARAMS = list(dict.fromkeys(p for terms in CAPACITANCES.values() for p in terms))

# The noise columns, in the order the deck echoes them: the drain thermal-noise and
# flicker-noise current PSDs [A^2/Hz], both taken from a noise analysis at 1 Hz. The deck
# echoes the flicker PSD at SLOPE_HZ after them, for the slope.
NOISE_PARAMS = ["sth", "sfl"]
SLOPE_HZ = 10


def capacitances(outputs: list[float]) -> list[float]:
    """The capacitance columns (``CAPACITANCES`` order) of one operating point, from the
    simulator's outputs (``CAP_PARAMS`` order)."""
    by_name = dict(zip(CAP_PARAMS, outputs, strict=True))
    return [sum(sign * by_name[p] for p, sign in terms.items())
            for terms in CAPACITANCES.values()]


def _device_path(pdk: "Pdk", subckt: str) -> str:
    """The device's hierarchical name: ``<prefix>.xm1.<internal>`` for a subckt device,
    bare ``m1`` otherwise. The single owner of the device addressing that the saved
    op-point params and the noise vectors share."""
    return f"{pdk.save_prefix}.xm1.{pdk.internal(subckt)}" if pdk.is_subckt else "m1"


def op_vectors(pdk: "Pdk", subckt: str, params: list[str]) -> list[str]:
    """The bare ``@<addr>[param]`` vector name for each op-point output in ``params``.
    Referenced bare because the i()/v() wrappers seen in the rawfile are not nutmeg
    functions. This is the single owner of the save/wrdata addressing."""
    return [f"@{_device_path(pdk, subckt)}[{p}]" for p in params]


def noise_vectors(pdk: "Pdk", subckt: str) -> list[str]:
    """The noise-plot vectors behind ``NOISE_PARAMS``, in that order: the device's
    channel thermal noise (``.id``) and flicker noise (``.1overf``), each the
    output-referred density in A/rtHz at the analysis frequency."""
    dev = _device_path(pdk, subckt)
    return [f"onoise.{dev}.id", f"onoise.{dev}.1overf"]


def sweep_values(stop: float, step: float) -> list[float]:
    """The magnitudes a ``dc`` sweep from 0 to ``stop`` at ``step`` visits: ``k*step``
    for k = 0, 1, …, up to and including ``stop`` (ngspice keeps an end point the
    accumulated step reaches within rounding, and stops short of one it overshoots,
    so 0..3.3 at 8 mV ends at 3.296)."""
    n = math.floor(stop / step + 1e-6)
    return [k * step for k in range(n + 1)]


def drain_voltages(vdd: float, vds_step: float,
                   vds_fine: tuple[float, float] | None = None) -> list[float]:
    """The drain-voltage axis magnitudes: the coarse ``0..vdd`` sweep at ``vds_step``,
    plus, with ``vds_fine=(step, stop)``, the fine ``0..stop`` sweep, merged in order.
    Two values that format to the same table coordinate are one point, and the coarse
    one is kept, matching the generator's merge of the two sweeps."""
    axis = {_g(v): v for v in sweep_values(vdd, vds_step)}
    if vds_fine:
        for v in sweep_values(vds_fine[1], vds_fine[0]):
            axis.setdefault(_g(v), v)
    return sorted(axis.values())


def wrdata_signals(pdk: "Pdk", subckt: str) -> list[str]:
    """Ordered `wrdata` signal tokens: v(d) (=vds) then each saved op-point param.
    Column order is fixed by this list (wrdata is headerless), so `parse_wrdata_row`
    maps columns positionally — no name-munging."""
    return ["v(d)", *op_vectors(pdk, subckt, SAVE_PARAMS)]


def wrdata_columns() -> int:
    """Column count of a `wrdata_signals` row: wrdata writes (scale, value) per signal."""
    return 2 * (1 + len(SAVE_PARAMS))


def parse_wrdata_row(values: list[float]) -> tuple[float, float, list[float]]:
    """Decode one wrdata row (in `wrdata_signals` order) -> (vgs, vds, [params...]).
    wrdata writes (scale, value) per signal with the scale (=vgs, the ``.dc`` inner
    axis) repeated; the signal order is [v(d), *SAVE_PARAMS], so vgs=col0, vds=col1,
    and SAVE_PARAMS[i]=col 3+2i. Kept beside `wrdata_signals` so producer and consumer
    of the column layout can never drift."""
    return values[0], values[1], [values[3 + 2 * i] for i in range(len(SAVE_PARAMS))]


@dataclass(frozen=True)
class Pdk:
    """A PDK's deck recipe."""

    name: str
    corners: tuple                              # the corners its models load at
    models: tuple                               # the lines that load them, at `{corner}`
    is_subckt: bool = True                      # True: X-instance + @<prefix>.xm1.<internal>; False: bare M1
    internal: Callable[[str], str] = lambda subckt: f"m{subckt}"   # internal device name from subckt
    si_units: bool = False                      # False: L/W bare microns (sky130); True: SI, `u`-suffixed (gf180/IHP)
    save_prefix: str = "m"                      # device-letter for @<prefix>.<path>[param] (m=BSIM, n=OSDI)
    extra_head: tuple = ()                      # lines emitted FIRST (e.g. `osdi <path>` for IHP)
    # Length of the drawn drain and of the drawn source [um], from the gate to the end of the
    # diffusion: the shortest one that the layout generator of the PDK draws with one row of
    # contacts. The junction capacitance follows from it.
    drain_um: float = 0.0

    def corner_lines(self, corner: str) -> list[str]:
        """The lines that load the models at ``corner``."""
        if corner not in self.corners:
            raise ValueError(f"{self.name} has no corner {corner!r}: {', '.join(self.corners)}")
        return [line.replace("{corner}", corner) for line in self.models]


def diffusion(pdk: Pdk, W_um: float, nf: int) -> str:
    """The instance parameters of the drawn drain and source: area and perimeter, for ``nf``
    gate fingers with a drain or source strip between them and at each end. The perimeter
    includes the edge under the gate, which BSIM4 takes off itself (permod = 1). One finger
    has a drain and a source of its own, not shared with a neighbour."""
    area, length = ("p", "u") if pdk.si_units else ("", "")
    w = W_um / nf
    out = []
    for term, strips in (("d", (nf + 1) // 2), ("s", (nf + 2) // 2)):
        out += [f"a{term}={_g(strips * w * pdk.drain_um)}{area}",
                f"p{term}={_g(2 * strips * (w + pdk.drain_um))}{length}"]
    return " ".join(out)


def save_line(pdk: Pdk, subckt: str) -> str:
    return "all " + " ".join(op_vectors(pdk, subckt, SAVE_PARAMS))


def point_columns() -> int:
    """Column count of a line of the ``points_to`` file: vgs, vds, the noise densities, the
    flicker density at ``SLOPE_HZ`` and the capacitance outputs."""
    return 2 + len(NOISE_PARAMS) + 1 + len(CAP_PARAMS)


def parse_point_row(values: list[float]) -> tuple[tuple[str, str], list[float]]:
    """Decode one ``points_to`` line -> ((vgs, vds) as table coordinates, [capacitance
    columns, noise columns, flicker density at ``SLOPE_HZ``]). Kept beside the loop in
    ``build_deck`` that writes the line."""
    noise, outputs = values[2:3 + len(NOISE_PARAMS)], values[3 + len(NOISE_PARAMS):]
    return (_g(values[0]), _g(values[1])), [*capacitances(outputs), *noise]


def build_deck(
    pdk: Pdk,
    *,
    subckt: str,
    dev_type: str,          # 'n' | 'p'
    vdd: float,
    corner: str,
    L_um: float,
    W_um: float,
    vsb: float = 0.0,
    temp: float = 27.0,
    nf: int = 1,
    vgs_step: float = 0.025,
    vds_step: float = 0.15,
    vds_fine: tuple[float, float] | None = None,
    wrdata_to: str | None = None,
    points_to: str | None = None,
) -> str:
    """Return the deck string for one operating-grid sweep. ``vds_fine`` and
    ``points_to`` (see the module docstring) apply only to a self-running deck, so
    they need ``wrdata_to``."""
    if dev_type not in ("n", "p"):
        raise ValueError(f"dev_type must be 'n'|'p', got {dev_type!r}")
    if (vds_fine or points_to) and not wrdata_to:
        raise ValueError("vds_fine and points_to need a self-running deck (wrdata_to)")
    s = 1.0 if dev_type == "n" else -1.0       # polarity: PMOS sweeps negative
    vmax = _g(s * vdd)
    gstep, dstep = _g(s * vgs_step), _g(s * vds_step)
    vb = _g(-s * vsb)                           # NMOS bulk -vsb; PMOS bulk +vsb

    def dc_args(vd_stop: str, vd_step: str) -> str:
        # The nested sweep both DC analyses run: the gate over the supply, inside the drain to
        # `vd_stop` in steps of `vd_step`.
        return f"vg 0 {vmax} {gstep} vd 0 {vd_stop} {vd_step}"

    inst = "XM1" if pdk.is_subckt else "M1"
    lw = (lambda x: f"{_g(x)}u") if pdk.si_units else _g   # gf180/IHP: SI; sky130: bare microns

    lines = [f"* {pdk.name} {subckt} gm/ID  corner={corner} L={L_um}u W={W_um}u "
             f"vsb={vsb} temp={temp} ({'NMOS' if dev_type == 'n' else 'PMOS'})"]
    lines += list(pdk.extra_head)
    lines += pdk.corner_lines(corner)
    # Always stated, 27 C included: the deck then says the temperature it was run at rather than
    # leaving it to the simulator's default.
    lines.append(f".temp {_g(temp)}")
    lines += [
        f"vb b 0 {vb}",
        f"{inst} d g 0 b {subckt} L={lw(L_um)} W={lw(W_um)} nf={nf} "
        f"{diffusion(pdk, W_um, nf)}",
        "vd d 0 0",
        # The noise analysis takes its input at vg and reads the drain current as v(o).
        "vg g 0 0 ac 1" if points_to else "vg g 0 0",
        *(["ho o 0 vd 1"] if points_to else []),
        f".dc {dc_args(vmax, dstep)}",
        f".save {save_line(pdk, subckt)}",
    ]
    if wrdata_to:
        # Self-running deck for standalone `ngspice -b`: run the .dc, then dump the
        # signals to a headerless CSV the generator parses positionally.
        wrdata = f"wrdata {wrdata_to} {' '.join(wrdata_signals(pdk, subckt))}"
        lines += [".control", "run", wrdata]
        if vds_fine:
            # The fine sweep is appended after the coarse one, so where the two share a
            # drain voltage the coarse rows come first in the file.
            fstep, fstop = vds_fine
            lines += ["set appendwrite",
                      f"dc {dc_args(_g(s * fstop), _g(s * fstep))}", wrdata]
        if points_to:
            # One noise analysis per grid point, at 1 Hz and SLOPE_HZ. It makes two plots, the
            # spectrum and the integrated noise, and leaves the second one current, so the deck
            # goes back to the spectrum to read the vectors; `destroy all` then drops both so
            # the plots do not pile up. The device keeps the capacitances of the point.
            th, fl = noise_vectors(pdk, subckt)
            caps = " ".join(f"$&{v}" for v in op_vectors(pdk, subckt, CAP_PARAMS))
            gates = " ".join(_g(s * v) for v in sweep_values(vdd, vgs_step))
            drains = " ".join(_g(s * v) for v in drain_voltages(vdd, vds_step, vds_fine))
            lines += [
                f"foreach dv {drains}",
                "alter vd dc = $dv",
                f"foreach gv {gates}",
                "alter vg dc = $gv",
                f"noise v(o) vg lin 2 1 {SLOPE_HZ} 1",
                "setplot previous",
                f"let sth = {th}[0]^2",
                f"let sfl = {fl}[0]^2",
                f"let slope = {fl}[1]^2",
                f'echo "$gv $dv $&sth $&sfl $&slope {caps}" >> {points_to}',
                "destroy all",
                "end",
                "end",
            ]
        lines.append(".endc")
    lines.append(".end")
    return "\n".join(lines) + "\n"


def _g(x: float) -> str:
    """A 6 sig-fig number for decks and generated tables (-0.0 normalised); a
    non-finite value passes through as 'inf'/'nan' for the QA gate to catch."""
    v = float(x)
    if v == 0.0:
        v = 0.0
    return format(v, ".6g")


# ---- PDK registry (sky130 + gf180 verified; IHP pending OSDI build) ----
# PDK_ROOT locates the fetched PDKs so the recipe is portable; defaults to the
# repo-local `.pdk/` (two levels up from this file) used during development.
_DEFAULT_PDK_ROOT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), ".pdk")
_PDK_ROOT = os.environ.get("PDK_ROOT", _DEFAULT_PDK_ROOT)

# The names, corners, units and model lines of the open processes, which the netlist export of the
# app reads too (src/sheet/spiceprocess.ts says what each value is).
_PROCESSES = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                          "src", "sheet", "processes.json")


def open_process(name: str, **own) -> Pdk:
    """The recipe of an open process from the shared file, with what only a sweep needs in ``own``."""
    with open(_PROCESSES, encoding="utf-8") as f:
        p = next(p for p in json.load(f) if p["name"] == name)
    models = f"{_PDK_ROOT}/{p['dir'].replace('{variant}', p['nominal'])}"
    return Pdk(name=name, corners=tuple(p["corners"]), si_units=p["unit"] == 1,
               models=tuple(line.replace("{dir}", models) for line in p["models"]), **own)


SKY130 = open_process("sky130", drain_um=0.29)

# The inner BSIM device of the gf180 wrapper is literally m0.
GF180 = open_process("gf180mcu", internal=lambda _subckt: "m0", drain_um=0.44)


def _selftest() -> None:
    sky, gf = (f"{_PDK_ROOT}/{v}/libs.tech/ngspice" for v in ("sky130A", "gf180mcuD"))
    # sky130 NMOS: positive sweep, bulk -vsb, hierarchical save, .include corner, bare microns.
    d = build_deck(SKY130, subckt="sky130_fd_pr__nfet_01v8", dev_type="n", vdd=1.8,
                   corner="tt", L_um=0.15, W_um=1.0, vsb=0.6)
    assert ".param mc_mm_switch=0" in d and f".include {sky}/corners/tt.spice" in d
    assert "vb b 0 -0.6" in d
    assert "XM1 d g 0 b sky130_fd_pr__nfet_01v8 L=0.15 W=1 nf=1 ad=0.29 pd=2.58 as=0.29 ps=2.58\n" in d   # bare microns
    assert ".dc vg 0 1.8 0.025 vd 0 1.8 0.15" in d
    assert "@m.xm1.msky130_fd_pr__nfet_01v8[gm]" in d and d.strip().endswith(".end")
    # sky130 PMOS: negative sweep, bulk +vsb.
    p = build_deck(SKY130, subckt="sky130_fd_pr__pfet_01v8", dev_type="p", vdd=1.8,
                   corner="tt", L_um=0.15, W_um=1.0, vsb=0.3)
    assert "vb b 0 0.3" in p and ".dc vg 0 -1.8 -0.025 vd 0 -1.8 -0.15" in p
    # gf180: sectioned .lib, SI units (u-suffixed), internal m0, sw_stat switches.
    g = build_deck(GF180, subckt="nfet_03v3", dev_type="n", vdd=3.3, corner="typical",
                   L_um=0.28, W_um=10.0, vsb=0.0)
    assert f".include {gf}/design.ngspice" in g
    assert f".lib '{gf}/sm141064.ngspice' typical" in g
    assert "XM1 d g 0 b nfet_03v3 L=0.28u W=10u nf=1 ad=4.4p pd=20.88u as=4.4p ps=20.88u\n" in g   # SI
    assert "@m.xm1.m0[gm]" in g                                      # gf180 inner device m0
    assert ".dc vg 0 3.3 0.025 vd 0 3.3 0.15" in g
    # Two fingers share one drain between them and have a source at each end.
    assert diffusion(SKY130, 2.0, 2) == "ad=0.29 pd=2.58 as=0.58 ps=5.16"
    # Without points_to the deck is the plain DC sweep: no AC input, no HO, no loop.
    assert "vg g 0 0\n" in d and "ho o" not in d and "noise" not in d
    # Self-running deck with the fine vds sweep and the per-point noise loop.
    n = build_deck(SKY130, subckt="sky130_fd_pr__nfet_01v8", dev_type="n", vdd=1.8,
                   corner="tt", L_um=0.5, W_um=1.0, vgs_step=0.008, vds_step=0.2,
                   vds_fine=(0.025, 0.3), wrdata_to="d.csv", points_to="n.txt")
    assert "vg g 0 0 ac 1" in n and "ho o 0 vd 1" in n
    assert ".dc vg 0 1.8 0.008 vd 0 1.8 0.2" in n                    # coarse sweep unchanged
    assert n.index("wrdata d.csv") < n.index("set appendwrite") < n.index(
        "dc vg 0 1.8 0.008 vd 0 0.3 0.025") < n.rindex("wrdata d.csv")   # fine sweep appended
    assert ("foreach dv 0 0.025 0.05 0.075 0.1 0.125 0.15 0.175 0.2 0.225 0.25 0.275 0.3 "
            "0.4 0.6 0.8 1 1.2 1.4 1.6 1.8\n") in n
    assert "foreach gv 0 0.008 0.016 " in n and " 1.792 1.8\n" in n
    assert n.index("noise v(o) vg lin 2 1 10 1\nsetplot previous\n") < n.index(
        "let sth = onoise.m.xm1.msky130_fd_pr__nfet_01v8.id[0]^2")
    assert "let sfl = onoise.m.xm1.msky130_fd_pr__nfet_01v8.1overf[0]^2" in n
    assert "let slope = onoise.m.xm1.msky130_fd_pr__nfet_01v8.1overf[1]^2" in n
    dev = "$&@m.xm1.msky130_fd_pr__nfet_01v8"
    assert f'echo "$gv $dv $&sth $&sfl $&slope {dev}[cgg] {dev}[cgso] ' in n
    assert f'{dev}[capbs]" >> n.txt\n' in n
    # The dc sweep saves no capacitance, because one model does not compute it there.
    assert "[cgg]" not in d and "[cgg]" not in n.split(".control")[0]
    # PMOS: the fine sweep and the loop run negative.
    pn = build_deck(SKY130, subckt="sky130_fd_pr__pfet_01v8", dev_type="p", vdd=1.8,
                    corner="tt", L_um=0.5, W_um=1.0, vgs_step=0.008, vds_step=0.2,
                    vds_fine=(0.025, 0.3), wrdata_to="d.csv", points_to="n.txt")
    assert "dc vg 0 -1.8 -0.008 vd 0 -0.3 -0.025" in pn
    assert "foreach dv 0 -0.025 -0.05 " in pn and "foreach gv 0 -0.008 " in pn
    assert noise_vectors(GF180, "nfet_03v3") == ["onoise.m.xm1.m0.id", "onoise.m.xm1.m0.1overf"]
    try:
        build_deck(SKY130, subckt="sky130_fd_pr__nfet_01v8", dev_type="n", vdd=1.8,
                   corner="tt", L_um=0.5, W_um=1.0, points_to="n.txt")
    except ValueError:
        pass
    else:
        raise AssertionError("points_to without wrdata_to built a deck")
    # The temperature is stated in every deck, the default 27 C included.
    assert ".temp 27\n" in d and ".temp 125" in build_deck(
        SKY130, subckt="sky130_fd_pr__nfet_01v8", dev_type="n", vdd=1.8, corner="tt",
        L_um=0.15, W_um=1.0, temp=125.0)
    # wrdata decode round-trips the (scale,value)-pair layout in [v(d), *SAVE_PARAMS] order.
    pv = [float(i + 1) for i in range(len(SAVE_PARAMS))]
    row = [0.5, 1.8]
    for val in pv:
        row += [0.5, val]
    assert len(row) == wrdata_columns()
    vgs, vds, ps = parse_wrdata_row(row)
    assert vgs == 0.5 and vds == 1.8 and ps == pv
    # A column is the total at its terminal: overlap adds to the gate's, the drain's and the
    # source's own capacitance, and makes the two entries between terminals more negative.
    op = {"cgg": 7.0, "cgs": -5.0, "cgd": 0.1, "cgso": 2.0, "cgdo": 2.5, "cgbo": 0.5,
          "cdd": -0.1, "css": 4.0, "capbd": 3.0, "capbs": 6.0}
    line = [0.5, 1.8, 1e-23, 1e-18, 1e-19, *(op[p] for p in CAP_PARAMS)]
    assert len(line) == point_columns() and set(op) == set(CAP_PARAMS)
    at, got = parse_point_row(line)
    assert at == ("0.5", "1.8") and got[-3:] == [1e-23, 1e-18, 1e-19], (at, got)
    assert dict(zip(CAPACITANCES, got[:-3], strict=True)) == {
        "cgg": 12.0, "cgs": -7.0, "cgd": -2.4, "cdd": 5.4, "css": 12.0, "cjd": 3.0, "cjs": 6.0}, got
    print("ok: sky130 (bare-um, .include, m<subckt>) + gf180 (SI-u, sectioned .lib, m0) decks "
          "build correctly, with the fine vds sweep, the noise loop, the drawn drain and the "
          "total capacitances")


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("run this self-test without -O; it relies on assert")
    _selftest()
