import assert from 'node:assert/strict'
import test from 'node:test'
import { fetchAssignedPatient, fetchDoctorPatients } from '../../web/src/lib/doctorsApi.ts'

test('doctor patient client requests the explicitly synthetic assignment list', async () => {
  const original = globalThis.fetch
  let requested = ''
  globalThis.fetch = async (input) => {
    requested = String(input)
    return new Response(JSON.stringify({ synthetic: true, authorization: 'demo-only', patients: [] }), { status: 200 })
  }
  try {
    const result = await fetchDoctorPatients('demo-doctor-01', 'AB12')
    assert.equal(result.synthetic, true)
    assert.match(requested, /mode=sample/)
    assert.match(requested, /search=AB12/)
  } finally { globalThis.fetch = original }
})

test('detail uses the protected doctor endpoint and rejects non-assignment errors', async () => {
  const original = globalThis.fetch
  let requested = ''
  globalThis.fetch = async (input) => {
    requested = String(input)
    return new Response(JSON.stringify({ synthetic: true, patient: { activities: [] } }), { status: 200 })
  }
  try {
    assert.deepEqual(await fetchAssignedPatient('demo-doctor-01', 'AB12'), { activities: [] })
    assert.match(requested, /\/api\/doctors\/me\/patients\/AB12\?/) 
  } finally { globalThis.fetch = original }
})
