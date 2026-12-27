// Test-only owner: Node on Windows treats IPC paths as named pipes, not AF_UNIX.
// Wrap the private fixture socket without opening a network listener.
using System.Net.Sockets;
using System.Net.WebSockets;
using System.Text;
using var client = new ClientWebSocket();
using var http = new HttpMessageInvoker(new SocketsHttpHandler
{
    UseProxy = false,
    AllowAutoRedirect = false,
    ConnectCallback = async (_, token) =>
    {
        var socket = new Socket(AddressFamily.Unix, SocketType.Stream, ProtocolType.Unspecified);
        await socket.ConnectAsync(new UnixDomainSocketEndPoint(args.Single()), token);
        return new NetworkStream(socket, true);
    }
});
await client.ConnectAsync(new Uri("ws://localhost/"), http, CancellationToken.None);
Console.WriteLine("ready");
async Task Receive()
{
    var bytes = new byte[32768];
    while (true)
    {
        using var msg = new MemoryStream();
        WebSocketReceiveResult frame;
        do
        {
            frame = await client.ReceiveAsync(new ArraySegment<byte>(bytes), CancellationToken.None);
            if (frame.MessageType == WebSocketMessageType.Close) return;
            msg.Write(bytes,0,frame.Count);
        } while (!frame.EndOfMessage);
        Console.WriteLine(Encoding.UTF8.GetString(msg.ToArray()));
    }
}
var reader = Receive();
while (Console.ReadLine() is string line)
    await client.SendAsync(Encoding.UTF8.GetBytes(line), WebSocketMessageType.Text,true,CancellationToken.None);
