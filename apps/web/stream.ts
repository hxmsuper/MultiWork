// One receiver per focused screen. The authenticated read loop carries only SDP.
export function receiveVideo(
  video: HTMLVideoElement,
  fps: 30 | 60,
  report: (s: string) => void,
  failed: () => void,
) {
  const pc = new RTCPeerConnection({ iceServers: [] });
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
  const timeout = setTimeout(fail, 9000);
  const clock = setInterval(() => {
    if (!request.live) return;
    const now = performance.now();
    const quality = video.getVideoPlaybackQuality?.();
    if (!quality) return;
    const visible = quality.totalVideoFrames - quality.droppedVideoFrames;
    if (visible > frames) progress = now;
    if (now - progress > 4500) return fail();
    report(
      "WebRTC · " +
        Math.max(0, Math.round(((visible - frames) * 1000) / (now - last))) +
        " 帧/秒",
    );
    last = now;
    frames = visible;
  }, 1100);
  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(timeout);
    clearInterval(clock);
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
        const t = setTimeout(resolve, 1800);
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
