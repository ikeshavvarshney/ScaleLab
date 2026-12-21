import { useLayoutEffect, useRef } from 'react'
import { useReducedMotion } from '../use-reduced-motion'

const transitions = new Set<(time: number) => boolean>()
let frame: number | undefined

function tick(time: number) {
  for (const update of transitions) {
    if (update(time)) transitions.delete(update)
  }
  frame = transitions.size ? requestAnimationFrame(tick) : undefined
}

export function AnimatedNumber({ value, format }: { value?: number; format: (value: number) => string }) {
  const output = useRef<HTMLSpanElement>(null)
  const shown = useRef(value)
  const reducedMotion = useReducedMotion()

  useLayoutEffect(() => {
    const element = output.current!
    function render(next?: number) {
      const text = next === undefined ? '—' : format(next)
      if (text !== element.textContent) element.textContent = text
      shown.current = next
    }

    if (reducedMotion || value === undefined || shown.current === undefined || shown.current === value) {
      render(value)
      return
    }

    const from = shown.current
    let started: number | undefined
    const update = (time: number) => {
      started ??= time - 16
      const progress = Math.min((time - started) / 210, 1)
      const eased = 1 - (1 - progress) ** 3
      render(progress === 1 ? value : from + (value - from) * eased)
      return progress === 1
    }
    transitions.add(update)
    frame ??= requestAnimationFrame(tick)
    return () => {
      transitions.delete(update)
      if (!transitions.size && frame !== undefined) {
        cancelAnimationFrame(frame)
        frame = undefined
      }
    }
  }, [value, format, reducedMotion])

  return <span ref={output} />
}
