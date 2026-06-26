import subprocess
import threading
from collections import deque


class MLManager:
    """
    Multi-model manager:
    - self._procs  : dict[model_id -> Popen]
    - self._logs   : shared deque (كل الـ processes بتكتب فيه)
    """

    def __init__(self):
        self._procs: dict[str, subprocess.Popen] = {}
        self._meta: dict[str, dict] = {}  # model_id -> {"model_count": int, ...}
        self._logs = deque(maxlen=4000)

    # ─── internal reader ────────────────────────────────────────────
    def _reader(self, pipe, prefix: str):
        for line in iter(pipe.readline, ""):
            if not line:
                break
            self._logs.append(f"[{prefix}] {line.rstrip()}")
        try:
            pipe.close()
        except Exception:
            pass

    # ─── start one model process ────────────────────────────────────
    def start_one(
        self,
        model_id: str,
        python_exe: str,
        script_path: str,
        args: list[str] | None = None,
        cwd: str | None = None,
        meta: dict | None = None,
    ):
        # لو الـ process بتاعته لسه شغال → ارفض
        if model_id in self._procs and self._procs[model_id].poll() is None:
            return False, f"Model '{model_id}' already running"

        cmd = [python_exe, script_path] + (args or [])
        self._logs.append(f"[{model_id}] Starting...")
        self._logs.append(f"[{model_id}] CMD: " + " ".join(cmd))

        proc = subprocess.Popen(
            cmd,
            cwd=cwd,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            bufsize=1,
            universal_newlines=True,
        )
        self._procs[model_id] = proc
        self._meta[model_id] = meta or {}

        t = threading.Thread(
            target=self._reader, args=(proc.stdout, model_id), daemon=True
        )
        t.start()
        return True, f"Started model '{model_id}'"

    # ─── stop one model process ─────────────────────────────────────
    def stop_one(self, model_id: str):
        proc = self._procs.get(model_id)
        if not proc or proc.poll() is not None:
            return False, f"Model '{model_id}' not running"
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()
        return True, f"Stopped model '{model_id}'"

    # ─── stop ALL ───────────────────────────────────────────────────
    def stop_all(self):
        stopped = []
        for mid, proc in list(self._procs.items()):
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait()
                stopped.append(mid)
        return True, f"Stopped: {stopped}" if stopped else "Nothing was running"

    # ─── status ─────────────────────────────────────────────────────
    def status(self):
        """
        Returns:
          running (bool) - True لو في أي process شغال
          models  (list) - تفاصيل كل موديل (وكل process ممكن يحتوي أكتر من موديل جوّاه)
        """
        models = []
        any_running = False
        for mid, proc in list(self._procs.items()):
            is_running = proc.poll() is None
            if is_running:
                any_running = True
            meta = self._meta.get(mid, {})
            models.append({
                "id": mid,
                "running": is_running,
                "exit_code": None if is_running else proc.poll(),
                "model_count": meta.get("model_count", 1),
            })
        return {"running": any_running, "models": models}

    # ─── logs ───────────────────────────────────────────────────────
    def get_logs(self, limit: int = 200):
        return list(self._logs)[-limit:]

    # ─── legacy single-model helpers (backward compat) ──────────────
    def start(self, python_exe, script_path, args=None, cwd=None):
        return self.start_one("default", python_exe, script_path, args, cwd)

    def stop(self):
        return self.stop_all()
