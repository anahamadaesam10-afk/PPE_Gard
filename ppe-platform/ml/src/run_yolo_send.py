import time
import cv2
import json
import math
import os
import requests
from ultralytics import YOLO
from datetime import datetime
from pathlib import Path
import argparse

# ====== PATHS (ABSOLUTE) ======
SRC_DIR = Path(__file__).resolve().parent
ML_DIR = SRC_DIR.parent
PROJECT_ROOT = ML_DIR.parent
BACKEND_DIR = PROJECT_ROOT / "backend"
SNAP_DIR = BACKEND_DIR / "static" / "snapshots"
SNAP_DIR.mkdir(parents=True, exist_ok=True)
SNAP_URL_PREFIX = "/static/snapshots"

# ── ML_DEVICE: اقرأ من .env — 0=GPU | cpu=بدون GPU ──
_dev_env = os.getenv("ML_DEVICE", "0")
ML_DEVICE = int(_dev_env) if _dev_env.isdigit() else _dev_env


def parse_args():
    p = argparse.ArgumentParser()

    p.add_argument("--api", default="http://127.0.0.1:8000")
    p.add_argument("--camera", default="cam-01")

    # ── Dynamic N Models ──
    # --models         "model1.pt,model2.pt,model3.pt"
    # --trackers       "tracker.yaml"  (shared) OR "t1.yaml,t2.yaml,t3.yaml"
    # --labels         "PPE,Fire,Weapon"
    # --violations-list "NO-Hardhat,NO-Vest|fire,smoke|gun,knife"  (pipe = per model)
    p.add_argument("--models", required=True,
                   help="Comma-separated paths to YOLO model files.")
    p.add_argument("--trackers", required=True,
                   help="Comma-separated tracker yamls (one per model OR single shared).")
    p.add_argument("--labels", default="",
                   help="Comma-separated display labels per model. e.g. PPE,Fire,Weapon")
    p.add_argument("--violations-list", default="",
                   help="Pipe-separated violation classes per model. e.g. NO-Hardhat,NO-Vest|fire,smoke")

    p.add_argument("--source", default="0")
    p.add_argument("--conf", type=float, default=0.4)
    p.add_argument("--resize", default="1280x720")
    p.add_argument("--threshold", type=float, default=4.0)
    p.add_argument("--clear", type=float, default=10.0)

    # ── Proximity rules (JSON) ──
    p.add_argument("--proximity-rules", default="[]",
                   help="JSON array of proximity rules.")

    # ── Absence rules (JSON) ──
    p.add_argument("--absence-rules", default="[]",
                   help="JSON: person present but target class absent -> violation.")

    # ── Zone rules (JSON) ──
    p.add_argument("--zone-rules", default="[]",
                   help="JSON: target class must be in a relative zone of the person box.")

    return p.parse_args()


# ====== HELPERS ======
def post_violation(api_base, camera_id, vtype, snapshot_path=None, track_id=0):
    payload = {
        "camera_id": camera_id,
        "track_id": int(track_id),
        "violation_type": vtype,
        "snapshot_path": snapshot_path,
    }
    try:
        r = requests.post(f"{api_base}/api/violations", json=payload, timeout=5)
        print("POST", vtype, "track", track_id, "->", r.status_code)
    except Exception as e:
        print("POST ERROR:", e)


def center(box):
    x1, y1, x2, y2 = box
    return ((x1 + x2) / 2.0, (y1 + y2) / 2.0)


def point_in_box(px, py, box):
    x1, y1, x2, y2 = box
    return (x1 <= px <= x2) and (y1 <= py <= y2)


def box_edge_distance(box1, box2):
    """
    Minimum distance between the edges of two bounding boxes.
    Returns 0 when boxes overlap.
    """
    ax1, ay1, ax2, ay2 = box1
    bx1, by1, bx2, by2 = box2
    dx = max(0.0, max(ax1, bx1) - min(ax2, bx2))
    dy = max(0.0, max(ay1, by1) - min(ay2, by2))
    return math.sqrt(dx * dx + dy * dy)


def save_snapshot(camera_id, image, human_id, vtype):
    ts = datetime.now().strftime("%Y%m%d_%H%M%S_%f")
    safe_type = vtype.replace(" ", "_").replace("/", "_")
    filename = f"{camera_id}_p{human_id}_{safe_type}_{ts}.jpg"
    filepath = SNAP_DIR / filename
    ok = cv2.imwrite(str(filepath), image)
    if ok:
        print("[SNAP] ✅ Saved:", filepath)
    else:
        print("[SNAP] ❌ Failed:", filepath)
    return f"{SNAP_URL_PREFIX}/{filename}"


