using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

Console.OutputEncoding = Encoding.UTF8;
Console.WriteLine("MultiWork · 设备连接助手");
var folder = Environment.GetEnvironmentVariable("MULTIWORK_DEVICE_HOME") ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "MultiWork");
var file = Path.Combine(folder, "device.json");
if (args.Contains("--forget")) {
    File.Delete(file);
    Console.WriteLine("本机连接信息已删除。请在管理端移除该设备。");
    return;
}
string? pin=null;
using var client = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false,
    ServerCertificateCustomValidationCallback=(_,cert,_,errors)=>{
        if(pin==null)return errors==System.Net.Security.SslPolicyErrors.None;
        if(cert==null || (errors & ~System.Net.Security.SslPolicyErrors.RemoteCertificateChainErrors)!=0)return false;
        return cert.GetCertHashString(HashAlgorithmName.SHA256)==pin &&
            cert.NotBefore<=DateTime.Now && DateTime.Now<=cert.NotAfter;
    }
}) { Timeout = TimeSpan.FromSeconds(12) };
try {
    var config = File.Exists(file) ? JsonSerializer.Deserialize<Registration>(File.ReadAllText(file)) : null;
    pin=config?.Pin;
    if (config == null) {
        Console.Write("粘贴工作台生成的一次性配对码：");
        var parts = (Console.ReadLine()??"").Trim().Split('#');
        if ((parts.Length!=2&&parts.Length!=3) || !Regex.IsMatch(parts[1],"^[A-Za-z0-9_-]{24}$") ||
            !Uri.TryCreate(parts[0],UriKind.Absolute,out var url) || url.UserInfo!="" ||
            url.AbsolutePath!="/" || url.Query!="" ||
            !(url.Scheme=="https" || (url.Scheme=="http" && url.IsLoopback))) {
            throw new InvalidDataException();
        }
        if(parts.Length==3){
            if(url.Scheme!="https"||!Regex.IsMatch(parts[2],"^[A-F0-9]{64}$"))throw new InvalidDataException();
            pin=parts[2];
        }
        Console.WriteLine($"目标工作台 {url.Authority}。仅发送设备别名、系统类型和在线状态。");
        Console.Write("输入设备别名确认连接（直接回车取消）：");
        var name = Console.ReadLine()?.Trim();
        if (String.IsNullOrEmpty(name)) return;
        Console.Write("是否分享最近 8 个 Codex 记录文件的匿名标识和修改时间？不读取对话内容。[y/N] ");
        bool share=String.Equals(Console.ReadLine()?.Trim(),"y",StringComparison.OrdinalIgnoreCase);
        var os=OperatingSystem.IsWindows()?"Windows":OperatingSystem.IsMacOS()?"macOS":"Linux";
        var origin = url.GetLeftPart(UriPartial.Authority);
        using var reply=await client.PostAsJsonAsync(origin+"/agent/enroll",new {name,os,code=parts[1]});
        reply.EnsureSuccessStatusCode();
        var result=await reply.Content.ReadFromJsonAsync<Credential>() ?? throw new InvalidDataException();
        config=new Registration(origin,result.Token,share,pin);
        Directory.CreateDirectory(folder);
        var options=new FileStreamOptions{Mode=FileMode.CreateNew,Access=FileAccess.Write};
        if(!OperatingSystem.IsWindows())options.UnixCreateMode=UnixFileMode.UserRead|UnixFileMode.UserWrite;
        using (var output=new FileStream(file,options))JsonSerializer.Serialize(output,config);
        if(result.Invite!=null && Uri.TryCreate(result.Invite,UriKind.Absolute,out var invite) &&
           invite.Scheme=="https" && invite.UserInfo==""){
            Console.Write($"工作台提供 MeshCentral 邀请，目标 {invite.Authority}。打开浏览器查看并另行授权远控？[y/N] ");
            if(String.Equals(Console.ReadLine()?.Trim(),"y",StringComparison.OrdinalIgnoreCase))
                System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(invite.AbsoluteUri){UseShellExecute=true});
        }
    }
    Console.WriteLine($"已配对 {config.Origin} · 关闭窗口停止上报。输入 --forget 启动参数可清除配对。");
    client.DefaultRequestHeaders.Add("Authorization",config.Token);
    do {
        try {
            var recent=config.Share?Recent(config.Token):null;
            using var result=await client.PostAsJsonAsync(config.Origin+"/agent/heartbeat",new {recent});
            if(result.StatusCode==HttpStatusCode.Unauthorized) {
                File.Delete(file);
                Console.WriteLine("授权失效，请重新配对。");
                return;
            }
            result.EnsureSuccessStatusCode();
            Console.WriteLine($"{DateTime.Now:T} 连接正常");
        }catch(Exception e) when (e is HttpRequestException or TaskCanceledException){
            Console.WriteLine("工作台暂不可用，稍后重试。");
        }
        if(args.Contains("--once"))break;
        await Task.Delay(TimeSpan.FromSeconds(20));
    }while(true);
}catch(Exception e) when(e is IOException or InvalidDataException or UnauthorizedAccessException or JsonException or HttpRequestException or TaskCanceledException){
    Console.Error.WriteLine(e.GetType().Name + (e is HttpRequestException http ? $" {http.StatusCode} {http.HttpRequestError}" : ""));
    Console.Error.WriteLine("连接失败，请检查网络、证书、配对码及本地配置权限。");
    Environment.ExitCode=1;
    if(!Console.IsInputRedirected)Console.ReadLine();
}

static object[]? Recent(string salt) {
    string home=Environment.GetEnvironmentVariable("CODEX_HOME")??Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),".codex");
    try {
        var root=new DirectoryInfo(Path.Combine(home,"sessions"));
        if(!root.Exists||root.Attributes.HasFlag(FileAttributes.ReparsePoint))return null;
        return root.EnumerateFiles("rollout-*.jsonl",new EnumerationOptions{RecurseSubdirectories=true,MaxRecursionDepth=3,IgnoreInaccessible=true,AttributesToSkip=FileAttributes.ReparsePoint})
            .OrderByDescending(f=>f.LastWriteTimeUtc).Take(8)
            .Select(f=>new {
                label=Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(salt+f.Name)))[..12].ToLowerInvariant(),
                time=new DateTimeOffset(f.LastWriteTimeUtc).ToUnixTimeMilliseconds()
            }).ToArray();
    } catch(Exception e) when (e is IOException or UnauthorizedAccessException){return null;}
}
record Credential(string Token,string? Invite);
record Registration(string Origin,string Token,bool Share,string? Pin);
