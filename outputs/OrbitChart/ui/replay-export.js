"use strict";
const ReplayExport = (() => {
  const sampleRate = 48000;
  const formats = [
    {
      id: "1080p60",
      width: 1920,
      height: 1080,
      fps: 60,
      bitrate: 12e6,
      avc: "2a",
      vp9: "41",
    },
    {
      id: "1080p120",
      width: 1920,
      height: 1080,
      fps: 120,
      bitrate: 20e6,
      avc: "33",
      vp9: "50",
    },
    {
      id: "1440p60",
      width: 2560,
      height: 1440,
      fps: 60,
      bitrate: 22e6,
      avc: "33",
      vp9: "50",
    },
    {
      id: "1440p120",
      width: 2560,
      height: 1440,
      fps: 120,
      bitrate: 36e6,
      avc: "34",
      vp9: "51",
    },
  ].map(Object.freeze);
  Object.freeze(formats);
  // 32 s divides evenly into video frames, 1024-sample AAC frames and 960-sample Opus frames.
  const blockSeconds = 32;
  const codecs = new Map();

  function canvas({ width, height }) {
    const surface = document.createElement("canvas");
    surface.width = width;
    surface.height = height;
    return surface;
  }

  async function works(Encoder, config, makeFrame) {
    let encoder,
      frame,
      received = false;
    try {
      if (!(await Encoder.isConfigSupported(config)).supported) return false;
      encoder = new Encoder({
        output() {
          received = true;
        },
        error() {},
      });
      encoder.configure(config);
      frame = makeFrame();
      encoder.encode(frame);
      await encoder.flush();
      return received;
    } catch {
      return false;
    } finally {
      frame?.close();
      if (encoder && encoder.state !== "closed") encoder.close();
    }
  }

  async function chooseCodecs(format) {
    if (
      !window.VideoEncoder ||
      !window.AudioEncoder ||
      !window.AudioData ||
      !window.VideoFrame
    )
      throw Error(
        "当前浏览器缺少视频导出所需的编码器。请用新版 Edge 或 Chrome 打开轨谱。",
      );
    const { width, height, bitrate, fps } = format;
    const base = {
      width,
      height,
      bitrate,
      framerate: fps,
      latencyMode: "realtime",
    };
    const surface = canvas(format);
    let video, audio;
    const candidates = [
      { ...base, codec: "avc1.4200" + format.avc, avc: { format: "avc" } },
      { ...base, codec: "avc1.6400" + format.avc, avc: { format: "avc" } },
      { ...base, codec: "vp09.00." + format.vp9 + ".08" },
    ];
    for (const v of candidates) {
      if (
        await works(
          VideoEncoder,
          v,
          () =>
            new VideoFrame(surface, {
              timestamp: 0,
              duration: Math.round(1e6 / fps),
            }),
        )
      ) {
        video = v;
        break;
      }
    }
    surface.width = surface.height = 1;
    for (const codec of ["mp4a.40.2", "opus"]) {
      const a = { codec, sampleRate, numberOfChannels: 2, bitrate: 160000 };
      if (
        await works(
          AudioEncoder,
          a,
          () =>
            new AudioData({
              format: "f32-planar",
              sampleRate,
              numberOfChannels: 2,
              numberOfFrames: 2048,
              timestamp: 0,
              data: new Float32Array(4096),
            }),
        )
      ) {
        audio = a;
        break;
      }
    }
    if (!video || !audio)
      throw Error(
        "此设备的编码器无法使用所选规格。可切换其他规格，或使用新版 Edge / Chrome。",
      );
    return { video, audio };
  }

  function config(format) {
    if (!formats.includes(format)) throw Error("未知的视频规格。");
    if (!codecs.has(format)) {
      codecs.set(
        format,
        chooseCodecs(format).catch((error) => {
          codecs.delete(format);
          throw error;
        }),
      );
    }
    return codecs.get(format);
  }

  async function supported(format = formats[0]) {
    const { video, audio } = await config(format);
    return {
      video: video.codec.startsWith("avc") ? "H.264" : "VP9",
      audio: audio.codec === "opus" ? "Opus" : "AAC",
    };
  }

  function untilDone(promise, signal) {
    signal.throwIfAborted();
    return new Promise((resolve, reject) => {
      function abort() {
        reject(signal.reason);
      }
      signal.addEventListener("abort", abort, { once: true });
      promise
        .then(resolve, reject)
        .finally(() => signal.removeEventListener("abort", abort));
    });
  }

  // Offline rendering uses the live player's sound engine and its stem switches.
  // Warm up across adjacent blocks so short cheers, slide sounds and sustained holds are continuous.
  async function mixBlock(
    { track, hits, start, rate },
    cues,
    first,
    count,
    signal,
  ) {
    const warm = Math.min(first, 4 * sampleRate);
    const timelineStart = start + ((first - warm) / sampleRate) * rate;
    const timelineEnd = start + ((first + count) / sampleRate) * rate;
    const context = new OfflineAudioContext(2, count + warm, sampleRate);
    let engine, music;
    try {
      if (track && timelineStart < track.duration && timelineEnd > 0) {
        music = context.createBufferSource();
        music.buffer = track;
        music.playbackRate.value = rate;
        music.connect(context.destination);
        music.start(
          Math.max(0, -timelineStart / rate),
          Math.max(0, timelineStart),
        );
      }
      if (hits.enabled && hits.volume > 0 && cues.length) {
        engine = createHitAudio();
        engine.configure(hits);
        await untilDone(engine.load(context), signal);
        for (const cue of cues) {
          if (cue.t >= timelineEnd) break;
          if (cue.t >= timelineStart)
            engine.trigger(cue, (cue.t - timelineStart) / rate, rate);
          else if (cue.end !== null && cue.end > timelineStart)
            engine.trigger(cue, 0, rate, timelineStart - cue.t);
        }
      }
      const buffer = await untilDone(context.startRendering(), signal);
      return { buffer, warm };
    } finally {
      engine?.stop();
      if (music) {
        try {
          music.stop();
        } catch {}
        music.disconnect();
      }
    }
  }

  function capacity(encoder, limit, signal) {
    signal.throwIfAborted();
    if (encoder.encodeQueueSize < limit) return Promise.resolve();
    return new Promise((resolve, reject) => {
      function done() {
        encoder.removeEventListener("dequeue", done);
        signal.removeEventListener("abort", aborted);
        if (signal.aborted) reject(signal.reason);
        else resolve();
      }
      function aborted() {
        done();
      }
      encoder.addEventListener("dequeue", done, { once: true });
      signal.addEventListener("abort", aborted, { once: true });
    });
  }

  async function run(options) {
    const { chart, track, rate, start, end, draw, target, onProgress } =
      options;
    if (
      !chart ||
      !Array.isArray(chart.notes) ||
      ![rate, start, end].every(Number.isFinite) ||
      rate <= 0 ||
      end <= start ||
      typeof draw !== "function"
    )
      throw Error("导出时间或谱面无效。");
    const failed = new AbortController();
    const signal = options.signal
      ? AbortSignal.any([options.signal, failed.signal])
      : failed.signal;
    const fail = (error) => {
      if (!signal.aborted) failed.abort(error);
    };
    const format = options.format ?? formats[0];
    const { width, height, fps } = format;
    const { video, audio } = await untilDone(config(format), signal);
    const duration = (end - start) / rate;
    const samples = Math.ceil(duration * sampleRate),
      frames = Math.ceil(duration * fps);
    if (!Number.isSafeInteger(samples) || !Number.isSafeInteger(frames))
      throw Error("导出时间过长。");
    const hits = { ...HitAudio.defaults, ...options.hits };
    const cues = HitAudio.events(options.handsPlan?.sounding ?? chart.notes);
    const surface = canvas(format);
    let writer,
      videoEncoder,
      audioEncoder,
      pending = Promise.resolve();
    try {
      onProgress?.(0);
      let out;
      if (target) {
        writer = await target.createWritable();
        signal.throwIfAborted();
        out = new Mp4Muxer.StreamTarget({
          chunked: true,
          chunkSize: 1024 * 1024,
          onData(bytes, position) {
            const data = bytes.slice();
            pending = pending
              .then(() => {
                signal.throwIfAborted();
                return writer.write({ type: "write", position, data });
              })
              .catch(fail);
          },
        });
      } else out = new Mp4Muxer.ArrayBufferTarget();
      const muxer = new Mp4Muxer.Muxer({
        target: out,
        video: {
          codec: video.codec.startsWith("avc") ? "avc" : "vp9",
          width,
          height,
        },
        audio: {
          codec: audio.codec === "opus" ? "opus" : "aac",
          numberOfChannels: 2,
          sampleRate,
        },
        fastStart: false,
        firstTimestampBehavior: "offset",
      });
      function sink(append) {
        let firstTimestamp;
        return (chunk, meta) => {
          if (signal.aborted) return;
          try {
            firstTimestamp ??= chunk.timestamp;
            append(chunk, meta, chunk.timestamp - firstTimestamp);
          } catch (e) {
            fail(e);
          }
        };
      }
      let writtenFrames = 0;
      const appendVideo = sink(muxer.addVideoChunk.bind(muxer));
      videoEncoder = new VideoEncoder({
        output(chunk, meta) {
          appendVideo(chunk, meta);
          writtenFrames++;
        },
        error: fail,
      });
      audioEncoder = new AudioEncoder({
        output: sink(muxer.addAudioChunk.bind(muxer)),
        error: fail,
      });
      videoEncoder.configure(video);
      audioEncoder.configure(audio);
      const packet = audio.codec === "opus" ? 960 : 1024;
      let cursor = 0,
        index = 0;
      for (let first = 0; first < samples; first += blockSeconds * sampleRate) {
        signal.throwIfAborted();
        const count = Math.min(blockSeconds * sampleRate, samples - first);
        const { buffer, warm } = await mixBlock(
          { track, hits, start, rate },
          cues,
          first,
          count,
          signal,
        );
        const channels = [buffer.getChannelData(0), buffer.getChannelData(1)];
        const blockEnd = first + count;
        while (index < frames && (index * sampleRate) / fps < blockEnd) {
          await capacity(videoEncoder, 8, signal);
          const timestamp = Math.round((index * 1000000) / fps);
          const next = Math.min((index + 1) / fps, duration);
          draw(surface, start + (index / fps) * rate);
          const frame = new VideoFrame(surface, {
            timestamp,
            duration: Math.max(1, Math.round(next * 1000000) - timestamp),
          });
          try {
            videoEncoder.encode(frame, { keyFrame: index % (2 * fps) === 0 });
          } finally {
            frame.close();
          }
          index++;
          const boundary = Math.min(Math.ceil(next * sampleRate), blockEnd);
          while (cursor < boundary) {
            await capacity(audioEncoder, 12, signal);
            const n = Math.min(packet, blockEnd - cursor);
            const offset = warm + cursor - first;
            const pcm = new Float32Array(2 * n);
            for (let ch = 0; ch < 2; ch++)
              pcm.set(channels[ch].subarray(offset, offset + n), ch * n);
            const data = new AudioData({
              format: "f32-planar",
              sampleRate,
              numberOfChannels: 2,
              numberOfFrames: n,
              timestamp: Math.round((cursor * 1000000) / sampleRate),
              data: pcm,
            });
            try {
              audioEncoder.encode(data);
            } finally {
              data.close();
            }
            cursor += n;
          }
          if (index % 8 === 0) {
            onProgress?.(Math.min(0.99, index / frames));
            if (globalThis.scheduler?.yield) await scheduler.yield();
            else await new Promise((resolve) => setTimeout(resolve, 0));
            await pending;
            signal.throwIfAborted();
          }
        }
      }
      await untilDone(
        Promise.all([videoEncoder.flush(), audioEncoder.flush()]),
        signal,
      );
      if (writtenFrames !== frames)
        throw Error("本机编码器遗漏了视频帧，请切换视频规格后重试。");
      muxer.finalize();
      await pending;
      signal.throwIfAborted();
      if (writer) await writer.close();
      onProgress?.(1);
      return target ? null : new Blob([out.buffer], { type: "video/mp4" });
    } catch (error) {
      fail(error);
      if (writer) {
        try {
          await pending;
          await writer.abort();
        } catch {}
      }
      throw signal.reason || error;
    } finally {
      for (const encoder of [videoEncoder, audioEncoder])
        if (encoder && encoder.state !== "closed") encoder.close();
      surface.width = surface.height = 1;
    }
  }
  return { formats, supported, run };
})();
