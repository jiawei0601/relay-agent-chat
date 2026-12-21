using System;
using System.IO;
using System.Diagnostics;
using System.Windows.Forms;
using System.Reflection;
[assembly: AssemblyTitle("Relay Agent Chat")]
[assembly: AssemblyVersion("3.0.0.0")]
static class Relay {
    [STAThread]
    static void Main(string[] args) {
        try {
            var root = AppDomain.CurrentDomain.BaseDirectory;
            var info = new ProcessStartInfo(Path.Combine(root, "node.exe"),
                "server.mjs" + (Array.IndexOf(args, "--no-open") >= 0 ? "" : " --open"));
            info.WorkingDirectory = root;
            info.UseShellExecute = false;
            info.CreateNoWindow = true;
            info.EnvironmentVariables.Remove("NODE_OPTIONS");
            info.EnvironmentVariables.Remove("NODE_PATH");
            using (var process = Process.Start(info)) {
                process.WaitForExit();
                if (process.ExitCode != 0) throw new Exception("請檢查本機連接埠是否被其他程式使用，或重新安裝 Relay。");
            }
        } catch (Exception e) {
            MessageBox.Show(e.Message, "Relay 啟動失敗", MessageBoxButtons.OK, MessageBoxIcon.Error);
            Environment.ExitCode = 1;
        }
    }
}
