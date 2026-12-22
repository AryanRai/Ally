"""Turn one recorded G1 house search into a robot-watch feed that Ally can replay.

    py -3.12 g1_recording_to_feed.py --run runs/L/9003.json --ep ep/9003 --video d1c_9003.mp4 --frames d1c_9003.txt \
        --score _score/dz0.15.json --out D:/g1-local/ally-replays

Writes <name>.robot.jsonl (see docs/robot-watch.md for the format) and <name>.mp4, the head camera in real time.
The recordings are read only. House scans are private: keep the output on this PC, never in git.

Every line says who it comes from: "ai" (the model's own choice or words), "robot" (ordinary code), or "test" (the
score, which the robot did not know). Nothing is invented: a recording without the model's reasoning has none here."""
import argparse
import csv
import json
import math
import os
import subprocess

FPS, W, H = 12, 640, 360
CAMERA = dict(height=1.25, pitch=math.radians(5.8), halfH=math.radians(55.0), halfV=math.radians(38.8))   # G1 head camera
SIDE = {"left": "left", "right": "right"}
WALK_FAIL = (("no path", "No clear path there. Trying somewhere else."),
             ("turned back", "Lost my position, so I turned back."),
             ("pose not tracking", "Lost my position. Stopping this walk."),
             ("blocked", "Something is in the way. Giving up on this walk."),
             ("timeout", "That walk took too long. Picking somewhere else."),
             ("off the map", "I'm outside the mapped area. Stopping this walk."))
SEARCH_END = (("150 s", "Search time is used up."), ("6 legs", "All six walks are used up."),
              ("no reachable", "Nowhere left to look that I can reach."))


def pick(table, why, other):
    return next((text for key, text in table if key in (why or "")), other)


def ai_line(tool, args):
    """What the model chose, in plain words. The choice is the model's; the wording is ours."""
    thing = args.get("thing") or args.get("name") or ""
    if tool == "go_to":
        return f"Find the {thing} and go to it"
    if tool == "search":
        return f"Search for the {thing}" + (" in a chosen direction" if args.get("direction") is not None else "")
    if tool == "scene_objects":
        return f"Check the objects seen so far for a {thing}" if thing else "Check the list of objects seen so far"
    if tool == "go_to_point":
        return f"Walk to a point I picked ({args.get('x')}, {args.get('y')})"
    if tool == "status":
        return "Check where I am and what happened"
    if tool == "look":
        return "Look through the camera"
    if tool == "done":
        return "Finish: " + str(args.get("result", "")).replace("_", " ")
    return tool.replace("_", " ")


def ai_events(trace):
    """The trace has durations only, so times are added up from the start of the task."""
    t = 0.0
    for e in trace:
        t += e.get("model_s") or 0.0
        if "tool" in e:
            a = e.get("args") or {}
            yield dict(t=t, by="ai", kind="decision", text=ai_line(e["tool"], a), thinkS=e.get("model_s"))
            if a.get("note"):
                yield dict(t=t + .01, by="ai", kind="words", text=str(a["note"]))      # verbatim
            if e["tool"] == "go_to_point":
                yield dict(t=t + .02, by="robot", kind="walk", text="Walking to that point", target=[a.get("x"), a.get("y")])
                out = e.get("out") or {}
                ok = out.get("result") == "arrived"
                yield dict(t=t + (e.get("tool_s") or 0), by="robot", kind="status" if ok else "problem",
                           text="Reached that point" if ok else pick(WALK_FAIL, str(out.get("why")), "Could not get to that point."))
        elif e.get("text"):
            yield dict(t=t, by="ai", kind="words", text=e["text"])
        t += e.get("tool_s") or 0.0


