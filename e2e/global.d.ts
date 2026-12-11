// The app exposes its call session on window for these tests (see src/App.tsx).
interface Window {
  __peerCall?: {
    debug(): {
      phase: unknown;
      ice: RTCIceConnectionState | null;
      signalingState: RTCSignalingState | null;
      polite: boolean;
      counts: { offers: number; answers: number; ignored: number; rollbacks: number; iceRestarts: number };
    };
    renegotiate(): void;
  };
}
