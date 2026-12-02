import { useState } from 'react'
import { AlertTriangle, Loader2 } from 'lucide-react'
import { Header } from './components/Header'
import { HostSessionPanel } from './components/HostSessionPanel'
import { IncomingRequestModal } from './components/IncomingRequestModal'
import { LocalPanel } from './components/LocalPanel'
import { RemotePanel } from './components/RemotePanel'
import { SessionView } from './components/SessionView'
import { SettingsModal } from './components/SettingsModal'
import { Toasts } from './components/Toasts'
import { useBootstrap, type BootstrapData } from './hooks/useBootstrap'
import { useNotices } from './hooks/useNotices'
import { useSignaling } from './hooks/useSignaling'
import { useWebRTC } from './hooks/useWebRTC'

export default function App() {
  const { data, error, setSignalingUrl } = useBootstrap()

  if (error) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-red-300">
        <AlertTriangle size={32} />
        <div>No se pudo iniciar RemotoZAS: {error}</div>
      </div>
    )
  }
  if (!data) {
    return (
      <div className="flex h-full items-center justify-center text-slate-400">
        <Loader2 size={28} className="animate-spin" />
      </div>
    )
  }
  return <MainApp data={data} onSaveSignalingUrl={setSignalingUrl} />
}

function MainApp({ data, onSaveSignalingUrl }: { data: BootstrapData; onSaveSignalingUrl: (url: string) => Promise<void> }) {
  const { info, identity, signalingUrl, capabilities } = data
  const { notices, push, dismiss } = useNotices()
  const { client, snapshot } = useSignaling(signalingUrl, identity.id, info.deviceName)
  const rtc = useWebRTC(client, push)
  const [settingsOpen, setSettingsOpen] = useState(false)

  const { state } = rtc
  const viewerInSession = state.role === 'viewer' && (state.phase === 'connecting' || state.phase === 'connected')
  const hostInSession = state.role === 'host' && (state.phase === 'connecting' || state.phase === 'connected')

  if (viewerInSession) {
    return (
      <>
        <SessionView
          session={state}
          onHangup={rtc.hangup}
          onToggleViewerControl={rtc.setViewerControlEnabled}
          onInput={rtc.sendInput}
        />
        <Toasts notices={notices} onDismiss={dismiss} />
      </>
    )
  }

  return (
    <div className="flex h-full flex-col">
      <Header profile={info.profile} onOpenSettings={() => setSettingsOpen(true)} />

      <main className="grid flex-1 grid-cols-2 gap-5 overflow-auto p-5">
        <LocalPanel
          formattedId={identity.formatted}
          rawId={identity.id}
          deviceName={info.deviceName}
          signaling={snapshot}
          signalingUrl={signalingUrl}
        />
        {hostInSession ? (
          <HostSessionPanel
            session={state}
            onToggleControl={(allowed) => void rtc.setHostControlAllowed(allowed)}
            onHangup={rtc.hangup}
          />
        ) : (
          <RemotePanel
            online={snapshot.status === 'online'}
            requestingId={state.phase === 'requesting' ? state.peerId : null}
            onConnect={rtc.connect}
            onCancel={rtc.hangup}
          />
        )}
      </main>

      {state.phase === 'incoming' && state.peerId && (
        <IncomingRequestModal
          key={state.sessionId}
          peerId={state.peerId}
          peerName={state.peerName}
          controlAvailable={capabilities.available}
          {...(capabilities.reason ? { controlUnavailableReason: capabilities.reason } : {})}
          onAccept={(allow) => void rtc.accept(allow)}
          onReject={rtc.reject}
        />
      )}

      {settingsOpen && (
        <SettingsModal
          info={info}
          capabilities={capabilities}
          signalingUrl={signalingUrl}
          locked={state.phase !== 'idle'}
          onSaveSignalingUrl={onSaveSignalingUrl}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      <Toasts notices={notices} onDismiss={dismiss} />
    </div>
  )
}
