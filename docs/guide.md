# Guide

## Commands

`node switch.mjs` without a word shows a small menu. A shortcut to it on the desktop is handy.

| Command | What it does |
| --- | --- |
| `node switch.mjs status` | What is on, where each address leads, and whether the guards know of the lock |
| `node switch.mjs on` / `off` | Switches it, without a restart. `on` checks every page and turns everything back if one does not follow |
| `node switch.mjs new` | A new password. Signs every device out and forgets every Face ID |
| `node switch.mjs signout` | Signs every device out, also pages that are open right now |
| `node install/guards.mjs check` | Whether the installed guards of our agents, and Desktop Controls, know of the lock |

A change in this folder does not touch the lock that runs. `off` and `on` installs it.

## Settings

`live.settings.json`, for example like [this one for a single page](../examples/one-page.settings.json):

| Setting | Meaning |
| --- | --- |
| `host`, `rpId` | The PC's full name in your tailnet, and the tailnet's own name. Face ID belongs to the second one, so it fits the pages of all your PCs |
| `origins` | The addresses, as the phone's browser shows them |
| `free` | The Tailscale addresses of the PCs that are not asked |
| `sites` | The pages: a name, a free `port` for the lock, the address in the tailnet (`hosts`), and where the page really is (`upstream`) |
| `routes` | Which shared port leads to which page. `off` is where it leads while the lock is off; `null` shares the page only while the lock is on |
| `confirm` | Where a question can be answered if no other page asks for Face ID |

## First aid

| What happens | What to do |
| --- | --- |
| A page does not open on the phone | `status`, then `off` and `on`. With Desktop Controls wait ten seconds first: it starts the lock's program again |
| New phone, or Face ID is not offered | Type the password once. The phone then offers Face ID for the next time |
| Face ID does not recognize you | Tap the key symbol and type the password |
| Password forgotten | `new`. The old one is not needed: whoever sits at the PC is trusted |
| **Phone lost** | `new`. Then remove the phone at login.tailscale.com under Machines |
| "It was allowed, but nobody confirmed that" | The page did not ask for Face ID. Answer at the address that the question names; it ends in `/__lock/confirm` |
| It is in the way | `off`. Nothing needs a restart |
| Not even that works | Write `{"on": false}` into `live.json` (below), and lead the addresses back with `tailscale serve` |
| Who was here? | `events.log` |

## Where things are

| | |
| --- | --- |
| `%LOCALAPPDATA%\owner-lock\app` | The program that runs |
| `…\live` | The switch (`live.json`), the public keys (`owners.json`), and the logs |
| `…\originals` | Files that `install/guards.mjs` has changed, as they were before |
| `live.settings.json`, in this folder | Addresses, ports, and the PCs that are not asked. Yours alone |

**`open`** in a page's settings names what everybody may fetch without unlocking, each by its exact path: the icons and the manifest. Safari fetches them without the page's sign-in, and shows a letter instead of the icon if it gets none. Never put a page or data there. `icon` is the one that the lock itself shows.

A guard and a page's launcher follow `live.json`. Only a missing file means that there is no lock. One that cannot be read counts as on, and then nothing can be allowed.

## An Allow in your own program

On the page, to show the question, and when somebody presses Allow:

```js
window.ownerLock.write(box, text);
const proof = await window.ownerLock.approve({ request, text, shown: box.textContent });
```

In the program that asks:

```js
const questions = new Questions(owners.read, 'desktop');          // lib/proof.mjs, lib/owners.mjs
const { request, text } = questions.ask(visible(command));        // lib/plain.mjs
if (questions.problem(request, proof) === '') …                   // the owner has said yes to exactly this text
```

The [demo](../demo/demo.mjs) is a complete example. A page that cannot be changed works too: `OwnerGuard` in [lib/guard.mjs](../lib/guard.mjs) puts a code into the question, and the lock recognizes it.

## The guards of our agents

The versions in [dsh-idris](https://github.com/IdrisAppliedAIResearch/dsh-idris/tree/idris/fork), [opencode-toolkit](https://github.com/IdrisAppliedAIResearch/opencode-toolkit) and [desktop-controls](https://github.com/IdrisAppliedAIResearch/desktop-controls) have the lock's lines already. `on` refuses to start if an installed one does not have them, because an Allow would then count without you.

- `node install/guards.mjs apply` puts the lines into a file that lacks them or has older ones, keeps the original, and changes nothing if a place is not exactly as expected. `undo` takes them out again.
- **After an update** of DSH or OpenCode, `check` again and restart what it names. No page looks different when a guard has lost the lock.
- The lines are compared letter for letter. Whoever changes one of those files near them finds out with `check`.

## A second PC

Its own pages can have the same lock, with the same Face ID and password. This part is made for the pages that desktop-controls starts on a laptop: the lock starts and ends with them.

1. Bring the current launcher and guards to the laptop, with `deploy-laptop.ps1` and `sync-laptop.py apply` of desktop-controls, and start its pages again.
2. Copy [laptop.settings.example.json](../laptop/laptop.settings.example.json) to `laptop\laptop.settings.json` and fill it in.
3. `node laptop\laptop.mjs on` installs the lock there through SSH, tries it, and switches it on. If something is missing, it says what to run, and changes nothing.

`off` and `status` work the same way. A new password or a lost phone counts there within a minute, and `switch.mjs` takes the laptop along. "Another version than here" in its status means older guards: the lock works with them, and step 1 brings the new ones.

## A small computer that is always on

If one passes the page on to phones, for example to wake the PC, name its address in `relays`. Its visitors then get the lock like everybody else. In `helpers` you can let it do single things by itself, such as `"POST /api/power-shutdown": "pass"`. [live.settings.example.json](../live.settings.example.json) shows both. Leave them out if you have none.

Three things make it a good place for the icon on the phone, because its address still answers when the PC is off:

- **Give it a secure address** (`tailscale serve --https=443 …`) and add that to `origins`. Face ID works at no other.
- **Let it mark what it only passes on** with the header `X-Relayed: https://its-secure-address`. Without that, a phone at its plain address could use the single things in `helpers` without unlocking. With it, its plain address leads on to the secure one by itself, so one link is enough.
- **Let it answer `/power/status`** with `{"ready": false}` while the PC is off, and show its own page at `/` then. A page that was left open goes there by itself, instead of showing a lock that cannot open.

## Practice on a real phone

Copy `settings.example.json` to `settings.json` and fill it in, build the practice chat as in the [README](../README.md#work-on-it), and put a password into a text file:

```powershell
node set-password.mjs settings.json <the text file>
node tryout/run.mjs --share
```

It asks ten times whether it may delete something, and deletes nothing. The addresses are gone when you stop it.

## Take it away

`node switch.mjs off`, `node install/guards.mjs undo` if you have used `apply`, and restart what it names. Then delete this folder and `%LOCALAPPDATA%\owner-lock`, and on the phone the saved passkey.
