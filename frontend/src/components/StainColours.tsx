import { Accordion, AccordionItem, Button, NumberInput, TextInput } from '@carbon/react';
import { useEffect, useRef, useState } from 'react';

import type { ImageDisplay } from '../lib/channels';
import type { ShownImage } from '../lib/landmarks';
import {
  LEAST_SEPARATION,
  MAX_STAINS,
  separation,
  stainsOf,
  viewsOf,
  WHITE,
  wrongName,
  type Vector,
} from '../lib/stains';
import { useChannels } from '../state/channels';
import { usePicking } from '../state/picking';

const PARTS = ['Red', 'Green', 'Blue'] as const;

/** Three numbers, taken once all are valid. */
function ColourInputs({
  id,
  name,
  values,
  min,
  max,
  step,
  onChange,
}: {
  id: string;
  name: string;
  values: Vector | null;
  min: number;
  max: number;
  step: number;
  onChange: (values: Vector) => void;
}) {
  // Typed but not taken yet, null if not valid. Other values start it afresh.
  const [draft, setDraft] = useState<{ of: Vector | null; parts: (number | null | undefined)[] }>({
    of: values,
    parts: [],
  });
  const parts = draft.of === values ? draft.parts : [];
  const typed = (part: number, text: string | number | undefined) => {
    const value = text === '' || text === undefined ? Number.NaN : Number(text);
    const valid = Number.isFinite(value) && value >= min && value <= max;
    const next = PARTS.map((_, i) => (i === part ? (valid ? value : null) : parts[i]));
    setDraft({ of: values, parts: next });
    const all = next.map((x, i) => (x === undefined ? values?.[i] : x));
    if (all.some((x) => x == null) || all.every((x) => x === 0)) return;
    if (all.some((x, i) => x !== values?.[i])) onChange(all as unknown as Vector);
  };
  return (
    <div className="stain-inputs" role="group" aria-label={name}>
      {PARTS.map((label, part) => (
        <NumberInput
          // Remount only the field whose value changed: the next one has the focus.
          key={`${label}-${parts[part] ?? values?.[part]}`}
          id={`${id}-${label}`}
          label={label}
          size="sm"
          hideSteppers
          allowEmpty
          min={min}
          max={max}
          step={step}
          defaultValue={parts[part] ?? values?.[part] ?? ''}
          invalidText={`${min} to ${max}`}
          onBlur={(_, value) => typed(part, value)}
        />
      ))}
    </div>
  );
}

/** Name the stains of an image that is neither H&E nor H-DAB. */
function StainNames({
  id,
  source,
  names,
}: {
  id: string;
  source: string;
  names: readonly string[];
}) {
  const { setOther } = useChannels();
  const [draft, setDraft] = useState('');
  const [wrong, setWrong] = useState<string | null>(null);
  const add = () => {
    const name = draft.trim();
    const problem = wrongName(name, names);
    setWrong(problem);
    if (problem !== null) return;
    setOther(source, [...names, name]);
    setDraft('');
  };
  return (
    <>
      {names.map((name) => (
        <div key={name} className="channel-heading">
          <span className="stain-name">{name}</span>
          <Button
            size="sm"
            kind="ghost"
            aria-label={`Remove ${name}`}
            onClick={() =>
              setOther(
                source,
                names.filter((other) => other !== name),
              )
            }
          >
            Remove
          </Button>
        </div>
      ))}
      {names.length < MAX_STAINS && (
        <div className="stain-add">
          <TextInput
            id={`${id}-stain-name`}
            size="sm"
            labelText="Name of a stain"
            helperText={
              names.length < 2 ? 'Two or three stains are needed.' : 'A third is optional.'
            }
            value={draft}
            invalid={wrong !== null}
            invalidText={wrong}
            maxLength={40}
            onChange={({ target }) => {
              setDraft(target.value);
              setWrong(null);
            }}
            onKeyDown={({ key }) => key === 'Enter' && add()}
          />
          <Button size="sm" kind="tertiary" onClick={add}>
            Add stain
          </Button>
        </div>
      )}
    </>
  );
}

