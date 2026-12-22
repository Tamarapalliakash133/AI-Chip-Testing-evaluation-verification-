import { runYosys } from "@yowasp/yosys";

type Vector = Record<string, number>;
type Bit = number | string;
type Port = { direction: string; bits: Bit[] };
type Cell = { type: string; connections: Record<string, Bit[]> };
const gates: Record<string, (a:number,b:number,s:number)=>number> = {
  NOT:a=>1-a, AND:(a,b)=>a&b, OR:(a,b)=>a|b, XOR:(a,b)=>a^b,
  XNOR:(a,b)=>1-(a^b), MUX:(a,b,s)=>s?b:a,
};

async function compile(source:string) {
  let errors = "";
  const files = await Promise.resolve(runYosys(["-q","-p",
    "read_verilog -sv design.sv; hierarchy -check -auto-top; proc; flatten; check -assert; techmap; opt_clean; write_json net.json"
  ], {"design.sv":source}, {stderr: bytes=>{if(bytes) errors+=new TextDecoder().decode(bytes)}}))
    .catch(e=>{throw new Error(errors || String(e))});
  const modules = JSON.parse(files["net.json"] as string).modules;
  const names = Object.keys(modules);
  if(names.length!==1 || !/^[a-zA-Z_]\w*$/.test(names[0])) throw Error("Use one top module.");
  const name = names[0];
  const ports:Record<string,Port> = modules[name].ports;
  const inputs:string[]=[], outputs:string[]=[];
  for(const [key,p] of Object.entries(ports)){
    if(!/^[a-zA-Z_]\w*$/.test(key)||p.bits.length>32||!["input","output"].includes(p.direction))
      throw Error("Use simple input/output ports up to 32 bits.");
    (p.direction==="input"?inputs:outputs).push(key);
  }
  if(!outputs.length) throw Error("Missing output.");
  const drivers = new Map<Bit,Cell>();
  for(const c of Object.values(modules[name].cells) as Cell[]){
    if(!Object.hasOwn(gates,c.type.slice(2,-1)) || !c.type.startsWith("$_"))
      throw Error("Unsupported cell "+c.type+"; use combinational RTL.");
    drivers.set(c.connections.Y[0],c);
  }
  function simulate(v:Vector){
    const state = new Map<Bit,number>([["0",0],["1",1]]);
    for(const k of inputs){
      if(!Number.isInteger(v[k])||v[k]<0||v[k]>=2**ports[k].bits.length) throw Error("Missing or out-of-range input: "+k);
      ports[k].bits.forEach((bit,i)=>state.set(bit,(v[k]>>>i)&1));
    }
    function read(bit:Bit):number{
      if(state.has(bit)) return state.get(bit)!;
      const cell=drivers.get(bit);
      if(!cell) throw Error("Undefined or undriven bit: "+bit);
      const {A,B,S}=cell.connections;
      const result=gates[cell.type.slice(2,-1)](read(A[0]),B?read(B[0]):0,S?read(S[0]):0);
      state.set(bit,result);
      return result;
    }
    return Object.fromEntries(outputs.map(k=>[k,ports[k].bits.reduce<number>((n,b,i)=>n+read(b)*2**i,0)])) as Vector;
  }
  const signature=JSON.stringify(Object.keys(ports).sort().map(k=>[k,ports[k].direction,ports[k].bits.length]));
  return {simulate,inputs,outputs,ports,name,signature};
}

const replacements = {"+":"-", "-":"+", ">":">=", "<":"<=", ">=":">", "<=":"<", "==":"!=", "!=":"==", "&":"|", "|":"&", "^":"|", "&&":"||","||":"&&"};
function mutations(source:string){
  const masked=source.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"/g,s=>s.replace(/[^\n]/g," "));
  return Array.from(masked.matchAll(/>>|<<|===|!==|>=|<=|==|!=|&&|\|\||[+\-<>&|^]/g))
    .filter(m=>Object.hasOwn(replacements,m[0])).slice(0,16).map(m=>{
      const op=m[0], next=replacements[op], line=source.slice(0,m.index).split("\n").length;
      return {line,change:op+" → "+next,source:source.slice(0,m.index)+next+source.slice(m.index+op.length)};
    });
}

