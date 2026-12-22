# Silica — AI hardware evaluation

Silica is a working, self-hosted evaluation application, not yet a production SaaS release. React/TypeScript and Recharts provide the UI. FastAPI, SQLAlchemy and a separate outbound Python runner handle real jobs. The server never treats its own CPU as a connected target. No demo results are seeded.

## Local setup

Use Python 3.11–3.13 and Node 24. From the repository root in PowerShell:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
npm.cmd --prefix frontend ci
npm.cmd --prefix frontend run build
python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
```

Open http://127.0.0.1:8000 and choose Register for a new Free workspace, or Sign in for an existing account. Authentication is enabled by default. Previous guest data remains separate. Only use SILICA_AUTH=0 for isolated local development without billing.

Swagger is at [/docs](http://127.0.0.1:8000/docs), OpenAPI at [/openapi.json](http://127.0.0.1:8000/openapi.json). Development: run `npm.cmd --prefix frontend run dev` with the API on port 8000; Vite proxies HTTP and WebSockets.

### Direct USB board test (no terminal or enrollment key)

Open Hardware in a Web Serial capable desktop browser on localhost or HTTPS. Connect a compatible evaluation board with a data cable, close any serial monitor, choose **Connect USB device**, and select the board's serial port. Keep this tab open. After the known-answer check, choose **Run 20 tests** or use the evaluation wizard and a 2 × 2 FP32 matmul dataset. Disconnect & revoke ends the session. Reloading ends browser access; revoke stale offline entries before reconnecting.

The [example Arduino sketch](frontend/public/SilicaBoard.ino) tests the onboard microcontroller. Save it in a SilicaBoard folder and use the Arduino IDE's board selector and Upload button only on a compatible development board where replacing the current firmware is intended. To test a different component, its firmware must execute the multiplication on that component and identify it. No flashing is performed by the website.

Serial v1: 115200 baud, newline-delimited ASCII. While idle, emit `SILICA/1|board name|component name|matmul-2x2-f32` once per second. The host sends M, eight lowercase hexadecimal sequence digits, a colon, then eight IEEE-754 binary32 words (eight hex digits each, most significant digit first; row-major A then B). Return R, the same sequence and colon, then four result words. Do not send other logs on this port. The host checks [1,2;3,4] × [5,6;7,8] before enrollment. Only inputs go to the board, not golden answers or credentials. Latency includes serialization, USB and browser overhead. This is not chip-only timing or hardware attestation.

### First runner evaluation

1. Select a project or create one under Projects. Each new account has a separate private organization.
2. Under Hardware, generate a key. It is shown only at enrollment. Keep it private. Run the following in a second terminal on the machine being evaluated, from the repository root with its Python environment active:
   ```powershell
   python -m backend.runner http://127.0.0.1:8000 cpu
   ```
   Paste the key at the hidden prompt. A service can instead inject SILICA_TOKEN. A minimal CPU runner needs numpy, psutil, pydantic v2 and httpx. For remote runners use an HTTPS server URL with a trusted certificate. No inbound runner port is required.
3. Wait for Online. Select New evaluation → hardware → built-in matmul → metrics → parameters → review. Start the job. A run can legitimately fail numerical tolerances. Open it to inspect errors, the first 16 expected and actual elements, and live samples. Reports provides JSON (full retained evidence), CSV (metrics), and PDF summaries.
4. To test a failure, create a dataset with the vector below, change 19 to 20, validate and save. Select it in the wizard with batch 1 and float32. Restore 19 and save under the same name to create another version. Comparison includes only matching configurations except device. Professional and Enterprise accounts can pin baselines. Regression displays directional changes, not statistical significance.
5. Ctrl+C stops a runner. After 30 seconds without a heartbeat the UI shows offline. Disconnect revokes its key and cancels associated work. Use one key per device. Parallel jobs require distinct runners. Local guest mode permits 32 enrollments; account limits are unchanged.

### Hardware connection manager

On the target Windows computer double-click [Connect Hardware.cmd](./Connect%20Hardware.cmd) in the configured project. For a separate installation, use Hardware → Download runner, extract the ZIP, then open Start Silica.cmd. It creates a Python environment and installs CPU dependencies. Python 3.11+ with Tk and internet access for first install are required. On Linux/macOS install the ZIP requirements in a virtual environment and run `python -m backend.runner`. No key or server credentials are bundled.

Select one detected runtime target per window. Enter the dashboard URL, paste a new enrollment key and click Connect. Repeat with a new key for another target. Do not reuse a key for a different device. Stop active tests before closing. For headless hosts use `python -m backend.runner --scan`, then pass the listed target instead of cpu. A runtime listing is not proof of workload compatibility: unsupported compilation fails the job, never reroutes it to NumPy.

Install optional packages into the same environment as the runner. Scan again after installing drivers (restart after changing environment variables).

| Target example | Runtime / prerequisites | Workloads |
| --- | --- | --- |
| cpu | NumPy on Intel, AMD or ARM | Built-ins, subject to precision and sensor rules |
| cuda:0, cuda:1 | CUDA or ROCm PyTorch, visible ordinal | PyTorch workloads |
| openvino:GPU, openvino:NPU, openvino:CPU | openvino and corresponding device driver | Matmul, add, ReLU, softmax; FP32/FP16 I/O |
| tpu:0 | JAX and libtpu on a TPU host | Same four operations, FP32 I/O |
| coral:0 | Compatible PyCoral, Edge TPU delegate, locally compiled model | INT8 ReLU only, unit scale, zero offset, fixed [1,N,N] input and output |
| fpga:board0, custom:chip0 | Board-specific driver and local bridge below | Advertised subset of the four graph operations |

OpenVINO and TPU precision denotes input type, not a guarantee of internal arithmetic. For these adapters and the bridge, latency includes synchronous invocation and returning host results, not just kernel time. For Coral set SILICA_CORAL_MODEL on the runner host to a trusted compiled TFLite file. Standard PyCoral packages may require a separate compatible environment or a vendor build. A general classifier cannot serve as the ReLU model.

#### FPGA and custom board interface

The board owner provides a loopback-only HTTP service at 127.0.0.1:8765 (override SILICA_BRIDGE_PORT on the runner). It must use the board SDK to discover, program and execute on the physical chip. Silica does not flash a bitstream, accept uploaded programs or infer board protocols from USB/JTAG. Do not expose this service publicly.

- GET /devices returns a JSON array such as `[{"id":"board0","kind":"fpga","name":"Lab board","runtime":"Vendor SDK","operations":["matmul","add"],"precisions":["float32"],"telemetry":false}]`. List only physically available targets. IDs use letters, digits, hyphens or underscores.
- POST /execute accepts kind, id, operation, dtype, A and B as JSON, with matching square matrices or batches, side length at most 128. Respond after synchronization with kind, id and output (same shape). Only float16/32/64 are accepted. Return an HTTP error on disconnection or unsupported operations. The runner independently compares the result with golden outputs.
- Optional POST /telemetry accepts kind and id. Return temperature (°C), power (W), utilization (%) and memory_mb (MiB); omit unsupported sensors. The runner requests this endpoint only for telemetry-enabled devices.
- The bridge contract is tested with a fixture, not physical verification. USB/PCIe devices with no compatible runtime will not appear as executable targets.

### GPU

Install a compatible CUDA-enabled PyTorch build from [PyTorch](https://pytorch.org/get-started/locally/) on the target and install nvidia-ml-py for NVIDIA telemetry. Run `python -m backend.runner https://your-host cuda`. Select the first visible device via CUDA_VISIBLE_DEVICES before starting. ROCm PyTorch can use the same torch.cuda interface, but AMD sensor collection is not implemented. Verify device identity and availability on your fleet before relying on GPU results. GPU stream event times are not individual kernel traces.

