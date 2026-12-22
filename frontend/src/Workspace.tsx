import { useState, useEffect, useRef } from "react";
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  ArrowLeftRight,
  Box,
  ChartNoAxesCombined,
  Check,
  ChevronRight,
  CircleCheck,
  Cpu,
  CreditCard,
  Database,
  Eye,
  EyeOff,
  FileChartColumn,
  FolderClosed,
  Layers3,
  LayoutDashboard,
  LogOut,
  Menu,
  PanelLeft,
  Plus,
  Search,
  X,
  Zap,
  BookOpen,
  LockKeyhole,
  Mail,
} from "lucide-react";
import { Brand, Silicon } from "./Silicon";

const icons = {
  Overview: LayoutDashboard,
  Hardware: Cpu,
  Projects: FolderClosed,
  Datasets: Database,
  Workloads: Layers3,
  "RTL verification": Cpu,
  Evaluations: Activity,
  Comparison: ArrowLeftRight,
  Regression: ChartNoAxesCombined,
  Reports: FileChartColumn,
  Pricing: CreditCard,
};
const descriptions = {
  Overview: "Monitor connected hardware and track evaluation results.",
  Hardware: "Connect a board directly or pair a machine with a runner.",
  Projects: "Organize devices, datasets and evaluations by project.",
  Datasets: "Create, validate and version your golden reference data.",
  Workloads: "Choose a benchmark to configure on your hardware.",
  "RTL verification": "Find missing tests and reproduce failures locally with Yosys.",
  Evaluations: "Inspect active jobs and review completed runs.",
  Reports: "Download the results of completed evaluations.",
  Comparison: "Compare devices using matching workloads and settings.",
  Regression: "Check results against a saved baseline.",
  Pricing: "Manage your subscription, workspace limits and billing.",
  "New evaluation": "Set up a repeatable hardware benchmark.",
  "Run details": "Review test outcomes, measurements and device telemetry.",
};
const groups = [
  ["Workspace", "Overview", "Projects", "Hardware"],
  ["Testing", "Datasets", "Workloads", "RTL verification", "Evaluations"],
  ["Analysis", "Comparison", "Regression", "Reports"],
  ["Account", "Pricing"],
];
export const workloads = {
  matmul: ["Matrix multiplication", "Measure dense matrix compute."],
  add: ["Vector addition", "Check element-wise arithmetic."],
  relu: ["ReLU activation", "Test activation and clamping."],
  softmax: ["Softmax", "Verify probability normalization."],
  copy: ["Memory copy", "Measure local data movement."],
  transfer: ["Memory transfer", "Benchmark data transfer time."],
  rms_norm: ["RMS normalization", "Evaluate root mean square scaling."],
  layer_norm: ["Layer normalization", "Check centering and variance."],
  convolution: ["Convolution", "Run a circular spatial filter."],
  attention: ["Self-attention", "Measure scaled attention operations."],
  cnn: ["CNN block", "Run a compact convolution and pooling test."],
  transformer: [
    "Transformer block",
    "Test attention and residual normalization.",
  ],
  stress: ["Stress test", "Repeat compute under thermal safeguards."],
  mixed_precision: ["Mixed precision", "Check reduced-precision inputs."],
};
export function Login({ api, refresh, auth, error, clear }) {
  const [register, mode] = useState(false),
    [show, reveal] = useState(false),
    [busy, wait] = useState(false),
    [message, set] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const swap = () => {
    mode(!register);
    set("");
    clear();
    reveal(false);
  };
  return (
    <div className="access">
      <section className="showcase">
        <Brand />
        <div className="intro">
          <div className="eyebrow">
            <i /> AI HARDWARE EVALUATION
          </div>
          <h1>
            Benchmark your chips.
            <br />
            <em>Verify every result.</em>
          </h1>
          <p>
            Test numerical accuracy, monitor performance and compare hardware in
            one workspace.
          </p>
        </div>
        <Silicon />
        <div className="figure">
          <span>FIG. 01</span>
          <i />
          PROCESSOR PACKAGE
        </div>
      </section>
      <section className="entry">
        <div className="entry-top">
          <Brand />
          <button className="text" onClick={() => dialog.current.showModal()}>
            View pricing <ArrowUpRight />
          </button>
        </div>
        <div className="form-shell">
          {!auth ? (
            <>
              <h2>Connecting to Silica…</h2>
              {error && (
                <>
                  <p role="alert">{error}</p>
                  <button onClick={() => refresh("")}>Retry</button>
                </>
              )}
            </>
          ) : (
            <>
              <h1>{register ? "Create your account" : "Welcome back"}</h1>
              <p>
                {register
                  ? "Start with a free workspace. No card required."
                  : "Sign in to your Silica workspace."}
              </p>
              <form
                key={String(register)}
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (busy) return;
                  wait(true);
                  set("");
                  clear();
                  try {
                    await api(
                      "auth/" + (register ? "register" : "login"),
                      Object.fromEntries(new FormData(e.currentTarget)),
                    );
                    await refresh("");
                  } catch (e) {
                    set(e.message);
                  } finally {
                    wait(false);
                  }
                }}
              >
                <label>
                  Email address
                  <div className="field-icon">
                    <Mail />
                    <input
                      required
                      type="email"
                      name="email"
                      placeholder="you@company.com"
                      autoComplete="email"
                    />
                  </div>
                </label>
                <label>
                  Password
                  <div className="field-icon">
                    <LockKeyhole />
                    <input
                      required
                      minLength={10}
                      maxLength={256}
                      name="password"
                      type={show ? "text" : "password"}
                      placeholder={
                        register
                          ? "At least 10 characters"
                          : "Enter your password"
                      }
                      autoComplete={
                        register ? "new-password" : "current-password"
                      }
                    />
                    <button
                      type="button"
                      aria-label={show ? "Hide password" : "Show password"}
                      onClick={() => reveal(!show)}
                    >
                      {show ? <EyeOff /> : <Eye />}
                    </button>
                  </div>
                </label>
                {register && (
                  <details>
                    <summary>Have a team invite code?</summary>
                    <input
                      name="invite"
                      aria-label="Team invite code"
                      placeholder="Enter your invitation code"
                    />
                  </details>
                )}
                {(message || error) && (
                  <p className="error" role="alert">
                    {message || error}
                  </p>
                )}
                <button className="primary" disabled={busy}>
                  {busy
                    ? "Please wait…"
                    : register
                      ? "Create account"
                      : "Sign in"}{" "}
                  <ArrowRight />
                </button>
              </form>
              <div className="swap">
                {register ? "Already have an account?" : "New to Silica?"}{" "}
                <button disabled={busy} className="text" onClick={swap}>
                  {register ? "Sign in" : "Create account"}
                </button>
              </div>
            </>
          )}
        </div>
        <div className="entry-foot">
          <a href="/docs" target="_blank" rel="noreferrer">
            <BookOpen /> API documentation <ArrowUpRight />
          </a>
        </div>
      </section>
      <dialog ref={dialog}>
        <div className="split">
          <h2>Monthly pricing</h2>
          <button aria-label="Close" onClick={() => dialog.current.close()}>
            <X />
          </button>
        </div>
        {[
          ["Free", "$0", "1 device · 50 runs"],
          ["Professional", "$29", "5 devices · 1,000 runs"],
          ["Business", "$299", "25 devices · 10,000 runs"],
          ["Enterprise", "From $2,000", "Custom capacity"],
        ].map(([n, p, d]) => (
          <div className="price-line" key={n}>
            <div>
              <b>{n}</b>
              <p>{d}</p>
            </div>
            <b>{p}</b>
          </div>
        ))}
        <p>USD per month. Professional includes the launch rate.</p>
        <button
          className="primary"
          onClick={() => {
            if (!register) swap();
            dialog.current.close();
          }}
        >
          Create free account <ArrowRight />
        </button>
      </dialog>
    </div>
  );
}