export async function analyze(source:string,reference:string,rows:Vector[],probe?:Vector){
  const dut=await compile(source), spec=await compile(reference);
  if(dut.signature!==spec.signature) throw Error("Reference and design ports must match.");
  if(!Array.isArray(rows)||!rows.length||rows.length>5000) throw Error("Provide 1–5000 vectors.");
  const {inputs,outputs,ports}=dut;
  const baseline=(probe?[...rows,probe]:rows).map(v=>{
    if(!v||Object.keys(v).some(k=>!inputs.includes(k))) throw Error("Use only design inputs in vectors.");
    return {input:v,expected:spec.simulate(v),actual:dut.simulate(v)};
  });
  function bench(v:Vector,expected:Vector){
    const decl=[...inputs,...outputs].map(k=>(inputs.includes(k)?"reg":"wire")+" ["+(ports[k].bits.length-1)+":0] "+k+";").join("\n");
    return ["module silica_tb;",decl,dut.name+" dut (.*);","initial begin",
      ...inputs.map(k=>k+" = "+ports[k].bits.length+"'d"+v[k]+";"),"#1;",
      ...outputs.map(k=>"assert ("+k+" === "+ports[k].bits.length+"'d"+expected[k]+') else $fatal(1, "'+k+' mismatch");'),
      "$finish;","end","endmodule"].join("\n");
  }
  const failures=baseline.flatMap((r,i)=>outputs.filter(k=>r.expected[k]!==r.actual[k]).map(signal=>({signal,i,...r})));
  const candidates=mutations(source);
  if(failures.length){
    const first=failures[0];
    const trace:string[]=[], seen=new Set([first.signal]);
    const assignments=Array.from(source.matchAll(/\bassign\s+(\w+)\s*=\s*([^;]+);/g));
    for(const key of seen) for(const m of assignments) if(m[1]===key){
      trace.push("L"+source.slice(0,m.index).split("\n").length+": "+m[0]);
      for(const id of m[2].match(/\w+/g)||[]) seen.add(id);
    }
    const fixes=[];
    for(const c of candidates){
      try{
        const alt=await compile(c.source);
        if(alt.signature===dut.signature && baseline.every(r=>{
          const a=alt.simulate(r.input);
          return outputs.every(k=>a[k]===r.expected[k]);
        })) fixes.push(c);
      }catch{continue}
    }
    return {mode:"debug",probe:!!probe,vectors:baseline.length,clusters:outputs.map(signal=>({signal,count:failures.filter(f=>f.signal===signal).length})).filter(c=>c.count),
      first,trace,window:baseline.slice(Math.max(0,first.i-2),first.i+3),fixes,
      replay:bench(first.input,first.expected)};
  }
  const width=inputs.reduce((n,k)=>n+ports[k].bits.length,0);
  const exhaustive=width<=12;
  const pool=[];
  let seed=12345;
  for(let i=0;i<(exhaustive?2**width:512);i++){
    let index=i;
    const v:Vector={};
    for(const k of inputs){
      const size=2**ports[k].bits.length;
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      v[k]=exhaustive?index%size:[0,size-1,1,size/2][i]??seed%size;
      index=Math.floor(index/size);
    }
    const expected=spec.simulate(v), actual=dut.simulate(v);
    if(outputs.every(k=>expected[k]===actual[k])) pool.push({input:v,expected});
    else return analyze(source,reference,rows,v);
  }
  const results=[];
  for(const c of candidates){
    const info={line:c.line,change:c.change};
    try{
      const alt=await compile(c.source);
      if(alt.signature!==dut.signature) throw Error("Changed interface");
      const detects=(r:typeof pool[number])=>{
        const actual=alt.simulate(r.input);
        return outputs.some(k=>r.expected[k]!==actual[k]);
      };
      if(baseline.some(detects)) results.push({...info,status:"Detected"});
      else {
        const hit=pool.find(detects);
        results.push(hit?{...info,status:"Missed",...hit,actual:alt.simulate(hit.input),test:bench(hit.input,hit.expected)}
          :{...info,status:exhaustive?"Equivalent":"Inconclusive"});
      }
    }catch(e){results.push({...info,status:"Inconclusive",reason:String(e)})}
  }
  const count=(status:string)=>results.filter(r=>r.status===status).length;
  const detected=count("Detected"), missed=count("Missed");
  return {mode:"gaps",results,detected,missed,equivalent:count("Equivalent"),inconclusive:count("Inconclusive"),
    score:detected+missed?Math.round(100*detected/(detected+missed)):null,exhaustive};
}
