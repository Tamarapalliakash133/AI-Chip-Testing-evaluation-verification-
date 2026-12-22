import React, { useState as use, useEffect } from "react";
import { createRoot } from "react-dom/client";
const MetricPlot = React.lazy(() => import("./MetricPlot"));
import "@fontsource-variable/inter/index.css";
import "@fontsource-variable/space-grotesk/index.css";
import "./studio.css";
import {
  Login,
  Overview,
  Runs,
  Shell,
  Workloads,
  workloads,
} from "./Workspace";
import {
  Usb,
  Cpu,
  Cable,
  FolderClosed,
  Check,
  CircleCheck,
  ArrowRight,
  ChartNoAxesCombined,
} from "lucide-react";
import { Pricing } from "./Pricing";
import Verification from "./Verification";
import { connectBoard } from "./board";

type Row = Record<string, any>;
const params = {
  dimensions: 128,
  batch: 1,
  iterations: 20,
  warmup: 2,
  seed: 42,
  timeout: 120,
  temperature: 85,
  memory_mb: 512,
  atol: 0.00001,
  rtol: 0.0001,
};
const active = (j: Row) => ["running", "queued"].includes(j.state);
const fmt = (v: any) =>
  v == null
    ? "Unsupported"
    : typeof v === "number"
      ? Number(v.toPrecision(5)).toString()
      : String(v);
const pretty = (x: any) => JSON.stringify(x, null, 2);
const label = (j: Row) =>
  j.config.dataset
    ? "Dataset " + j.config.dataset.slice(0, 6)
    : j.config.operation;
