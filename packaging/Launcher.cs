using System;
using System.IO;
using System.Diagnostics;
using System.Windows.Forms;
using System.Reflection;
using System.Security.Cryptography;
using System.Threading;
[assembly: AssemblyTitle("Relay Agent Chat")]
[assembly: AssemblyVersion("3.1.0.0")]
static class Relay {
    static void Apply(string[] args) {
        string root = Path.GetFullPath(args[2]);
        string launcher = Path.Combine(root, "Relay.exe");
        string setup = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "Setup.exe");
        if (!File.Exists(launcher) || !File.Exists(Path.Combine(root,"Uninstall.exe")))
            throw new Exception("找不到原安裝位置。");
        try {
            using(var service = Process.GetProcessById(int.Parse(args[1])))
                if (!service.WaitForExit(60000)) throw new Exception("服務仍在執行，已中止更新。");
        } catch (ArgumentException) { /* Already exited */ }
        for (int i=0;i<100;i++) {
            try { using(File.Open(launcher,FileMode.Open,FileAccess.ReadWrite,FileShare.None)) { } break; }
            catch(IOException) { Thread.Sleep(200); }
        }
        try {
            using(var input = File.Open(setup,FileMode.Open,FileAccess.Read,FileShare.Read))
            using(var hash = SHA256.Create()) {
                var digest=BitConverter.ToString(hash.ComputeHash(input)).Replace("-","").ToLowerInvariant();
                if (digest!=args[3]) throw new Exception("安裝檔完整性檢查失敗。");
                var info=new ProcessStartInfo(setup, "/S /D="+root);
                info.UseShellExecute=false;
                using(var installer=Process.Start(info)) {
                    installer.WaitForExit();
                    if(installer.ExitCode!=0) throw new Exception("安裝未完成，請檢查環境後重試。代碼 "+installer.ExitCode);
                }
            }
        } finally {
            try { File.Delete(setup); } catch(IOException) {}
            var restart=new ProcessStartInfo(launcher,"--no-open");
            restart.WorkingDirectory=root;
            restart.UseShellExecute=false;
            Process.Start(restart);
        }
    }
    [STAThread]
    static void Main(string[] args) {
        try {
            if(args.Length==4 && args[0]=="--apply") { Apply(args); return; }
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
