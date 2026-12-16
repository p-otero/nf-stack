import type { HelpEntry } from "./model.ts";

export const SYSTEM_HELP: readonly HelpEntry[] = [
  {
    path: "board",
    summary: "write a snapshot of this project's board",
    usage: "nf board [--out <path>] [--json-only]",
    flags: [
      ["--out <path>", "where to write the snapshot"],
      ["--json-only", "write the board's task view as JSON instead of HTML"],
    ],
    notes: [
      "A self-contained HTML snapshot (default $NF_HOME/boards/<project>-<UTC timestamp>.html).",
    ],
  },
  {
    path: "serve",
    summary: "serve the live board of every project",
    usage:
      "nf serve [--port <port>] [--background]   nf serve --private on|off|status   nf serve status|stop",
    flags: [
      ["--port <port>", "port on 127.0.0.1 (default 4646); 0 picks a free one"],
      ["--background", "run it without this terminal, on the port it last used"],
      [
        "--private on|off|status",
        "open the board to your own devices over Tailscale (off by default)",
      ],
    ],
    notes: [
      "Read-only, with review actions and telemetry sync. It reuses an nf serve already on that port when it reads the same NF_HOME, and refuses one that reads another.",
      "nf attempt start, task add, task deliver and coordinator register start it in the background when it is not running. serve.autoStart: false in $NF_HOME/config.yaml turns that off; with NF_HOME set it is off unless that file says true.",
      "--private on publishes the board's port inside your tailnet with tailscale serve (plain HTTP, never Funnel) and prints the address to open on your phone. The server still listens on 127.0.0.1 only and answers that address only for the Tailscale login that owns this machine. The Tailscale entry exists only while the board runs: the board adds it when it starts and removes it when it stops, and --private on while it is down only records the choice, which the background board keeps across restarts, updates and port changes. --private off removes nf's own entry and nothing else.",
    ],
  },
  {
    path: "serve status",
    summary: "where the board runs and how to stop it",
    usage: "nf serve status",
    notes: ["Prints its URL, pid, version, NF home, log and whether it starts by itself."],
  },
  {
    path: "serve stop",
    summary: "stop the background board and keep it off",
    usage: "nf serve stop",
    notes: [
      "It stays off, also for the commands that start it by themselves, until nf serve --background. It never stops a server that runs in a terminal.",
    ],
  },
  {
    path: "t3",
    summary: "T3 Code integration",
    usage: "nf t3 <subcommand> [options]",
  },
  {
    path: "t3 init",
    summary: "add the Board script to this project's t3.json",
    usage: "nf t3 init [--port <port>]",
    flags: [["--port <port>", "the port the script's nf serve uses (default 4646)"]],
    notes: [
      "The script runs nf serve and carries its preview URL, so T3 Code can import it; idempotent.",
    ],
  },
  {
    path: "backup",
    summary: "snapshot the store",
    usage: "nf backup",
    notes: ["Snapshots to $NF_HOME/backups/ and keeps the newest NF_BACKUP_KEEP (default 10)."],
  },
  {
    path: "clean",
    summary: "list, then delete, what NF no longer needs on this machine",
    usage:
      "nf clean [--older-than <days>] [--keep-backups <n>] [--keep-boards <n>] [--yes] [--json]",
    flags: [
      [
        "--older-than <days>",
        "attachments of tasks last changed more than this many days ago (default 30)",
      ],
      ["--keep-backups <n>", "the newest store backups to keep (default 5, at least 1)"],
      [
        "--keep-boards <n>",
        "the newest board snapshots to keep per project, one per timestamp (default 10)",
      ],
      ["--yes", "build the list again with the same rules, delete it and print what it deleted"],
    ],
    notes: [
      "Without --yes it only lists each item and the space it frees, with a total. It covers the screenshots and files in $NF_HOME/artifacts/<project>/<task> of done or cancelled tasks, store backups past the newest (a .db with its -shm and -wal), board snapshots past the newest per project, and worktree folders git no longer knows.",
      "A task's last change is its newest event, a new attempt or attachment included. Attachments of open tasks, of tasks changed within --older-than days and of tasks with an unfinished attempt are never touched, and worktree folders are only listed.",
      "--yes does not reuse an earlier dry run: an item that crossed a limit since then is deleted too, and every deleted item is printed. It deletes only files whose real path, with links and junctions resolved, lies inside $NF_HOME, and detaches the deleted attachments from their attempts, so the board stops linking them. Nothing runs it on a schedule.",
    ],
  },
  {
    path: "skills",
    summary: "link the packaged agent skills",
    usage: "nf skills <subcommand> [options]",
  },
  {
    path: "skills link",
    summary: "link skills/nf-* into the agent skill directories",
    usage: "nf skills link [--dry-run] [--force] [--home <dir>]",
    flags: [
      ["--dry-run", "print what would change"],
      ["--force", "replace targets it would skip"],
      ["--home <dir>", "link into this home directory instead of yours"],
    ],
    notes: ["Links into ~/.agents and ~/.claude."],
  },
  {
    path: "setup",
    summary: "check the install end to end",
    usage: "nf setup",
    notes: [
      "Checks Node and git, links the packaged skills/nf-* and proves that nf --version, status, policy status and a temporary serve answer; idempotent, and everything 'bun run setup' proves after its build.",
    ],
  },
  {
    path: "help",
    summary: "this index; explain one command or print everything",
    usage: "nf help [command] [subcommand] [--all]",
    flags: [["--all", "print every command with its flags and notes"]],
    notes: [
      "nf help prints the index, nf help task explains a command and nf help --all prints everything; nf <command> --help does the same.",
    ],
  },
];
