import { useEffect, useRef, useState } from 'react'
import { json } from '@codemirror/lang-json'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { importScenario } from '@scalelab/schema'
import type { Scenario } from '@scalelab/schema'
import { Button, Modal } from './ui'

export default function JsonDialog({
  scenario,
  close,
  open,
}: {
  scenario: Scenario
  close: () => void
  open: (scenario: Scenario) => void
}) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!host.current) return
    const editor = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: JSON.stringify(scenario, null, 2),
        extensions: [
          json(),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ 'aria-label': 'Scenario JSON' }),
        ],
      }),
    })
    view.current = editor
    return () => editor.destroy()
  }, [scenario])
  return (
    <Modal title="Scenario JSON" onClose={close}>
      <div className="json-editor" ref={host} />
      {error && (
        <pre className="field-error" role="alert">
          {error}
        </pre>
      )}
      <div className="dialog-actions">
        <Button onClick={close}>Cancel</Button>
        <Button
          className="primary"
          onClick={() => {
            try {
              open(importScenario(view.current?.state.doc.toString() ?? ''))
              close()
            } catch (error) {
              setError(error instanceof Error ? error.message : String(error))
            }
          }}
        >
          Apply JSON
        </Button>
      </div>
    </Modal>
  )
}