/** The colours that the stains of an image are separated by: shown, typed, or read from it. */
export function StainColours({
  id,
  image,
  display,
}: {
  id: string;
  image: ShownImage;
  display: ImageDisplay;
}) {
  const { setStain, setBackground } = useChannels();
  const { target, start, stop } = usePicking();
  const chosen = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // This was hidden while the box was drawn beside an image that is placed.
    if (target === null && document.activeElement === document.body) chosen.current?.focus();
  }, [target]);
  const { source } = image;
  const stains = stainsOf(display);
  const vectors = stains.flatMap(({ vector }) => (vector ? [vector] : []));
  const apart = separation(vectors);
  const unset = vectors.length < stains.length;
  // Opens for a colour that is still to be set, and then stays as the user leaves it.
  const [open, setOpen] = useState(unset);
  const [wasUnset, setWasUnset] = useState(unset);
  if (unset !== wasUnset) {
    setWasUnset(unset);
    if (unset) setOpen(true);
  }
  const picker = (stain: string | null) => {
    const active = target?.image === image && target.stain === stain;
    const name = stain ?? 'background';
    return (
      <>
        <Button
          size="sm"
          kind={active ? 'secondary' : 'tertiary'}
          aria-label={active ? `Stop setting ${name}` : `Set from the image: ${name}`}
          aria-pressed={active}
          onClick={({ currentTarget }) => {
            chosen.current = currentTarget;
            if (active) stop();
            else start({ image, stain });
          }}
        >
          {active ? 'Stop' : 'Set from the image'}
        </Button>
      </>
    );
  };
  return (
    <>
      {display.type === 'other' && <StainNames id={id} source={source} names={display.other} />}
      {vectors.length >= 2 && apart < LEAST_SEPARATION && (
        <p role="status" className="summary-hint">
          {viewsOf(display).length === 1 && !unset
            ? 'These stains have the same colour, so they cannot be separated.'
            : `The colours of these stains are only ${Math.round(apart)} degrees apart. Below ${LEAST_SEPARATION}, small differences in colour change the amounts a lot.`}
        </p>
      )}
      {stains.length > 0 && (
        <Accordion size="sm" isFlush>
          <AccordionItem
            title="Stain colours"
            open={open}
            onHeadingClick={({ isOpen }) => setOpen(isOpen)}
          >
            <div className="stain-colour">
              <div className="channel-heading">
                <span className="stain-name">Background</span>
                {display.background && (
                  <Button
                    size="sm"
                    kind="ghost"
                    aria-label="Reset the background"
                    onClick={() => setBackground(source, null)}
                  >
                    Reset
                  </Button>
                )}
              </div>
              <p className="summary-hint">Red, green and blue without tissue, up to 255.</p>
              <ColourInputs
                id={`${id}-background`}
                name="Background"
                values={display.background ?? WHITE}
                min={1}
                max={255}
                step={1}
                onChange={(to) => setBackground(source, to)}
              />
              {picker(null)}
            </div>
            <p className="summary-hint">Optical density of each stain in red, green and blue.</p>
            {stains.map(({ name, vector, known }, i) => (
              <div key={name} className="stain-colour">
                <div className="channel-heading">
                  <span className="stain-name">{name}</span>
                  {display.stains[name]?.vector && (
                    <Button
                      size="sm"
                      kind="ghost"
                      aria-label={`${known ? 'Reset' : 'Clear'} the stain colour of ${name}`}
                      onClick={() => setStain(source, name, { vector: null })}
                    >
                      {known ? 'Reset' : 'Clear'}
                    </Button>
                  )}
                </div>
                {!vector && (
                  <p className="summary-hint">Not set yet. Set it from the image, or type it.</p>
                )}
                <ColourInputs
                  id={`${id}-vector-${i}`}
                  name={`Stain colour of ${name}`}
                  values={vector}
                  min={0}
                  max={10}
                  step={0.0001}
                  onChange={(to) => setStain(source, name, { vector: to })}
                />
                {picker(name)}
              </div>
            ))}
          </AccordionItem>
        </Accordion>
      )}
    </>
  );
}
