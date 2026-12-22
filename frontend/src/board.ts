// Browser-side transport for a single explicitly selected serial board.
// Never send data before the board advertises the supported protocol.
type Row = Record<string, any>;
const word = (v: number) => v.toString(16).padStart(8, "0");
const bits = new DataView(new ArrayBuffer(4));
function encode(v: number) {
  bits.setFloat32(0, v);
  return word(bits.getUint32(0));
}
function decode(s: string) {
  bits.setUint32(0, parseInt(s, 16));
  return bits.getFloat32(0);
}

export async function executeBoard(
  job: Row,
  exchange: (values: number[]) => Promise<number[]>,
  progress: (s: Row) => Promise<boolean>,
) {
  const start = performance.now(),
    c = job.config;
  const times: number[] = [],
    tests: Row[] = [];
  let last = -Infinity;
  async function report(done: number, force = false) {
    const now = performance.now();
    if (now - start > c.timeout * 1000)
      throw Error("Board evaluation timed out");
    if (!force && now - last < 400) return;
    last = now;
    const latency = times.at(-1) ?? null;
    if (
      !(await progress({
        seconds: (now - start) / 1000,
        progress: Math.floor((100 * done) / (job.cases.length * c.iterations)),
        latency,
        throughput: latency ? 1000 / latency : null,
        passed: tests.filter((t) => t.passed).length,
        failed: tests.filter((t) => !t.passed).length,
      }))
    )
      throw Error("Evaluation cancelled");
  }
  for (const v of job.cases) {
    const input = [...v.inputs.A.flat(), ...v.inputs.B.flat()],
      expected = v.expected_output.flat();
    let failures = 0,
      max_abs = 0,
      max_rel = 0,
      nonfinite = false,
      actual = [];
    for (let i = -c.warmup; i < c.iterations; i++) {
      await report(times.length);
      const tick = performance.now();
      const output = await exchange(input);
      const ms = performance.now() - tick;
      if (i < 0) continue;
      times.push(ms);
      let ok = true;
      output.forEach((y, k) => {
        if (!Number.isFinite(y)) {
          nonfinite = true;
          ok = false;
          return;
        }
        const diff = Math.abs(y - expected[k]);
        max_abs = Math.max(max_abs, diff);
        max_rel = Math.max(
          max_rel,
          diff / Math.max(1e-12, Math.abs(expected[k])),
        );
        if (
          diff >
          (v.atol ?? c.atol) + (v.rtol ?? c.rtol) * Math.abs(expected[k])
        )
          ok = false;
      });
      if (!i || (!failures && !ok)) actual = output.map(String);
      if (!ok) failures++;
    }
    tests.push({
      id: v.test_id,
      passed: !failures,
      failures,
      expected,
      actual,
      nonfinite,
      max_abs: nonfinite ? null : max_abs,
      max_rel: nonfinite ? null : max_rel,
    });
  }
  await report(times.length, true);
  const sorted = [...times].sort((a, b) => a - b),
    pct = (p: number) => sorted[Math.ceil(p * times.length) - 1];
  const mean = times.reduce((a, b) => a + b, 0) / times.length;
  const metrics: Row = {};
  if (c.metrics.includes("performance"))
    Object.assign(metrics, {
      mean_ms: mean,
      p50_ms: pct(0.5),
      p95_ms: pct(0.95),
      p99_ms: pct(0.99),
      items_s: mean ? 1000 / mean : null,
      kernel_ms: null,
    });
  if (c.metrics.includes("accuracy"))
    Object.assign(metrics, {
      pass_pct: (100 * tests.filter((t) => t.passed).length) / tests.length,
      failure_pct:
        (100 * tests.reduce((a, t) => a + t.failures, 0)) / times.length,
    });
  if (c.metrics.includes("telemetry"))
    Object.assign(metrics, {
      peak_temperature: null,
      mean_power: null,
      peak_memory_mb: null,
      mean_utilization: null,
    });
  return {
    tests,
    metrics,
    latencies: times.slice(0, 10000),
    duration_s: (performance.now() - start) / 1000,
    analysis: [
      "USB serial round-trip timing includes transport and firmware. Kernel timing and board sensors are unavailable.",
    ],
  };
}

