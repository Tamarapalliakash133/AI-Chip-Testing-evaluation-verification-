"""Desktop pairing utility. Secrets stay in memory and out of the process arguments."""

import queue
import threading
from .adapters import discover
from .runner import connect


def launch():
    import tkinter as tk
    from tkinter import ttk

    root = tk.Tk()
    root.title("Silica · Hardware connection")
    root.geometry("670x550")
    pane = ttk.Frame(root, padding=24)
    pane.pack(fill="both", expand=True)
    events = queue.Queue()
    devices = []

    def label(text):
        ttk.Label(pane, text=text).pack(anchor="w", pady=(10, 3))

    ttk.Label(pane, text="Connect hardware", font=("Segoe UI", 18, "bold")).pack(
        anchor="w"
    )
    label("Silica server URL · remote hosts require HTTPS")
    url = ttk.Entry(pane)
    url.insert(0, "http://127.0.0.1:8000")
    url.pack(fill="x")
    label("Detected runtime targets")
    combo = ttk.Combobox(pane, state="readonly")
    combo.pack(fill="x")
    label("Enrollment key from Hardware")
    key = ttk.Entry(pane, show="*")
    key.pack(fill="x")
    buttons = ttk.Frame(pane)
    buttons.pack(fill="x", pady=14)
    status = tk.StringVar(value="Discovering hardware…")
    ttk.Label(pane, textvariable=status, wraplength=600).pack(anchor="w")
    label("Driver diagnostics")
    notes = tk.Text(pane, height=8, wrap="word", state="disabled")
    notes.pack(fill="both", expand=True)

    def worker(fn, *args):
        def work():
            try:
                result = fn(*args)
                if result is not None:
                    events.put(("scan", result))
            except Exception as exc:
                events.put(("error", str(exc)))

        threading.Thread(target=work, daemon=True).start()

    def scan():
        pair.config(state="disabled")
        rescan.config(state="disabled")
        status.set("Discovering hardware…")
        worker(discover)

    def start():
        if combo.current() < 0 or not key.get().strip():
            status.set("Select a target and enter the enrollment key.")
            return
        pair.config(state="disabled")
        rescan.config(state="disabled")
        combo.config(state="disabled")
        url.config(state="disabled")
        worker(
            connect,
            url.get().strip(),
            devices[combo.current()]["target"],
            key.get().strip(),
            lambda msg: events.put(("status", msg)),
        )
        key.delete(0, "end")

    def update():
        while not events.empty():
            kind, data = events.get()
            if kind == "scan":
                devices[:] = data[0]
                combo["values"] = [d["target"] + " · " + d["name"] for d in devices]
                if devices:
                    combo.current(0)
                notes.config(state="normal")
                notes.delete("1.0", "end")
                notes.insert("end", "\n".join(data[1]) or "No driver warnings.")
                notes.config(state="disabled")
                status.set(
                    f"{len(devices)} runtime targets found. Choose one per window."
                )
            else:
                status.set(data)
            if kind in ("scan", "error"):
                rescan.config(state="normal")
                combo.config(state="readonly")
                url.config(state="normal")
                pair.config(state="normal" if devices else "disabled")
        root.after(200, update)

    pair = ttk.Button(buttons, text="Connect", command=start)
    pair.pack(side="left")
    rescan = ttk.Button(buttons, text="Scan again", command=scan)
    rescan.pack(side="left", padx=10)
    ttk.Button(buttons, text="Stop and close", command=root.destroy).pack(side="right")
    scan()
    update()
    root.mainloop()
