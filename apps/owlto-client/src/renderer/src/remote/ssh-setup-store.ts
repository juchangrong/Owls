import type { Failure, Reply } from '@owlto/sdk/shared/app'
import type { SshSetupStart, SshSetupState } from '@owlto/sdk/shared/ssh-setup'
import { create } from 'zustand'
import { uiFailure } from '../app/failures'

type SshSetupStore = {
  /** The main process's setup; null until loaded. */
  state: SshSetupState | null
  /** A call that failed before the setup could report it, such as a rejected start. */
  failure: Failure | null
  load(): Promise<void>
  start(input: SshSetupStart): Promise<void>
  trustHost(trust: boolean): Promise<void>
  /** Stops a running setup, or clears a finished one. */
  cancel(): Promise<void>
  /** The package the user chose; null when they canceled the dialog or it failed. */
  pickPackage(): Promise<string | null>
}

/** Add device → Mac over SSH: the main process runs it, this mirrors its state. */
export const useSshSetupStore = create<SshSetupStore>((set) => {
  async function apply(call: () => Promise<Reply<SshSetupState>>): Promise<void> {
    try {
      const reply = await call()
      if (reply.ok) set({ state: reply.value, failure: null })
      else set({ failure: reply.error })
    } catch (error) {
      set({ failure: uiFailure(error) })
    }
  }
  return {
    state: null,
    failure: null,
    load: () => apply(() => window.owlto.remote.sshSetupState()),
    start: (input) => apply(() => window.owlto.remote.sshSetupStart(input)),
    trustHost: (trust) => apply(() => window.owlto.remote.sshSetupTrustHost(trust)),
    cancel: () => apply(() => window.owlto.remote.sshSetupCancel()),
    pickPackage: async () => {
      const reply = await window.owlto.remote.sshSetupPickPackage()
      if (!reply.ok) {
        set({ failure: reply.error })
        return null
      }
      return reply.value
    }
  }
})

/** Keeps the setup's state current while mounted; returns the cleanup. */
export function watchSshSetup(): () => void {
  void useSshSetupStore.getState().load()
  return window.owlto.remote.onSshSetupChanged((state) => useSshSetupStore.setState({ state }))
}
