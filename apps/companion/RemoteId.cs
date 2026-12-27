using System.Diagnostics;
using System.Text.RegularExpressions;

internal static class RemoteId
{
    public static async Task<string?> RustDesk()
    {
        var exe = Path.Combine(AppContext.BaseDirectory, OperatingSystem.IsWindows() ? "RustDesk.exe" : "RustDesk.app/Contents/MacOS/RustDesk");
        try
        {
            if (!File.Exists(exe)) throw new IOException();
            using var app = Process.Start(new ProcessStartInfo(exe) { UseShellExecute = false });
            await Task.Delay(1800);
            using var query = Process.Start(new ProcessStartInfo(exe, "--get-id") { RedirectStandardOutput = true, UseShellExecute = false });
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(5));
            if (query != null)
            {
                var value = await query.StandardOutput.ReadLineAsync(timeout.Token);
                if (Valid(value)) { Console.WriteLine("已共享 RustDesk ID，请核对每次连接请求。"); return value!.Replace(" ", "").Trim(); }
            }
        }
        catch (Exception e) when (e is IOException or OperationCanceledException or System.ComponentModel.Win32Exception) { }
        Console.Write("未自动取得 ID。输入 RustDesk 窗口中的本机数字 ID，回车跳过。切勿输入密码：");
        var id = Console.ReadLine();
        return Valid(id) ? id!.Replace(" ", "").Trim() : null;
    }
    public static async Task<string?> Select()
    {
        Console.Write("③ AnyDesk：输入 y 授权从本机客户端读取并共享数字 ID，或直接输入 ID（不要输入密码）。回车跳过：");
        var value = Console.ReadLine()?.Trim();
        if (string.Equals(value, "y", StringComparison.OrdinalIgnoreCase))
        {
            var paths = OperatingSystem.IsMacOS()
                ? new[] { "/Applications/AnyDesk.app/Contents/MacOS/AnyDesk" }
                : new[] { Environment.SpecialFolder.ProgramFilesX86, Environment.SpecialFolder.ProgramFiles }
                    .Select(f => Environment.GetFolderPath(f)).Where(Path.IsPathFullyQualified)
                    .Select(f => Path.Combine(f, "AnyDesk", "AnyDesk.exe")).ToArray();
            var exe = paths.FirstOrDefault(File.Exists);
            value = null;
            if (exe != null)
            {
                try
                {
                    using var cli = Process.Start(new ProcessStartInfo(exe, "--get-id")
                    {
                        UseShellExecute = false,
                        RedirectStandardOutput = true
                    });
                    if (cli != null)
                    {
                        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(6));
                        value = await cli.StandardOutput.ReadLineAsync(timeout.Token);
                    }
                }
                catch (Exception ex) when (ex is OperationCanceledException or IOException or System.ComponentModel.Win32Exception) { }
            }
            if (!Valid(value))
            {
                Console.Write("未获取到 ID。可输入本机数字 ID，或回车跳过：");
                value = Console.ReadLine();
            }
        }
        return Valid(value) ? value!.Replace(" ", "").Trim() : null;
    }
    private static bool Valid(string? value) => value != null && Regex.IsMatch(value.Replace(" ", "").Trim(), "^[0-9]{6,12}$");
}
