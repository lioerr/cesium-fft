# src/cesium/

Reserved for the FFT ocean subprojects.

- **Subproject 2 (FFT simulator port):** TS rewrite of waves-master's GPU FFT,
  producing displacement / normal map textures in the shared WebGL context.
- **Subproject 3 (Cesium ocean primitive):** consumes those textures + the
  geojson land/ocean masks to render local-area waves.

The Viewer / scene / WebGL context is obtained from
`src/composables/useCesiumViewer.ts`.
