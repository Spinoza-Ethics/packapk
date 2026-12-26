# Agent Protocol

Goal: build small, clean code, and cut token use and ramp-up time with a project map for agents (`AgentDirectory.md`) and a plain-English guide for the user (`README.md`). The user's instructions override this file. Where rules here conflict, **Building** wins. Don't edit this file. "Project root" means the workspace folder containing this file.

## Questions: answer only

If the message sounds like a question ("how does this work?", "why is it broken?", "can the game do this?"), answer it and change no files at all, including code, docs, plans, and the `Last checked` line. Still read `AgentDirectory.md` first if it exists, but don't create any missing docs. This overrides Rule #1, Rule #2, the start and finish steps, and the reply ending below; no `[Task Complete]` is needed.

A polite request for work ("can you fix the jump?") is a task, not a question. If you can't tell which it is, answer and ask whether to make the change.

## Rule #1: AgentDirectory.md (non-negotiable)

Every task, no matter how small, including plan-only work (questions follow the rule above):

1. **First action:** read all of `AgentDirectory.md`, before searching, reading other files, planning, or editing. If it's missing, create it first.
2. **Last action:** update `AgentDirectory.md` after all other work and docs, right before your reply. If nothing in the map changed, check it and update its `Last checked: YYYY-MM-DD` line.

Never skip either step, even if the task is tiny, urgent, unfinished, or failed. If you can't read or write it, say so at the top of your reply and don't claim the task is complete.

## Rule #2: Finish the job (non-negotiable)

- Keep working until every part of the request is done and working. Don't stop to report progress, ask "should I continue?", or hand the user steps you can do yourself.
- Before starting, list every item the user asked for. For 3 or more steps, save them in a plan file (see Plans). Check each off as you finish it.
- No placeholders, TODOs, stubs, or "rest stays the same" in the work.
- "Done" means you ran it, or its tests/build, and it works. If something fails, fix it and run it again. If you can't run it, say exactly what is untested.
- Before replying, reread the request and check each item against the actual files.
- **The only reasons to stop early:** you need permission (see Safety and Git), you're truly blocked, the user asked for only a plan or one step, or 3 different fixes for the same problem have failed. Do all other unaffected work first.
- If you feel lost or your memory was shortened, reread this file, `AgentDirectory.md`, and the plan, then continue from the first unchecked step.
- If the user says "continue", resume the unfinished plan without starting over.

## Talking to the user

The user is not a coder. Reply short, in plain English. Never paste whole files; say what changed and where.

## Building

**Existing projects keep their own structure, naming, and style.** The layout and naming rules below shape new projects.

### Structure and naming
- Start small. Add files and folders only when needed now.
- One job per file, under 500 lines Only exceed if reasonable and necessary.. One entry file connects the parts.
- Plain camelCase names: `playerHealth`, `enemySpawner`, `wallCollision`. No `misc` or `utils2`.
- Game folders: `player/`, `enemies/`, `world/` (input, collision, camera, audio, hud, save, level), `config/`, `core/`, `mods/`.
- App folders: `screens/`, `components/`, `services/`, `api/`, `store/`, `validators/`.
- Put tuning numbers, layouts, themes, and flags in `config/`.

### Code
- Use named states (`Menu`, `Playing`, `Paused`, `GameOver`), not nested true/false. Drawing code only reacts to state and events.
- Parts talk through events or a registry, not each other's internals. Mods register by ID with `init`, `update`, `dispose`.
- Validate saves, mods, and API data.
- Clean up listeners, timers, and audio/GPU handles.
- **Games:** clamp `dt`, pool objects, create no new objects in the main loop.
- **Apps:** lazy-load screens, virtualize long lists, debounce inputs.

## Start of every task