export function Shell({ s, page, go, api, refresh, create, children }) {
  const [mini, toggle] = useState(false),
    [drawer, show] = useState(false);
  const navigate = (n) => {
    show(false);
    go(n);
  };
  useEffect(() => {
    const key = (e) => {
      if (e.key === "Escape") show(false);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  const selected =
    page === "Run details" || page === "New evaluation" ? "Evaluations" : page;
  const user = s.email || "Local workspace";
  return (
    <div
      className={`layout ${mini ? "compact" : ""} ${drawer ? "drawer" : ""}`}
    >
      {drawer && (
        <button
          className="overlay"
          onClick={() => show(false)}
          aria-label="Close menu"
        />
      )}
      <aside>
        <div className="side-title">
          <Brand />
          <button
            className="plain mobile"
            onClick={() => show(false)}
            aria-label="Close navigation"
          >
            <X />
          </button>
        </div>
        <nav>
          {groups.map(([title, ...items]) => (
            <section key={title}>
              <small>{title}</small>
              {items.map((n) => {
                const Icon = icons[n];
                return (
                  <button
                    title={n}
                    aria-label={n}
                    aria-current={selected === n ? "page" : undefined}
                    key={n}
                    onClick={() => navigate(n)}
                  >
                    <Icon />
                    <span>{n}</span>
                    {!["Free"].includes(s.plan) ? null : [
                        "Regression",
                        "Comparison",
                      ].includes(n) ? (
                      <LockKeyhole className="lock" />
                    ) : null}
                  </button>
                );
              })}
            </section>
          ))}
        </nav>
        <footer>
          <button
            className="account"
            onClick={() => navigate("Pricing")}
            title={user}
          >
            <b>{user.slice(0, 1).toUpperCase()}</b>
            <div>
              <span>{user}</span>
              <small>{s.plan} plan</small>
            </div>
          </button>
          {s.email && (
            <button
              title="Sign out"
              aria-label="Sign out"
              className="plain"
              onClick={async () => {
                await api("auth/logout", {});
                location.assign("/");
              }}
            >
              <LogOut />
            </button>
          )}
        </footer>
      </aside>
      <main>
        <header>
          <button
            className="plain desktop"
            aria-label="Toggle sidebar"
            onClick={() => toggle(!mini)}
          >
            <PanelLeft />
          </button>
          <button
            className="plain mobile"
            aria-label="Open navigation"
            onClick={() => show(true)}
          >
            <Menu />
          </button>
          <i />
          <FolderClosed className="desktop" />
          <select
            aria-label="Current project"
            value={s.project}
            onChange={(e) => {
              navigate("Overview");
              refresh(e.target.value);
            }}
          >
            {s.projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <div className="header-right">
            <a href="/docs" target="_blank" rel="noreferrer">
              <BookOpen /> <span>API docs</span>
            </a>
            <button
              className="primary"
              onClick={() => {
                show(false);
                create();
              }}
            >
              <Plus />
              New evaluation
            </button>
          </div>
        </header>
        <div className="container" key={s.project}>
          {page === "Run details" && (
            <button
              className="text back"
              onClick={() => navigate("Evaluations")}
            >
              ← All evaluations
            </button>
          )}
          <div className="page-heading">
            <div>
              <h1>
                {page === "Overview"
                  ? "Overview"
                  : page === "Pricing"
                    ? "Plans & billing"
                    : page}
              </h1>
              <p>{descriptions[page]}</p>
            </div>
            {page === "Overview" && (
              <button onClick={() => navigate("Hardware")}>
                <Cpu />
                Connect hardware
              </button>
            )}
          </div>
          {children}
        </div>
      </main>
    </div>
  );
}
export function Overview({ s, go, create, Chart }) {
  const online = s.devices.filter((d) => d.state === "online"),
    finished = s.jobs.filter((j) => j.metrics);
  const passed = finished.filter((j) => j.state === "passed").length;
  const [metric, M] = useState("mean_ms");
  const series = finished
    .slice(0, 30)
    .reverse()
    .map((j, x) => ({ ...j.metrics, x: x + 1 }));
  const metrics = [
    ["Online devices", online.length, Cpu, "teal"],
    ["Evaluations", s.jobs.length, Layers3, "blue"],
    [
      "Pass rate",
      finished.length
        ? Math.round((100 * passed) / finished.length) + "%"
        : "—",
      CircleCheck,
      "green",
    ],
    [
      "Active runs",
      s.jobs.filter((j) => ["running", "queued"].includes(j.state)).length,
      Activity,
      "gold",
    ],
  ];
  return (
    <>
      <div className="kpis">
        {metrics.map(([title, v, Icon, color]: any) => (
          <article key={title}>
            <div className={"tile " + color}>
              <Icon />
            </div>
            <div>
              <p>{title}</p>
              <strong>{v}</strong>
            </div>
          </article>
        ))}
      </div>
      {s.jobs.length === 0 ? (
        <article className="onboard">
          <div>
            <small>{online.length ? "READY TO TEST" : "GET STARTED"}</small>
            <h2>
              {online.length
                ? "Run your first benchmark"
                : "Connect your first device"}
            </h2>
            <p>
              {online.length
                ? "Choose a workload and configure an evaluation for your connected hardware."
                : "Connect a USB evaluation board or pair a runner on the machine you want to test."}
            </p>
            <div className="row">
              <button
                className="primary"
                onClick={() => (online.length ? create() : go("Hardware"))}
              >
                {online.length ? "New evaluation" : "Connect hardware"}
                <ArrowRight />
              </button>
              <button onClick={() => go("Workloads")}>Browse workloads</button>
            </div>
          </div>
          <Silicon />
        </article>
      ) : (
        <div className="charts overview-charts">
          <article>
            <div className="split">
              <h3>Performance trend</h3>
              <select
                aria-label="Trend metric"
                value={metric}
                onChange={(e) => M(e.target.value)}
              >
                <option value="mean_ms">Mean latency · ms</option>
                <option value="items_s">Throughput · items/s</option>
                <option value="pass_pct">Pass rate · %</option>
                {s.plan !== "Free" && (
                  <option value="p95_ms">P95 latency · ms</option>
                )}
              </select>
            </div>
            <Chart title="" data={series} field={metric} />
          </article>
          <article>
            <div className="split">
              <h3>Hardware health</h3>
              <button className="text" onClick={() => go("Hardware")}>
                Manage <ChevronRight />
              </button>
            </div>
            {online.length ? (
              online.map((d) => (
                <div className="health" key={d.id}>
                  <Cpu />
                  <div>
                    <b>{d.name}</b>
                    <p>
                      {d.utilization == null
                        ? "Utilization unavailable"
                        : Number(d.utilization).toFixed(1) +
                          "% utilization"}{" "}
                      ·{" "}
                      {d.temperature == null
                        ? "No sensor"
                        : d.temperature + " °C"}
                    </p>
                  </div>
                </div>
              ))
            ) : (
              <div className="empty">
                <Cpu />
                <b>No hardware online</b>
                <button className="text" onClick={() => go("Hardware")}>
                  Connect a device
                </button>
              </div>
            )}
          </article>
        </div>
      )}
    </>
  );
}
export function Runs({ s, page, open, go, Downloads, create }) {
  const [query, Q] = useState(""),
    [status, S] = useState("all"),
    [limit, L] = useState(25);
  const overview = page === "Overview",
    reports = page === "Reports";
  const title = (j) =>
    j.config.dataset
      ? s.datasets.find((d) => d.id === j.config.dataset)?.name || "Dataset"
      : workloads[j.config.operation]?.[0] || j.config.operation;
  const jobs = s.jobs.filter(
    (j) =>
      (!reports || j.metrics || j.error) &&
      (overview ||
        ((status === "all" || j.state === status) &&
          [title(j), j.id, j.hardware.name, j.config.precision]
            .join(" ")
            .toLowerCase()
            .includes(query.toLowerCase()))),
  );
  return (
    <article className="history">
      <div className="split">
        {overview ? (
          <>
            <h3>Recent evaluations</h3>
            <button className="text" onClick={() => go("Evaluations")}>
              View all <ArrowRight />
            </button>
          </>
        ) : (
          <>
            <div className="field-icon">
              <Search />
              <input
                aria-label="Search evaluations"
                placeholder="Search by workload, device or ID"
                value={query}
                onChange={(e) => Q(e.target.value)}
              />
            </div>
            <select
              aria-label="Filter status"
              value={status}
              onChange={(e) => S(e.target.value)}
            >
              <option value="all">All statuses</option>
              {[
                "passed",
                "failed",
                "queued",
                "running",
                "cancelled",
                "timeout",
              ].map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </>
        )}
      </div>
      {jobs.length ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Workload</th>
                <th>Device</th>
                <th>Status</th>
                <th>Started</th>
                <th>{reports ? "Download" : "Mean latency"}</th>
              </tr>
            </thead>
            <tbody>
              {jobs.slice(0, overview ? 5 : limit).map((j) => (
                <tr key={j.id}>
                  <td>
                    <button className="plain" onClick={() => open(j.id)}>
                      {title(j)}
                      <small>
                        {j.config.precision} · {j.id.slice(0, 7)}
                      </small>
                    </button>
                  </td>
                  <td>{j.hardware.name}</td>
                  <td>
                    <b className={"badge " + j.state}>{j.state}</b>
                  </td>
                  <td>
                    {new Date(j.stamp * 1000).toLocaleString(undefined, {
                      month: "short",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </td>
                  <td>
                    {reports ? (
                      <div className="row">
                        <Downloads j={j} paid={s.plan !== "Free"} />
                      </div>
                    ) : j.metrics?.mean_ms != null ? (
                      Number(j.metrics.mean_ms).toPrecision(4) + " ms"
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!overview && jobs.length > limit && (
            <button className="text" onClick={() => L(limit + 25)}>
              Show more
            </button>
          )}
        </div>
      ) : (
        <div className="empty">
          <div className="tile">
            <Activity />
          </div>
          <b>
            {query || status !== "all"
              ? "No matching evaluations"
              : reports
                ? "No reports yet"
                : "No evaluations yet"}
          </b>
          <p>
            {query || status !== "all"
              ? "Try a different search or status."
              : reports
                ? "Reports appear when a run finishes."
                : "Your results will appear here after you start a run."}
          </p>
          {!overview && !query && status === "all" && (
            <button className="text" onClick={create}>
              New evaluation <ArrowRight />
            </button>
          )}
        </div>
      )}
    </article>
  );
}
export function Workloads({ s, start }) {
  const [query, Q] = useState("");
  const items = s.ops.filter((o) =>
    (o + " " + workloads[o].join(" "))
      .toLowerCase()
      .includes(query.toLowerCase()),
  );
  return (
    <>
      <div className="field-icon search">
        <Search />
        <input
          placeholder="Search workloads"
          value={query}
          onChange={(e) => Q(e.target.value)}
        />
      </div>
      <div className="catalog">
        {items.map((o, i) => {
          const Icon = [Box, Zap, Activity, Layers3, Database, ArrowLeftRight][
            i % 6
          ];
          return (
            <article key={o}>
              <div className="tile">
                <Icon />
              </div>
              <h2>{workloads[o][0]}</h2>
              <p>{workloads[o][1]}</p>
              <button className="text" onClick={() => start(o)}>
                Configure <ArrowRight />
              </button>
            </article>
          );
        })}
      </div>
      {!items.length && <p>No matching workloads.</p>}
    </>
  );
}
