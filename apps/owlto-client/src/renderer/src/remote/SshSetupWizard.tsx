import {
  type SshSetupMode,
  type SshSetupNote,
  type SshSetupPackages,
  type SshSetupState,
  type SshSetupStep,
  sshTargetSchema
} from '@owlto/sdk/shared/ssh-setup'
import { ActionButton } from '@renderer/components/ui/action-button'
import { Button } from '@renderer/components/ui/button'
import {
  AlertCircleIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  CircleMinusIcon,
  CircleXIcon,
  KeyIcon,
  LoaderIcon,
  ShieldCheckIcon
} from '@renderer/components/ui/icons'
import { SegmentedControl } from '@renderer/components/ui/segmented-control'
import { type FormEvent, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { failureMessage } from '../app/failures'
import { SafetyCode } from './pairing'
import { useSshSetupStore, watchSshSetup } from './ssh-setup-store'

const FINISHED: ReadonlyArray<SshSetupState['status']> = ['done', 'failed', 'canceled']

type Form = { target: string; mode: SshSetupMode; password: string; packagePath: string | null }

function fileName(path: string): string {
  return path.split('/').pop() ?? path
}

/** `2026.12.1800 (arm64, x64)`; packages of one build share a version. */
function packageList(defaults: SshSetupPackages): string {
  const versions = [...new Set(defaults.packages.map((pkg) => pkg.version))]
  return versions
    .map((version) => {
      const arches = defaults.packages.filter((pkg) => pkg.version === version).map((p) => p.arch)
      return `${version} (${arches.join(', ')})`
    })
    .join(' · ')
}

/** The target, how the server keeps running, and which package to install. */
function SetupForm({
  form,
  defaults,
  onChange,
  onStart
}: {
  form: Form
  /** The packages used unless the user chooses one; null when they must choose. */
  defaults: SshSetupPackages | null
  onChange: (form: Form) => void
  onStart: () => Promise<void>
}) {
  const { t } = useTranslation()
  const pickPackage = useSshSetupStore((s) => s.pickPackage)
  const [pending, setPending] = useState(false)
  const target = sshTargetSchema.safeParse(form.target)
  const ready =
    target.success &&
    (form.mode === 'agent' || form.password.length > 0) &&
    (form.packagePath !== null || defaults !== null)
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!ready || pending) return
    setPending(true)
    await onStart()
    setPending(false)
  }
  return (
    <form className="remote-ssh-form" onSubmit={(event) => void submit(event)}>
      <p className="remote-pair-mac-help">{t('remote.ssh.intro')}</p>
      <label className="remote-ssh-field">
        <span>{t('remote.ssh.targetLabel')}</span>
        <input
          className="router-input"
          placeholder={t('remote.ssh.targetPlaceholder')}
          autoComplete="off"
          spellCheck={false}
          value={form.target}
          onChange={(event) => onChange({ ...form, target: event.target.value })}
        />
      </label>
      {form.target.trim() && !target.success ? (
        <p className="remote-error" role="alert">
          {t('remote.ssh.targetInvalid')}
        </p>
      ) : null}
      <div className="remote-ssh-field">
        <span>{t('remote.ssh.modeLabel')}</span>
        <SegmentedControl
          label={t('remote.ssh.modeLabel')}
          value={form.mode}
          onValueChange={(mode) => onChange({ ...form, mode })}
          options={[
            { value: 'daemon', label: t('remote.ssh.mode.daemon') },
            { value: 'agent', label: t('remote.ssh.mode.agent') }
          ]}
        />
        <small>{t(`remote.ssh.mode.${form.mode}Help`)}</small>
      </div>
      {form.mode === 'daemon' ? (
        <label className="remote-ssh-field">
          <span>{t('remote.ssh.passwordLabel')}</span>
          <input
            className="router-input"
            type="password"
            autoComplete="off"
            value={form.password}
            onChange={(event) => onChange({ ...form, password: event.target.value })}
          />
          <small>{t('remote.ssh.passwordHelp')}</small>
        </label>
      ) : null}
      <div className="remote-ssh-field">
        <span>{t('remote.ssh.packageLabel')}</span>
        <div className="remote-ssh-package">
          <code>
            {form.packagePath
              ? fileName(form.packagePath)
              : defaults
                ? t(`remote.ssh.package.${defaults.source}`, { list: packageList(defaults) })
                : t('remote.ssh.packageNone')}
          </code>
          <ActionButton
            size="sm"
            variant="outline"
            onAction={async () => {
              const path = await pickPackage()
              if (path) onChange({ ...form, packagePath: path })
              return 'quiet'
            }}
          >
            {t(defaults ? 'remote.ssh.packageChooseOther' : 'remote.ssh.packageChoose')}
          </ActionButton>
          {form.packagePath && defaults ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => onChange({ ...form, packagePath: null })}
            >
              {t('remote.ssh.packageReset')}
            </Button>
          ) : null}
        </div>
        <small>{t('remote.ssh.packageHelp')}</small>
        {defaults?.versionMismatch && !form.packagePath ? (
          <small className="remote-error">{t('remote.ssh.packageMismatch')}</small>
        ) : null}
      </div>
      <div className="remote-ssh-actions">
        <Button type="submit" size="sm" disabled={!ready} pending={pending}>
          {t('remote.ssh.start')}
        </Button>
      </div>
    </form>
  )
}

