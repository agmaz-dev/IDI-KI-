import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { invoke } from '@tauri-apps/api/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DictationButton, ReadAloudButton } from '../ChatSpeech'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
vi.mock('@tauri-apps/plugin-os', () => ({ platform: () => 'macos' }))
vi.mock('@/lib/platform/utils', () => ({ isPlatformTauri: () => true }))
vi.mock('@/i18n/react-i18next-compat', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

describe('Chat speech controls', () => {
  const stopTrack = vi.fn()
  const resume = vi.fn(async () => {})
  const close = vi.fn(async () => {})
  const decodeAudioData = vi.fn(async () => ({ duration: 0.1 }))
  const startPlayback = vi.fn()
  const stopPlayback = vi.fn()

  beforeEach(() => {
    vi.stubGlobal('__TAURI_OS_PLUGIN_INTERNALS__', { platform: 'macos' })
    vi.stubGlobal('AudioContext', class {
      state = 'running'
      destination = {}
      resume = resume
      close = close
      decodeAudioData = decodeAudioData
      createBufferSource = () => ({ connect() {}, disconnect() {}, start: startPlayback, stop: stopPlayback })
    })
    vi.stubGlobal('OfflineAudioContext', class {
      destination = {}
      createBufferSource = () => ({ connect() {}, start() {} })
      startRendering = async () => ({ getChannelData: () => Float32Array.of(0, 0.3, -0.5) })
    })
    vi.stubGlobal('MediaRecorder', class {
      state = 'inactive'
      mimeType = 'audio/mp4'
      ondataavailable?: (event: { data: Blob }) => void
      onstop?: () => void

      start() {
        this.state = 'recording'
      }

      stop() {
        this.state = 'inactive'
        const data = Object.assign(new Blob(['audio']), {
          arrayBuffer: async () => new ArrayBuffer(16),
        })
        this.ondataavailable?.({ data })
        queueMicrotask(() => this.onstop?.())
      }
    })
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop: stopTrack }] })),
      },
    })
    // jsdom's Blob does not implement arrayBuffer.
    vi.stubGlobal('Blob', class extends Blob {
      async arrayBuffer() {
        return new ArrayBuffer(16)
      }
    })
  })

  afterEach(() => {
    Reflect.deleteProperty(navigator, 'mediaDevices')
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  it('releases the microphone as soon as the recording stops and adds the recognized text', async () => {
    vi.mocked(invoke).mockResolvedValueOnce(undefined).mockResolvedValueOnce('Ein deutsches Diktat.')
    const onText = vi.fn()
    render(<DictationButton onText={onText} />)

    fireEvent.click(screen.getByRole('button', { name: 'chat:speech.start' }))
    const stopButton = await screen.findByRole('button', { name: 'chat:speech.stop' })
    expect(invoke).toHaveBeenCalledExactlyOnceWith('speech_warm_dictation')
    fireEvent.click(stopButton)

    expect(stopTrack).toHaveBeenCalled()
    await waitFor(() => expect(onText).toHaveBeenCalledWith('Ein deutsches Diktat.'))
    expect(invoke).toHaveBeenCalledWith('speech_dictate', { wav: expect.stringMatching(/^UklGR/) })
    expect(screen.getByRole('button', { name: 'chat:speech.start' })).toBeEnabled()
  })

  it('releases a microphone permission granted after leaving the chat', async () => {
    let grant!: (stream: { getTracks: () => { stop: typeof stopTrack }[] }) => void
    vi.mocked(navigator.mediaDevices.getUserMedia).mockImplementationOnce(
      () => new Promise((resolve) => {
        grant = (stream) => resolve(stream as unknown as MediaStream)
      })
    )
    const { unmount } = render(<DictationButton onText={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'chat:speech.start' }))
    unmount()

    await act(async () => grant({ getTracks: () => [{ stop: stopTrack }] }))

    expect(stopTrack).toHaveBeenCalledOnce()
    expect(invoke).not.toHaveBeenCalled()
  })

  it('stops Phonon before requesting the microphone for a new dictation', async () => {
    vi.mocked(invoke).mockResolvedValueOnce(new ArrayBuffer(44)).mockResolvedValueOnce(undefined)
    render(<><ReadAloudButton text="Guten Morgen" /><DictationButton onText={vi.fn()} /></>)
    fireEvent.click(screen.getByRole('button', { name: 'chat:speech.read' }))
    await screen.findByRole('button', { name: 'chat:speech.stopRead' })

    vi.mocked(navigator.mediaDevices.getUserMedia).mockImplementationOnce(async () => {
      expect(stopPlayback).toHaveBeenCalledOnce()
      return { getTracks: () => [{ stop: stopTrack }] } as unknown as MediaStream
    })
    fireEvent.click(screen.getByRole('button', { name: 'chat:speech.start' }))
    expect(stopPlayback).toHaveBeenCalledOnce()
    expect(await screen.findByRole('button', { name: 'chat:speech.stop' })).toBeEnabled()
  })

  it('plays a Phonon response and stops it on click', async () => {
    vi.mocked(invoke).mockResolvedValueOnce(new ArrayBuffer(44))
    render(<ReadAloudButton text="**Guten Morgen**" />)
    fireEvent.click(screen.getByRole('button', { name: 'chat:speech.read' }))
    const stop = await screen.findByRole('button', { name: 'chat:speech.stopRead' })

    expect(invoke).toHaveBeenCalledWith('speech_speak', { text: 'Guten Morgen' })
    expect(startPlayback).toHaveBeenCalledOnce()
    fireEvent.click(stop)
    expect(close).toHaveBeenCalledOnce()
    expect(screen.getByRole('button', { name: 'chat:speech.read' })).toBeEnabled()
  })
})
