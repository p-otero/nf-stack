// A `gh` that answers from files, for tests: `$NF_FAKE_GH_DIR` holds the answers and gets the log.
// `$NF_FAKE_GH_WAIT` is how long it takes over a pull request, in milliseconds.
using System;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

class FakeGh {
  static int Main(string[] args) {
    string dir = Environment.GetEnvironmentVariable("NF_FAKE_GH_DIR");
    string log = Environment.GetEnvironmentVariable("NF_FAKE_GH_LOG");
    string line = string.Join(" ", args) + " token=" + (Environment.GetEnvironmentVariable("GH_TOKEN") ?? "none") + "\n";
    for (int i = 0; i < 100; i++) {
      try { File.AppendAllText(log, line); break; } catch (IOException) { Thread.Sleep(5); }
    }
    if (args.Length > 0 && args[0] == "--version") { Console.Write("gh version 2.92.0\n"); return 0; }
    if (args.Length > 0 && args[0] == "pr") Thread.Sleep(int.Parse(Environment.GetEnvironmentVariable("NF_FAKE_GH_WAIT") ?? "0"));
    string file = Path.Combine(dir, Regex.Replace(string.Join(" ", args, 0, Math.Min(4, args.Length)), "[^A-Za-z0-9]+", "-") + ".json");
    if (!File.Exists(file)) { Console.Error.Write("no answer\n"); return 1; }
    Stream output = Console.OpenStandardOutput();
    byte[] bytes = File.ReadAllBytes(file);
    output.Write(bytes, 0, bytes.Length);
    return 0;
  }
}