function StepIcon({ status }: { status: SshSetupStep['status'] }) {
  if (status === 'running') return <LoaderIcon size={14} className="animate-spin" />
  if (status === 'done') return <CircleCheckIcon size={14} />
  if (status === 'failed') return <CircleXIcon size={14} />
  if (status === 'skipped') return <CircleMinusIcon size={14} />
  return <CircleDashedIcon size={14} />
}

function StepList({ steps }: { steps: SshSetupStep[] }) {
  const { t } = useTranslation()
  return (
    <ol className="remote-ssh-steps">
      {steps.map((step) => (
        <li key={step.id} data-status={step.status}>
          <span className="sr-only">{t(`remote.ssh.status.${step.status}`)}</span>
          <StepIcon status={step.status} />
          <span>{t(`remote.ssh.step.${step.id}`)}</span>
          {step.detail ? <small>{step.detail}</small> : null}
        </li>
      ))}
    </ol>
  )
}

function noteText(note: SshSetupNote, t: ReturnType<typeof useTranslation>['t']): string {
  if (note.code === 'missing_tools')
    return t('remote.ssh.note.missing_tools', { tools: note.tools.join(', ') })
  if (note.code === 'low_disk') return t('remote.ssh.note.low_disk', { freeMb: note.freeMb })
  return t(`remote.ssh.note.${note.code}`)
}

/** The other Mac's host key on first contact: the user compares it before ssh trusts it. */
function HostKey({ state }: { state: SshSetupState }) {
  const { t } = useTranslation()
  const trustHost = useSshSetupStore((s) => s.trustHost)
  const key = state.hostKey
  if (!key) return null
  return (
    <div className="remote-ssh-card" role="alertdialog" aria-labelledby="remote-ssh-hostkey">
      <strong id="remote-ssh-hostkey">
        <KeyIcon size={14} /> {t('remote.ssh.hostKey.title', { host: key.host, port: key.port })}
      </strong>
      <ul className="remote-ssh-fingerprints">
        {key.fingerprints.map((line) => (
          <li key={line}>
            <code>{line}</code>
          </li>
        ))}
      </ul>
      <p className="remote-safety-help">{t('remote.ssh.hostKey.help')}</p>
      <div className="remote-just-paired-actions">
        <ActionButton size="sm" onAction={() => trustHost(true)}>
          {t('remote.ssh.hostKey.trust')}
        </ActionButton>
        <ActionButton size="sm" variant="danger" onAction={() => trustHost(false)}>
          {t('remote.ssh.hostKey.reject')}
        </ActionButton>
      </div>
    </div>
  )
}