export async function connectBoard(
  project: string,
  api: Function,
  notify: (message: string) => void,
) {
  const serial = (navigator as any).serial;
  if (!serial)
    throw Error(
      "Use a Web Serial capable desktop browser on localhost or HTTPS.",
    );
  const port = await serial.requestPort();
  await port.open({ baudRate: 115200 });
  let reader: any,
    writer: any,
    token = "",
    deviceId = "",
    buffer = "",
    seq = 0,
    closed = false;
  const post = async (action: string, body: any) => {
    const r = await fetch("/api/runner/" + action, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + token,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
    if (!r.ok)
      throw Error(
        r.status === 401
          ? "Device disconnected"
          : "Board session rejected: " + r.status,
      );
    return r.json();
  };
  async function close() {
    if (closed) return;
    closed = true;
    await reader?.cancel().catch(() => {});
    reader?.releaseLock();
    writer?.releaseLock();
    await port.close().catch(() => {});
    if (deviceId) await api("revoke/" + deviceId, {}).catch(() => {});
  }
  const decoder = new TextDecoder();
  async function nextLine(timeout: number) {
    const end = performance.now() + timeout;
    while (!buffer.includes("\n")) {
      if (buffer.length > 512 || performance.now() > end)
        throw Error(
          "No valid Silica firmware response. Check the board and firmware.",
        );
      let timer;
      try {
        const r: any = await Promise.race([
          reader.read(),
          new Promise((_, reject) => {
            timer = setTimeout(
              () =>
                reject(
                  Error(
                    "No Silica response. Check firmware and close any other serial monitor.",
                  ),
                ),
              end - performance.now(),
            );
          }),
        ]);
        if (r.done) throw Error("Board disconnected");
        buffer += decoder.decode(r.value, { stream: true });
      } finally {
        clearTimeout(timer);
      }
    }
    const pos = buffer.indexOf("\n"),
      line = buffer.slice(0, pos).trim();
    buffer = buffer.slice(pos + 1);
    return line;
  }
  async function exchange(input: number[]) {
    const id = word(++seq);
    const data = new TextEncoder().encode(
      "M" + id + ":" + input.map(encode).join("") + "\n",
    );
    let timer;
    try {
      await Promise.race([
        writer.write(data),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(Error("Board write timeout")), 2000);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
    for (let i = 0; i < 5; i++) {
      const reply = await nextLine(2200);
      if (reply.startsWith("SILICA/1|")) continue;
      if (
        !reply.startsWith("R" + id + ":") ||
        !/^[0-9a-f]{32}$/.test(reply.slice(10))
      )
        throw Error("Invalid board response");
      return reply.slice(10).match(/.{8}/g)!.map(decode);
    }
    throw Error("Board did not acknowledge the test");
  }
  try {
    reader = port.readable.getReader();
    writer = port.writable.getWriter();
    notify("Checking board firmware…");
    const end = performance.now() + 6500;
    let hello;
    do {
      hello = (await nextLine(end - performance.now())).match(
        /^SILICA\/1\|([^|]{1,64})\|([^|]{1,64})\|matmul-2x2-f32$/,
      );
    } while (!hello && performance.now() < end);
    if (!hello)
      throw Error("Unsupported firmware. Choose a Silica Serial v1 board.");
    const name = hello[1] + " · " + hello[2];
    const profile = {
      kind: "serial",
      name,
      target: "usb-serial",
      architecture: hello[2],
      runtime: "Silica Serial v1 · round trip",
      precisions: ["float32"],
      operations: ["matmul"],
      fixed_size: 2,
    };
    const test = await exchange([1, 2, 3, 4, 5, 6, 7, 8]);
    if (test.join(",") !== "19,22,43,50")
      throw Error(
        "Board failed the 2 × 2 connection check. Check the firmware or arithmetic.",
      );
    const enrollment = await api(project + "/enroll", {});
    token = enrollment.token;
    deviceId = enrollment.id;
    notify("Connected · " + name);
    while (!closed) {
      const job = await post("claim", profile);
      if (job.id) {
        try {
          const result = await executeBoard(
            job,
            exchange,
            async (sample) =>
              (await post("progress", { id: job.id, sample })).continue,
          );
          await post("finish", { id: job.id, result });
        } catch (e) {
          await post("finish", { id: job.id, error: e.message });
          if (e.message !== "Evaluation cancelled") throw e;
        }
      } else {
        if ((await nextLine(3000)) !== hello[0])
          throw Error("Board identity lost");
      }
    }
  } finally {
    await close();
    notify("");
  }
}
