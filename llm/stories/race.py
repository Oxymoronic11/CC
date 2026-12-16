"""
race.py - the "do more with less" research race. Trains each contestant for the same time.

    python race.py                         # all 6 contestants, 1.2 hours each (~7 hours total)
    python race.py --hours 2               # longer, fairer runs (~12 hours)
    python race.py --only sticky wake      # just some contestants
    python race.py --only coach            # just the counting coach (added later)
    python race.py --final                 # the final: base36, loop18, wake, 3 hours each (~9 hours)
    python race.py --final --only loopwake # add looped wake to the final (3 hours)
    python race.py --final --only vortex   # add the vortex brain to the final (3 hours)

Every contestant trains for exactly the same number of minutes (by the clock, not by steps).

Safe to stop (Ctrl+C) and run again: finished contestants are skipped and an
unfinished one carries on where it stopped. Then: python compare.py
"""
import argparse, os, subprocess, sys, time
from common import VARIANTS, HERE

RACE = ["base36", "small18", "loop18", "wake", "sticky", "coach"]
ap = argparse.ArgumentParser()
ap.add_argument("--hours", type=float, default=1.2, help="training time for EACH contestant")
ap.add_argument("--only", nargs="+", choices=list(VARIANTS), help="run only these contestants")
ap.add_argument("--device", default="auto")
ap.add_argument("--final", action="store_true", help="the final: base36, loop18 and wake for 3 hours each")
ap.add_argument("--tag", default="", help="keep this race's results in their own folder, out/<tag>/")
ap.add_argument("--max-steps", type=int, default=0, help="for testing")
args, extra = ap.parse_known_args()

if args.final:
    args.only = args.only or ["base36", "loop18", "wake"]
    args.tag = args.tag or "final"
    if "--hours" not in sys.argv:
        args.hours = 3.0
todo = args.only or RACE
print(f"Research race: {len(todo)} contestants x {args.hours} h = about {len(todo) * args.hours:.1f} hours\n")
for name in todo:
    print(f"  {name:8s} {VARIANTS[name]['about']}")
print()
for name in todo:
    run = f"{args.tag}/{name}" if args.tag else name
    out = os.path.join(HERE, "out", *run.split("/"))
    if os.path.exists(os.path.join(out, "result.json")):
        print(f"=== {name}: already finished, skipping ===\n")
        continue
    cmd = [sys.executable, os.path.join(HERE, "train.py"), "--variant", name, "--run", run,
           "--hours", str(args.hours), "--device", args.device] + extra
    if args.max_steps:
        cmd += ["--max-steps", str(args.max_steps)]
    if os.path.exists(os.path.join(out, "checkpoint.pt")):
        cmd.append("--resume")
    print(f"=== {name} ({time.strftime('%H:%M')}) ===", flush=True)
    r = subprocess.run(cmd)
    if r.returncode != 0:
        print(f"\n{name} stopped with an error (see above). Run race.py again to retry, or --only the others.")
        sys.exit(r.returncode)
    print()
print("Race finished! Now run:  python compare.py" + (f" --tag {args.tag}" if args.tag else ""))