# ======================================================
# Per-model state tracker (one instance per YOLO model)
# ======================================================
class ModelTracker:
    def __init__(self, model_path, tracker_path, violation_classes,
                 threshold_seconds, clear_seconds, conf, label="M1"):
        self.model = YOLO(str(model_path))
        self.tracker_path = str(tracker_path)
        self.conf = conf
        self.threshold = threshold_seconds
        self.clear = clear_seconds
        self.label = label

        # Resolve person class id
        self.PERSON_ID = None
        for k, v in self.model.names.items():
            if v.lower() == "person":
                self.PERSON_ID = int(k)
                break

        BODY_PART_NAMES = {
            "head", "face", "hands", "hand", "foot", "feet",
            "ear", "eyes", "body", "torso",
        }
        raw_violations = set([s.strip() for s in violation_classes if s.strip()])
        self.violation_classes = raw_violations - BODY_PART_NAMES
        excluded = raw_violations & BODY_PART_NAMES
        if excluded:
            print(f"[{label}] ⚠️  Excluded body-part class(es) from violations: {excluded}")

        print(f"[{label}] Model classes: {self.model.names}")
        print(f"[{label}] PERSON_ID = {self.PERSON_ID}")
        print(f"[{label}] Violations = {self.violation_classes}")

        self.NO_PERSON_CLASS = (self.PERSON_ID is None)

        self.state = {}
        self.active_violations = set()
        self.last_seen_bad = {}
        self.id_map = {}
        self.next_human_id = 1
        self._last_seen_tid: dict = {}   # tid -> timestamp, for cleanup

    def _cleanup_stale_tracks(self, now: float, max_age: float = 30.0):
        """امسح tracks اللي مشوفناهاش من أكتر من max_age ثانية — يمنع memory leak في فيديوهات طويلة"""
        stale = [tid for tid, t in self._last_seen_tid.items() if now - t > max_age]
        for tid in stale:
            self._last_seen_tid.pop(tid, None)
            self.id_map.pop(tid, None)
            # امسح state و last_seen_bad للـ keys المرتبطة بالـ tid
            stale_keys = [k for k in self.state if str(tid) in str(k)]
            for k in stale_keys:
                self.state.pop(k, None)
                self.last_seen_bad.pop(k, None)

    def process_frame(self, frame):
        """
        Run inference on frame.
        Returns:
          annotated_frame  – frame with bounding boxes drawn
          pending          – list of (human_id, violation_type) newly triggered
          all_detections   – list of {name, box, tid} for ALL detected objects
        """
        results = self.model.track(
            frame,
            device=ML_DEVICE,
            conf=self.conf,
            persist=True,
            verbose=False,
            tracker=self.tracker_path,
        )
        r = results[0]

        persons = []
        viol_boxes = []
        all_detections = []   # ← NEW: every detected object this frame

        if r.boxes is not None and len(r.boxes) > 0:
            cls_ids = r.boxes.cls.tolist()
            xyxy = r.boxes.xyxy.tolist()
            track_ids = r.boxes.id.tolist() if r.boxes.id is not None else None

            for i, cid in enumerate(cls_ids):
                name = self.model.names.get(int(cid), str(int(cid)))
                x1, y1, x2, y2 = xyxy[i]
                tid = int(track_ids[i]) if track_ids else i

                all_detections.append({"name": name, "box": (x1, y1, x2, y2), "tid": tid})

                if not self.NO_PERSON_CLASS and int(cid) == self.PERSON_ID:
                    persons.append({"tid": tid, "box": (x1, y1, x2, y2)})

                if name in self.violation_classes:
                    viol_boxes.append({"name": name, "box": (x1, y1, x2, y2), "tid": tid})

        now = time.time()

        # ── تحديث آخر وقت شفنا فيه كل track + cleanup الـ stale tracks كل 30 ثانية
        for det in all_detections:
            self._last_seen_tid[det["tid"]] = now
        self._cleanup_stale_tracks(now)

        for p in persons:
            tid = p["tid"]
            if tid not in self.id_map:
                self.id_map[tid] = self.next_human_id
                self.next_human_id += 1
        bad_now = set()

        for vb in viol_boxes:
            if self.NO_PERSON_CLASS:
                tid_key = vb["tid"]
                if tid_key not in self.id_map:
                    self.id_map[tid_key] = self.next_human_id
                    self.next_human_id += 1
                bad_now.add((self.id_map[tid_key], vb["name"]))
            else:
                vx, vy = center(vb["box"])
                linked_tid = None
                for p in persons:
                    if point_in_box(vx, vy, p["box"]):
                        linked_tid = p["tid"]
                        break
                if linked_tid is not None:
                    human_tid = self.id_map.get(linked_tid)
                    if human_tid is not None:
                        bad_now.add((human_tid, vb["name"]))

        for key in bad_now:
            self.last_seen_bad[key] = now

        to_clear = set()
        for key in list(self.active_violations):
            last = self.last_seen_bad.get(key)
            if last is None or (now - last) >= self.clear:
                to_clear.add(key)
        for key in to_clear:
            self.active_violations.discard(key)
            if key in self.state:
                self.state[key]["bad_time"] = 0.0
                self.state[key]["last"] = now

        pending = []
        for key in bad_now:
            st = self.state.get(key, {"last": now, "bad_time": 0.0})
            dt = max(0.0, now - st["last"])
            st["last"] = now
            st["bad_time"] += dt
            if st["bad_time"] >= self.threshold and key not in self.active_violations:
                pending.append((key[0], key[1]))
                self.active_violations.add(key)
                st["bad_time"] = self.threshold
            self.state[key] = st

        # نخفي كل الـ labels اللي YOLO بيرسمها تلقائياً ونرسم بنفسنا
        annotated = r.plot(labels=False, conf=False, line_width=2)

        # ── ارسم الـ labels يدوياً على كل box ──
        if r.boxes is not None and len(r.boxes) > 0:
            cls_ids_draw  = r.boxes.cls.tolist()
            xyxy_draw     = r.boxes.xyxy.tolist()
            conf_draw     = r.boxes.conf.tolist()
            track_ids_draw = r.boxes.id.tolist() if r.boxes.id is not None else None

            for i, cid in enumerate(cls_ids_draw):
                name  = self.model.names.get(int(cid), str(int(cid)))
                x1, y1, x2, y2 = map(int, xyxy_draw[i])
                conf  = conf_draw[i]
                tid   = int(track_ids_draw[i]) if track_ids_draw else i
                human_id_label = self.id_map.get(tid)

                # لو person ومعروف الـ ID → اكتب "id:N person conf"
                # لو violation → اكتب اسم الكلاس بس بدون track id
                if int(cid) == self.PERSON_ID and human_id_label is not None:
                    label = f"id:{human_id_label} {name} {conf:.2f}"
                elif int(cid) == self.PERSON_ID:
                    label = f"{name} {conf:.2f}"   # person لسه ما اتعرفش
                else:
                    label = f"{name} {conf:.2f}"   # violation class — بدون track id

                (tw, th), _ = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, 0.55, 1)
                cv2.rectangle(annotated, (x1, y1 - th - 8), (x1 + tw + 6, y1), (0, 0, 0), -1)
                cv2.putText(annotated, label, (x1 + 3, y1 - 4),
                            cv2.FONT_HERSHEY_SIMPLEX, 0.55, (0, 255, 255), 1)

        # Overlay Human ID on person boxes
        if (r.boxes is not None and len(r.boxes) > 0
                and self.PERSON_ID is not None):
            cls_ids2 = r.boxes.cls.tolist()
            xyxy2 = r.boxes.xyxy.tolist()
            track_ids2 = r.boxes.id.tolist() if r.boxes.id is not None else None
            for i, cid in enumerate(cls_ids2):
                if int(cid) == self.PERSON_ID:
                    x1, y1, x2, y2 = map(int, xyxy2[i])
                    tracker_tid = int(track_ids2[i]) if track_ids2 else 0
                    human_tid = self.id_map.get(tracker_tid, tracker_tid)
                    text = f"ID:{human_tid}"
                    tx, ty = x1 + 5, y1 + 25
                    tx, ty = max(0, tx), max(25, ty)
                    (tw, th), _ = cv2.getTextSize(
                        text, cv2.FONT_HERSHEY_SIMPLEX, 0.8, 2)
                    cv2.rectangle(annotated,
                                  (tx - 2, ty - th - 6), (tx + tw + 4, ty + 4),
                                  (0, 0, 0), -1)
                    cv2.putText(annotated, text, (tx, ty),
                                cv2.FONT_HERSHEY_SIMPLEX, 0.8, (0, 255, 0), 2)

        return annotated, pending, all_detections


