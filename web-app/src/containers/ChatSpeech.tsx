import { invoke } from '@tauri-apps/api/core'
import { platform } from '@tauri-apps/plugin-os'
import { IconLoader2, IconMicrophone, IconPlayerStop, IconVolume } from '@tabler/icons-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { isPlatformTauri } from '@/lib/platform/utils'

const SAMPLE_RATE = 16000
const MAX_RECORDING_MS = 120_000

function supportsSpeech() {
  return typeof window !== 'undefined' &&
    '__TAURI_OS_PLUGIN_INTERNALS__' in window &&
    isPlatformTauri() &&
    platform() === 'macos'
}

async function encodeRecording(blob: Blob): Promise<string> {
  const decoder = new AudioContext()
  let decoded: AudioBuffer
  try {
    decoded = await decoder.decodeAudioData(await blob.arrayBuffer())
  } finally {
    await decoder.close()
  }
  const offline = new OfflineAudioContext(
    1,
    Math.max(1, Math.ceil(decoded.duration * SAMPLE_RATE)),
    SAMPLE_RATE
  )
  const source = offline.createBufferSource()
  source.buffer = decoded
  source.connect(offline.destination)
  source.start()
  const samples = (await offline.startRendering()).getChannelData(0)

  const wav = new Uint8Array(44 + samples.length * 2)
  const header = new DataView(wav.buffer)
  const ascii = new TextEncoder()
  wav.set(ascii.encode('RIFF'), 0)
  header.setUint32(4, wav.length - 8, true)
  wav.set(ascii.encode('WAVEfmt '), 8)
  header.setUint32(16, 16, true)
  header.setUint16(20, 1, true)
  header.setUint16(22, 1, true)
  header.setUint32(24, SAMPLE_RATE, true)
  header.setUint32(28, SAMPLE_RATE * 2, true)
  header.setUint16(32, 2, true)
  header.setUint16(34, 16, true)
  wav.set(ascii.encode('data'), 36)
  header.setUint32(40, wav.length - 44, true)
  let peak = 0
  for (const sample of samples) peak = Math.max(peak, Math.abs(sample))
  const gain = peak > 0.0005 && peak < 0.6 ? Math.min(40, 0.9 / peak) : 1
  samples.forEach((sample, index) => {
    const value = Math.max(-1, Math.min(1, sample * gain))
    header.setInt16(44 + index * 2, value * (value < 0 ? 32768 : 32767), true)
  })
  let binary = ''
  for (let offset = 0; offset < wav.length; offset += 8192) {
    binary += String.fromCharCode(...wav.subarray(offset, offset + 8192))
  }
  return btoa(binary)
}

type DictationState = 'idle' | 'requesting' | 'recording' | 'transcribing'
type Recording = { stop: () => void; discard: () => void }

export function DictationButton({ onText }: { onText: (text: string) => void }) {
  const { t } = useTranslation()
  const [state, setState] = useState<DictationState>('idle')
  const [canRetry, setCanRetry] = useState(false)
  const phase = useRef<DictationState>('idle')
  const generation = useRef(0)
  const recording = useRef<Recording | null>(null)
  const pending = useRef<string | null>(null)

  useEffect(() => () => {
    generation.current += 1
    recording.current?.discard()
  }, [])

  if (!supportsSpeech()) return null

  const update = (next: DictationState) => {
    phase.current = next
    setState(next)
  }

  const transcribe = async (wav: string, attempt: number) => {
    pending.current = wav
    setCanRetry(false)
    update('transcribing')
    try {
      const text = await invoke<string>('speech_dictate', { wav })
      if (attempt !== generation.current) return
      pending.current = null
      if (text.trim()) onText(text.trim())
      else toast.info(t('chat:speech.noSpeech'))
    } catch (error) {
      if (attempt !== generation.current) return
      setCanRetry(true)
      toast.error(t('chat:speech.dictationFailed'), { description: String(error) })
    } finally {
      if (attempt === generation.current) update('idle')
    }
  }

  const start = async () => {
    stopActivePlayback?.()
    const attempt = ++generation.current
    update('requesting')
    let stream: MediaStream | undefined
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, autoGainControl: true, echoCancellation: false, noiseSuppression: false },
      })
      const tracks = stream.getTracks()
      const release = () => tracks.forEach((track) => track.stop())
      if (attempt !== generation.current) {
        release()
        return
      }

      const recorder = new MediaRecorder(stream)
      const chunks: Blob[] = []
      let durationTimer: ReturnType<typeof setTimeout> | undefined
      let stopTimer: ReturnType<typeof setTimeout> | undefined
      function cleanUp() {
        clearTimeout(durationTimer)
        clearTimeout(stopTimer)
        release()
        recording.current = null
      }

      function failed() {
        cleanUp()
        if (attempt !== generation.current) return
        generation.current += 1
        update('idle')
        toast.error(t('chat:speech.recordingFailed'))
      }

      function stop() {
        if (recorder.state === 'inactive') return
        update('transcribing')
        clearTimeout(durationTimer)
        try {
          recorder.stop()
          release()
          stopTimer = setTimeout(failed, 4000)
        } catch {
          failed()
        }
      }

      recorder.ondataavailable = ({ data }) => {
        if (data.size) chunks.push(data)
      }
      recorder.onerror = failed
      recorder.onstop = async () => {
        cleanUp()
        if (attempt !== generation.current) return
        if (!chunks.length) {
          update('idle')
          toast.info(t('chat:speech.noSpeech'))
          return
        }
        try {
          const wav = await encodeRecording(new Blob(chunks, { type: recorder.mimeType || chunks[0].type }))
          if (attempt === generation.current) await transcribe(wav, attempt)
        } catch {
          failed()
        }
      }

      recorder.start()
      void invoke('speech_warm_dictation').catch(() => {
        // If warming fails, the transcription reports the actual setup error.
      })
      pending.current = null
      setCanRetry(false)
      recording.current = {
        stop,
        discard() {
          recorder.onstop = null
          recorder.onerror = null
          try {
            if (recorder.state !== 'inactive') recorder.stop()
          } finally {
            cleanUp()
          }
        },
      }
      durationTimer = setTimeout(stop, MAX_RECORDING_MS)
      update('recording')
    } catch {
      stream?.getTracks().forEach((track) => track.stop())
      if (attempt !== generation.current) return
      update('idle')
      toast.error(t('chat:speech.microphoneFailed'))
    }
  }

  const label = t(`chat:speech.${state === 'idle' ? 'start' : state === 'recording' ? 'stop' : state === 'requesting' ? 'cancelMicrophone' : 'transcribing'}`)
  return (
    <div className="flex items-center gap-1">
      {canRetry && state === 'idle' && (
        <Button type="button" size="sm" variant="ghost" onClick={() => {
          if (pending.current) void transcribe(pending.current, ++generation.current)
        }}>
          {t('chat:speech.retry')}
        </Button>
      )}
      <span className="sr-only" role="status">{state === 'idle' ? '' : label}</span>
      <Button
        type="button"
        variant={state === 'recording' ? 'destructive' : 'ghost'}
        size="icon-sm"
        title={label}
        aria-label={label}
        disabled={state === 'transcribing'}
        className="mb-1 rounded-full"
        onClick={() => {
          if (phase.current === 'idle') void start()
          else if (phase.current === 'recording') recording.current?.stop()
          else if (phase.current === 'requesting') {
            generation.current += 1
            update('idle')
          }
        }}
      >
        {state === 'recording' ? <IconPlayerStop /> :
          state === 'idle' ? <IconMicrophone /> : <IconLoader2 className="animate-spin" />}
      </Button>
    </div>
  )
}