### Datasets

```json
{"test_id":"matmul_001","operation":"matmul","dtype":"float32","inputs":{"A":[[1,2],[3,4]],"B":[[5,6],[7,8]]},"expected_output":[[19,22],[43,50]],"atol":0.00001,"rtol":0.00001}
```

JSON and safe YAML accept an object or array. CSV uses test_id,operation,inputs,expected_output with JSON-encoded array/object fields quoted per CSV rules. Numeric NPY v1 tensors have shape (2,N,N) or (3,N,N) for A,B[,expected] matmul; pickle is disabled. Supply two matching square matrices (2–256), including for unary operations. Up to 100 cases, 5 MB normalized JSON. Omit expected_output for NumPy FP64 generation. Per-vector tolerances override the job settings. Editing inputs does not discard trusted outputs; remove the previous expected_output to regenerate it.

## Measurement conventions

- Operation wall time includes dispatch and synchronization, excludes input construction, reference generation, result download for validation and reporting. Duration covers the runner evaluation including warm-up and monitoring. GPU stream timing uses synchronized PyTorch events. Warm-ups are excluded from latency percentiles. Throughput uses timed operations only.
- Accuracy checks every timed iteration. Relative error uses a denominator floor of 1e-12. Float16 on CPU may be emulated. INT8 is restricted to selected vector operations. CNN and transformer workloads are small synthetic numeric blocks, not trained models. Transfer on CPU means a memory copy. GFLOPS and GB/s are derived from operation counts and elapsed time, not hardware counters.
- CPU utilization and memory are host-wide. NVML readings are device-wide. Missing sensors return null (Unsupported), not synthetic values. Energy is a trapezoidal estimate from power samples; short runs may undersample. Stress requires a readable temperature. Admission checks bound tensor working sets but are not OS-level memory quotas. Use OS/container quotas on dedicated targets. At most 600 recent samples and 10,000 latency values are retained per job.
- Analysis is deterministic and local; no external model calls. A discrepancy is not proof of a hardware fault.

## Deployment and security

