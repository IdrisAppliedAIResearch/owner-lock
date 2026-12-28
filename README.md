# Owner lock

[![CI](https://github.com/IdrisAppliedAIResearch/owner-lock/actions/workflows/ci.yml/badge.svg)](https://github.com/IdrisAppliedAIResearch/owner-lock/actions/workflows/ci.yml)

Face ID or a password in front of your own web pages, and for every "Allow" that an agent on your PC asks you for.

<p align="center">
  <img src="docs/images/face-id.png" width="200" alt="The lock on a phone: the page's icon and name, and a round button for Face ID. A key symbol below leads to the password.">
  &nbsp;
  <img src="docs/images/password.png" width="200" alt="The same lock with a field for the password.">
  &nbsp;
  <img src="docs/images/questions.png" width="200" alt="Behind the lock: an agent wants to delete three things. The first one is allowed, proved with the password.">
</p>
<p align="center">
  <img src="docs/images/pc.png" width="620" alt="On a PC: a program that said yes by itself was refused, and a small window asks the owner for the password.">
</p>
<p align="center"><sub>All pictures show the demo, with made-up questions.</sub></p>

It was made for a Windows PC with coding agents, whose pages are opened from a phone through [Tailscale](https://tailscale.com). Two things were missing there: whoever held the unlocked phone could use everything, and an agent on the PC could have pressed "Allow" itself.

- **At the door.** On a phone, a page opens only after Face ID or the password. It locks again when you leave it, after ten minutes without a tap, and after an hour at the latest. Your PCs open it without being asked. The page itself is not changed.
- **For an Allow.** When a program wants your yes, you confirm it with Face ID on the phone or the password on a PC. One look is enough until ten minutes pass without a tap, but every question gets its own answer and its own signature. A no never needs anything.
- **Nothing on the PC is secret.** It holds public keys, which check a signature but cannot make one. A program that reads every file there still cannot say yes for you.

## Try it

You need [Node.js](https://nodejs.org) 22 or later, and nothing else:

```bash
git clone https://github.com/IdrisAppliedAIResearch/owner-lock.git
cd owner-lock
npm run demo
```

It prints two addresses and a password: the page as a phone meets it, and as the PC does. *Play the agent* shows what becomes of a yes without you.

## How it works

```text
phone ──Tailscale──▶ gate.mjs ──▶ your page, with one script more (web/lock.js)
                       └ locked: only the lock

agent ──▶ guard ──▶ question on the page ──▶ your yes, signed ──▶ guard checks it ──▶ done or refused
```

1. The page makes a new key that cannot be read out of the browser, and that is gone when the page locks or closes.
2. Face ID, or a key made from your password, signs "this key speaks for the owner". The password never leaves the page.
3. An Allow is signed with that key: "yes to exactly this text, for this question, of this PC". It is worth nothing for any other question, so anybody may read or copy it.
4. The text hides nothing. Characters that nobody can see, or that turn the reading direction around, appear as `⟨U+202E⟩`, and a command that depends on its folder says which one it is.

What counts as a proof is decided in one short file, [lib/proof.mjs](lib/proof.mjs). Whatever goes wrong means no.

| Part | What it does |
| --- | --- |
| [gate.mjs](gate.mjs), [web](web) | The door, and the lock that you see |
| [lib](lib) | What a proof is, and what a guard asks |
| [switch.mjs](switch.mjs), [live.mjs](live.mjs) | On, off, status, a new password; the program that runs |
| [install](install), [laptop](laptop) | For our agents' guards, and for a second PC |
| [demo](demo), [tryout](tryout) | The demo, and a practice chat for a real phone |

## What it does not protect

- **Against a program that is after it on purpose** it is a hurdle, not a wall. With full rights it could change a guard, or read the password while you type it. And even an agent in a sandbox can often reach a local port behind which another agent has those rights.
- **At the PC itself nothing is locked.** Every program on it reaches your pages directly, and so does everybody who sits at a PC that is named in `free`.
- **Only the addresses in the settings** go through the lock. What else you share stays open.
- **It believes Tailscale** which device is asking (`X-Forwarded-For`). Never put it behind anything else, and never on the internet.
- **A weak password** can be guessed, slowly, by whoever copies `owners.json`. Take a long one.
- It is young, and nobody outside our own house has audited it.

## In front of your own page

You need Windows, Tailscale with [HTTPS certificates](https://tailscale.com/kb/1153/enabling-https), and a page on a port of your PC.

1. Copy [examples/one-page.settings.json](examples/one-page.settings.json) to `live.settings.json` in this folder, and fill it in as [the guide](docs/guide.md#settings) says. Git ignores it.
2. `node switch.mjs new` asks for a password.
3. `node switch.mjs on` puts the lock in front, checks it, and turns everything back if something does not follow.
4. Open the address on the phone, type the password once, and tap the face to use Face ID from then on.

After that, `node switch.mjs` shows a small menu. [The guide](docs/guide.md) has all commands, first aid, a second PC, and how to take everything away again.

A program of your own can ask for such an Allow, too. The [demo](demo/demo.mjs) is a complete example, and [the guide](docs/guide.md#an-allow-in-your-own-program) shows the few lines it takes.

## With our agents

The deletion guards for [DeepSeek Harness](https://github.com/IdrisAppliedAIResearch/dsh-idris/tree/idris/fork) and [OpenCode](https://github.com/IdrisAppliedAIResearch/opencode-toolkit), the [group chat](https://github.com/IdrisAppliedAIResearch/agent-group-chat) and [desktop-controls](https://github.com/IdrisAppliedAIResearch/desktop-controls) know of this lock. They look for it with every question; without it they work as always. [live.settings.example.json](live.settings.example.json) has all four pages, and `node install/guards.mjs check` says whether the installed guards would ask. After an update of DSH or OpenCode, look again: an update can bring a guard that has never heard of the lock.

## Work on it

```bash
npm ci && npx playwright install chromium webkit
git config core.hooksPath .githooks                      # once: check every commit for secrets and private details

git clone https://github.com/IdrisAppliedAIResearch/agent-group-chat.git ../agent-group-chat
npm ci --prefix ../agent-group-chat
node tryout/build-chat.mjs ../agent-group-chat           # the practice chat, for the browser tests

npm test                                                 # about five minutes
npm run pictures                                         # take the pictures above again
```

- The tests use made-up keys, spare ports and stand-ins. Nothing that is installed is touched.
- A change that could let somebody in needs a test that tries it.
- One branch per change, small commits that say why, `main` always works. Tag what works.

## Security

Please report a security problem privately, under *Security* → *Report a vulnerability*.

## License

**Dual licensed** by Idris Applied AI Research:

- [AGPL-3.0-or-later](LICENSE): free, for everyone. If others use your version, also over a network, they must be able to get its source.
- A [commercial license](COMMERCIAL-LICENSE.md), if you want to keep your changes private: write to [idrisappliedairesearch@gmail.com](mailto:idrisappliedairesearch@gmail.com).

Pull requests need a short [agreement](CONTRIBUTING.md#contributor-agreement), so that both licenses can cover them. Face ID, Touch ID, Windows Hello and Tailscale are trademarks of their owners, who have nothing to do with this project.
