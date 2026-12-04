// TypeScript's DOM lib lags the WebGPU spec on these fields.
interface GPUSupportedLimits {
  readonly maxStorageBuffersInVertexStage: number
}

interface GPURequestAdapterOptions {
  featureLevel?: 'core' | 'compatibility'
}

declare module '*.wgsl' {
  const source: string
  export default source
}
