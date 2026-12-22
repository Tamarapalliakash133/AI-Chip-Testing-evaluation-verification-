import {useEffect,useState,useRef} from "react";

const sample = {
  design: "module queue(input [3:0] count, output full);\n  assign full = count >= 8;\nendmodule",
  reference: "module spec(input [3:0] count, output full);\n  assign full = count[3];\nendmodule",
  vectors: '[{"count":0},{"count":7},{"count":9}]'
};
function save(name:string,body:string){
  const a=document.createElement("a");
  a.href=URL.createObjectURL(new Blob([body],{type:"text/plain"}));
  a.download=name;
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}
export default function Verification(){
  const [fields,set]=useState(sample), [report,show]=useState<any>(), [busy,run]=useState(false);
  const worker=useRef<Worker>(null);
  function stop(){worker.current?.terminate();run(false)}
  useEffect(()=>()=>worker.current?.terminate(),[]);
  function start(){
    show(null);
    const w=new Worker(new URL("./rtl.worker.ts",import.meta.url),{type:"module"});
    worker.current=w;
    run(true);
    w.onmessage=e=>{show(e.data);stop()};
    w.onerror=e=>{show({error:e.message||"Could not load Yosys."});stop()};
    w.postMessage(fields);
  }
  const r=report;
  return <article style={{display:"grid",gap:16,minWidth:0}}>
    <h2>Verification gaps & failure replay</h2>
    <p>Use matching ports and unsigned decimal input vectors. Combinational Verilog / SystemVerilog only, up to 32 bits per port. Files stay in this tab.</p>
    <div><button disabled={busy} onClick={()=>{set(sample);show(null)}}>Gap example</button>{" "}
    <button disabled={busy} onClick={()=>{set({...sample,design:sample.design.replace(">=",">"),vectors:'[{"count":1},{"count":8},{"count":10}]'});show(null)}}>Failure example</button></div>
    {Object.entries(fields).map(([key,value])=>{
      function update(text:string){set(prev=>({...prev,[key]:text}));show(null)}
      return <div key={key}>
        <label htmlFor={key}>{key==="design"?"RTL design":key==="reference"?"Independent specification RTL":"Existing tests · JSON array"}</label>
        <input type="file" disabled={busy} accept={key==="vectors"?".json":".v,.sv"} onChange={async e=>{
          const f=e.target.files[0];if(f)update(await f.text());
        }}/>
        <textarea id={key} spellCheck={false} disabled={busy} rows={key==="vectors"?3:6} value={value} onChange={e=>update(e.target.value)}
          style={{width:"100%",fontFamily:"monospace",padding:12,background:"#101b26",color:"#def5ed",borderRadius:8}}/>
      </div>
    })}
    <div><button className="primary" onClick={busy?stop:start}>{busy?"Cancel analysis":"Run verification"}</button></div>
    <p>Checks up to 16 operator mutations. Exhaustive through 12 input bits; otherwise 512 boundary and seeded probes. A mismatch opens failure replay instead.</p>
    {r?.error && <pre role="alert" style={{whiteSpace:"pre-wrap"}}>{r.error}</pre>}
    {r?.mode==="gaps" && <>
      <h2>Mutation score · {r.score===null?"N/A":r.score+"% → 100% with witness vectors"}</h2>
      <p>{r.results.length} evaluated · {r.detected} detected · {r.missed} missed · {r.equivalent} equivalent · {r.inconclusive} inconclusive</p>
      <p>Equivalent and inconclusive cases are excluded. Witnesses are checked on synthesized logic; exported assertions require a SystemVerilog simulator.</p>
      {r.results.map((m,i)=><section key={i}>
        <strong>Line {m.line} · {m.change} · {m.status}</strong>
        {m.reason && <p>{m.reason}</p>}
        {m.test && <>
          <p>Existing vectors never distinguished this change. Input {JSON.stringify(m.input)} gives {JSON.stringify(m.expected)} on the design and reference, but {JSON.stringify(m.actual)} on the mutant.</p>
          <button onClick={()=>save("gap-"+i+".sv",m.test)}>Export assertion test</button>
        </>}
      </section>)}
    </>}
    {r?.mode==="debug" && <>
      <h2>First mismatch · {r.first.signal} at vector {r.first.i+1}</h2>
      {r.probe && <p>The original suite passed. An additional generated probe exposed this failure.</p>}
      <p>Expected {r.first.expected[r.first.signal]}, observed {r.first.actual[r.first.signal]} · {r.vectors} vectors reduced to 1</p>
      <p>Failures grouped by output: {r.clusters.map(c=>c.signal+" × "+c.count).join(", ")}</p>
      <h3>Signal window · input / expected / actual</h3>
      <pre style={{overflow:"auto"}}>{r.window.map(v=>[v.input,v.expected,v.actual].map(x=>JSON.stringify(x)).join(" / ")).join("\n")}</pre>
      <h3>Suspected assignment chain</h3>
      <pre style={{whiteSpace:"pre-wrap"}}>{r.trace.join("\n")||"No continuous assignment traced."}</pre>
      {r.fixes.map((f,i)=><div key={i}>Candidate L{f.line}: {f.change} · passed {r.vectors} replay vectors, not proven. <button onClick={()=>save("candidate.sv",f.source)}>Export candidate</button></div>)}
      {!r.fixes.length && <p>No single tested change passed regression.</p>}
      <button onClick={()=>save("replay.sv",fields.design+"\n"+r.replay)}>Export standalone reproduction</button>
      <code>iverilog -g2012 -s silica_tb -o replay replay.sv && vvp replay</code>
    </>}
    {r?.mode && <button onClick={()=>save("verification.json",JSON.stringify({fields,report:r},null,2))}>Download evidence</button>}
  </article>
}