function speechChunks(text: string): string[] {
  const words = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^[\s>#*-]+/gm, '')
    .replace(/[`*_~]/g, '')
    .trim()
    .split(/\s+/)
  const chunks: string[] = []
  let current = ''
  for (const word of words) {
    if (!word) continue
    for (const part of word.match(/.{1,350}/gu) ?? []) {
      if (current && current.length + part.length >= 350) {
        chunks.push(current)
        current = ''
      }
      current = current ? `${current} ${part}` : part
    }
  }
  if (current) chunks.push(current)
  return chunks
}

let stopActivePlayback: (() => void) | null = null

export function ReadAloudButton({ text }: { text: string }) {
  const { t } = useTranslation()
  const [state, setState] = useState<'idle' | 'loading' | 'playing'>('idle')
  const stop = useRef<(() => void) | null>(null)

  useEffect(() => () => stop.current?.(), [text])

  if (!supportsSpeech() || !text.trim()) return null

  const read = async () => {
    stopActivePlayback?.()
    const sections = speechChunks(text)
    if (!sections.length) return

    let context: AudioContext | undefined
    let stopAudio: (() => void) | undefined
    let cancelled = false
    const cancel = () => {
      cancelled = true
      stopAudio?.()
      if (context && context.state !== 'closed') void context.close().catch(() => {})
      if (stopActivePlayback === cancel) stopActivePlayback = null
      if (stop.current === cancel) {
        stop.current = null
        setState('idle')
      }
    }
    stop.current = cancel
    stopActivePlayback = cancel
    setState('loading')
    try {
      context = new AudioContext()
      await context.resume()
      for (const section of sections) {
        if (cancelled) return
        const wav = await invoke<ArrayBuffer>('speech_speak', { text: section })
        if (cancelled) return
        const audio = await context.decodeAudioData(wav)
        if (cancelled) return
        const source = context.createBufferSource()
        source.buffer = audio
        source.connect(context.destination)
        setState('playing')
        await new Promise<void>((resolve) => {
          source.onended = () => {
            stopAudio = undefined
            source.disconnect()
            resolve()
          }
          source.start()
          stopAudio = () => {
            source.onended = null
            source.stop()
            source.disconnect()
            resolve()
          }
        })
        stopAudio = undefined
      }
    } catch (error) {
      if (!cancelled) toast.error(t('chat:speech.readFailed'), { description: String(error) })
    } finally {
      if (!cancelled) cancel()
    }
  }

  const label = t(`chat:speech.${state === 'idle' ? 'read' : state === 'loading' ? 'cancelRead' : 'stopRead'}`)
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-xs"
      title={label}
      aria-label={label}
      onClick={() => {
        if (stop.current) stop.current()
        else void read()
      }}
    >
      {state === 'idle' ? <IconVolume size={16} /> :
        state === 'loading' ? <IconLoader2 className="animate-spin" size={16} /> :
          <IconPlayerStop size={16} />}
    </Button>
  )
}
