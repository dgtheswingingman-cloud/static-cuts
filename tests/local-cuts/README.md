# Local Cuts end-to-end test

Runs the real Local Cuts page (`app/local/page.tsx`) in Chromium against a
fake phone (the Android app bridge), a fake music folder and a fake archive,
then checks every file with an independent tag reader (`verify.py`).

```sh
python3 gen.py 200          # fake archive + folder0/ (600 MP3s + 12 FLACs)
node build.js               # bundles the page with shims/ (no Supabase, no Next)
node server.js &            # fake phone + host on :5556
node t1.js && python3 verify.py          # press Go, check every file
node t2.js again && python3 verify.py    # run again / fresh install: nothing rewritten
node t2.js interrupt && python3 verify.py  # app closed halfway, reopened
node t2.js newsongs                       # new songs arriving mid-run
node t4.js && python3 verify.py          # connection blips: retried next run
```

Needs react, react-dom, playwright and esbuild (NODE_MODULES / ESBUILD can
point at other installs), and Python with Pillow.

Not covered: the Android app keeping the page alive in the background (needs
a real phone), and M4A / OGG files.
