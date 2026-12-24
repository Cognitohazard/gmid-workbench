// The netlist of an LDO and its test bench, as a schematic editor writes it, and the sheet from it.

import type { FileSheet } from './form';
import { sheetFromNetlist } from './fromnetlist';

export const LDO = `** sch_path: ldo_bench.sch
**.subckt ldo_bench
Vin VIN GND 1.8
Vref VREF GND 0.9
x1 VIN VOUT VREF IB GND ldo
Ibias VIN IB 5u
Iload VOUT GND 10m
C1 VOUT net1 4.7u m=1
R1 net1 GND 20m m=1
**** begin user architecture code
.lib /pdk/libs.tech/ngspice/sky130.lib.spice tt
.control
ac dec 20 1 1g
.endc
**** end user architecture code
**.ends

.subckt ldo VIN VOUT VREF IB GND
*.PININFO VIN:B VOUT:O VREF:I IB:B GND:B
XM0 IB IB GND GND sky130_fd_pr__nfet_01v8 L=1 W=1 nf=1 ad='W/nf * 0.29' mult=1 m=1
XM9 net1 IB GND GND sky130_fd_pr__nfet_01v8 L=1 W=1 nf=1 mult=1 m=4
XM1 net2 VFB net1 GND sky130_fd_pr__nfet_01v8 L=0.5 W=4 nf=1 mult=1 m=1
XM2 net3 VREF net1 GND sky130_fd_pr__nfet_01v8 L=0.5 W=4 nf=1 mult=1 m=1
XM3 net2 net2 VIN VIN sky130_fd_pr__pfet_01v8 L=0.5 W=4 nf=1 mult=1 m=1
XM4 net3 net3 VIN VIN sky130_fd_pr__pfet_01v8 L=0.5 W=4 nf=1 mult=1 m=1
XM5 VG net2 VIN VIN sky130_fd_pr__pfet_01v8 L=0.5 W=4 nf=1 mult=1 m=2
XM6 net4 net3 VIN VIN sky130_fd_pr__pfet_01v8 L=0.5 W=4 nf=1 mult=1 m=2
XM7 net4 net4 GND GND sky130_fd_pr__nfet_01v8 L=0.5 W=2 nf=1 mult=1 m=1
XM8 VG net4 GND GND sky130_fd_pr__nfet_01v8 L=0.5 W=2 nf=1 mult=1 m=1
XMP VOUT VG VIN VIN sky130_fd_pr__pfet_01v8 L=0.15 W=20 nf=4 mult=1 m=100
XR1 VFB VOUT GND sky130_fd_pr__res_high_po_0p35 L=130 mult=1 m=1
XR2 VFB GND GND sky130_fd_pr__res_high_po_0p35 L=195 mult=1 m=1
.ends
.GLOBAL GND
.end`;

/** The sheet from this netlist. The gm/ID of five transistors and two resistances are left to set. */
export const ldoSheet = (): FileSheet => (sheetFromNetlist(LDO) as { file: FileSheet }).file;
