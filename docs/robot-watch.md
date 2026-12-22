# Watch robot

Shows what a robot is doing and why, in the pill and in a full view. Today it plays recordings. A live robot can send the same lines later.

This is separate from Ally's robot mode, where Claude or Codex drives a robot. Here Ally only watches: nothing can be sent to the robot.

## Use

1. Open the pill's extra controls (or the full chat) and choose **Watch robot**.
2. Choose the folder with the recordings once. Ally remembers it.
3. Pick a run. The pill shows the AI's latest choice and the robot's current step. The expand button opens the camera, map and history. Click any step in the history to jump there.

`ALLY_ROBOT_FEEDS` overrides the folder.

## Who is speaking

| Label | Meaning |
|---|---|
| AI | The model's own choice, or its own words. The wording of a choice is ours; quoted text is the model's. |
| Robot | Ordinary robot code reporting a step. No model involved. |
| Test | The score. The robot did not know it. |

When a recording has no model reasoning (`hasReasoning: false`), the view says so.

## Feed format

`<name>.robot.jsonl`, one JSON object per line. The first line is the header. Times are seconds from the start of the task.

```json
{"type":"header","version":1,"id":"g1-stove-9002R","robot":"G1","source":"replay","title":"Find the stove","video":"g1-stove-9002R.mp4","duration":171.6,"hasReasoning":false,"ok":true,"camera":{"height":1.25,"pitch":0.1,"halfH":0.96,"halfV":0.68}}
{"type":"event","t":3.9,"by":"ai","kind":"decision","text":"Find the stove and go to it","thinkS":3.9}
{"type":"event","t":14.5,"by":"robot","kind":"walk","text":"Walking 0.3 m to the nearest unexplored area","target":[0.15,-0.25]}
{"type":"pose","t":14.5,"x":0.1,"y":0.0,"yaw":0.2}
```

- `by`: `ai`, `robot`, `test`.
- `kind`: `task`, `decision`, `reasoning`, `words`, `status`, `walk`, `look`, `sighting`, `problem`, `result`.
- `target`, `x`, `y`: map metres. `yaw`: radians, anticlockwise.
- `reasoning` is for the model's own reasoning text or summary. Never write one for it.
- Unknown kinds and damaged lines are skipped.
- `video` is a plain `.mp4` file name in the same folder, starting at `t = 0`, at real speed.

The dot on the camera picture is worked out from `target`, the pose and `camera`. It marks a spot on the floor and does not know about walls, so it can appear in front of one.

## Privacy

Recordings are read from the chosen folder and shown in the desktop window. They are not sent to a chat, a provider, the phone or the watch. Keep them out of git.

## Make a recording from a G1 run

`tools/robot-watch/g1_recording_to_feed.py` converts one recorded house search. It needs Python 3.12 and ffmpeg. The usage line is at the top of the file.

## Files

- `electron/robotWatch/feed.ts`: format, and the state at one moment (`viewAt`)
- `electron/robotWatch/index.ts`: folder, loading, IPC
- `src/hooks/useRobotWatch.ts`: playback clock
- `src/components/robot/`: picker, pill strip, full view
- `src/components/liquid-glass/controls/`: the slider, third-party and unchanged (MIT, Liquid Glass UI). `ally.tsx` wraps it as `GlassSlider`
