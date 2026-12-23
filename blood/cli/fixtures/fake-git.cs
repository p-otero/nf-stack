// A `git` that writes down what it is asked in `$NF_FAKE_GIT_LOG` and asks the one in `$NF_REAL_GIT`.
// A command that got a console window of its own says so. Those that `$NF_GIT_REFUSES` matches fail.
// `$NF_FAKE_GIT_WORD` names the commands that wait `$NF_FAKE_GIT_WAIT` ms or say `$NF_FAKE_GIT_MB` MiB instead.
using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

class FakeGit {
  [DllImport("kernel32.dll")] static extern IntPtr GetConsoleWindow();
  static readonly string[] Seen = { "GIT_OPTIONAL_LOCKS", "GIT_TERMINAL_PROMPT", "GIT_PAGER", "PAGER", "LC_ALL", "GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR" };
  static string Get(string name) { return Environment.GetEnvironmentVariable(name) ?? ""; }

  static int Main(string[] args) {
    StringBuilder line = new StringBuilder(string.Join(" ", args).Replace("\n", "\\n") + " |");
    foreach (string name in Seen) if (Get(name) != "") line.Append(" " + name + "=" + Get(name));
    if (GetConsoleWindow() != IntPtr.Zero) line.Append(" WINDOW");
    for (int i = 0; i < 200 && Get("NF_FAKE_GIT_LOG") != ""; i++) {
      try { File.AppendAllText(Get("NF_FAKE_GIT_LOG"), line + "\n"); break; } catch (IOException) { Thread.Sleep(5); }
    }
    int first = 0;
    while (first < args.Length - 1 && args[first].StartsWith("-")) first += args[first] == "-c" || args[first] == "-C" ? 2 : 1;
    if (Get("NF_GIT_REFUSES") != "" && Regex.IsMatch(string.Join(" ", args, first, args.Length - first), Get("NF_GIT_REFUSES"))) {
      Console.Error.Write("fatal: refused\n");
      return 128;
    }
    if (Get("NF_FAKE_GIT_WORD") != "" && Array.IndexOf(args, Get("NF_FAKE_GIT_WORD")) >= 0) {
      if (Get("NF_FAKE_GIT_WAIT") != "") Thread.Sleep(int.Parse(Get("NF_FAKE_GIT_WAIT")));
      if (Get("NF_FAKE_GIT_MB") != "") {
        byte[] part = Encoding.ASCII.GetBytes(new string('x', 1024 * 1024 - 1) + "\n");
        Stream output = Console.OpenStandardOutput();
        try { for (int i = 0; i < int.Parse(Get("NF_FAKE_GIT_MB")); i++) output.Write(part, 0, part.Length); } catch (IOException) { return 141; }
        return 0;
      }
    }
    ProcessStartInfo start = new ProcessStartInfo(Get("NF_REAL_GIT"), Environment.CommandLine.Substring(Environment.CommandLine.StartsWith("\"") ? Environment.CommandLine.IndexOf('"', 1) + 1 : Environment.CommandLine.IndexOf(' ')).TrimStart());
    start.UseShellExecute = false;
    using (Process real = Process.Start(start)) { real.WaitForExit(); return real.ExitCode; }
  }
}