Copy .env.example to .env for Compose. Set independent long random hexadecimal SILICA_SECRET and POSTGRES_PASSWORD values, for example using `openssl rand -hex 32` twice. Run `docker compose up --build -d`. The API binds to loopback port 8000. Compose uses PostgreSQL, Redis and Celery for stale-job maintenance. Jobs are claimed from the database, not executed in Celery. Install runners separately. Terminate TLS at a reverse proxy, forward Host and WebSocket upgrades, set SILICA_SECURE=1, restrict request sizes and rate-limit authentication. Do not expose the development server publicly.

Outside Compose, export variables in the process environment. SILICA_DATABASE defaults to silica.db or accepts a postgresql+psycopg URL. Without SILICA_SECRET the signing key changes at startup; set it consistently across workers. Authentication uses scrypt and an eight-hour HttpOnly SameSite cookie. Browser POSTs require X-Silica: 1; runner endpoints use a hashed bearer key. Trust only controlled runners: a runner can read its assigned inputs and report arbitrary results.

Back up the database before upgrades. The fresh schema is created automatically; [002_resources.sql](migrations/002_resources.sql) adds the tenant-scoped JSON resource table to an existing database. The old single-user schema and chipbench.db remain separate; no old data is assigned to a new account. The resources table stores projects, users, runner devices, versioned datasets, jobs with results, and selected audit events. Reports are generated on demand.

## Pricing and Stripe

| Monthly USD | Devices | Projects | Dataset versions | Runs per UTC month | History | Seats |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Free | 1 | 2 | 3 | 50 | 7 days | 1 |
| Professional $29 launch ($49 regular) | 5 | 20 | 100 | 1,000 | 90 days | 1 |
| Business $299 | 25 | Unlimited | Unlimited | 10,000 | 365 days | 10 |
| Enterprise from $2,000 | Custom | Unlimited | Unlimited | Custom | Custom | Custom |

Quotas apply across a workspace. Pending and offline devices occupy slots until revoked. Each submitted run and saved dataset version counts. History limits visibility, not deletion. Free includes basic workloads, summary metrics, CSV and JSON. Paid plans unlock all workloads, advanced metrics, comparisons, baselines and PDF. Professional launch subscriptions renew at $29; there is no automatic increase. Enterprise currently has no numeric caps. Custom services require an agreement.

Business and Enterprise owners can issue single-use 24-hour invite codes for new members from Pricing, remove members and issue one 90-day automation token. Members can work across projects but cannot manage billing. Send Authorization: Bearer TOKEN for state, job submission, status, cancellation and reports. Rotating the token invalidates the previous token.

### Activate payments

1. Set STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET in the untracked .env, initially in Stripe test mode. SILICA_PUBLIC_URL must be the exact application origin (default http://127.0.0.1:8000). Use HTTPS and SILICA_SECURE=1 in production. Hosted Checkout does not require a publishable key. Never put secrets in Vite variables.
2. Configure a Stripe event destination for POST /api/billing/webhook. Subscribe to checkout.session.completed, customer.subscription.created, customer.subscription.updated, customer.subscription.deleted, customer.subscription.paused, customer.subscription.resumed, invoice.paid and invoice.payment_failed. For local testing use `stripe listen --forward-to http://127.0.0.1:8000/api/billing/webhook` and use the listener's signing secret.
3. Activate Stripe's customer portal for payment methods, invoices and cancellation. The server creates the recurring product and price on the first checkout for each self-service plan. Enable switching between those two prices in portal settings once they exist. Do not create duplicate products. The server accepts neither customer IDs nor price amounts from the browser.
4. After editing .env run `docker compose up -d` or restart the local Uvicorn process. Choose Pricing → Subscribe. Verify Checkout, cancellation, renewal and webhooks in Stripe test mode before using live credentials. Keep test and live databases separate. Only a current active or trialing Stripe subscription grants paid access. Cancellation at period end retains access until expiry. The return URL cannot grant access.
5. Optional: set SILICA_SALES_EMAIL for Contact sales. Without it the database stores quote requests as resources of kind quote. For negotiated Enterprise access, set STRIPE_ENTERPRISE_PRICE_ID and arrange that subscription on the linked Stripe customer. A standard checkout creates the linked customer even if the user cancels before payment.

References: [Stripe Checkout](https://docs.stripe.com/api/checkout/sessions/create), [subscription webhooks](https://docs.stripe.com/billing/subscriptions/webhooks), [customer portal](https://docs.stripe.com/customer-management).

## Validation and remaining scope

```powershell
python -m unittest discover -s tests -v
npm.cmd --prefix frontend run build
docker compose config --quiet
```

Tests use a temporary database and real spawned CPU processes. CI checks the build and CPU suite. Before production, validate the GPU adapters and container stack, add independent security and load testing, hard memory enforcement, durable monitoring, complete audit/retention policies, and organization management. ONNX Runtime, FP8/INT4, real LLM inference and token metrics, vendor fault counters, model-backed assistance, and automated report delivery are not implemented. Styling uses custom CSS rather than Tailwind/shadcn.


