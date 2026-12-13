import assert from 'node:assert/strict'
import test from 'node:test'
import { clinicalViewContext, resolveAction, visibleActions } from '../../web/src/components/voice/assistantLogic.ts'
import { isAssistantResponse } from '../../web/src/lib/api.ts'
import type { AssistantAction, AssistantResponse } from '../../web/src/lib/contracts.ts'

const routes = [
  { id: 'patients', path: '/pacientes' },
  { id: 'variants', path: '/variantes' },
  { id: 'cohort-paths', path: '/recorrido-medio' },
  { id: 'clinical-anomalies', path: '/admin/anomalias-clinicas' },
  { id: 'external', path: 'https://example.invalid' },
]
const patient: AssistantAction = { type: 'navigate', route_id: 'patients', label: 'Abrir recorrido', nhc: 'AB0123' }
const response: AssistantResponse = {
  version: 1, status: 'ok', lang: 'es', question: 'Recorrido paciente AB0123',
  answer: 'Una prestación registrada.', routed_by: 'rules', provider: null,
  tool: { name: 'clinical_journey', params: { nhc: 'AB0123' } }, blocks: [],
  actions: [patient], tts_text: 'Una prestación registrada.', mode: 'sample',
  source: 'Recorrido de pacientes · DuckDB · fuente sintética (sample)',
  notice: null, error: null, elapsed_ms: 1, remote_available: false,
}

test('clinical navigation accepts the patient code and configured view destinations', () => {
  assert.ok(isAssistantResponse(response))
  assert.equal(resolveAction(patient, routes), '/pacientes?nhc=AB0123')
  for (const route of routes.slice(1, 4)) {
    const action = { ...patient, route_id: route.id, nhc: null }
    assert.ok(isAssistantResponse({ ...response, actions: [action] }))
    assert.equal(resolveAction(action, routes), route.path)
  }
  assert.equal(visibleActions([patient, patient], routes).length, 1)
  assert.equal(resolveAction({ ...patient, route_id: 'external', nhc: null }, routes), null)
})

test('malformed patient parameters and parameters on other routes are rejected', () => {
  for (const nhc of [null, undefined, '', 'A'.repeat(129), 'AA&admin=true', '../', '%41', 'ZZ', 123]) {
    const action = { ...patient, nhc }
    assert.equal(isAssistantResponse({ ...response, actions: [action] }), false)
    assert.equal(resolveAction(action as AssistantAction, routes), null)
  }
  assert.equal(resolveAction({ ...patient, route_id: 'variants' }, routes), null)
  assert.equal(isAssistantResponse({ ...response, actions: [{ ...patient, route_id: 'variants' }] }), false)
})

test('screen context only reads the authorized patient parameter on the patient view', () => {
  assert.deepEqual(clinicalViewContext({ pathname: '/pacientes/', search: '?nhc=aa1&secret=ignore' }, routes),
    { screen: 'patients', selected_nhc: 'AA1' })
  assert.deepEqual(clinicalViewContext({ pathname: '/variantes', search: '?nhc=aa1' }, routes),
    { screen: 'variants' })
  assert.deepEqual(clinicalViewContext({ pathname: '/pacientes', search: '?nhc=AA%2FBB' }, routes),
    { screen: 'patients' })
})
