// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { NumberField } from '../apps/web/src/workbench/inspector'

afterEach(cleanup)

it('reverts invalid browser input and commits valid configuration', () => {
  const set = vi.fn()
  render(<NumberField label="Instances" min={1} max={32} value={2} set={set} />)
  const field = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Instances' })
  for (const value of ['0', '-4', '33', '3.5', '']) {
    fireEvent.change(field, { target: { value } })
    fireEvent.blur(field)
    expect(field.value).toBe('2')
  }
  expect(set).not.toHaveBeenCalled()
  fireEvent.change(field, { target: { value: '4' } })
  fireEvent.blur(field)
  expect(set).toHaveBeenCalledExactlyOnceWith(4)
})
