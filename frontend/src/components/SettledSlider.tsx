/* eslint-disable react-hooks/refs -- state would be set too late, and restart a drag */
import { Slider, type SliderProps } from '@carbon/react';
import { useRef } from 'react';

type Change = Parameters<NonNullable<SliderProps['onChange']>>[0];

/**
 * Carbon's slider, for values that also change elsewhere.
 *
 * Carbon reports such a change as if the user had made it, and one render
 * late. When two follow each other closely, the slider and its owner then
 * send each other the old and the new value without end, and React stops the
 * whole interface. So the slider starts anew when its value is not the one it
 * reported last, and reports only what the user does.
 */
export function SettledSlider({ onChange, ...props }: SliderProps) {
  const { value, unstable_valueUpper: upper } = props;
  const own = useRef({ value, upper, key: 0 });
  if (own.current.value !== value || own.current.upper !== upper)
    own.current = { value, upper, key: own.current.key + 1 };
  const { key } = own.current;
  const report = (change: Change) => {
    own.current = { ...own.current, value: change.value, upper: change.valueUpper };
    onChange?.(change);
  };
  return <Slider key={key} {...props} onChange={report} />;
}
