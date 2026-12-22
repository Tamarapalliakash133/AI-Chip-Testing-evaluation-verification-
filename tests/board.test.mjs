import test from "node:test";
import assert from "node:assert/strict";
import { connectBoard, executeBoard } from "../frontend/src/board.ts";

const job = {
  id: "test",
  config: {
    iterations: 2,
    warmup: 1,
    timeout: 10,
    atol: 0,
    rtol: 0,
    metrics: ["performance", "accuracy", "telemetry"],
  },
  cases: [
    {
      test_id: "known",
      inputs: {
        A: [
          [1, 2],
          [3, 4],
        ],
        B: [
          [5, 6],
          [7, 8],
        ],
      },
      expected_output: [
        [19, 22],
        [43, 50],
      ],
    },
  ],
};
test("incorrect device output fails, cancellation stops writes", async () => {
  const result = await executeBoard(
    job,
    async () => [19, 22, 43, 51],
    async () => true,
  );
  assert.equal(result.tests[0].failures, 2);
  assert.equal(result.metrics.pass_pct, 0);
  await assert.rejects(
    executeBoard(
      job,
      async () => assert.fail(),
      async () => false,
    ),
    /cancelled/,
  );
});
test("serial handshake, fragmented frames, evaluation and disconnect", async (t) => {
  const hello = "SILICA/1|Test fixture|MCU|matmul-2x2-f32\r\n";
  let frames = [hello],
    writes = 0,
    closed = false,
    finished = false,
    revoked = false;
  const port = {
    open: async (opts) => assert.equal(opts.baudRate, 115200),
    close: async () => {
      closed = true;
    },
    readable: {
      getReader: () => ({
        read: async () =>
          frames.length
            ? { value: new TextEncoder().encode(frames.shift()) }
            : { done: true },
        cancel: async () => {},
        releaseLock() {},
      }),
    },
    writable: {
      getWriter: () => ({
        write: async (bytes) => {
          const request = new TextDecoder().decode(bytes);
          assert.match(request, /^M[0-9a-f]{8}:[0-9a-f]{64}\n$/);
          assert.equal(request.slice(10, 18), "3f800000");
          frames.push(
            "R" + request.slice(1, 10) + "41980000",
            "41b00000422c000042480000\n",
          );
          writes++;
        },
        releaseLock() {},
      }),
    },
  };
  Object.defineProperty(navigator, "serial", {
    configurable: true,
    value: { requestPort: async () => port },
  });
  t.after(() => delete navigator.serial);
  t.mock.method(globalThis, "fetch", async (path, opts) => {
    const body = JSON.parse(opts.body);
    if (path.endsWith("/claim")) return Response.json(finished ? {} : job);
    if (path.endsWith("/progress")) return Response.json({ continue: true });
    assert.equal(body.result.metrics.pass_pct, 100);
    assert.equal(body.result.latencies.length, 2);
    finished = true;
    return Response.json({});
  });
  const api = async (path) => {
    if (path === "revoke/d") revoked = true;
    else assert.equal(path, "p/enroll");
    return { id: "d", token: "test" };
  };
  await assert.rejects(
    connectBoard("p", api, () => {}),
    /disconnected/,
  );
  assert.equal(writes, 4);
  assert.ok(closed && revoked && finished);
});
