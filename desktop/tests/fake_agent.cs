// A native stand-in for every coding agent in the packaging tests. It reports how it was started and calls nothing.
using System;
using System.Collections;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

static class FakeAgent {
    [DllImport("kernel32", CharSet = CharSet.Unicode)] static extern uint GetDllDirectoryW(uint size, StringBuilder buffer);

    static string Quote(string value) { return "\"" + value.Replace("\\", "\\\\").Replace("\"", "\\\"") + "\""; }

    static int Main(string[] args) {
        if (args.Length > 0 && args[0] == "agents") { Console.Write("[]"); return 0; }
        if (args.Length > 0 && args[0] == "conversations") return 0;
        var dll = new StringBuilder(1024);
        GetDllDirectoryW(1024, dll);
        var names = "";
        foreach (DictionaryEntry item in Environment.GetEnvironmentVariables())
            if (((string)item.Key).StartsWith("_PYI") || ((string)item.Key).StartsWith("PYTHON")) names += item.Key + " ";
        File.AppendAllText(Environment.GetEnvironmentVariable("AIB_TEST_LOG"), "{\"argv\":[" + string.Join(",", Array.ConvertAll(args, Quote))
            + "],\"cwd\":" + Quote(Directory.GetCurrentDirectory()) + ",\"dll\":" + Quote(dll.ToString()) + ",\"python\":" + Quote(names) + "}\n");
        Thread.Sleep(4000);
        return 0;
    }
}
