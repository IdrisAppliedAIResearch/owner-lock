# For agents working in this repository

A lock with Face ID or a password in front of local web pages, and a proof that a yes came from the owner. Plain Node.js without packages, plain JavaScript in the page. Read `README.md` first, and `docs/guide.md` for how it is run.

- **Somebody's front door hangs on this.** Never test against a lock that is in use. `npm run demo` and `npm test` use made-up keys, spare ports and stand-ins.
- **Whatever goes wrong means no.** A file that is missing, damaged or just being replaced, a program that is not there, an answer that comes too late: none of them may open a page or let a yes count. Write the test that tries it first.
- **Nothing on the PC may be secret.** The password never leaves the page. Never print, log or save it, or anything that gives it away.
- `lib/proof.mjs` and `web/lock.js` write the same lines to be signed. Change both or neither.
- `install/guards.mjs` finds its places in other programs letter for letter. If you change such a text, change the programs too, and the commits in `tests/programs.json`. Their own tests are pinned to a commit of this project, so push the new texts on a branch first.
- **No packages at run time.** Playwright and DSH's packages are for the tests only.
- **Made-up data only** in code, tests, pictures and commit messages. The commit check refuses private details and secrets. Never skip it with `--no-verify`.
- Look at a visible change at 390 px and at a PC's size: `npm run pictures`, or `node tests/shots.mjs <folder>` for every state in two engines.
- Work on a branch and commit every finished step with a message that says why. Run `npm test` first. Push only when the user asks.
