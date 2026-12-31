export type SnowfallMode = 'dark' | 'hdr' | 'paused'

export type WorkerRemoteMessage =
  | { type: 'ready' }
  | { type: 'unavailable' }
  | { type: 'hdr-unsupported' }

export type WorkerMessage =
  | {
      type: 'attach'
      canvas: OffscreenCanvas
      ground: OffscreenCanvas
    }
  | {
      type: 'detach'
    }
  | {
      type: 'mode'
      mode: SnowfallMode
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
