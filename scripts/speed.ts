import { buildCpu } from "../src/core/cpu-netlist.ts";
import { GateCpu } from "../src/core/gate-cpu.ts";
import { Emulator } from "../src/core/emulator.ts";
import { randomProgram } from "../test/support/random-program.ts";
import { Random } from "../test/support/random.ts";
const n = buildCpu();
const mem=new Int32Array(4096);
const bus={readWord:(a:number)=>mem[(a>>>2)&4095],writeWord:(a:number,v:number)=>{mem[(a>>>2)&4095]=v}};
const p=randomProgram(new Random(5),700,8192,4096); mem.set(p.words); 
const cpu=new GateCpu(n,bus);
for(let k=0;k<6;k++){const t=performance.now(); let c=0; while(performance.now()-t<1000){ for(let i=0;i<1000;i++){ if(cpu.halted) cpu.reset(); cpu.step(); c++;} } console.log(Math.round(c/(performance.now()-t)*1000),"ins/s");}