def robot_events(log, thing):
    """Steps are logged when they end, with how long they took: the start is worked out from that."""
    prev = 0.0
    for e in log:
        t, s, k, why = e["t"], e.get("s") or 0.0, e["step"], str(e.get("why") or "")
        a = max(0.0, t - s)
        if k == "search":
            yield dict(t=t, kind="status", text=f"Searching for the {e.get('word') or thing}", note=why)
        elif k == "turn":
            d = f"{abs(e.get('asked') or 0)}° {SIDE.get(e.get('side'), '')}".strip()
            text = {"sweep": f"Turning {d} to look around", "start look": f"Turning {d} to look around before walking",
                    "side look": f"Pausing to look {e.get('side')}", "second look": f"Turning {d} for a second look",
                    "face": f"Turning to face the {thing}", "look at the spot": f"Turning to where the {thing} was last seen",
                    }.get(why, f"Turning {d}")
            yield dict(t=a, kind="look", text=text)
        elif k in ("side_look", "start_look"):
            if e.get("got_m2") is not None:
                yield dict(t=t, kind="look", text=f"No {thing} that way. Saw {e['got_m2']} m² of new floor.")
        elif k == "look":
            yield dict(t=t, kind="look", text={"empty": f"The {thing} is not where it was last seen",
                                               "present": f"The {thing} is still where it was last seen"}.get(
                e.get("spot"), "Could not see that spot clearly"), target=e.get("target"))
        elif k == "leg":
            where = "a spot that looks promising" if e.get("mode") == "semantic" else "the nearest unexplored area"
            yield dict(t=a, kind="walk", text=f"Walking {e['path_m']} m to {where}", target=e.get("xy"))
            if e["state"] == "arrived":
                yield dict(t=t, kind="status", text=f"Reached it. No {thing} yet.")
            elif e["state"] != "stopped":
                yield dict(t=t, kind="problem", text=pick(WALK_FAIL, why, "That walk did not work out."), note=why)
        elif k == "sighting":
            yield dict(t=t, kind="sighting", text=f"I think I see the {thing} ({round(100 * e['score'])}% sure)", target=e["xy"])
        elif k == "approach":
            yield dict(t=prev + .05, kind="walk", text=f"Walking up to the {thing}", target=e.get("target"))
            if e["state"] == "failed":
                yield dict(t=t, kind="problem", note=why, text="There is nowhere clear to stand in front of it."
                           if "stand point" in why else "Could not get to it.")
        elif k == "remeasure":
            yield dict(t=t, kind="look", text="Looking again up close: " + ("it is not where I thought, correcting" if e.get("moved")
                       else "it is where I thought" if e.get("tracks") else "I can't see it clearly"))
        elif k == "arrival_check":
            yield dict(t=t, kind="status" if e.get("ok") else "problem",
                       text=f"Measured {e.get('gap_m')} m from it" + ("" if e.get("ok") else ", not close enough yet"))
        elif k == "pose_wait":
            yield dict(t=a, kind="problem", text="Lost track of where I am. Standing still.")
        elif k == "turn_back" and not e.get("skipped"):
            yield dict(t=a, kind="problem", text="Lost my position. Turning back to the last good view.")
        elif k == "blocked" and not e.get("skipped"):
            yield dict(t=a, kind="problem", text="I'm pushing but not moving. Stepping back.")
        elif k == "search_end":
            yield dict(t=t, kind="problem", text=pick(SEARCH_END, why, "Search ended."), note=why)
        prev = t


def tidy(events):
    """The robot re-sends the same walk as its aim sharpens: one line, with the last aim."""
    out = []
    for e in events:
        same = out and out[-1]["by"] == e["by"] == "robot" and out[-1]["text"] == e["text"]
        if same:
            out[-1]["target"] = e.get("target") or out[-1].get("target")
        else:
            out.append(e)
    return out


def score_event(row, t, thing):
    if row is None:
        return None
    if row["pass"]:
        text = f"Test result: passed. It really is {row['gap_m']} m from the {thing}, facing it."
    elif row["said"] == "arrived":
        text = f"Test result: failed. It said it arrived, but it is {row['gap_m']} m from the {thing}."
    else:
        text = f"Test result: failed. It ended {row['gap_m']} m from the {thing}."
    return dict(t=t + .5, by="test", kind="result", text=text, ok=bool(row["pass"]))


