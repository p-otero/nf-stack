// A `git` for tests: the real one at `$NF_REAL_GIT`, except for the commands `$NF_GIT_REFUSES` matches.
using System;
using System.Diagnostics;
using System.Text.RegularExpressions;

class FakeGit {
  static int Main(string[] args) {
    string refuses = Environment.GetEnvironmentVariable("NF_GIT_REFUSES");
    int first = 0;
    while (first < args.Length - 1 && args[first].StartsWith("-")) first += args[first] == "-c" || args[first] == "-C" ? 2 : 1;
    string command = string.Join(" ", args, first, args.Length - first);
    if (!string.IsNullOrEmpty(refuses) && Regex.IsMatch(command, refuses)) {
      Console.Error.Write("fatal: refused\n");
      return 128;
    }
    string line = Environment.CommandLine;
    string rest = Regex.Replace(line, "^\\s*(\"[^\"]*\"|\\S+)\\s*", "");
    var start = new ProcessStartInfo(Environment.GetEnvironmentVariable("NF_REAL_GIT"), rest);
    start.UseShellExecute = false;
    using (Process git = Process.Start(start)) {
      git.WaitForExit();
      return git.ExitCode;
    }
  }
}
