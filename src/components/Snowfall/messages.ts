export type WorkerRemoteMessage = { type: 'ready' } | { type: 'unavailable' }

export type WorkerMessage =
  | {
      type: 'attach'
      canvas: OffscreenCanvas
    }
  | {
      type: 'detach'
    }
  | {
      type: 'attach-ground'
      canvas: OffscreenCanvas
    }
  | {
      type: 'resize-ground'
      width: number
      height: number
      scale: number
    }
  | {
      type: 'resize'
      width: number
      height: number
      scale: number
    }
  | {
      type: 'pointer'
      x: number
      y: number
      active: boolean
    }
  | {
      type: 'color'
      rgb: [number, number, number]
    }
  | {
      type: 'paused'
      paused: boolean
    }