def cut(video, frames, wall0, seconds, out):
    """The block video has frames at uneven times (listed in ms). Rewrite this task's part at real speed."""
    ts = [float(x) / 1000 for x in open(frames).read().split()]
    i0 = max(0, sum(x <= wall0 for x in ts) - 1)
    size = W * H * 3
    dec = subprocess.Popen(["ffmpeg", "-v", "error", "-i", video, "-vf", f"select=gte(n\\,{i0}),scale={W}:{H}", "-fps_mode", "passthrough",
                            "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], stdout=subprocess.PIPE)
    enc = subprocess.Popen(["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
                            "-c:v", "libx264", "-crf", "26", "-pix_fmt", "yuv420p", "-g", str(FPS * 2), "-movflags", "+faststart", out],
                           stdin=subprocess.PIPE)
    j, frame = i0, dec.stdout.read(size)
    for n in range(int(seconds * FPS)):
        while j + 1 < len(ts) and ts[j + 1] <= wall0 + n / FPS:
            nxt = dec.stdout.read(size)
            if len(nxt) < size:
                break
            j, frame = j + 1, nxt
        if len(frame) < size:
            break
        enc.stdin.write(frame)
    enc.stdin.close()
    dec.kill()
    if enc.wait():
        raise SystemExit("ffmpeg could not write " + out)


def main():
    ap = argparse.ArgumentParser()
    for a in ("run", "ep", "video", "frames", "out"):
        ap.add_argument("--" + a, required=True)
    ap.add_argument("--score")
    a = ap.parse_args()
    rec = json.load(open(a.run, encoding="utf-8"))
    r = rec["result"]
    thing = next((e["args"]["thing"] for e in r["trace"] if (e.get("args") or {}).get("thing")), "object")
    row = next((x for x in json.load(open(a.score))["rows"] if (str(x["id"]), x["arm"]) == (str(rec["episode_id"]), rec["arm"])),
               None) if a.score else None
    rows = [(float(q["stamp"]), float(q["wall"]), float(q["x"]), float(q["y"]), float(q["qx"]), float(q["qy"]), float(q["qz"]), float(q["qw"]))
            for q in csv.DictReader(open(os.path.join(a.ep, "fused.csv"))) if q.get("wall") and q.get("qw")]
    wall0 = min(rows, key=lambda q: abs(q[0] - rec["t_task"]))[1]
    end = r["s"]
    ev = [dict(by="robot", **e) for e in robot_events(r.get("r3_log") or [], thing)] + list(ai_events(r["trace"]))
    ev.append(dict(t=0.0, by="robot", kind="task", text=r["text"]))
    if r["result"] == "arrived":
        ev.append(dict(t=end, by="robot", kind="result", text=f"I'm at the {thing}.", ok=True))
    test = score_event(row, end, thing)
    if test:
        ev.append(test)
    ev = tidy(sorted(ev, key=lambda e: e["t"]))
    poses, last = [], -1.0
    for _, wall, x, y, qx, qy, qz, qw in rows:
        t = wall - wall0
        if 0 <= t <= end and t - last >= .5:
            last = t
            poses.append(dict(type="pose", t=round(t, 2), x=round(x, 2), y=round(y, 2),
                              yaw=round(math.atan2(2 * (qw * qz + qx * qy), 1 - 2 * (qy * qy + qz * qz)), 3)))
    name = f"g1-{thing.replace(' ', '-')}-{rec['episode_id']}{rec['arm']}"
    os.makedirs(a.out, exist_ok=True)
    cut(a.video, a.frames, wall0, end + 1.5, os.path.join(a.out, name + ".mp4"))
    head = dict(type="header", version=1, id=name, robot="G1", source="replay", title=f"Find the {thing}", video=name + ".mp4",
                duration=round(end + 1.5, 1), hasReasoning=False, camera=CAMERA, ok=None if row is None else bool(row["pass"]))
    with open(os.path.join(a.out, name + ".robot.jsonl"), "w", encoding="utf-8", newline="\n") as f:
        for x in [head] + [dict(type="event", **{k: (round(v, 2) if k == "t" else v) for k, v in e.items()}) for e in ev] + poses:
            f.write(json.dumps(x, ensure_ascii=False) + "\n")
    print(name, len(ev), "events", len(poses), "poses", f"{end} s")


if __name__ == "__main__":
    main()
