'use client'

import styles from './Snowfall.module.scss'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTheme } from 'next-themes'
import { useMediaQuery } from '@reactuses/core'
import type { SnowfallMode, WorkerMessage, WorkerRemoteMessage } from './messages'

export default function Snowfall() {
  const { resolvedTheme } = useTheme()
  const prefersReducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)', true)
  const highDynamicRange = useMediaQuery('(dynamic-range: high)', false)
  const [hdrUnsupported, setHdrUnsupported] = useState(false)
  if (prefersReducedMotion) return null

  const mode =
    resolvedTheme === 'dark'
      ? 'dark'
      : resolvedTheme === 'light' && highDynamicRange && !hdrUnsupported
        ? 'hdr'
        : 'paused'
  return <SnowfallWorker mode={mode} setHdrUnsupported={setHdrUnsupported} />
}

function SnowfallWorker({
  mode,
  setHdrUnsupported,
}: {
  mode: SnowfallMode
  setHdrUnsupported: (unsupported: boolean) => void
}) {
  const [worker, setWorker] = useState<Worker | null>(null)
  // A cold SDR light page needs no GPU. Once running, keep the simulation while paused.
  const enabled = mode !== 'paused' || worker !== null

  useEffect(() => {
    if (!enabled) return
    const nextWorker = new Worker(new URL('./worker.ts', import.meta.url))
    const onMessage = (event: MessageEvent<WorkerRemoteMessage>) => {
      if (event.data.type === 'ready') setWorker(nextWorker)
      if (event.data.type === 'hdr-unsupported') setHdrUnsupported(true)
      if (event.data.type === 'unavailable') {
        nextWorker.terminate()
        setWorker(null)
      }
    }
    nextWorker.addEventListener('message', onMessage)

    return () => {
      nextWorker.removeEventListener('message', onMessage)
      nextWorker.terminate()
      setWorker(null)
    }
  }, [enabled, setHdrUnsupported])

  if (!worker) return null

  return <SnowfallCanvas worker={worker} mode={mode} />
}

function SnowfallCanvas({ worker, mode }: { worker: Worker; mode: SnowfallMode }) {
  const paused = mode === 'paused'
  const ref = useRef<HTMLDivElement>(null)
  const groundRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    if (!ref.current || !groundRef.current) return
    const flakes = mountOffscreenCanvas(ref.current, (width, height, scale) => {
      worker.postMessage({ type: 'resize', width, height, scale } satisfies WorkerMessage)
    })
    const ground = mountOffscreenCanvas(groundRef.current, (width, height, scale) => {
      worker.postMessage({ type: 'resize-ground', width, height, scale } satisfies WorkerMessage)
    })
    worker.postMessage(
      { type: 'attach', canvas: flakes.canvas, ground: ground.canvas } satisfies WorkerMessage,
      [flakes.canvas, ground.canvas],
    )
    return () => {
      worker.postMessage({ type: 'detach' } satisfies WorkerMessage)
      flakes.dispose()
      ground.dispose()
    }
  }, [worker])

  useLayoutEffect(() => {
    worker.postMessage({ type: 'mode', mode } satisfies WorkerMessage)
  }, [worker, mode])

  useEffect(() => {
    if (paused) return
    const container = ref.current
    if (!container) return

    let frame = 0
    let pending: { active: boolean; clientX: number; clientY: number } | null = null
    const flush = () => {
      frame = 0
      const next = pending
      pending = null
      if (!next) return
      const rect = container.getBoundingClientRect()
      const scale = window.devicePixelRatio || 1
      worker.postMessage({
        type: 'pointer',
        x: (next.clientX - rect.left) * scale,
        y: (next.clientY - rect.top) * scale,
        active: next.active,
      } satisfies WorkerMessage)
    }
    const queue = (active: boolean, clientX: number, clientY: number) => {
      pending = { active, clientX, clientY }
      if (frame) return
      frame = requestAnimationFrame(flush)
    }
    const onMove = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') return
      queue(true, event.clientX, event.clientY)
    }
    const onLeave = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') return
      queue(false, event.clientX, event.clientY)
    }
    const onOut = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse' || event.relatedTarget) return
      queue(false, event.clientX, event.clientY)
    }
    document.addEventListener('pointermove', onMove)
    document.addEventListener('pointerleave', onLeave)
    document.addEventListener('pointerout', onOut)
    return () => {
      if (frame) cancelAnimationFrame(frame)
      document.removeEventListener('pointermove', onMove)
      document.removeEventListener('pointerleave', onLeave)
      document.removeEventListener('pointerout', onOut)
      worker.postMessage({ type: 'pointer', x: 0, y: 0, active: false } satisfies WorkerMessage)
    }
  }, [worker, paused])

  return (
    <>
      <div
        ref={ref}
        className={paused ? `${styles.layer} ${styles.paused}` : styles.layer}
        aria-hidden="true"
      />
      {createPortal(
        <div
          ref={groundRef}
          className={paused ? `${styles.ground} ${styles.paused}` : styles.ground}
          aria-hidden="true"
        />,
        document.body,
      )}
    </>
  )
}

function mountOffscreenCanvas(
  container: HTMLElement,
  resize: (width: number, height: number, scale: number) => void,
) {
  const canvas = document.createElement('canvas')
  const offscreen = canvas.transferControlToOffscreen()
  container.appendChild(canvas)

  const resizeObserver = new ResizeObserver(() => {
    const scale = window.devicePixelRatio || 1
    resize(canvas.clientWidth * scale, canvas.clientHeight * scale, scale)
  })
  resizeObserver.observe(canvas)

  return {
    canvas: offscreen,
    dispose() {
      resizeObserver.disconnect()
      canvas.remove()
    },
  }
}
