'use client'

import styles from './Snowfall.module.scss'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTheme } from 'next-themes'
import { useMediaQuery } from '@reactuses/core'
import type { WorkerMessage, WorkerRemoteMessage } from './messages'

const LIGHT_COLOR: [number, number, number] = [0.45, 0.55, 0.68]
const DARK_COLOR: [number, number, number] = [1, 1, 1]

export default function Snowfall() {
  const { resolvedTheme } = useTheme()
  const prefersReducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)', true)
  const [worker, setWorker] = useState<Worker | null>(null)

  useEffect(() => {
    if (prefersReducedMotion) return

    const nextWorker = new Worker(new URL('./worker.ts', import.meta.url))
    const onMessage = (event: MessageEvent<WorkerRemoteMessage>) => {
      if (event.data.type === 'ready') setWorker(nextWorker)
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
  }, [prefersReducedMotion])

  if (!worker) return null

  const color = resolvedTheme === 'dark' ? DARK_COLOR : LIGHT_COLOR
  const paused = resolvedTheme !== 'dark'

  return <SnowfallCanvas worker={worker} color={color} paused={paused} />
}

function SnowfallCanvas({
  worker,
  color,
  paused,
}: {
  worker: Worker
  color: [number, number, number]
  paused: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  const groundRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const container = ref.current
    if (!container) return

    return mountOffscreenCanvas(
      container,
      canvas => {
        worker.postMessage({ type: 'attach', canvas } satisfies WorkerMessage, [canvas])
      },
      (width, height, scale) => {
        worker.postMessage({ type: 'resize', width, height, scale } satisfies WorkerMessage)
      },
      () => {
        worker.postMessage({ type: 'detach' } satisfies WorkerMessage)
      },
    )
  }, [worker])

  useLayoutEffect(() => {
    const container = groundRef.current
    if (!container) return

    return mountOffscreenCanvas(
      container,
      canvas => {
        worker.postMessage({ type: 'attach-ground', canvas } satisfies WorkerMessage, [canvas])
      },
      (width, height, scale) => {
        worker.postMessage({ type: 'resize-ground', width, height, scale } satisfies WorkerMessage)
      },
    )
  }, [worker])

  useEffect(() => {
    worker.postMessage({ type: 'color', rgb: color } satisfies WorkerMessage)
  }, [worker, color])

  useEffect(() => {
    worker.postMessage({ type: 'paused', paused } satisfies WorkerMessage)
  }, [worker, paused])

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
  attach: (canvas: OffscreenCanvas) => void,
  resize: (width: number, height: number, scale: number) => void,
  cleanup?: () => void,
) {
  const canvas = document.createElement('canvas')
  const offscreen = canvas.transferControlToOffscreen()
  attach(offscreen)
  container.appendChild(canvas)

  const resizeObserver = new ResizeObserver(() => {
    const scale = window.devicePixelRatio || 1
    resize(canvas.clientWidth * scale, canvas.clientHeight * scale, scale)
  })
  resizeObserver.observe(canvas)

  return () => {
    resizeObserver.disconnect()
    canvas.remove()
    cleanup?.()
  }
}