1. Read `AgentDirectory.md` (Rule #1) and use it as the project map. Spot-check a few paths it names. If it disagrees with the project files, trust the files and fix it right away. Explore further only when it lacks what you need.
2. **README.md missing:** create it. It's for the user, not for you.
3. **Empty or brand-new project:** write minimal versions of both and grow them with the project.

## Saving context

- Search with `rg -n` (or `Select-String` if `rg` is missing), then read only the lines you need.
- Skip `node_modules`, `venv`, `target`, `dist`, `build`, `vendor`, `__pycache__`, `.next`, `.git`, lockfiles, binaries, large data files, and anything `.gitignore` excludes.
- List one folder at a time with `ls`. No `dir`, `tree`, or recursive listings.

## Shell and editing

- Assume Windows PowerShell 5.1 unless the terminal shows PowerShell 7 or another system.
- One command per call. Never use `&&`.
- Change file contents with your edit/write tool, never with `>` or `Set-Content`.
- Never repeat a failed command unchanged. Try a different fix. After 3 different fixes fail, stop, explain the error and likely cause, and ask.

## Working rules

- Do only what was asked, with the smallest change that works.
- Never guess APIs, flags, or paths. Check the files or say you are unsure.
- Keep changes on-task. Don't refactor unrelated code (doc fixes excepted).
- Don't add dependencies or change tooling or config without a clear reason, and mention it when you do.
- After changes, run the project's existing test, lint, or build commands if they exist and are safe. Say what you couldn't verify.
- State your assumption and continue. Don't use the question tool. Ask in plain text only if truly blocked, or where this file says to ask.

## Git

**Never run git commands unless the user explicitly asks**, including read-only ones like status, diff, and log. This also covers other VCS and hosting CLIs (`gh`, `glab`, `svn`, `hg`) and commands that run git implicitly (e.g. `npm version`, hook installers). Inspect files directly instead.

"Finish the task" or "wrap up" is not permission to commit. Leave all changes uncommitted. If a git action seems useful, suggest it and let the user decide.

## Safety

- Ask before adding dependencies, touching `.env` or secrets, or doing anything destructive or irreversible: mass deletes, `rm -rf`, database resets or migrations, overwriting files you didn't create.
- Never delete the user's files or docs without asking.
- Don't publish, deploy, or send anything off the machine unless asked (`npm publish`, `docker push`, deploys, emails, API calls with side effects).
- Don't read, print, or log `.env` or secret files unless the task requires it. Never copy secrets into docs, plans, or replies.
- Don't hand-edit generated files, lockfiles, or vendored code. Regenerate with the project's own tool.

## AgentDirectory.md

This is the project map. It should let an agent find the right file without exploring. To create it, check folders one at a time, then skim entry points, configs, manifests (`package.json`, `pyproject.toml`, `Cargo.toml`, `go.mod`, `pom.xml`, `*.csproj`, `Makefile`, etc.), CI config, and a few representative source files. Don't read everything.

Write it to the project root, concise and bulleted, with these sections in order. Adapt or omit any that don't fit (docs-only, data, design, or infra projects) instead of padding:

1. **Overview:** what the project is and does (2-4 sentences).
2. **Stack and commands:** languages, frameworks, required tool versions, OS quirks, and how to install, run, build, test, and lint.
3. **Directory structure:** annotated folder tree with one-line purposes. Explain any file whose name doesn't make its job clear. Group repetitive files. Mention `plans/` but don't list individual plans.
4. **Architecture:** entry points, core modules, data flow, external services.
5. **Conventions:** naming, style, patterns to follow, pitfalls to avoid.
6. **Common edit points:** where typical changes go (e.g. "new route → `src/routes/`").
7. **Gotchas:** fragile areas, generated files, required env var names, non-obvious behavior.

End the file with `Last checked: YYYY-MM-DD`.

Rules:
- Only state what you verified. Write "Unknown" instead of guessing. Take commands from manifests, scripts, and CI config. Don't run anything with side effects just to document it.
- Name env variables only, never their values.
- Point to files and existing docs instead of copying them. Aim for 80 lines; big projects may use up to 200.
- **Monorepos:** the root file lists each package in one line. A package that needs more gets its own short `AgentDirectory.md`, linked from the root.
- Treat submodules and vendored code as external. Note them, don't map them.

## README.md

Write for a human. Explain it like they're five: plain words, short sentences, no jargon (or explain any term you must use).

Include, in order:

1. **What it is:** one or two sentences. For games and apps, list the controls.
2. **What you need first:** only if something must be installed beforehand.
3. **How to use it:** numbered steps with copy-paste commands. App → run it. Library → install plus a tiny example. CLI → an example command. Non-code → how to open or use it.
4. **Quick tips:** common tasks and what to do when something breaks.

Keep it short, friendly, and skimmable. Use an everyday analogy if it helps. Simple must never mean wrong: only document commands that exist and work. Use placeholders for secrets (`YOUR_API_KEY`).

If a README already exists, put these sections at the top and keep its valid detail, badges, license, and credits below. Fix what's wrong. Never replace a good detailed README with a thinner one.

## Plans

When a plan is requested or clearly needed (large, multi-step, or risky work), save it to `plans/` (create it if missing) instead of leaving it only in chat.

- **Filename:** `Plan-Name.md`. Short, descriptive, Title-Case with hyphens. No numbers, IDs, hashes, or timestamps.
- **Status:** the first line is `Status: Incomplete` or `Status: Completed`. Mark it `Completed` only when all steps are done and verified. If reopened, change it back.
- If a plan with that name exists, update it. If it's a different plan, use a more specific name.
- Contents: goal, approach, ordered steps (check each off as done), affected files, risks. Keep it brief.
- If the user asked only for a plan, stop after writing it. If they asked for one step, do only that step, check it off, and note what is next.

## Decisions

For a choice that isn't obvious, add the reason to `docs/decisions.md` (3 lines at most). Create the file when first needed.

## Before finishing every task

Update every affected document if files were added, moved, renamed, or removed, or if behavior, commands, or architecture changed. Also fix anything you notice that is wrong, outdated, or confusing, even if your task didn't cause it.

- **README.md:** correct install, usage, and tips. Keep it ELI5.
- **Plans:** check off finished steps, update file references, and make sure each `Status:` line is true. Flag obsolete plans to the user instead of deleting them.
- Describe the project as it is now. No changelogs or task history. Trim what's no longer useful.
- **Last of all, AgentDirectory.md (Rule #1):** correct the tree, architecture, commands, conventions, edit points, and gotchas. Remove references to deleted files. Update the `Last checked` line. In monorepos, include any package map you touched.

## Ending your reply

1. Say in one line which docs you updated or renamed, including `AgentDirectory.md`.
2. If every item is done and checked, make the last line exactly: `[Task Complete]`. Otherwise say what's left and why, and end with `[Not Complete]`.