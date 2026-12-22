import {test} from "node:test";
import assert from "node:assert/strict";
import {analyze} from "./rtl.ts";

const design="module queue(input [3:0] count, output full);\n assign full = count >= 8;\nendmodule";
const reference="module spec(input [3:0] count, output full); assign full = count[3]; endmodule";
test("threshold witness closes a gap",async()=>{
  const result=await analyze(design,reference,[{count:0},{count:7},{count:9}]);
  assert.equal(result.score,0);
  assert.deepEqual(result.results[0].input,{count:8});
  assert.equal((await analyze(design,reference,[{count:8}])).score,100);
});
test("isolates the first mismatch and checks the repair",async()=>{
  const result=await analyze(design.replace(">=",">"),reference,[{count:1},{count:8},{count:10}]);
  assert.equal(result.first.i,1);
  assert.equal(result.fixes[0].source,design);
  assert.match(result.replay,/4'd8/);
});
test("rejects invalid vectors",async()=>{
  await assert.rejects(analyze(design,reference,[{count:16}]),/out-of-range/);
});
