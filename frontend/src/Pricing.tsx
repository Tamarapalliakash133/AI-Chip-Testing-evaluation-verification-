import { useState, useEffect } from "react";

const labels = {
  devices: "Devices",
  projects: "Projects",
  datasets: "Dataset versions",
  jobs: "Runs / month",
  seats: "Team seats",
};
const features = {
  Free: ["Standard workloads", "Basic metrics · CSV and JSON"],
  Professional: [
    "All workloads and metrics",
    "Compare chips and save baselines",
    "PDF, CSV and JSON reports",
  ],
  Business: [
    "Everything in Professional",
    "Shared projects and team invites",
    "Member management",
  ],
  Enterprise: [
    "Everything in Business",
    "Custom deployment and integration by agreement",
  ],
};

export function Pricing({ s, api, refresh }) {
  const [automation, showToken] = useState(""),
    [quote, requested] = useState(false);
  const [busy, setBusy] = useState(""),
    [invite, setInvite] = useState(""),
    [members, setMembers] = useState([]);
  const b = s.billing,
    team = s.owner && ["Business", "Enterprise"].includes(s.plan);
  const result = new URLSearchParams(location.search).get("billing");
  const load = () => api("team").then(setMembers);
  useEffect(() => {
    if (team) load();
  }, [team, s.usage.seats]);
  async function action(path: string, plan = "") {
    setBusy(plan || path);
    try {
      const response = await api("billing/" + path, { plan });
      if (response.url) location.assign(response.url);
      else await refresh();
    } finally {
      setBusy("");
    }
  }
  useEffect(() => {
    if (
      ["success", "return"].includes(result) &&
      b.ready &&
      b.customer &&
      s.owner
    )
      action("refresh");
  }, []);
  return (
    <>
      <article>
        <div className="row">
          <h2>{s.plan} workspace</h2>
          {b.status && (
            <span>
              {b.status}{" "}
              {b.expires &&
                " · " +
                  (b.cancelling ? "Ends " : "Period ends ") +
                  new Date(b.expires * 1000).toLocaleDateString()}
            </span>
          )}
          {s.owner && b.customer && b.ready && (
            <>
              <button disabled={!!busy} onClick={() => action("portal")}>
                Manage billing ↗
              </button>
              <button disabled={!!busy} onClick={() => action("refresh")}>
                Refresh subscription
              </button>
            </>
          )}
        </div>
        {result === "cancel" && (
          <p>Checkout cancelled. Your subscription hasn’t changed.</p>
        )}
        {result === "success" && s.plan === "Free" && (
          <p>
            Waiting for Stripe to confirm payment. Access changes only after
            verification.
          </p>
        )}
        <div className="usage">
          {Object.entries(labels).map(([k, title]) => (
            <div key={k}>
              <small>{title}</small>
              <strong>
                {s.usage[k]} / {s.plans[s.plan][k] ?? "∞"}
              </strong>
            </div>
          ))}
        </div>
        <p>
          Usage is shared across projects. Runs reset on the first of each month
          (UTC).
        </p>
      </article>
      <h2 style={{ marginTop: 28 }}>Monthly plans · USD</h2>
      {!b.ready && (
        <p>Stripe payments are not configured yet. Free access is available.</p>
      )}
      {!s.owner && <p>Only the workspace owner can change the subscription.</p>}
      <div className="offers">
        {Object.entries(s.plans).map(([name, p]: [string, any]) => {
          const current = name === s.plan,
            enterprise = name === "Enterprise";
          return (
            <article key={name} className={current ? "current" : ""}>
              <small>
                {current
                  ? "CURRENT PLAN"
                  : name === "Professional"
                    ? "LAUNCH PRICE"
                    : enterprise
                      ? "CUSTOM QUOTE"
                      : "MONTHLY"}
              </small>
              <h2>{name}</h2>
              <strong>
                ${p.price.toLocaleString("en-US")}
                {enterprise ? "+" : ""} <small>/ month</small>
              </strong>
              {name === "Professional" && (
                <p>Launch rate · regular price $49</p>
              )}
              <ul>
                {Object.entries(labels).map(([k, title]) => (
                  <li key={k}>
                    {p[k]?.toLocaleString("en-US") ??
                      (enterprise ? "Custom" : "Unlimited")}{" "}
                    {title.toLowerCase()}
                  </li>
                ))}
                <li>
                  {p.days ? p.days + " days of history" : "Custom history"}
                </li>
                {features[name].map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
              {current ? (
                <button disabled>Current plan</button>
              ) : enterprise ? (
                b.sales ? (
                  <a
                    href={"mailto:" + b.sales + "?subject=Silica%20Enterprise"}
                  >
                    Contact sales ↗
                  </a>
                ) : (
                  <button
                    disabled={!s.owner || quote}
                    onClick={async () => {
                      await api("billing/quote", {});
                      requested(true);
                    }}
                  >
                    {quote ? "Request recorded" : "Request a quote"}
                  </button>
                )
              ) : name === "Free" ||
                s.plan !== "Free" ||
                ["past_due", "unpaid", "incomplete", "paused"].includes(
                  b.status,
                ) ? (
                <button
                  disabled={!s.owner || !b.ready || !b.customer || !!busy}
                  onClick={() => action("portal")}
                >
                  Manage in Stripe ↗
                </button>
              ) : (
                <button
                  className="primary"
                  disabled={!s.owner || !b.ready || !!busy}
                  onClick={() => action("checkout", name)}
                >
                  {busy === name ? "Opening…" : "Subscribe ↗"}
                </button>
              )}
            </article>
          );
        })}
      </div>
      <p>
        Subscriptions renew monthly until cancelled. Stripe handles payment
        details. The launch rate stays in effect for that subscription.
      </p>
      {team && (
        <article>
          <h2>Automation API</h2>
          <p>
            One workspace token for CI runs and reports. Expires after 90 days.
            Creating a new token invalidates the previous one.
          </p>
          <div className="row">
            <button
              onClick={async () =>
                showToken((await api("team/automation", {})).token)
              }
            >
              Issue new token
            </button>
            <button
              onClick={async () => {
                await api("team/automation", { revoke: true });
                showToken("");
              }}
            >
              Revoke token
            </button>
          </div>
          {automation && (
            <>
              <pre>{automation}</pre>
              <button onClick={() => showToken("")}>Hide token</button>
            </>
          )}
        </article>
      )}
      {team && (
        <article>
          <h2>Team access</h2>
          <p>
            Share a one-time code privately. A new teammate enters it during
            registration within 24 hours and gains access to all workspace
            projects.
          </p>
          <button
            onClick={async () =>
              setInvite((await api("team/invite", {})).invite)
            }
          >
            Create invite code
          </button>
          {invite && <pre>{invite}</pre>}
          {members.map((m) => (
            <div className="run" key={m.id}>
              {m.email}
              <button
                onClick={async () => {
                  if (confirm("Remove this member’s workspace access?")) {
                    await api("team/remove/" + m.id, {});
                    load();
                    refresh();
                  }
                }}
              >
                Remove access
              </button>
            </div>
          ))}
        </article>
      )}
    </>
  );
}
