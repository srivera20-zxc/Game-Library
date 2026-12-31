import { useEffect, useRef, useState } from 'react'
import { flagsBefore, isMet, isShown, kindOf, settleAll, versionsAsked, type FomodGroup, type Picks } from '../../../shared/fomod'
import type { PickedMod } from '../../../shared/mods'
import type { Run } from '../useLibrary'
import { Dialog } from './Dialog'
import { Icon } from './Icon'
import type { ModsApi } from './Mods'

interface Props {
  api: ModsApi
  picked: PickedMod
  /** The answers from before, to change them. */
  picks: Picks | undefined
  pending: ReadonlySet<string>
  run: Run
  onClose: () => void
  onDone: (picked: PickedMod, picks: Picks) => void
}

const HOW: Partial<Record<FomodGroup['kind'], string>> = { SelectExactlyOne: 'Choose one', SelectAtMostOne: 'Choose one or none', SelectAtLeastOne: 'Choose at least one', SelectAll: 'All of these belong to the mod' }

/** The questions that the author of a mod asks, step by step. */
export function Fomod({ api, picked, picks: before, pending, run, onClose, onDone }: Props) {
  const { setup, files } = picked.fomod!
  const [picks, setPicks] = useState<Picks>(() => settleAll(setup, before ?? [], files))
  const shown = setup.steps.flatMap((_, i) => (isShown(setup, picks, i, files) ? [i] : []))
  const [at, setAt] = useState(shown[0] ?? 0)
  /** Steps after this one still start with what the mod recommends. */
  const seen = useRef(before ? setup.steps.length : at)
  const [look, setLook] = useState<{ step: number; group: number; option: number }>()
  const [error, setError] = useState<string>()
  const body = useRef<HTMLDivElement>(null)
  const step = setup.steps[at]
  const flags = flagsBefore(setup, picks, at, files)
  const next = shown.find((i) => i > at)
  const last = shown.findLast((i) => i < at)
  const go = (to: number) => {
    seen.current = Math.max(seen.current, to)
    setAt(to)
    setLook(undefined)
    body.current?.closest('.dialog-body')?.scrollTo(0, 0)
    requestAnimationFrame(() => (body.current?.querySelector<HTMLElement>('input:checked:enabled') ?? body.current?.querySelector<HTMLElement>('input:enabled'))?.focus())
  }
  const choose = (group: number, options: number[]) => {
    const changed = picks.slice(0, seen.current + 1).map((one, s) => (s === at ? one.map((old, g) => (g === group ? options : old)) : one))
    setPicks(settleAll(setup, changed, files))
    setError(undefined)
  }
  const finish = () => void run('planMod', async () => {
    const answer = await api.answerMod(picked.token, picks)
    if (answer.ok && answer.picked) onDone(answer.picked, picks)
    else setError(answer.ok ? undefined : answer.error)
    return { ok: true }
  })
  // The option in focus shows its picture, or else the first chosen one that has one.
  const options = step?.groups.flatMap((group, g) => group.options.map((option, o) => ({ option, chosen: picks[at]?.[g]?.includes(o) === true, g, o }))) ?? []
  const active = options.find(({ g, o }) => look?.step === at && look.group === g && look.option === o) ?? options.find(({ option, chosen }) => chosen && option.image)
  const image = active?.option.image ?? setup.image
  const picture = usePicture(api, picked.token, image)
  const versions = versionsAsked(setup.needs)
  const isReady = isMet(setup.needs, new Map(), files)
  return (
    <Dialog wide title={setup.name || picked.name} confirm={next === undefined ? (pending.has('planMod') ? 'Reading' : 'Show what goes where') : 'Next'} error={error} onClose={onClose} onConfirm={() => { if (next !== undefined) go(next); else if (!pending.has('planMod')) finish() }}
      aside={last !== undefined && <button type="button" className="button" onClick={() => go(last)}><Icon name="chevron" className="left" />Back</button>}>
      <div ref={body} className="fomod" data-picture={image ? true : undefined}>
        <div className="fomod-words">
          {!isReady && <p className="old">The mod says that something it needs is not there. It may not work.</p>}
          {versions.length > 0 && <p className="muted">It asks for {versions.map(({ version, of }) => `${of === 'game' ? 'the game' : 'a helper program'} in version ${version || 'of its own'}`).join(' and ')} or later. The app cannot check that.</p>}
          {picked.script && <p className="old">It also has a script. The app never runs scripts from mods, and uses only these choices.</p>}
          {shown.length > 1 && <p className="muted" role="status">Step {shown.indexOf(at) + 1} of {shown.length}{step?.name && `: ${step.name}`}</p>}
          {!step || options.length === 0 ? <p>This mod has nothing to choose here.</p> : step.groups.map((group, g) => {
            const single = group.kind === 'SelectExactlyOne' || group.kind === 'SelectAtMostOne'
            const chosen = picks[at]?.[g] ?? []
            return (
              <fieldset key={`${at}:${g}`}>
                <legend>{group.name || 'Choices'}{HOW[group.kind] && <span className="muted"> {HOW[group.kind]}</span>}</legend>
                {group.kind === 'SelectAtMostOne' && <label className="fomod-option"><input type="radio" name={`g${at}-${g}`} checked={chosen.length === 0} onChange={() => choose(g, [])} /><span><strong>None</strong></span></label>}
                {group.options.map((option, o) => {
                  const kind = kindOf(option, flags, files)
                  const on = chosen.includes(o)
                  const fixed = kind === 'Required' || kind === 'NotUsable' || group.kind === 'SelectAll'
                  const show = () => setLook({ step: at, group: g, option: o })
                  return (
                    <label key={o} className="fomod-option" onPointerEnter={show} onFocus={show}>
                      <input type={single ? 'radio' : 'checkbox'} name={single ? `g${at}-${g}` : undefined} checked={on} disabled={fixed} onChange={({ target }) => choose(g, single ? [o] : target.checked ? [...chosen, o] : chosen.filter((one) => one !== o))} />
                      <span>
                        <strong>{option.name}</strong>{KINDS[kind] && <span className="badge">{KINDS[kind]}</span>}
                        {option.description && <span className="muted">{option.description}</span>}
                      </span>
                    </label>
                  )
                })}
              </fieldset>
            )
          })}
        </div>
        {image && <figure><span className="art whole">{picture ? <img src={picture} alt="" /> : <Icon name="puzzle" />}</span>{active && <figcaption className="muted">{active.option.name}</figcaption>}</figure>}
      </div>
    </Dialog>
  )
}

const KINDS: Record<string, string | undefined> = { Recommended: 'Recommended', Required: 'Needed', NotUsable: 'Not possible here', CouldBeUsable: 'May not work' }

function usePicture(api: ModsApi, token: string, path: string | undefined): string | undefined {
  const [known, setKnown] = useState<Record<string, string | undefined>>({})
  useEffect(() => {
    if (path && !(path in known)) void api.findModPicture(token, path).catch(() => undefined).then((data) => setKnown((all) => ({ ...all, [path]: data })))
  }, [path])
  return path && known[path]
}
