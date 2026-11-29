using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;
using System.Reflection;

[assembly: AssemblyTitle("轨谱 Orbit")]
[assembly: AssemblyDescription("本地舞萌谱面工坊")]
[assembly: AssemblyVersion("1.5.0.0")]
internal static class Launcher
{
    [STAThread]
    static void Main()
    {
        var root = AppDomain.CurrentDomain.BaseDirectory;
        var runtime = Path.Combine(root, @"runtime\pythonw.exe");
        var server = Path.Combine(root, @"app\server.py");
        try
        {
            if (!File.Exists(runtime) || !File.Exists(server))
                throw new FileNotFoundException("请先完整解压 OrbitChart 文件夹，再从文件夹内启动。");
            var info = new ProcessStartInfo(runtime, "-B \"" + server + "\"");
            info.WorkingDirectory = root;
            info.UseShellExecute = false;
            info.CreateNoWindow = true;
            using (var child = Process.Start(info))
            {
                if (child.WaitForExit(1400) && child.ExitCode != 0)
                    throw new Exception("本地服务启动失败。请确认已完整解压，且当前用户可以写入本地应用数据目录。");
            }
        }
        catch (Exception e) { MessageBox.Show(e.Message, "轨谱 Orbit", MessageBoxButtons.OK, MessageBoxIcon.Error); }
    }
}
