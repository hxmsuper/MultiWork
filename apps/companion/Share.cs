using System.Net.Http.Json;
using System.Net;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging;

// Local-only consent page. The browser gets a temporary nonce, never the device token.
sealed class Share : IAsyncDisposable
{
    private WebApplication? app;
    public async Task<string> Open(HttpClient client, string origin, string[] threads, bool defer = false)
    {
        var builder = WebApplication.CreateSlimBuilder(new WebApplicationOptions { Args = Array.Empty<string>(), ContentRootPath = AppContext.BaseDirectory });
        builder.Logging.ClearProviders();
        builder.WebHost.ConfigureKestrel(o => { o.Listen(IPAddress.Loopback, 0); o.Limits.MaxRequestBodySize = 500000; });
        var server = builder.Build();
        app = server;
        var nonce = Convert.ToHexString(RandomNumberGenerator.GetBytes(24));
        string local = "";
        var script = new StreamReader(Assembly.GetExecutingAssembly().GetManifestResourceStream("share.js")!).ReadToEnd();
        var guard = new object();
        string? grant = null;
        int[] mapping = [];
        Pointer.Display[] displays = [];
        long deadline = 0;
        server.Run(async context =>
        {
            var req = context.Request;
            var response = context.Response;
            response.Headers.CacheControl = "no-store";
            response.Headers["Content-Security-Policy"] = "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; media-src blob:; frame-ancestors 'none'; base-uri 'none'";
            if ("http://" + req.Host != local) { response.StatusCode = 403; return; }
            if (req.Method == "GET" && req.Path == "/")
            {
                response.ContentType = "text/html; charset=utf-8";
                await response.WriteAsync("""
                <!DOCTYPE html><html lang="zh"><meta charset="utf-8"><title>MultiWork · 屏幕授权</title>
                <style>body{font:16px system-ui;background:#edf1f8;color:#18233a;max-width:680px;margin:10vh auto;padding:24px}button{padding:14px;border:0;border-radius:8px;background:#3646ac;color:white;font-size:16px}button:disabled{opacity:.4}video{width:100%;margin-top:18px}#stop{background:#ac2639}</style>
                <h1>共享一个窗口或屏幕</h1><p>授权后，已配对的工作台通过 HTTPS 接收并暂存最新画面，限一个登录窗口查看，停止即清除。请确认所选范围。跨网视频会向查看者和 Cloudflare STUN 服务透露网络地址，可能经管理端指定的 TURN 中继。默认只读。共享整个屏幕后，可授权查看者点击、拖动、滚动、输入、使用快捷键并定位已选 Codex 会话。请核对每个画面对应的显示器，授权可操作整台电脑。仅授权可信人员。Mac 需要辅助功能权限。关闭本页或点击停止即可结束。</p>
                <button id="start">选择要共享的画面</button> <button id="stop" disabled>停止共享</button><p id="status" role="status">尚未共享</p>
                <button id="grant" disabled>允许控制 10 分钟</button> <button id="deny" disabled>撤销控制</button>
                <button id="add" disabled>添加屏幕</button><div id="sources"></div><script src="/share.js"></script></html>
                """); return;
            }
            if (req.Method == "GET" && req.Path == "/share.js")
            {
                response.ContentType = "text/javascript; charset=utf-8";
                await response.WriteAsync(script); return;
            }
            if (req.Method != "POST" || req.Path != "/signal" || req.Headers.Origin.ToString() != local || req.Headers["X-Local-Share"].ToString() != nonce) { response.StatusCode = 403; return; }
            try
            {
                using var body = await JsonDocument.ParseAsync(req.Body);
                var data = body.RootElement;
                var action = data.GetProperty("action").GetString();
                if (action is "start" or "stop" or "deny")
                {
                    lock (guard) { grant = null; }
                    if (action == "deny") { await response.WriteAsJsonAsync(new { ok = true }); return; }
                }
                if (action == "layout") { await response.WriteAsJsonAsync(Pointer.Layout()); return; }
                if (action == "allow")
                {
                    var expected = data.GetProperty("layout").Deserialize<Pointer.Display[]>(JsonSerializerOptions.Web);
                    var selected = data.GetProperty("mapping").Deserialize<int[]>();
                    var current = Pointer.Layout();
                    if (!Pointer.Ready() || expected == null || !expected.SequenceEqual(current) || selected == null || selected.Length is < 1 or > 8 || selected.Distinct().Count() != selected.Length || selected.Any(i => i < 0 || i >= current.Length)) { response.StatusCode = 409; return; }
                    var ticket = Guid.NewGuid().ToString();
                    lock (guard) { grant = ticket; mapping = selected; displays = current; deadline = Environment.TickCount64 + 600000; }
                    await response.WriteAsJsonAsync(new { ticket }); return;
                }
                if (action == "input")
                {
                    lock (guard)
                    {
                        if (grant == null || data.GetProperty("grant").GetString() != grant || Environment.TickCount64 >= deadline) { response.StatusCode = 403; return; }
                        int index = data.GetProperty("screen").GetInt32();
                        if (index < 0 || index >= mapping.Length || !Pointer.Layout().SequenceEqual(displays)) { grant = null; response.StatusCode = 409; return; }
                        var input = data.GetProperty("event");
                        if (input.GetProperty("kind").GetString() == "thread")
                        {
                            var id = input.GetProperty("id").GetString();
                            if (!OperatingSystem.IsWindows() || !Guid.TryParseExact(id, "D", out _) || !threads.Contains(id)) { response.StatusCode = 403; return; }
                            if (Environment.GetEnvironmentVariable("MULTIWORK_BROWSER_TEST") != "1")
                                System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo("codex://threads/" + id) { UseShellExecute = true });
                            else Console.WriteLine($"TEST focus thread {id}");
                        }
                        else Pointer.Apply(input, displays[mapping[index]]);
                    }
                    await response.WriteAsJsonAsync(new { ok = true }); return;
                }
                using var reply = await client.PostAsJsonAsync(origin + "/agent/share", body.RootElement, context.RequestAborted);
                response.StatusCode = (int)reply.StatusCode;
                if (reply.IsSuccessStatusCode)
                {
                    response.ContentType = "application/json";
                    await reply.Content.CopyToAsync(response.Body);
                }
            }
            catch { if (!response.HasStarted) response.StatusCode = 502; }
        });
        await server.StartAsync();
        local = server.Urls.Single().TrimEnd('/');
        var url = local + "/#" + nonce;
        if (defer) return url;
        if (Environment.GetEnvironmentVariable("MULTIWORK_BROWSER_TEST") == "1") Console.WriteLine(url);
        else System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(url) { UseShellExecute = true });
        return url;
    }
    public async ValueTask DisposeAsync() { if (app != null) await app.DisposeAsync(); }
}