/** Where a started setup is, and what it ended with. */
function SetupProgress({
  state,
  onRetry,
  onBack,
  onDone
}: {
  state: SshSetupState
  onRetry: () => Promise<void>
  onBack: () => Promise<void>
  onDone: () => void
}) {
  const { t } = useTranslation()
  const cancel = useSshSetupStore((s) => s.cancel)
  return (
    <div className="remote-ssh-progress" aria-live="polite">
      <p className="remote-pair-mac-help">{t('remote.ssh.target', { target: state.target })}</p>
      <StepList steps={state.steps} />
      {state.status === 'confirm-host' ? <HostKey state={state} /> : null}
      {state.notes.length ? (
        <ul className="remote-ssh-notes">
          {state.notes.map((note) => (
            <li key={note.code}>
              <AlertCircleIcon size={12} /> {noteText(note, t)}
            </li>
          ))}
        </ul>
      ) : null}
      {state.status === 'done' && state.result ? (
        <div className="remote-just-paired" role="status">
          <strong>
            <ShieldCheckIcon size={14} />{' '}
            {t('remote.ssh.done', { name: state.result.name, version: state.result.version })}
          </strong>
          <SafetyCode code={state.result.safetyCode} />
          <p className="remote-safety-help">{t('remote.ssh.doneHelp')}</p>
          <div className="remote-just-paired-actions">
            <Button size="sm" onClick={onDone}>
              {t('remote.ssh.finish')}
            </Button>
          </div>
        </div>
      ) : null}
      {state.status === 'failed' && state.error ? (
        <div className="remote-ssh-card" role="alert">
          <p className="remote-error">
            {t(`remote.ssh.error.${state.error.code}`, {
              detail: state.error.detail ?? '',
              app: state.appName ?? 'Owlto'
            })}
          </p>
          {state.error.detail ? (
            <pre className="remote-ssh-detail">{state.error.detail}</pre>
          ) : null}
        </div>
      ) : null}
      {state.status === 'canceled' ? (
        <p className="remote-pair-mac-help">{t('remote.ssh.canceled')}</p>
      ) : null}
      <div className="remote-ssh-actions">
        {state.status === 'running' || state.status === 'confirm-host' ? (
          <ActionButton size="sm" variant="outline" onAction={() => cancel()}>
            {t('remote.ssh.cancel')}
          </ActionButton>
        ) : null}
        {state.status === 'failed' || state.status === 'canceled' ? (
          <>
            <ActionButton size="sm" onAction={onRetry}>
              {t('remote.ssh.retry')}
            </ActionButton>
            <ActionButton size="sm" variant="outline" onAction={onBack}>
              {t('remote.ssh.edit')}
            </ActionButton>
          </>
        ) : null}
      </div>
    </div>
  )
}

/**
 * Add device → Mac over SSH: the user names another Mac they can log in to with an SSH key;
 * this Mac installs owlto-server there and pairs with it. The setup runs in the main process,
 * so closing the dialog leaves it running and opening it again shows where it is.
 */
export function SshSetupWizard({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation()
  const state = useSshSetupStore((s) => s.state)
  const failure = useSshSetupStore((s) => s.failure)
  const start = useSshSetupStore((s) => s.start)
  const cancel = useSshSetupStore((s) => s.cancel)
  const [form, setForm] = useState<Form>({
    target: '',
    mode: 'daemon',
    password: '',
    packagePath: null
  })
  const checked = useRef(false)
  useEffect(() => watchSshSetup(), [])
  useEffect(() => {
    // A setup that ended before this dialog opened starts over; one that ends while it is
    // open keeps its result on screen.
    if (!state || checked.current) return
    checked.current = true
    if (FINISHED.includes(state.status)) void cancel()
  }, [state, cancel])
  const begin = () =>
    start({
      target: form.target.trim(),
      mode: form.mode,
      sudoPassword: form.mode === 'daemon' ? form.password : undefined,
      packagePath: form.packagePath
    })
  if (!state) return null
  return (
    <div className="remote-ssh">
      {state.status === 'idle' ? (
        <SetupForm
          form={form}
          defaults={state.defaultPackages}
          onChange={setForm}
          onStart={begin}
        />
      ) : (
        <SetupProgress
          state={state}
          onRetry={begin}
          onBack={() => cancel()}
          onDone={() => {
            setForm({ target: '', mode: 'daemon', password: '', packagePath: null })
            void cancel()
            onDone()
          }}
        />
      )}
      {failure ? (
        <p className="remote-error" role="alert">
          {failureMessage(failure)}
        </p>
      ) : null}
      <p className="remote-add-note">{t('remote.ssh.requirements')}</p>
    </div>
  )
}
