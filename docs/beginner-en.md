# pool-gauge beginner guide (English)

**Pick a length:** [Short version (3 steps, about 1 minute to read)](#short-version) / [Detailed version (every click explained)](#detailed-version)　日本語: [beginner-ja.md](beginner-ja.md)

**What does it do?** When Grok Build (xAI's AI coding agent that runs in a terminal) uses far more tokens than you expected, pool-gauge reads the **session logs** Grok Build keeps on your computer and shows where the tokens went, and at which turn starting a fresh session would have saved the most.

**Who is it for?** Anyone who uses Grok Build. You do not need to know how to program. **You do not need Git.** It works offline and needs no API key (the password-like code paid services use).

**What it cannot show:** the weekly pool % in Grok Bot / Ultra settings. That number is not on your computer.

## Short version

1. **Install Node.js**: download the **LTS** version (20 or newer) from <https://nodejs.org/> and install it.
2. **Download pool-gauge**: on <https://github.com/proofgauge/pool-gauge> click the green **Code** button, then **Download ZIP**, then unzip it.
3. **Open a terminal in the unzipped folder** and type these two lines, pressing Enter after each:

```sh
npm install
npm start
```

Then answer the questions. Choose "1) Try the demo first": in a few seconds you get a sample result and a report (`pool-gauge-demo-report/report.html`). If a word or a step is unclear, read the detailed version below.

---

## Detailed version

### Words used in this guide

| Word | Meaning |
|---|---|
| **Terminal** | A window where you type a command and press Enter. On Windows it is called "PowerShell", on a Mac "Terminal". |
| **Node.js** | Free software that runs tools like this one on your computer. You install it once. |
| **npm** | A helper that comes with Node.js. It prepares and starts the tool. |
| **Token** | The unit AI usage is counted in. One token is roughly 4 letters of English text. |
| **Session / turn** | A session is one conversation with Grok Build. Each message you send and the work that follows is one turn. |
| **Context** | Everything the AI is sent on each call: its instructions, the tool list and the whole conversation so far. It grows every turn. |
| **Cache** | When the start of the input is the same as last time, it is billed much cheaper. After a long pause the cache can expire. |
| **Session log** | The files Grok Build writes while it works. They are in the `.grok/sessions` folder in your home folder. |
| **Path** | The "address" of a file on your computer, for example `C:\Users\me\.grok\sessions`. |

### Step 1. Install Node.js (once)

1. Open <https://nodejs.org/> and download the version marked **LTS** (20 or newer).
2. Open the installer and keep clicking "Next" with the default choices.
3. To check, type `node --version` in a terminal (see step 3) and press Enter. A number like `v22.x.x` means it worked.

### Step 2. Download pool-gauge (no Git needed)

1. Open <https://github.com/proofgauge/pool-gauge>.
2. Click the green **Code** button and choose **Download ZIP**.
3. Unzip it (Windows: right-click, "Extract All". Mac: double-click). You get a folder named `pool-gauge-main`. Put it somewhere easy to find, such as the Desktop.

### Step 3. Open a terminal in that folder

- **Windows:** open the `pool-gauge-main` folder in File Explorer, click the address bar at the top, type `powershell` and press Enter.
- **Mac:** open the "Terminal" app (Command + Space, type "Terminal", Enter). Type `cd ` (c, d and a space), **drag the `pool-gauge-main` folder into the window**, and press Enter.

### Step 4. Prepare (once)

```sh
npm install
```

This takes about a minute and builds pool-gauge so it can run.

### Step 5. Check

```sh
npm start
```

You get at most three questions. Press Enter to accept the answer shown in [brackets].

1. **Language**: `2` for English.
2. **What do you want to see?**
   - `1` Try the demo first: made-up sample data that shows every kind of finding.
   - `2` All my Grok Build sessions: pool-gauge reads the usual folder and shows how many sessions it found.
   - `3` Check my newest session right now: is it getting expensive to keep going in this session?
   - `4` A file or folder I choose: drag `updates.jsonl` or its folder into the terminal window and press Enter. Quotes around the path are removed for you.
3. **Where to save the report**: press Enter to save inside this folder.

The result is shown in plain words, followed by where `report.html` was saved. Guided mode ends normally whatever it finds, so you will not see a red npm error.

### Step 6. Read the result

Open `report.html` (double-click it; it opens in your browser and needs no internet). Each session gets one verdict:

| Verdict | Meaning | What to do |
|---|---|---|
| 🔴 Should have restarted | From some turn on, most of the input was old conversation sent again and again. | Next time, around that turn, ask Grok Build for a short summary and start a new session with it. |
| 🟡 Getting heavy | A lot of earlier conversation, or one big file, is re-sent on every call. | Consider a fresh session soon. |
| 🟢 Fine | Nothing to flag. | Nothing. |
| ⚪ Not enough data | For example only one turn: there is nothing to restart. | Nothing. |

Numbers marked **≈** are estimates; the report shows how they are calculated. Dollar amounts are "API-equivalent": what the same tokens would cost at the rates in your own logs, **not your bill**.

### If something goes wrong

| Message | What to do |
|---|---|
| `node` or `npm` "is not recognized" / "command not found" | Node.js is not installed yet, or the terminal was opened before installing. Close the terminal, open it again, and retry. |
| "No Grok Build sessions were found" | Grok Build has not saved sessions on this computer yet, or they are elsewhere. Choose `4` and drag the folder in. |
| "Cannot find: …" | The path is wrong. Drag the file into the window instead of typing it. |
| Most sessions are "Not enough data" | Normal if you mostly send one message per session. |

### Privacy

Nothing leaves your computer. The report keeps only numbers, tool names and file names; your prompts and the AI's answers are not stored. API keys, passwords, e-mail addresses and your user name are hidden automatically, and session titles are hidden. Still, look over a report before you share it.

The one disclaimer for this tool is in the [README](../README.md#disclaimer) and at the end of every report.
