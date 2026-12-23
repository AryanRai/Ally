# Robot runs

Shows what a robot is doing and why. Each run is a chat in the sidebar, like Codex or Antigravity chats: the camera on top, the robot's thinking and steps below. It plays recordings and follows live runs.

This is separate from Ally's robot mode, where Claude or Codex drives a robot. Here Ally only watches: nothing can be sent to the robot.

## Use

1. Open **Ally · Chief of Staff** › **Now** › **Robots** and choose the folder with the recordings once. Ally remembers it.
2. Pick a run in the chat list, marked **Robot**, or ask Ally to show one. It plays. The AI's current choice stays pinned while the robot's steps scroll. Click any step to jump there. The full window also shows the map.
3. The back button returns to your last ordinary chat. Opening a run after a restart shows it finished; press play to watch it again. Deleting a run from the list keeps its files.

You cannot type in a robot chat yet, and voice or Circle to Ask will not start an agent in it. Asking the robot about a run is planned. You can ask Ally about it now: it reads the run's text, never its pictures. That text goes to the model Ally talks with.

`ALLY_ROBOT_FEEDS` overrides the folder.

## Live runs

A run that is being written right now announces itself under the pill, in the full window and in the sidebar's **Running** section. It never takes over the open chat. **Watch** opens it as a chat that follows the newest step. Dragging the slider back stops following; **Go to newest** resumes. Several runs can be live; each has its own chat.

Ally only looks at files in the recordings folder, so a run does not need Ally and is the same with or without it. When a run was not heard from for a minute it shows **No signal**, and it continues by itself if it comes back.

`prompts: false` in the header (the default) marks a run that must not be talked to, such as a scored test. Ally shows **Watch only**. Sending messages to a run is not built yet, for any run.

To fill the folder from somewhere else, add a helper program to `robot-watch.json` in Ally's user data folder. Ally starts it with the folder as the last argument, restarts it if it stops, and closes its input when Ally quits. It can report a problem by printing `{"issue": "..."}`.

```json
{"folder": "D:/robot-runs", "feeder": ["py", "-3.12", "C:/path/to/bridge.py"]}
```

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
- `thinking` (by `ai`): the model was asked and has not answered yet. Live runs only.
- A live run has `"source":"live"`, no `duration`, and optionally `machine` and `prompts`. Lines are only ever added. It writes something at least every 15 s (`{"type":"beat","t":30}` when there is nothing to say) and finishes with `{"type":"end","t":95}`, optionally with `ok`.
- Its camera, while it is live: `<name>.clips/clip-000001`, `clip-000002`, … about 2 s each. A clip is one line of JSON, `{"t":[…],"size":[…]}` (the time and byte size of each picture), then the JPEGs one after another. Ally plays them about 4 s behind and needs only the newest few.
- After it ends, `<name>.mp4` in the same folder is its video, starting at second 0 of the run. While `<name>.clips/` is there and the video is not, Ally says that the video is being made.
- Its newest picture is `<name>.jpg`. It is shown until the camera moves, and for runs that send no clips.
- A new `task` line starts a new trial: the map starts again from there.
- `video` is a plain `.mp4` file name in the same folder, starting at `t = 0`, at real speed.

The dot on the camera picture is worked out from `target`, the pose and `camera`. It marks a spot on the floor and does not know about walls, so it can appear in front of one.

## Privacy

Recordings are read from the chosen folder and shown in the desktop window. The chat list keeps only the run's id and name. Steps and frames are not sent to a provider, the phone or the watch. Keep them out of git.

## Make a recording from a G1 run

The converter and the live reporter live with the robot's own code (G1-WASD, `isaac/ros/live/`).

## Files

- `electron/robotWatch/feed.ts`: format, and the state at one moment (`viewAt`)
- `electron/robotWatch/index.ts`: folder, loading, following, IPC
- `electron/robotWatch/feeder.ts`: the helper program
- `src/hooks/useRobotWatch.ts`: playback clock
- `src/hooks/useRobotChats.ts`: one chat per run
- `src/components/robot/`: live notice, picker, steps, and the chat's view (`compact` in the small window)
- `src/components/liquid-glass/controls/`: the slider, third-party and unchanged (MIT, Liquid Glass UI). `ally.tsx` wraps it as `GlassSlider`
