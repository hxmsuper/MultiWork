// One receiver per focused screen. The authenticated read loop carries only SDP.
export function receiveVideo(
  video: HTMLVideoElement,
  fps: 30 | 60,
  report: (s: string) => void,
  failed: () => void,
  iceServers: RTCIceServer[] = [],
  direct = false,
) {
  const pc = new RTCPeerConnection({ iceServers });
  const wan = iceServers.length > 0;
  const channel = direct
    ? pc.createDataChannel("mw-input-v1", {
        ordered: true,
        maxPacketLifeTime: 600,
      })
    : undefined;
  let lease = "",
    received = 0,
    seq = 0,
    route = "";
  let pending: { finish: (ok: boolean) => void } | undefined;
  if (channel) {
    channel.onclose = () => pending?.finish(false);
    channel.onmessage = ({ data }) => {
      if (typeof data !== "string" || data.length > 256) return;
      try {
        const m = JSON.parse(data);
        if (typeof m.lease === "string") {
          lease = m.lease;
          received = performance.now();
        } else if (m.seq === seq) pending?.finish(m.ok === true);
      } catch {}
    };
  }
  function input(event: object, screen: number) {
    if (!request.live || !channel || channel.readyState === "closed") return;
    if (
      closed ||
      pending ||
      !lease ||
      channel.readyState !== "open" ||
      performance.now() - received > 700 ||
      channel.bufferedAmount > 2048
    )
      return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => finish(false), 1200);
      function finish(ok: boolean) {
        clearTimeout(timer);
        pending = undefined;
        resolve(ok);
      }
      pending = { finish };
      try {
        channel.send(JSON.stringify({ seq: ++seq, screen, event, lease }));
      } catch {
        finish(false);
      }
    });
  }
  async function measure() {
    const stats = await pc.getStats();
    stats.forEach((item) => {
      if (item.type !== "transport" || !item.selectedCandidatePairId) return;
      const pair = stats.get(item.selectedCandidatePairId);
      if (!pair) return;
      const relay = [pair.localCandidateId, pair.remoteCandidateId].some(
        (id) => stats.get(id)?.candidateType === "relay",
      );
      route = relay ? " · 中继" : " · 直连";
      if (typeof pair.currentRoundTripTime === "number")
        route +=
          " · RTT " + Math.round(pair.currentRoundTripTime * 1000) + " ms";
      if (
        channel?.readyState === "open" &&
        performance.now() - received < 700 &&
        lease
      )
        route += " · 快速控制";
    });
  }
  const request = {
    id: crypto.randomUUID(),
    fps,
    live: false,
    offer: undefined as string | undefined,
  };
  let acknowledged = false,
    closed = false,
    answered = false,
    frames = 0,
    last = performance.now(),
    progress = last;
  const timeout = setTimeout(fail, wan ? 28000 : 9000);
  const clock = setInterval(() => {
    if (!request.live) return;
    const now = performance.now();
    const quality = video.getVideoPlaybackQuality?.();
    if (!quality) return;
    const visible = quality.totalVideoFrames - quality.droppedVideoFrames;
    if (visible > frames) progress = now;
    if (now - progress > 4500) return fail();
    if (wan) void measure().catch(() => {});
    report(
      "WebRTC · " +
        Math.max(0, Math.round(((visible - frames) * 1000) / (now - last))) +
        " 帧/秒" +
        route,
    );
    last = now;
    frames = visible;
  }, 1100);
  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(timeout);
    clearInterval(clock);
    pending?.finish(false);
    pc.close();
    video.onplaying = null;
    video.srcObject = null;
    video.hidden = true;
  }
  function fail() {
    if (!closed) {
      close();
      failed();
    }
  }
  pc.onconnectionstatechange = () => {
    if (["failed", "disconnected"].includes(pc.connectionState)) fail();
  };
  pc.ontrack = ({ track, receiver }) => {
    if (closed) return;
    track.onended = fail;
    if ("jitterBufferTarget" in receiver) {
      try {
        receiver.jitterBufferTarget = 0;
      } catch {}
    }
    video.onplaying = () => {
      if (closed || request.live) return;
      request.live = true;
      clearTimeout(timeout);
      video.hidden = false;
      frames = video.getVideoPlaybackQuality?.().totalVideoFrames ?? 0;
      progress = last = performance.now();
      report("WebRTC · 已连接");
    };
    video.srcObject = new MediaStream([track]);
    void video.play().catch(fail);
  };
  async function offer() {
    pc.addTransceiver("video", { direction: "recvonly" });
    await pc.setLocalDescription(await pc.createOffer());
    if (pc.iceGatheringState !== "complete")
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, iceServers.length > 1 ? 3500 : 1800);
        pc.onicegatheringstatechange = () => {
          if (pc.iceGatheringState === "complete") {
            clearTimeout(t);
            resolve();
          }
        };
      });
    if (!closed) request.offer = pc.localDescription!.sdp;
  }
  void offer().catch(fail);
  return {
    close,
    input,
    request: () =>
      !closed && (request.offer || acknowledged) ? request : undefined,
    update(result?: { id: string; answer?: string }) {
      if (closed || result?.id !== request.id) return;
      acknowledged = true;
      request.offer = undefined;
      if (!answered && result.answer) {
        answered = true;
        void pc
          .setRemoteDescription({ type: "answer", sdp: result.answer })
          .catch(fail);
      }
    },
  };
}