# ======================================================
# Proximity Violation Engine
# ======================================================
class ProximityEngine:
    """
    Checks proximity rules across detections from one or two models.
    Each rule:
      name         – violation_type string
      class1       – class name from any model
      class2       – class name from any model
      max_distance – pixel threshold (edge-to-edge)
      threshold    – seconds both must be close before firing
      clear        – seconds they must be far before resetting
    """

    def __init__(self, rules: list, id_maps: list):
        """
        rules    – list of dicts parsed from --proximity-rules JSON
        id_maps  – list of references to each ModelTracker's id_map (for person IDs)
        """
        self.rules = rules
        self.id_maps = id_maps  # [tracker1.id_map, tracker2.id_map] or [tracker1.id_map]

        # state per (rule_name, tid_A, tid_B)
        self.state          = {}   # key -> {"last": t, "bad_time": float}
        self.active         = set()
        self.last_seen_bad  = {}

        # next internal id for non-person objects
        self._next_id = 1000

    def _get_human_label(self, tid, det_name):
        """Return a human-readable entity label (uses person ID if available)."""
        for imap in self.id_maps:
            if tid in imap:
                return imap[tid]
        return None  # الـ tracker لسه معداش على الشخص ده

    def process(self, detections_all: list, display_frame, now: float):
        """
        detections_all – combined list from both models: {name, box, tid}
        display_frame  – the already-merged BGR frame (will be drawn on in-place)
        Returns:
          pending_violations – list of (entity_label, violation_name, pair_info)
        """
        if not self.rules:
            return []

        pending = []

        for rule in self.rules:
            c1 = rule.get("class1", "").strip().lower()
            c2 = rule.get("class2", "").strip().lower()
            max_dist  = float(rule.get("max_distance", 150))
            threshold = float(rule.get("threshold", 4.0))
            clear_sec = float(rule.get("clear", 10.0))
            rule_name = rule.get("name", f"Proximity:{c1}+{c2}")

            # Gather matching boxes
            boxes1 = [d for d in detections_all if d["name"].strip().lower() == c1]
            boxes2 = [d for d in detections_all if d["name"].strip().lower() == c2]

            if not boxes1 or not boxes2:
                continue

            # Check every pair
            close_pairs = []
            seen_keys = set()
            for d1 in boxes1:
                for d2 in boxes2:
                    if d1 is d2:
                        continue
                    dist = box_edge_distance(d1["box"], d2["box"])
                    if dist <= max_dist:
                        # Canonical pair key (order-independent)
                        key = (rule_name,
                               min(d1["tid"], d2["tid"]),
                               max(d1["tid"], d2["tid"]))
                        if key not in seen_keys:
                            seen_keys.add(key)
                            close_pairs.append((key, d1, d2, dist))

            # Update timing for close pairs
            for key_tuple, d1, d2, dist in close_pairs:
                key = key_tuple
                self.last_seen_bad[key] = now

                st = self.state.get(key, {"last": now, "bad_time": 0.0})
                dt = max(0.0, now - st["last"])
                st["last"] = now
                st["bad_time"] += dt

                if st["bad_time"] >= threshold and key not in self.active:
                    lbl = self._get_human_label(d1["tid"], d1["name"])
                    if lbl is None:
                        # الـ id_map لسه مش جاهز — استنى فريم جاي
                        self.state[key] = st
                        continue
                    pending.append((lbl, rule_name, (d1, d2)))
                    self.active.add(key)
                    st["bad_time"] = threshold

                    # Draw red warning line between box centers
                    c1x = int((d1["box"][0] + d1["box"][2]) / 2)
                    c1y = int((d1["box"][1] + d1["box"][3]) / 2)
                    c2x = int((d2["box"][0] + d2["box"][2]) / 2)
                    c2y = int((d2["box"][1] + d2["box"][3]) / 2)
                    cv2.line(display_frame, (c1x, c1y), (c2x, c2y),
                             (0, 0, 255), 3, cv2.LINE_AA)
                    warn = f"⚠ {rule_name}"
                    mid_x = (c1x + c2x) // 2
                    mid_y = (c1y + c2y) // 2
                    (tw, th), _ = cv2.getTextSize(warn, cv2.FONT_HERSHEY_SIMPLEX, 0.65, 2)
                    cv2.rectangle(display_frame,
                                  (mid_x - tw // 2 - 4, mid_y - th - 8),
                                  (mid_x + tw // 2 + 4, mid_y + 4),
                                  (0, 0, 0), -1)
                    cv2.putText(display_frame, warn,
                                (mid_x - tw // 2, mid_y),
                                cv2.FONT_HERSHEY_SIMPLEX, 0.65, (0, 80, 255), 2)

                self.state[key] = st

            # Draw proximity line for currently-active pairs (even after threshold)
            for key_tuple, d1, d2, dist in close_pairs:
                key = key_tuple
                if key in self.active:
                    c1x = int((d1["box"][0] + d1["box"][2]) / 2)
                    c1y = int((d1["box"][1] + d1["box"][3]) / 2)
                    c2x = int((d2["box"][0] + d2["box"][2]) / 2)
                    c2y = int((d2["box"][1] + d2["box"][3]) / 2)
                    cv2.line(display_frame, (c1x, c1y), (c2x, c2y),
                             (0, 0, 255), 2, cv2.LINE_AA)

            # Clear pairs that are no longer close
            to_clear = set()
            for key in list(self.active):
                k_rule = key[0]
                if k_rule != rule_name:
                    continue
                last = self.last_seen_bad.get(key)
                if last is None or (now - last) >= clear_sec:
                    to_clear.add(key)
            for key in to_clear:
                self.active.discard(key)
                if key in self.state:
                    self.state[key]["bad_time"] = 0.0
                    self.state[key]["last"] = now

        return pending


# ======================================================
# Absence Violation Engine
# ======================================================
class AbsenceEngine:
    """
    للكل person مرئي: لو الـ absent_class مش موجود في نفس الفريم
    جنبه (أو مش داخل/قريب من box-ه) → تتسجل مخالفة.

    المنطق:
      - كل person ليه tracker_id.
      - كل فريم نشوف لو فيه box من absent_class مركزها جوّا box الـ person.
      - لو مفيش → الـ person "bad".
      - الـ threshold/clear نفس المنطق المعتاد.
    """

    def __init__(self, rules: list, id_maps: list):
        self.rules   = rules
        self.id_maps = id_maps
        self.state   = {}   # (rule_name, person_tid) → {last, bad_time}
        self.active  = set()
        self.last_seen_bad = {}

    def _human_label(self, tid):
        for imap in self.id_maps:
            if tid in imap:
                return imap[tid]
        return None   # الـ tracker لسه معداش على الشخص ده

    def process(self, detections_all: list, display_frame, now: float):
        """Returns list of (human_label, violation_name)"""
        if not self.rules:
            return []
        pending = []

        for rule in self.rules:
            person_cls  = rule.get("person_class", "person").strip().lower()
            absent_cls  = rule.get("absent_class", "").strip().lower()
            threshold   = float(rule.get("threshold", 4.0))
            clear_sec   = float(rule.get("clear", 10.0))
            rule_name   = rule.get("name", f"No {absent_cls}")

            if not absent_cls:
                continue

            persons  = [d for d in detections_all if d["name"].strip().lower() == person_cls]
            presents = [d for d in detections_all if d["name"].strip().lower() == absent_cls]

            if not persons:
                continue

            for p in persons:
                ptid = p["tid"]
                px1, py1, px2, py2 = p["box"]

                # Check if the absent_class center falls inside person box
                covered = False
                for pp in presents:
                    cx = (pp["box"][0] + pp["box"][2]) / 2
                    cy = (pp["box"][1] + pp["box"][3]) / 2
                    if point_in_box(cx, cy, p["box"]):
                        covered = True
                        break

                key = (rule_name, ptid)

                if not covered:
                    # Person is "bad" — accumulate bad_time
                    self.last_seen_bad[key] = now
                    st = self.state.get(key, {"last": now, "bad_time": 0.0})
                    dt = max(0.0, now - st["last"])
                    st["last"] = now
                    st["bad_time"] += dt

                    if st["bad_time"] >= threshold and key not in self.active:
                        lbl = self._human_label(ptid)
                        if lbl is None:
                            # الـ id_map لسه مش جاهز — استنى فريم جاي
                            self.state[key] = st
                            continue
                        pending.append((lbl, rule_name))
                        self.active.add(key)
                        st["bad_time"] = threshold

                        # Draw red badge on person box
                        bx, by = int(px1), max(int(py1) - 24, 0)
                        label_text = f"✗ {rule_name}"
                        (tw, th), _ = cv2.getTextSize(
                            label_text, cv2.FONT_HERSHEY_SIMPLEX, 0.6, 2)
                        cv2.rectangle(display_frame,
                                      (bx, by - th - 4),
                                      (bx + tw + 8, by + 4),
                                      (0, 0, 200), -1)
                        cv2.putText(display_frame, label_text,
                                    (bx + 4, by),
                                    cv2.FONT_HERSHEY_SIMPLEX, 0.6,
                                    (255, 255, 255), 2)

                    self.state[key] = st

                else:
                    # Covered — start clearing
                    last = self.last_seen_bad.get(key)
                    if key in self.active:
                        if last is None or (now - last) >= clear_sec:
                            self.active.discard(key)
                            if key in self.state:
                                self.state[key]["bad_time"] = 0.0
                                self.state[key]["last"] = now
                    elif key in self.state:
                        # Not yet fired, reset counter
                        self.state[key]["bad_time"] = 0.0
                        self.state[key]["last"] = now

        return pending


# ======================================================
# Zone Violation Engine
# ======================================================
class ZoneEngine:
    """
    كلاس X لازم يكون في منطقة نسبية من box الـ person.
    مثال: helmet لازم مركزه يكون في الـ 35% العلوية (top zone).

    zone: "top" | "bottom" | "left" | "right"
    zone_pct: 0.0–1.0  (نسبة الارتفاع أو العرض)
    """

    def __init__(self, rules: list, id_maps: list):
        self.rules   = rules
        self.id_maps = id_maps
        self.state   = {}
        self.active  = set()
        self.last_seen_bad = {}

    def _human_label(self, tid):
        for imap in self.id_maps:
            if tid in imap:
                return imap[tid]
        return None   # الـ tracker لسه معداش على الشخص ده

    def _in_zone(self, target_center, person_box, zone, zone_pct):
        """Return True if target_center is inside the specified zone of person_box."""
        px1, py1, px2, py2 = person_box
        cx, cy = target_center
        ph = py2 - py1
        pw = px2 - px1

        if zone == "top":
            return py1 <= cy <= py1 + ph * zone_pct
        elif zone == "bottom":
            return py2 - ph * zone_pct <= cy <= py2
        elif zone == "left":
            return px1 <= cx <= px1 + pw * zone_pct
        elif zone == "right":
            return px2 - pw * zone_pct <= cx <= px2
        return False

    def process(self, detections_all: list, display_frame, now: float):
        if not self.rules:
            return []
        pending = []

        for rule in self.rules:
            person_cls  = rule.get("person_class", "person").strip().lower()
            target_cls  = rule.get("target_class", "").strip().lower()
            zone        = rule.get("zone", "top").strip().lower()
            zone_pct    = float(rule.get("zone_pct", 0.35))
            threshold   = float(rule.get("threshold", 4.0))
            clear_sec   = float(rule.get("clear", 10.0))
            rule_name   = rule.get("name", f"{target_cls} wrong zone")

            if not target_cls:
                continue

            persons = [d for d in detections_all if d["name"].strip().lower() == person_cls]
            targets = [d for d in detections_all if d["name"].strip().lower() == target_cls]

            if not persons:
                continue

            for p in persons:
                ptid = p["tid"]
                px1, py1, px2, py2 = p["box"]

                # Find any target whose center is inside this person's box at all
                linked_targets = []
                for t in targets:
                    cx = (t["box"][0] + t["box"][2]) / 2
                    cy = (t["box"][1] + t["box"][3]) / 2
                    if point_in_box(cx, cy, p["box"]):
                        linked_targets.append((t, cx, cy))

                # "bad" cases:
                # 1. target found on person but NOT in the correct zone
                # 2. target found somewhere else (on another person) but NOT on this person
                # 3. target completely absent from the frame
                bad = False
                if linked_targets:
                    # Helmet is on this person — check if it's in the right zone
                    in_zone = any(
                        self._in_zone((cx, cy), p["box"], zone, zone_pct)
                        for (_, cx, cy) in linked_targets
                    )
                    bad = not in_zone
                else:
                    # No target linked to this person at all → always bad
                    # (covers: target on another person, or target absent entirely)
                    bad = True

                key = (rule_name, ptid)

                if bad:
                    self.last_seen_bad[key] = now
                    st = self.state.get(key, {"last": now, "bad_time": 0.0})
                    dt = max(0.0, now - st["last"])
                    st["last"] = now
                    st["bad_time"] += dt

                    if st["bad_time"] >= threshold and key not in self.active:
                        lbl = self._human_label(ptid)
                        if lbl is None:
                            # الـ id_map لسه مش جاهز — استنى فريم جاي
                            self.state[key] = st
                            continue
                        pending.append((lbl, rule_name))
                        self.active.add(key)
                        st["bad_time"] = threshold

                        # Draw zone indicator on person box
                        ph = py2 - py1
                        pw = px2 - px1
                        if zone == "top":
                            zy1, zy2 = int(py1), int(py1 + ph * zone_pct)
                            zx1, zx2 = int(px1), int(px2)
                        elif zone == "bottom":
                            zy1, zy2 = int(py2 - ph * zone_pct), int(py2)
                            zx1, zx2 = int(px1), int(px2)
                        elif zone == "left":
                            zy1, zy2 = int(py1), int(py2)
                            zx1, zx2 = int(px1), int(px1 + pw * zone_pct)
                        else:  # right
                            zy1, zy2 = int(py1), int(py2)
                            zx1, zx2 = int(px2 - pw * zone_pct), int(px2)

                        # Draw expected zone as semi-transparent blue rectangle
                        overlay = display_frame.copy()
                        cv2.rectangle(overlay, (zx1, zy1), (zx2, zy2),
                                      (255, 140, 0), -1)
                        cv2.addWeighted(overlay, 0.25, display_frame, 0.75,
                                        0, display_frame)
                        cv2.rectangle(display_frame, (zx1, zy1), (zx2, zy2),
                                      (255, 140, 0), 2)

                        label_text = f"✗ {rule_name}"
                        bx, by = int(px1), max(int(py1) - 44, 0)
                        (tw, th), _ = cv2.getTextSize(
                            label_text, cv2.FONT_HERSHEY_SIMPLEX, 0.6, 2)
                        cv2.rectangle(display_frame,
                                      (bx, by - th - 4),
                                      (bx + tw + 8, by + 4),
                                      (0, 100, 220), -1)
                        cv2.putText(display_frame, label_text,
                                    (bx + 4, by),
                                    cv2.FONT_HERSHEY_SIMPLEX, 0.6,
                                    (255, 255, 255), 2)

                    self.state[key] = st

                else:
                    last = self.last_seen_bad.get(key)
                    if key in self.active:
                        if last is None or (now - last) >= clear_sec:
                            self.active.discard(key)
                            if key in self.state:
                                self.state[key]["bad_time"] = 0.0
                                self.state[key]["last"] = now
                    elif key in self.state:
                        self.state[key]["bad_time"] = 0.0
                        self.state[key]["last"] = now

        return pending
def main():
    args = parse_args()

    API_BASE  = args.api
    CAMERA_ID = args.camera

    w_str, h_str = args.resize.lower().split("x")
    RESIZE_TO = (int(w_str), int(h_str))

    # ── Parse N models ──
    model_paths = [p.strip() for p in args.models.split(",") if p.strip()]
    tracker_paths_raw = [t.strip() for t in args.trackers.split(",") if t.strip()]
    labels_raw = [l.strip() for l in args.labels.split(",") if l.strip()]
    violations_raw = [v.strip() for v in args.violations_list.split("|")]

    if not model_paths:
        print("❌ No models provided via --models"); return

    # If only one tracker given, share it across all models
    if len(tracker_paths_raw) == 1:
        tracker_paths_raw = tracker_paths_raw * len(model_paths)

    # Pad labels & violations to match number of models
    while len(labels_raw) < len(model_paths):
        labels_raw.append(f"Model {len(labels_raw)+1}")
    while len(violations_raw) < len(model_paths):
        violations_raw.append("")

    # Parse proximity / absence / zone rules
    try:
        proximity_rules = json.loads(args.proximity_rules)
        if not isinstance(proximity_rules, list): proximity_rules = []
    except Exception as e:
        print(f"[PROXIMITY] ⚠️  Failed to parse: {e}"); proximity_rules = []

    try:
        absence_rules = json.loads(args.absence_rules)
        if not isinstance(absence_rules, list): absence_rules = []
    except Exception as e:
        print(f"[ABSENCE] ⚠️  Failed to parse: {e}"); absence_rules = []

    try:
        zone_rules = json.loads(args.zone_rules)
        if not isinstance(zone_rules, list): zone_rules = []
    except Exception as e:
        print(f"[ZONE] ⚠️  Failed to parse: {e}"); zone_rules = []

    if absence_rules:
        print(f"[ABSENCE] Loaded {len(absence_rules)} rule(s):")
        for r in absence_rules:
            print(f"  • {r.get('name')} | absent={r.get('absent_class')}")

    if zone_rules:
        print(f"[ZONE] Loaded {len(zone_rules)} rule(s):")
        for r in zone_rules:
            print(f"  • {r.get('name')} | target={r.get('target_class')} zone={r.get('zone')} {int(float(r.get('zone_pct',0.35))*100)}%")

    if proximity_rules:
        print(f"[PROXIMITY] Loaded {len(proximity_rules)} rule(s):")
        for r in proximity_rules:
            print(f"  • {r.get('name')} | {r.get('class1')} <-> {r.get('class2')} max_dist={r.get('max_distance')}px")

    src = str(args.source).strip()
    VIDEO_SOURCE = 0 if src == "0" else src

    # ── Load all trackers dynamically ──
    trackers = []
    for i, (mp, tp, lbl, viol_str) in enumerate(
            zip(model_paths, tracker_paths_raw, labels_raw, violations_raw)):

        m_path = Path(mp)
        t_path = Path(tp)

        if not m_path.exists():
            print(f"❌ Model {i+1} not found: {m_path}"); continue
        if not t_path.exists():
            print(f"❌ Tracker {i+1} not found: {t_path}"); continue

        viol_list = [v.strip() for v in viol_str.split(",") if v.strip()]

        t = ModelTracker(
            model_path=m_path,
            tracker_path=t_path,
            violation_classes=viol_list,
            threshold_seconds=args.threshold,
            clear_seconds=args.clear,
            conf=args.conf,
            label=lbl,
        )
        trackers.append(t)
        print(f"✅ Loaded Model {i+1}: {m_path.name} | label={lbl} | violations={viol_list}")

    if not trackers:
        print("❌ No valid models loaded. Exiting."); return

    # ── Smart rule engines (global across ALL models) ──
    id_maps = [t.id_map for t in trackers]
    proximity_engine = ProximityEngine(proximity_rules, id_maps)
    absence_engine   = AbsenceEngine(absence_rules, id_maps)
    zone_engine      = ZoneEngine(zone_rules, id_maps)

    cap = cv2.VideoCapture(VIDEO_SOURCE)
    if not cap.isOpened():
        print("❌ Failed to open video source:", VIDEO_SOURCE); return

    IS_FILE = isinstance(VIDEO_SOURCE, str)   # True = فيديو ملف، False = كاميرا

    print(f"✅ Running with {len(trackers)} model(s) — press Q to quit")

    while True:
        ok, frame = cap.read()
        if not ok:
            if IS_FILE:
                # ✅ الفيديو خلص — ارجع للأول وكمّل
                print("🔁 Video ended — restarting from beginning")
                cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
                continue
            else:
                # ✅ الكاميرا انقطعت — حاول تتصل تاني
                print("⚠️  Webcam read failed — retrying in 2s...")
                cap.release()
                time.sleep(2)
                cap = cv2.VideoCapture(VIDEO_SOURCE)
                if not cap.isOpened():
                    print("❌ Could not reconnect to webcam — exiting")
                    break
                continue

        frame = cv2.resize(frame, RESIZE_TO)

        # ── Run ALL models ──
        all_dets     = []
        all_pending  = []
        display      = None

        for i, tracker in enumerate(trackers):
            ann, pending, dets = tracker.process_frame(frame)
            all_dets    += dets
            all_pending += pending

            if display is None:
                # First model: use its annotation as base
                display = ann.copy()
            else:
                # Merge subsequent model annotations on top
                diff_mask  = cv2.absdiff(ann, frame)
                gray_diff  = cv2.cvtColor(diff_mask, cv2.COLOR_BGR2GRAY)
                _, mask    = cv2.threshold(gray_diff, 15, 255, cv2.THRESH_BINARY)
                kernel     = cv2.getStructuringElement(cv2.MORPH_RECT, (3, 3))
                mask       = cv2.dilate(mask, kernel, iterations=1)
                mask_3ch   = cv2.merge([mask, mask, mask])
                display    = cv2.bitwise_and(display, cv2.bitwise_not(mask_3ch))
                display   += cv2.bitwise_and(ann, mask_3ch)

        # ── Label bar (all model names) ──
        label_text = "  +  ".join(t.label for t in trackers)
        (lw, lh), _ = cv2.getTextSize(label_text, cv2.FONT_HERSHEY_SIMPLEX, 0.7, 2)
        cv2.rectangle(display, (8, 6), (8 + lw + 8, 6 + lh + 10), (0, 0, 0), -1)
        cv2.putText(display, label_text, (12, 6 + lh + 4),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 255, 255), 2)

        # ── Smart rules (global across all detections) ──
        now = time.time()
        prox_pending    = proximity_engine.process(all_dets, display, now)
        absence_pending = absence_engine.process(all_dets, display, now)
        zone_pending    = zone_engine.process(all_dets, display, now)

        # ── Save & POST violations ──
        for human_id, vtype in all_pending:
            snap_path = save_snapshot(CAMERA_ID, display, human_id, vtype)
            post_violation(API_BASE, CAMERA_ID, vtype, snap_path, human_id)

        for entity_label, rule_name, (d1, d2) in prox_pending:
            snap_path = save_snapshot(CAMERA_ID, display, entity_label, rule_name)
            post_violation(API_BASE, CAMERA_ID, rule_name, snap_path, entity_label)

        for human_id, vtype in absence_pending:
            snap_path = save_snapshot(CAMERA_ID, display, human_id, vtype)
            post_violation(API_BASE, CAMERA_ID, vtype, snap_path, human_id)

        for human_id, vtype in zone_pending:
            snap_path = save_snapshot(CAMERA_ID, display, human_id, vtype)
            post_violation(API_BASE, CAMERA_ID, vtype, snap_path, human_id)

        # ── Display ──
        cv2.imshow("PPE YOLO", display)
        if cv2.waitKey(1) & 0xFF in (ord('q'), ord('Q')):
            break

    cap.release()
    cv2.destroyAllWindows()

if __name__ == "__main__":
    main()