async function api(path: string, data?: any) {
  const r = await fetch("/api/" + path, {
    method: data ? "POST" : "GET",
    headers: { "Content-Type": "application/json", "X-Silica": "1" },
    body: JSON.stringify(data),
  });
  if (!r.ok) {
    const msg = (await r.json().catch(() => ({}))).detail;
    throw new Error(
      typeof msg === "string" ? msg : msg?.[0]?.msg || r.statusText,
    );
  }
  return r.json();
}
function Chart({
  data,
  field,
  title,
}: {
  data: Row[];
  field: string;
  title: string;
}) {
  return (
    <article className="chart">
      {title && <h3>{title}</h3>}
      {data.some((x) => x[field] != null) ? (
        <React.Suspense
          fallback={
            <div style={{ height: 192 }} role="status">
              Loading chart?
            </div>
          }
        >
          <MetricPlot data={data} field={field} fmt={fmt} />
        </React.Suspense>
      ) : (
        <div className="empty">
          <ChartNoAxesCombined />
          <p>
            {data.length ? "Metric unavailable" : "Waiting for measurements"}
          </p>
        </div>
      )}
    </article>
  );
}
function Stats({ values }: { values: Row }) {
  return (
    <div className="grid">
      {Object.entries(values).map(([k, v]) => (
        <article key={k}>
          <small>{k.replaceAll("_", " ")}</small>
          <strong>{fmt(v)}</strong>
        </article>
      ))}
    </div>
  );
}
function Datasets({ s, refresh }) {
  const [name, N] = use("Matrix suite"),
    [raw, R] = use(""),
    [format, F] = use("json"),
    [preview, P] = use("");
  function generate(edge = false) {
    const matrix = () =>
      Array.from({ length: 3 }, () =>
        Array.from({ length: 3 }, () =>
          edge ? 0 : Math.floor(Math.random() * 11) - 5,
        ),
      );
    R(
      pretty({
        test_id: edge ? "zero" : "random",
        operation: "matmul",
        inputs: { A: matrix(), B: matrix() },
      }),
    );
    F("json");
    P("");
  }
  return (
    <>
      <article>
        <h2>Golden vectors</h2>
        <p>
          Enter square A and B matrices. Omit expected_output to compute an FP64
          reference.
        </p>
        <div className="row">
          <input
            aria-label="Dataset name"
            value={name}
            onChange={(e) => N(e.target.value)}
          />
          <input
            type="file"
            accept=".json,.csv,.yaml,.yml,.npy"
            onChange={async (e) => {
              const f = e.target.files[0];
              if (!f) return;
              const ext = f.name.split(".").pop().toLowerCase();
              F(ext === "yml" ? "yaml" : ext);
              P("");
              if (ext === "npy") {
                const reader = new FileReader();
                reader.onload = () => R(String(reader.result).split(",")[1]);
                reader.readAsDataURL(f);
              } else R(await f.text());
            }}
          />
          <button onClick={() => generate()}>Random vector</button>
          <button onClick={() => generate(true)}>Zero edge case</button>
        </div>
        <textarea
          spellCheck={false}
          aria-label="Vectors"
          placeholder="Paste JSON or upload JSON, CSV, YAML or NPY"
          value={raw}
          onChange={(e) => {
            R(e.target.value);
            P("");
          }}
        />
        <div className="row">
          {format.toUpperCase()}
          <button
            onClick={async () =>
              P(
                pretty(
                  await api(s.project + "/datasets", {
                    name,
                    raw,
                    format,
                    preview: true,
                  }),
                ),
              )
            }
          >
            Validate & preview
          </button>
          <button
            className="primary"
            onClick={async () => {
              await api(s.project + "/datasets", { name, raw, format });
              P("Version saved");
              refresh();
            }}
          >
            Save version
          </button>
        </div>
        {preview && <pre>{preview}</pre>}
      </article>
      {s.datasets.map((d) => (
        <article key={d.id} className="row">
          {d.name} · v{d.version} · {d.count} cases
          <button
            onClick={async () => {
              N(d.name);
              F("json");
              R(pretty((await api("dataset/" + d.id)).cases));
              P("");
            }}
          >
            Edit as new version
          </button>
        </article>
      ))}
    </>
  );
}
function Wizard({ s, op, open, go }) {
  const devices = s.devices.filter((d) => d.state === "online");
  const [step, S] = use(0),
    [c, C] = use<Row>({
      ...params,
      device: devices[0]?.id,
      operation:
        devices[0]?.operations && !devices[0].operations.includes(op)
          ? devices[0].operations[0]
          : op,
      dataset: "",
      precision: devices[0]?.precisions.includes("float32")
        ? "float32"
        : devices[0]?.precisions[0],
      dimensions: devices[0]?.fixed_size || params.dimensions,
      metrics: ["performance", "accuracy", "telemetry"],
    });
  const target = devices.find((d) => d.id === c.device);
  const change = (k, v) => {
    if (k !== "device") return C({ ...c, [k]: v });
    const d = devices.find((d) => d.id === v);
    C({
      ...c,
      device: v,
      operation: (d.operations || s.ops).includes(op)
        ? op
        : (d.operations || s.ops)[0],
      precision: d.precisions.includes("float32") ? "float32" : d.precisions[0],
      dimensions: d.fixed_size || Math.min(c.dimensions, d.max_size || 2048),
      batch: 1,
    });
  };
  const select = (k, options) => (
    <label>
      {k}
      <select value={c[k]} onChange={(e) => change(k, e.target.value)}>
        {options.map(([v, n]) => (
          <option key={v} value={v}>
            {n}
          </option>
        ))}
      </select>
    </label>
  );
  if (!devices.length)
    return (
      <article>
        <h2>No runner online</h2>
        <button onClick={() => go("Hardware")}>Connect hardware</button>
      </article>
    );
  return (
    <article>
      <ol className="steps">
        {["Hardware", "Input", "Metrics", "Parameters", "Review"].map(
          (n, i) => (
            <li
              key={n}
              aria-current={step === i ? "step" : undefined}
              className={step > i ? "done" : ""}
            >
              <b>{step > i ? <Check /> : i + 1}</b>
              <span>{n}</span>
            </li>
          ),
        )}
      </ol>
      <h2>
        {
          [
            "Choose hardware",
            "Choose input",
            "Select metrics",
            "Parameters",
            "Review configuration",
          ][step]
        }
      </h2>
      {step === 0 &&
        select(
          "device",
          devices.map((d) => [
            d.id,
            d.name + " · " + (d.target || d.kind) + " · " + d.id.slice(0, 6),
          ]),
        )}
      {step === 1 && (
        <>
          {select("dataset", [
            ["", "Built-in workload"],
            ...s.datasets.map((d) => [d.id, d.name + " v" + d.version]),
          ])}
          {!c.dataset &&
            select(
              "operation",
              (target?.operations || s.ops)
                .filter((o) => s.ops.includes(o))
                .map((o) => [o, workloads[o]?.[0] || o]),
            )}
        </>
      )}
      {step === 2 &&
        ["accuracy", "performance", "telemetry"].map((k) => (
          <label key={k}>
            <input
              type="checkbox"
              checked={c.metrics.includes(k)}
              onChange={(e) =>
                change(
                  "metrics",
                  e.target.checked
                    ? [...c.metrics, k]
                    : c.metrics.filter((t) => t !== k),
                )
              }
            />
            <div>
              <b>{k}</b>
              <p>
                {
                  {
                    accuracy: "Compare each output with the reference.",
                    performance: "Measure latency and throughput.",
                    telemetry: "Collect available sensor readings.",
                  }[k]
                }
              </p>
            </div>
          </label>
        ))}
      {step === 3 && (
        <div className="grid">
          {select(
            "precision",
            (devices.find((d) => d.id === c.device)?.precisions || []).map(
              (k) => [k, k],
            ),
          )}
          {Object.keys(params).map((k) => (
            <label key={k}>
              {k}{" "}
              {k === "temperature" ? "°C" : k === "timeout" ? "seconds" : ""}
              <input
                type="number"
                step="any"
                disabled={
                  !!target?.fixed_size && (k === "batch" || k === "dimensions")
                }
                value={c[k]}
                onChange={(e) => change(k, Number(e.target.value))}
              />
            </label>
          ))}
        </div>
      )}
      {step === 4 && (
        <dl className="review">
          {Object.entries({
            ...c,
            device: target?.name,
            dataset:
              s.datasets.find((d) => d.id === c.dataset)?.name || "Built-in",
            operation: c.dataset ? "From dataset" : workloads[c.operation]?.[0],
          }).map(([k, v]) => (
            <div key={k}>
              <dt>{k.replaceAll("_", " ")}</dt>
              <dd>{Array.isArray(v) ? v.join(", ") : String(v)}</dd>
            </div>
          ))}
        </dl>
      )}
      <div className="row">
        <button onClick={() => (step ? S(step - 1) : go("Overview"))}>
          Back
        </button>
        <button
          className="primary"
          disabled={!c.metrics.length || !target}
          onClick={async () =>
            step < 4
              ? S(step + 1)
              : open((await api(s.project + "/jobs", c)).id)
          }
        >
          {step === 4 ? "Start evaluation" : "Continue →"}
        </button>
      </div>
    </article>
  );
}
function Detail({ id, refresh, paid }) {
  const [j, J] = use<Row>(null);
  useEffect(() => {
    let done = false;
    const load = () =>
      api("job/" + id).then((v) => {
        if (!done) J(v);
      });
    load();
    const ws = new WebSocket(
      (location.protocol === "https:" ? "wss://" : "ws://") +
        location.host +
        "/api/live/" +
        id,
    );
    ws.onmessage = (e) => J(JSON.parse(e.data));
    const timer = setInterval(load, 3000);
    return () => {
      done = true;
      ws.close();
      clearInterval(timer);
    };
  }, [id]);
  if (!j) return <p>Loading…</p>;
  const samples = j.samples.map((t) => ({ ...t, x: t.seconds }));
  return (
    <>
      <article>
        <div className="row">
          <h2>
            {label(j)} · {j.config.precision}
          </h2>
          <b className={j.state}>
            {j.state} · {j.progress}%
          </b>
          {active(j) ? (
            <button
              onClick={async () => {
                await api("cancel/" + id, {});
                refresh();
              }}
            >
              Cancel
            </button>
          ) : (
            <Downloads j={j} paid={paid} />
          )}
          {j.metrics && paid && (
            <button
              onClick={async () => {
                J(await api("baseline/" + id, {}));
                refresh();
              }}
            >
              {j.baseline ? "Remove baseline" : "Save baseline"}
            </button>
          )}
        </div>
        <progress max="100" value={j.progress} />
        <p>{j.error || j.hardware.name}</p>
        <details>
          <summary>Run configuration & device</summary>
          <pre>{pretty([j.config, j.hardware])}</pre>
        </details>
      </article>
      {j.analysis && (
        <article>
          <h3>Run analysis · local rules</h3>
          {j.analysis.map((line, i) => (
            <p key={i}>{line}</p>
          ))}
        </article>
      )}
      {j.metrics && <Stats values={j.metrics} />}
      <div className="charts">
        {Object.entries({
          utilization: "Device utilization %",
          memory_mb: "Memory MB",
          temperature: "Temperature °C",
          power: "Power W",
          latency: "Latency ms",
          throughput: "Items / s",
          passed: "Passed cases",
          failed: "Failed cases",
        }).map(([field, title]) => (
          <Chart key={field} {...{ field, title, data: samples }} />
        ))}
      </div>
      {j.latencies && (
        <Chart
          title="Operation latency · ms by iteration"
          field="ms"
          data={j.latencies.map((ms, x) => ({ x, ms }))}
        />
      )}
      {j.tests?.map((t, i) => (
        <article key={i}>
          <h3>
            {t.id} ·{" "}
            {t.passed
              ? "Passed"
              : t.nonfinite
                ? "Nonfinite output"
                : "Outside numerical tolerance"}
          </h3>
          <p>
            {t.failures} failures · Max absolute error {fmt(t.max_abs)} · Max
            relative error {fmt(t.max_rel)}
          </p>
          <pre>
            Expected: {pretty(t.expected)}
            {"\n"}Actual: {pretty(t.actual)}
          </pre>
        </article>
      ))}
    </>
  );
}
function Downloads({ j, paid }) {
  return (
    <>
      {(j.metrics || j.error) &&
        (paid ? ["pdf", "csv", "json"] : ["csv", "json"]).map((f) => (
          <a key={f} href={"/api/report/" + j.id + "/" + f}>
            {f.toUpperCase()} ↓
          </a>
        ))}
    </>
  );
}
function Compare({ jobs, reg }) {
  const [id, I] = use("");
  const list = jobs.filter((j) => j.metrics && (!reg || j.baseline));
  const a = list.find((j) => j.id === id) || list[0];
  if (!a)
    return (
      <article>
        {reg
          ? "Save a baseline from a completed evaluation (Professional)."
          : "Complete an evaluation first."}
      </article>
    );
  const key = (j) =>
    pretty({
      ...j.config,
      device: null,
      usbRoundTrip: j.hardware.kind === "serial",
    });
  const matches = jobs.filter((j) => j.metrics && key(j) === key(a));
  return (
    <>
      <select value={a.id} onChange={(e) => I(e.target.value)}>
        {list.map((j) => (
          <option key={j.id} value={j.id}>
            {label(j)} · {j.id.slice(0, 8)}
          </option>
        ))}
      </select>
      <p>Matching configurations only · {matches.length} runs</p>
      <div className="charts">
        {Object.keys(a.metrics).map((field) => (
          <Chart
            key={field}
            title={field}
            field={field}
            data={matches.map((j) => ({ ...j.metrics, x: j.id.slice(0, 5) }))}
          />
        ))}
      </div>
      {matches.map((j) => (
        <article key={j.id}>
          {j.id.slice(0, 8)} · {j.hardware.name} · {j.hardware.runtime} ·{" "}
          {j.hardware.driver}
          <p>
            {j.metrics.p95_ms > a.metrics.p95_ms ? "P95 latency increased" : ""}{" "}
            {j.metrics.pass_pct < a.metrics.pass_pct
              ? "Pass rate decreased"
              : ""}
          </p>
          <Stats values={j.metrics} />
        </article>
      ))}
    </>
  );
}
function App() {
  const [s, set] = use<Row>(null),
    [page, G] = use(
      new URLSearchParams(location.search).has("billing")
        ? "Pricing"
        : "Overview",
    ),
    [method, choose] = use("usb"),
    [error, E] = use(""),
    [auth, A] = use(false),
    [token, T] = use(""),
    [board, setBoard] = use(""),
    [op, O] = use("matmul"),
    [id, I] = use("");
  const project = s?.project || "";
  async function refresh(p = project) {
    try {
      set(await api("state?project=" + p));
      A(false);
    } catch (e) {
      if (e.message === "Sign in") {
        set(null);
        A(true);
      } else E(e.message);
    }
  }
  useEffect(() => {
    const handler = (e) => {
      e.preventDefault();
      E(e.reason.message);
    };
    window.addEventListener("unhandledrejection", handler);
    refresh();
    return () => window.removeEventListener("unhandledrejection", handler);
  }, []);
  useEffect(() => {
    if (!project) return;
    const timer = setInterval(() => refresh(), 4000);
    return () => clearInterval(timer);
  }, [project]);
  function go(p) {
    E("");
    if (location.search) history.replaceState(null, "", location.pathname);
    G(p);
    T("");
    window.scrollTo(0, 0);
  }
  function open(id) {
    I(id);
    go("Run details");
    refresh();
  }
  const alert = error && (
    <button role="alert" className="error" onClick={() => E("")}>
      {error} ×
    </button>
  );
  if (!s)
    return <Login {...{ api, refresh, auth, error }} clear={() => E("")} />;
  const paid = s.plan !== "Free";
  function start(operation = "matmul") {
    O(operation);
    go("New evaluation");
  }
  const create = () => start();
  return (
    <Shell {...{ s, page, go, api, refresh, create }}>
      {alert}
      {page === "Overview" && <Overview {...{ s, go, create, Chart }} />}
      {["Overview", "Evaluations", "Reports"].includes(page) && (
        <Runs key={page} {...{ s, page, go, open, Downloads, create }} />
      )}
      {page === "Hardware" && (
        <>
          <article>
            <div className="methods">
              {[
                [Usb, "usb", "USB board", "Direct serial connection"],
                [Cpu, "host", "Computer or server", "CPU, GPU or accelerator"],
              ].map(([Icon, key, title, subtitle]: any) => (
                <button
                  key={key}
                  aria-pressed={method === key}
                  onClick={() => choose(key)}
                >
                  <Icon />
                  <div>
                    <b>{title}</b>
                    <p>{subtitle}</p>
                  </div>
                  {key === method && <CircleCheck />}
                </button>
              ))}
            </div>
            {method === "usb" ? (
              <div className="connect-panel">
                <h2>Connect an evaluation board</h2>
                <p>
                  Plug in a compatible board using a USB data cable, select its
                  serial port and keep this tab open. No enrollment key is
                  needed.
                </p>
                <div className="row">
                  <button
                    className="primary"
                    disabled={!!board}
                    onClick={async () => {
                      setBoard("Choose a serial port…");
                      E("");
                      try {
                        await connectBoard(project, api, setBoard);
                      } catch (e) {
                        if (e.name !== "NotFoundError") E(e.message);
                      } finally {
                        setBoard("");
                        refresh();
                      }
                    }}
                  >
                    Connect USB device
                  </button>
                  <span role="status">{board}</span>
                </div>
                <p>
                  Requires Silica Serial v1 firmware and a desktop browser with
                  Web Serial, such as Chrome or Edge. Supports 2 × 2 FP32 matrix
                  multiplication. Latency includes USB transfer.
                </p>
                <details>
                  <summary>Is my board compatible?</summary>
                  <p>
                    The board must identify itself and execute the test on the
                    intended component. Ordinary USB devices, bare chips and
                    debug probes do not automatically support this protocol.
                  </p>
                  <p>
                    The Arduino example tests the board’s microcontroller. To
                    test an attached accelerator, its vendor must route the
                    operation to that component. Uploading a sketch replaces
                    existing firmware.
                  </p>
                  <a href="/SilicaBoard.ino" download>
                    Download example sketch ↓
                  </a>
                </details>
              </div>
            ) : (
              <div className="connect-panel">
                <h2>Pair a hardware runner</h2>
                <p>
                  1. On the computer attached to your chip, open Connect
                  Hardware.cmd from this project or download and extract the
                  runner. Windows: double-click Start Silica.cmd. Requires
                  Python 3.11+ with Tk.
                </p>
                <div className="row">
                  <a className="primary" href="/api/runner.zip" download>
                    Download runner ↓
                  </a>
                  <button
                    onClick={() =>
                      navigator.clipboard.writeText(location.origin)
                    }
                  >
                    Copy server URL
                  </button>
                </div>
                <p>
                  2. Select a detected chip in the runner. Use{" "}
                  <b>{location.origin}</b> on this machine. For another host,
                  use a reachable HTTPS address, not localhost.
                </p>
                <p>
                  3. Generate one key per target. Paste it into the runner,
                  click Connect and keep the window open. Wait for Online before
                  starting a test.
                </p>
                <button
                  onClick={async () => {
                    T((await api(project + "/enroll", {})).token);
                    refresh();
                  }}
                >
                  Generate enrollment key
                </button>
                {token && (
                  <>
                    <pre>{token}</pre>
                    <div className="row">
                      <button
                        onClick={() => navigator.clipboard.writeText(token)}
                      >
                        Copy enrollment key
                      </button>
                      <button onClick={() => T("")}>Hide key</button>
                    </div>
                  </>
                )}
                <details style={{ marginTop: 18 }}>
                  <summary>
                    Supported hardware &amp; driver requirements
                  </summary>
                  <p>
                    Intel, AMD and ARM CPUs · NumPy, included with the runner.
                  </p>
                  <p>
                    NVIDIA / AMD GPUs · PyTorch built for CUDA / ROCm. Optional
                    nvidia-ml-py for NVIDIA sensors.
                  </p>
                  <p>
                    Intel GPU and NPU · OpenVINO plus the device driver.
                    Operations depend on device compilation support.
                  </p>
                  <p>
                    Cloud TPU · JAX with libtpu on a TPU host. Coral USB / PCIe
                    · PyCoral, Edge TPU runtime and a compatible compiled model.
                  </p>
                  <p>
                    FPGA and custom boards · vendor driver and local Silica
                    bridge required. A cable alone is not enough.
                  </p>
                  <p>
                    Install optional runtimes in the runner environment, then
                    scan again. For a headless server:
                  </p>
                  <pre>
                    python -m backend.runner --scan{"\n"}python -m
                    backend.runner https://your-server TARGET
                  </pre>
                </details>
              </div>
            )}
          </article>
          <h2 className="section-title">Registered devices</h2>
          {!s.devices.some((d) => d.state !== "revoked") && (
            <article className="empty">
              <Cable />
              <b>No registered devices</b>
              <p>Connected hardware and pending enrollments appear here.</p>
            </article>
          )}
          {s.devices
            .filter((d) => d.state !== "revoked")
            .map((d) => (
              <article key={d.id}>
                <h3>
                  {d.name} · {d.state}
                </h3>
                {d.kind === "serial" && d.state === "online" && (
                  <>
                    <p>
                      Connection check passed · 2 × 2 FP32 · USB round-trip
                      timing
                    </p>
                    <button
                      className="primary"
                      onClick={async () => {
                        const job = await api(project + "/jobs", {
                          ...params,
                          device: d.id,
                          dimensions: 2,
                          operation: "matmul",
                          precision: "float32",
                          metrics: ["performance", "accuracy"],
                        });
                        open(job.id);
                      }}
                    >
                      Run 20 tests
                    </button>
                  </>
                )}
                <Stats
                  values={Object.fromEntries(
                    [
                      "target",
                      ...(d.operations ? ["operations"] : []),
                      "architecture",
                      "cores",
                      "memory_mb",
                      "clock_mhz",
                      "precisions",
                      "runtime",
                      "driver",
                      "temperature",
                      "utilization",
                      "power",
                    ].map((k) => [k, d[k]]),
                  )}
                />
                {d.state !== "revoked" && (
                  <button
                    onClick={async () => {
                      await api("revoke/" + d.id, {});
                      T("");
                      refresh();
                    }}
                  >
                    Disconnect & revoke
                  </button>
                )}
              </article>
            ))}
        </>
      )}
      {page === "Projects" && (
        <article>
          <form
            className="row"
            onSubmit={async (e) => {
              e.preventDefault();
              const p = await api(
                "projects",
                Object.fromEntries(new FormData(e.currentTarget)),
              );
              refresh(p.id);
            }}
          >
            <input required name="name" placeholder="Project name" />
            <button className="primary">Create project</button>
          </form>
          {s.projects.map((p) => (
            <button
              className="project-line"
              key={p.id}
              onClick={() => {
                go("Overview");
                refresh(p.id);
              }}
            >
              <FolderClosed />
              {p.name}
              {p.id === project ? <span>Current project</span> : <ArrowRight />}
            </button>
          ))}
        </article>
      )}
      {page === "Datasets" && <Datasets s={s} refresh={refresh} />}
      {page === "Workloads" && <Workloads s={s} start={start} />}
      {page === "RTL verification" && <Verification key={project} />}
      {page === "New evaluation" && <Wizard {...{ s, op, open, go }} />}
      {page === "Pricing" && <Pricing {...{ s, api, refresh }} />}
      {page === "Run details" && <Detail {...{ id, refresh, paid }} />}
      {["Comparison", "Regression"].includes(page) &&
        (paid ? (
          <Compare jobs={s.jobs} reg={page === "Regression"} />
        ) : (
          <article>
            <h2>{page} requires Professional</h2>
            <p>
              Upgrade to compare matching workloads and track changes against
              saved baselines.
            </p>
            <button className="primary" onClick={() => go("Pricing")}>
              See plans
            </button>
          </article>
        ))}
    </Shell>
  );
}
createRoot(document.getElementById("root")).render(<App />);
