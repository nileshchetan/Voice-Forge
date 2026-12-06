import React, { useEffect, useId, useRef, useState } from 'react';
import WaveSurfer from 'wavesurfer.js';
import {
  Download,
  Loader2,
  Pause,
  Play,
  Repeat,
  Square,
  Volume2,
  VolumeX,
  AudioWaveform,
} from 'lucide-react';
import { formatTimecode } from '../shared/validation';

interface WaveformPlayerProps {
  sourceUrl: string | null;
  processedUrl?: string | null;
  title?: string;
  subtitle?: string;
  downloadFileName?: string;
  emptyMessage?: string;
}

const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2];

export function WaveformPlayer({
  sourceUrl,
  processedUrl = null,
  title = 'Master Waveform Monitor',
  subtitle,
  downloadFileName = 'voiceforge-audio.wav',
  emptyMessage = 'No audio loaded on deck. Synthesize speech in AI Voice Studio or upload a WAV, MP3, FLAC, or M4A file.',
}: WaveformPlayerProps) {
  const uid = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const wsRef = useRef<WaveSurfer | null>(null);

  const [abMode, setAbMode] = useState<'A' | 'B'>(processedUrl ? 'B' : 'A');
  const [isPlaying, setIsPlaying] = useState(false);
  const [isReady, setIsReady] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(0.9);
  const [muted, setMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [loop, setLoop] = useState(false);
  const loopRef = useRef(loop);
  loopRef.current = loop;

  // Automatically switch to Track B when processed audio arrives, or back to A when cleared
  useEffect(() => {
    if (processedUrl) {
      setAbMode('B');
    } else {
      setAbMode('A');
    }
  }, [processedUrl]);

  const activeUrl = abMode === 'B' && processedUrl ? processedUrl : sourceUrl;

  useEffect(() => {
    if (!containerRef.current || !activeUrl) {
      wsRef.current?.destroy();
      wsRef.current = null;
      setIsPlaying(false);
      setIsReady(false);
      setIsLoading(false);
      setCurrentTime(0);
      setDuration(0);
      setLoadError(null);
      return;
    }

    setIsReady(false);
    setIsLoading(true);
    setLoadError(null);
    setIsPlaying(false);

    const ws = WaveSurfer.create({
      container: containerRef.current,
      waveColor: abMode === 'B' ? '#2A4A64' : '#394152',
      progressColor: abMode === 'B' ? '#38BDF8' : '#E59A3C',
      cursorColor: '#F8FAFC',
      cursorWidth: 1,
      barWidth: 2,
      barGap: 1,
      barRadius: 1,
      height: 86,
      normalize: true,
      interact: true,
    });

    wsRef.current = ws;

    ws.on('ready', () => {
      setDuration(ws.getDuration());
      setCurrentTime(0);
      setIsReady(true);
      setIsLoading(false);
      ws.setVolume(muted ? 0 : volume);
      ws.setPlaybackRate(playbackRate);
    });

    ws.on('audioprocess', () => {
      setCurrentTime(ws.getCurrentTime());
    });

    ws.on('seeking', () => {
      setCurrentTime(ws.getCurrentTime());
    });

    ws.on('play', () => setIsPlaying(true));
    ws.on('pause', () => setIsPlaying(false));
    ws.on('finish', () => {
      if (loopRef.current) {
        ws.seekTo(0);
        void ws.play();
      } else {
        setIsPlaying(false);
      }
    });

    ws.on('error', (err) => {
      setLoadError(err instanceof Error ? err.message : 'Unable to decode audio waveform.');
      setIsReady(false);
      setIsLoading(false);
    });

    ws.load(activeUrl).catch((err) => {
      if (err && (err as Error).name !== 'AbortError') {
        setLoadError('Failed to load audio stream into WaveSurfer.');
        setIsLoading(false);
      }
    });

    return () => {
      ws.destroy();
      wsRef.current = null;
    };
  }, [activeUrl, abMode]);

  useEffect(() => {
    if (wsRef.current && isReady) {
      wsRef.current.setVolume(muted ? 0 : volume);
    }
  }, [volume, muted, isReady]);

  useEffect(() => {
    if (wsRef.current && isReady) {
      wsRef.current.setPlaybackRate(playbackRate);
    }
  }, [playbackRate, isReady]);

  const handleTogglePlay = () => {
    if (!wsRef.current || !isReady) return;
    void wsRef.current.playPause();
  };

  const handleStop = () => {
    if (!wsRef.current || !isReady) return;
    wsRef.current.stop();
    setCurrentTime(0);
    setIsPlaying(false);
  };

  const handleSeekSlider = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!wsRef.current || !isReady || duration <= 0) return;
    const nextSec = Number(e.target.value);
    wsRef.current.seekTo(nextSec / duration);
    setCurrentTime(nextSec);
  };

  const handleDownload = () => {
    if (!activeUrl) return;
    const a = document.createElement('a');
    a.href = activeUrl;
    a.download = downloadFileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  return (
    <section
      aria-label={title}
      className="studio-rack rounded-xl p-4 space-y-3"
      data-testid="waveform-player"
    >
      {/* Deck Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <h3 className="text-sm font-semibold text-[#F8FAFC] truncate">{title}</h3>
            {subtitle && <span className="text-xs text-[#9CA3AF] truncate">· {subtitle}</span>}
          </div>
          <p className="text-xs font-mono tabular-nums text-[#9CA3AF] mt-0.5">
            <span className="text-[#F8FAFC]">{formatTimecode(currentTime)}</span>
            <span className="mx-1 text-[#4B5563]">/</span>
            <span>{formatTimecode(duration)}</span>
            <span className="mx-1.5 text-[#4B5563]">·</span>
            <span className={abMode === 'B' && processedUrl ? 'text-[#38BDF8]' : activeUrl ? 'text-[#E59A3C]' : 'text-[#6B7280]'}>
              {activeUrl ? (abMode === 'B' && processedUrl ? 'Track B (Processed)' : 'Track A (Source)') : 'Deck Empty'}
            </span>
          </p>
        </div>

        {/* A/B Comparison Segmented Switch + Export */}
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Before and after audio comparison"
            className="flex items-center p-0.5 bg-[#0C0E12] border border-[#252B37] rounded-lg"
          >
            <button
              type="button"
              onClick={() => setAbMode('A')}
              disabled={!sourceUrl}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                abMode === 'A' && sourceUrl
                  ? 'bg-[#222732] text-[#E59A3C]'
                  : 'text-[#9CA3AF] hover:text-[#F8FAFC] disabled:opacity-40'
              }`}
            >
              A · Before
            </button>
            <button
              type="button"
              onClick={() => setAbMode('B')}
              disabled={!processedUrl}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                abMode === 'B' && processedUrl
                  ? 'bg-[#222732] text-[#38BDF8]'
                  : 'text-[#9CA3AF] hover:text-[#F8FAFC] disabled:opacity-40'
              }`}
            >
              B · After
            </button>
          </div>

          <button
            type="button"
            onClick={handleDownload}
            disabled={!activeUrl}
            aria-label="Download audio file"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[#1B1F27] border border-[#2C3342] text-[#E6E9F0] hover:bg-[#222732] disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Download
          </button>
        </div>
      </div>

      {/* Real WaveSurfer Canvas or Honest Empty State */}
      <div className="relative studio-well rounded-lg px-3 py-2.5 min-h-[106px] flex flex-col justify-center overflow-hidden">
        {/* Subtle studio zero-crossing centerline */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-3 top-1/2 h-px bg-[#252B37]/60"
        />

        {!activeUrl ? (
          <div className="relative z-10 flex flex-col items-center justify-center text-center py-4 px-2 gap-1.5">
            <AudioWaveform className="w-5 h-5 text-[#4B5563]" />
            <p className="text-xs text-[#9CA3AF] max-w-md">{emptyMessage}</p>
          </div>
        ) : (
          <>
            <div ref={containerRef} className="relative z-10 w-full" />
            {isLoading && !loadError && (
              <div className="absolute inset-0 z-20 bg-[#0C0E12]/70 flex items-center justify-center gap-2 text-xs text-[#9CA3AF]">
                <Loader2 className="w-4 h-4 animate-spin text-[#E59A3C]" />
                <span>Decoding audio waveform...</span>
              </div>
            )}
            {loadError && (
              <p className="relative z-10 text-xs text-red-400 mt-1" role="alert">
                {loadError}
              </p>
            )}
          </>
        )}
      </div>

      {/* Transport & Monitoring Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleTogglePlay}
            disabled={!isReady}
            aria-label={isPlaying ? 'Pause playback' : 'Play audio'}
            className="inline-flex items-center justify-center w-9 h-9 rounded-lg bg-[#E59A3C] text-[#0B0D11] hover:bg-[#F0AA50] disabled:opacity-40 disabled:cursor-not-allowed transition-colors shrink-0"
          >
            {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
          </button>

          <button
            type="button"
            onClick={handleStop}
            disabled={!isReady}
            aria-label="Stop playback"
            className="inline-flex items-center justify-center w-9 h-9 rounded-lg bg-[#1B1F27] border border-[#2C3342] text-[#E6E9F0] hover:bg-[#222732] disabled:opacity-40 disabled:cursor-not-allowed transition-colors shrink-0"
          >
            <Square className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setLoop((l) => !l)}
            aria-pressed={loop}
            aria-label="Toggle loop playback"
            className={`inline-flex items-center justify-center w-9 h-9 rounded-lg border transition-colors shrink-0 ${
              loop
                ? 'bg-[#E59A3C]/15 border-[#E59A3C] text-[#E59A3C]'
                : 'bg-[#1B1F27] border-[#2C3342] text-[#9CA3AF] hover:text-[#F8FAFC]'
            }`}
          >
            <Repeat className="w-4 h-4" />
          </button>
        </div>

        {/* Seek Timeline */}
        <div className="flex-1 min-w-[140px] flex items-center gap-2">
          <label htmlFor={`${uid}-seek`} className="sr-only">
            Seek timeline
          </label>
          <input
            id={`${uid}-seek`}
            type="range"
            min={0}
            max={duration || 1}
            step={0.05}
            value={currentTime}
            disabled={!isReady || duration <= 0}
            onChange={handleSeekSlider}
            className="w-full"
          />
        </div>

        {/* Speed & Monitor Volume */}
        <div className="flex items-center gap-3 shrink-0">
          <div className="flex items-center gap-1.5">
            <label htmlFor={`${uid}-speed`} className="text-xs text-[#9CA3AF] whitespace-nowrap">
              Rate
            </label>
            <select
              id={`${uid}-speed`}
              value={playbackRate}
              onChange={(e) => setPlaybackRate(Number(e.target.value))}
              className="bg-[#0C0E12] border border-[#252B37] rounded-md px-2 py-1 text-xs font-mono text-[#E6E9F0] focus:outline-none focus:border-[#E59A3C]"
            >
              {PLAYBACK_RATES.map((rate) => (
                <option key={rate} value={rate}>
                  {rate}x
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setMuted((m) => !m)}
              aria-label={muted ? 'Unmute audio' : 'Mute audio'}
              className="p-1 text-[#9CA3AF] hover:text-[#F8FAFC] transition-colors"
            >
              {muted || volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>
            <label htmlFor={`${uid}-volume`} className="sr-only">
              Playback volume
            </label>
            <input
              id={`${uid}-volume`}
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={muted ? 0 : volume}
              onChange={(e) => {
                setMuted(false);
                setVolume(Number(e.target.value));
              }}
              className="w-16 sm:w-20"
            />
          </div>
        </div>
      </div>
    </section>
  );
}
